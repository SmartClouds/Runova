//! A pull or merge request worked from the phone (E177): its checks and review threads, replies,
//! marking it ready, merging it and cleaning up after. `gh` or the GitLab connection on the
//! computer does the work; the phone only reads what came back.

use crate::engine::{Engine, Runner};
use crate::git::danger;
use crate::git_history::{now_ms, when_of};
use crate::host::HostWords;
use crate::view::{
    GitPrCheckState, GitPrCheckView, GitPrCommentView, GitPrInfoView, GitPrMergeResultView,
    GitPrMethodView, GitPrStepView, GitPrThreadView,
};
use runova_rpc::RpcError;
use serde::Deserialize;
use serde_json::{Value, json};

/// The parts of a pull request the computer has sent since E177. An older one sends none.
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct ReviewDto {
    head: String,
    base: String,
    checks: Vec<CheckDto>,
    threads: Vec<ThreadDto>,
    blockers: Vec<BlockerDto>,
    merge_methods: Vec<String>,
}

impl ReviewDto {
    pub(crate) fn checks_empty(&self) -> bool {
        self.checks.is_empty()
    }
}

#[derive(Deserialize)]
struct CheckDto {
    name: String,
    state: String,
    url: Option<String>,
}

#[derive(Deserialize)]
struct CommentDto {
    author: String,
    body: String,
    #[serde(default)]
    at: String,
}

#[derive(Deserialize)]
struct ThreadDto {
    id: String,
    path: String,
    line: Option<u32>,
    resolved: bool,
    #[serde(default)]
    outdated: bool,
    comments: Vec<CommentDto>,
}

#[derive(Deserialize)]
struct BlockerDto {
    kind: String,
    message: String,
}

#[derive(Deserialize)]
struct StepDto {
    step: String,
    ok: bool,
    message: String,
}

#[derive(Deserialize)]
struct MergeDto {
    ok: bool,
    merged: bool,
    steps: Vec<StepDto>,
}

/// What stops a merge outright. The rest the host may still let through.
const HARD: [&str; 3] = ["not-open", "draft", "conflicts"];

fn check_state(state: &str) -> GitPrCheckState {
    match state {
        "failed" => GitPrCheckState::Failed,
        "running" => GitPrCheckState::Running,
        "passed" => GitPrCheckState::Passed,
        _ => GitPrCheckState::Other,
    }
}

fn rank(state: GitPrCheckState) -> u8 {
    match state {
        GitPrCheckState::Failed => 0,
        GitPrCheckState::Running => 1,
        GitPrCheckState::Passed => 2,
        GitPrCheckState::Other => 3,
    }
}

fn checks_label(checks: &[GitPrCheckView]) -> String {
    let count = |state| checks.iter().filter(|c| c.state == state).count();
    let parts: Vec<String> = [
        (GitPrCheckState::Failed, "failed"),
        (GitPrCheckState::Running, "running"),
        (GitPrCheckState::Passed, "passed"),
        (GitPrCheckState::Other, "other"),
    ]
    .into_iter()
    .filter_map(|(state, word)| {
        let n = count(state);
        (n > 0).then(|| format!("{n} {word}"))
    })
    .collect();
    if parts.is_empty() {
        "No checks".to_owned()
    } else {
        parts.join(" · ")
    }
}

fn thread_view(thread: ThreadDto, now: i64) -> GitPrThreadView {
    GitPrThreadView {
        place: match thread.line {
            Some(line) => format!("{} · line {line}", thread.path),
            None => thread.path,
        },
        id: thread.id,
        resolved: thread.resolved,
        outdated: thread.outdated,
        comments: thread
            .comments
            .into_iter()
            .map(|comment| GitPrCommentView {
                ago: when_of(&comment.at, now),
                author: comment.author,
                body: comment.body,
            })
            .collect(),
    }
}

fn threads_label(open: usize, resolved: usize) -> String {
    match (open, resolved) {
        (0, 0) => String::new(),
        (open, 0) => format!("{open} open"),
        (0, resolved) => format!("{resolved} resolved"),
        (open, resolved) => format!("{open} open · {resolved} resolved"),
    }
}

fn method_view(key: &str, base: &str) -> Option<GitPrMethodView> {
    let (label, detail) = match key {
        "squash" => (
            "Squash and merge",
            format!("All commits become one commit on {base}"),
        ),
        "merge" => (
            "Create a merge commit",
            "Every commit is kept, joined by a merge commit".to_owned(),
        ),
        "rebase" => (
            "Rebase and merge",
            format!("Commits are replayed onto {base} one by one"),
        ),
        _ => return None,
    };
    Some(GitPrMethodView {
        key: key.to_owned(),
        label: label.to_owned(),
        detail,
    })
}

/// What a merge does on the host, in a sentence.
fn method_steps(method: &str, head: &str, base: &str, host: &str) -> String {
    match method {
        "squash" => format!("Squash the commits of {head} into one commit on {base}, on {host}."),
        "rebase" => format!("Rebase the commits of {head} onto {base}, on {host}."),
        _ => format!("Merge {head} into {base} with a merge commit, on {host}."),
    }
}

fn cleanup_steps(head: &str, base: &str) -> String {
    format!("This computer switches to {base}, pulls it and deletes {head}.")
}

/// Fills in the checks, threads and what stands in the way of a merge.
pub(crate) fn fill_review(
    info: &mut GitPrInfoView,
    review: ReviewDto,
    state: &str,
    is_draft: bool,
    dirty: bool,
    branch: Option<&str>,
) {
    let now = now_ms();
    let open = state == "OPEN";
    let mut checks: Vec<GitPrCheckView> = review
        .checks
        .into_iter()
        .map(|check| GitPrCheckView {
            state: check_state(&check.state),
            name: check.name,
            url: check.url,
        })
        .collect();
    checks.sort_by_key(|check| rank(check.state));
    if !checks.is_empty() {
        info.checks_label = checks_label(&checks);
    }
    info.checks = checks;

    let (resolved, unresolved): (Vec<ThreadDto>, Vec<ThreadDto>) =
        review.threads.into_iter().partition(|t| t.resolved);
    info.threads_label = threads_label(unresolved.len(), resolved.len());
    info.open_threads = unresolved
        .into_iter()
        .map(|t| thread_view(t, now))
        .collect();
    info.resolved_threads = resolved.into_iter().map(|t| thread_view(t, now)).collect();

    let mut hard = false;
    for blocker in review.blockers {
        if HARD.contains(&blocker.kind.as_str()) {
            hard = true;
            info.blockers.push(blocker.message);
        } else {
            info.warnings.push(blocker.message);
        }
    }
    info.methods = review
        .merge_methods
        .iter()
        .filter_map(|key| method_view(key, &review.base))
        .collect();
    info.is_open = open;
    info.can_mark_ready = open && is_draft;
    info.can_merge = open && !is_draft && !hard && !info.methods.is_empty();
    info.can_clean_up =
        state == "MERGED" && !review.head.is_empty() && branch == Some(review.head.as_str());
    info.cleanup_note = dirty
        .then(|| "Commit or stash your changes first. Cleaning up switches branches.".to_owned());
    info.head = review.head;
    info.base = review.base;
}

fn step_label(step: &str, words: HostWords, head: &str, base: &str) -> String {
    match step {
        "merge" => format!("Merge on {}", words.name),
        "checkout" => format!("Switch to {base}"),
        "pull" => format!("Pull {base}"),
        "delete" => format!("Delete {head}"),
        other => other.to_owned(),
    }
}

fn result_view(
    dto: MergeDto,
    words: HostWords,
    head: &str,
    base: &str,
    cleanup_only: bool,
) -> GitPrMergeResultView {
    let merge_failed = dto.steps.iter().any(|s| s.step == "merge" && !s.ok);
    let title = match (dto.merged, dto.ok, cleanup_only) {
        (true, true, true) => "Cleaned up",
        (true, true, false) => "Merged",
        (true, false, true) => "The cleanup stopped",
        (true, false, false) => "Merged, but the cleanup stopped",
        (false, _, _) => "Not merged",
    };
    GitPrMergeResultView {
        title: title.to_owned(),
        merged: dto.merged,
        ok: dto.ok,
        can_retry_cleanup: dto.merged && !dto.ok && !merge_failed,
        steps: dto
            .steps
            .into_iter()
            .map(|step| GitPrStepView {
                label: step_label(&step.step, words, head, base),
                ok: step.ok,
                message: step.message,
            })
            .collect(),
    }
}

impl Runner {
    fn pr_info(&self) -> Option<GitPrInfoView> {
        self.view.git_more.pr.as_ref()?.pr.clone()
    }

    fn thread_op(&mut self, method: &'static str, params: Value) {
        let Some(project) = self.view.selected_project.clone() else {
            return;
        };
        let mut params = params;
        params["projectId"] = json!(project);
        self.op(method, Some(params), Runner::load_pr);
    }

    fn pr_reply(&mut self, thread: String, body: String) {
        let body = body.trim().to_owned();
        if body.is_empty() {
            self.view.error = Some("Write a reply first.".to_owned());
            return;
        }
        self.thread_op("git.prReply", json!({"threadId": thread, "body": body}));
    }

    fn pr_mark_ready(&mut self) {
        let (Some(project), Some(info)) = (self.view.selected_project.clone(), self.pr_info())
        else {
            return;
        };
        let number = info.number;
        self.ask(
            danger(
                &format!("Mark {} ready for review?", info.number_label),
                "Reviewers are told it's ready, and it can be merged once it passes.".to_owned(),
                "Mark ready",
            ),
            move |runner| {
                runner.op(
                    "git.prMarkReady",
                    Some(json!({"projectId": project, "number": number})),
                    Runner::load_pr,
                );
            },
        );
    }

    fn pr_merge(&mut self, method: String, cleanup: bool) {
        let (Some(project), Some(info)) = (self.view.selected_project.clone(), self.pr_info())
        else {
            return;
        };
        if !info.methods.iter().any(|m| m.key == method) {
            self.view.error = Some("This project doesn't merge that way.".to_owned());
            return;
        }
        if !info.can_merge {
            self.view.error = Some(
                info.blockers
                    .first()
                    .cloned()
                    .unwrap_or_else(|| "It can't be merged yet.".to_owned()),
            );
            return;
        }
        if cleanup && let Some(note) = info.cleanup_note.clone() {
            self.view.error = Some(note);
            return;
        }
        let words = self.host_words();
        let mut detail = method_steps(&method, &info.head, &info.base, words.name);
        if cleanup {
            detail = format!(
                "{detail} Then this computer switches to {}, pulls it and deletes {}.",
                info.base, info.head
            );
        }
        let params = json!({
            "projectId": project, "number": info.number, "base": info.base, "head": info.head,
            "method": method, "cleanup": cleanup,
        });
        self.ask(
            danger(
                &format!("Merge {} into {}?", info.number_label, info.base),
                detail,
                "Merge",
            ),
            move |runner| runner.send_merge("git.prMerge", params, info, false),
        );
    }

    fn pr_clean_up(&mut self) {
        let (Some(project), Some(info)) = (self.view.selected_project.clone(), self.pr_info())
        else {
            return;
        };
        let retry = self
            .view
            .git_more
            .pr
            .as_ref()
            .and_then(|p| p.merge_result.as_ref())
            .is_some_and(|r| r.can_retry_cleanup);
        if !info.can_clean_up && !retry {
            return;
        }
        if let Some(note) = info.cleanup_note.clone() {
            self.view.error = Some(note);
            return;
        }
        let params = json!({"projectId": project, "base": info.base, "head": info.head});
        self.ask(
            danger(
                &format!("Clean up after {}?", info.number_label),
                cleanup_steps(&info.head, &info.base),
                "Clean up",
            ),
            move |runner| runner.send_merge("git.prCleanup", params, info, true),
        );
    }

    fn send_merge(
        &mut self,
        method: &'static str,
        params: Value,
        info: GitPrInfoView,
        cleanup_only: bool,
    ) {
        let words = self.host_words();
        if let Some(pr) = self.view.git_more.pr.as_mut() {
            pr.merging = true;
            pr.merge_result = None;
        }
        self.view.error = None;
        self.more_call(method, params, move |runner, outcome| {
            let result = match outcome.map(serde_json::from_value::<MergeDto>) {
                Ok(Ok(dto)) => Some(result_view(
                    dto,
                    words,
                    &info.head,
                    &info.base,
                    cleanup_only,
                )),
                Ok(Err(_)) => {
                    runner.view.error = Some(crate::engine::UNREADABLE.to_owned());
                    None
                }
                Err(RpcError::Closed) => None,
                Err(error) => {
                    runner.view.error = Some(error.to_string());
                    None
                }
            };
            if let Some(pr) = runner.view.git_more.pr.as_mut() {
                pr.merging = false;
                pr.merge_result = result;
            }
            runner.after_git_change();
            runner.load_pr();
        });
    }
}

#[uniffi::export]
impl Engine {
    /// Answers a review thread, as the account signed in on the computer.
    pub fn git_pr_reply(&self, thread_id: String, body: String) {
        self.run(move |r| r.pr_reply(thread_id, body));
    }

    pub fn git_pr_resolve_thread(&self, thread_id: String, resolved: bool) {
        self.run(move |r| {
            r.thread_op(
                "git.prResolveThread",
                json!({"threadId": thread_id, "resolved": resolved}),
            );
        });
    }

    pub fn git_pr_mark_ready(&self) {
        self.run(Runner::pr_mark_ready);
    }

    /// Merges on the host by `method` (`squash`, `merge` or `rebase`), then cleans up here
    /// when `cleanup` is on. Asks first.
    pub fn git_pr_merge(&self, method: String, cleanup: bool) {
        self.run(move |r| r.pr_merge(method, cleanup));
    }

    /// After a merge: back to the base, pull it, and delete the merged branch. Asks first.
    pub fn git_pr_clean_up(&self) {
        self.run(Runner::pr_clean_up);
    }

    pub fn git_pr_merge_result_seen(&self) {
        self.run(|r| {
            if let Some(pr) = r.view.git_more.pr.as_mut() {
                pr.merge_result = None;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_checks_label_counts_only_what_is_there() {
        let check = |state| GitPrCheckView {
            name: String::new(),
            state,
            url: None,
        };
        assert_eq!(checks_label(&[]), "No checks");
        assert_eq!(
            checks_label(&[
                check(GitPrCheckState::Passed),
                check(GitPrCheckState::Other)
            ]),
            "1 passed · 1 other"
        );
    }

    #[test]
    fn threads_are_counted_in_words() {
        assert_eq!(threads_label(0, 0), "");
        assert_eq!(threads_label(2, 0), "2 open");
        assert_eq!(threads_label(0, 3), "3 resolved");
    }

    #[test]
    fn an_unknown_way_of_merging_is_left_out() {
        assert!(method_view("octopus", "main").is_none());
        assert_eq!(
            method_steps("merge", "a", "main", "GitHub"),
            "Merge a into main with a merge commit, on GitHub."
        );
    }

    #[test]
    fn a_failed_merge_offers_no_cleanup() {
        let dto = MergeDto {
            ok: false,
            merged: false,
            steps: vec![StepDto {
                step: "merge".to_owned(),
                ok: false,
                message: "Conflicts.".to_owned(),
            }],
        };
        let words = HostWords::of(None);
        let view = result_view(dto, words, "a", "main", false);
        assert_eq!(view.title, "Not merged");
        assert!(!view.can_retry_cleanup);
        assert_eq!(view.steps[0].label, "Merge on GitHub");
        assert_eq!(step_label("rewind", words, "a", "main"), "rewind");
    }
}
