//! A branch's history a page at a time, with its last 12 weeks as a strip, and a commit or a
//! stash opened in full: its message, who made it and the files it touched (E175).
//!
//! A file of a commit opens in the diff screen of E174, read only, through `git.commitDiff`.

use crate::engine::{Engine, Runner};
use crate::git::split_path;
use crate::labels::ago_label;
use crate::view::{
    AppView, GitActivityView, GitCommitFileView, GitCommitRowView, GitCommitView, GitHistoryView,
    GitTab,
};
use runova_rpc::RpcError;
use serde::Deserialize;
use serde_json::{Value, json};

/// Commits on one page of history.
const PAGE: u32 = 50;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommitDto {
    hash: String,
    #[serde(default)]
    short_hash: String,
    #[serde(default)]
    author: String,
    #[serde(default)]
    date: String,
    #[serde(default)]
    subject: String,
    #[serde(default)]
    parents: Vec<String>,
    #[serde(default)]
    tags: Vec<String>,
}

#[derive(Deserialize)]
struct DayDto {
    #[serde(default)]
    count: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HistoryDto {
    #[serde(default)]
    branch: String,
    #[serde(default)]
    commits: Vec<CommitDto>,
    #[serde(default)]
    more: bool,
    #[serde(default)]
    activity: Vec<DayDto>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommitFileDto {
    path: String,
    orig_path: Option<String>,
    #[serde(default)]
    status: String,
    #[serde(default)]
    additions: u32,
    #[serde(default)]
    deletions: u32,
    #[serde(default)]
    binary: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DetailDto {
    #[serde(flatten)]
    commit: CommitDto,
    #[serde(default)]
    email: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    files: Vec<CommitFileDto>,
    #[serde(default)]
    truncated: bool,
}

pub(crate) fn now_ms() -> i64 {
    jiff::Timestamp::now().as_millisecond()
}

/// "3h ago" for an ISO date, or nothing when it can't be read.
pub(crate) fn when_of(date: &str, now_ms: i64) -> String {
    date.parse::<jiff::Timestamp>()
        .map(|at| ago_label(now_ms - at.as_millisecond()))
        .unwrap_or_default()
}

/// "1 Dec 2026 at 10:04", as the clock of whoever made the commit read.
fn date_label(date: &str) -> String {
    date.get(..19)
        .and_then(|civil| civil.parse::<jiff::civil::DateTime>().ok())
        .map(|at| at.strftime("%-d %b %Y at %H:%M").to_string())
        .unwrap_or_else(|| date.to_owned())
}

fn short(hash: &str) -> String {
    hash.chars().take(7).collect()
}

fn row_of(dto: CommitDto, now_ms: i64) -> GitCommitRowView {
    GitCommitRowView {
        when: when_of(&dto.date, now_ms),
        short_hash: if dto.short_hash.is_empty() {
            short(&dto.hash)
        } else {
            dto.short_hash
        },
        hash: dto.hash,
        subject: dto.subject,
        author: dto.author,
        merge: dto.parents.len() > 1,
        tags: dto.tags,
    }
}

/// Each day as 0 for none up to 4 for the busiest of the 12 weeks.
fn activity_of(days: &[DayDto]) -> Option<GitActivityView> {
    if days.is_empty() {
        return None;
    }
    let busiest = days.iter().map(|d| d.count).max().unwrap_or(0);
    let total: u32 = days.iter().map(|d| d.count).sum();
    let levels = days
        .iter()
        .map(|d| match d.count {
            0 => 0,
            n => (n * 4).div_ceil(busiest).clamp(1, 4) as u8,
        })
        .collect();
    let label = match total {
        0 => "No commits in the last 12 weeks".to_owned(),
        1 => "1 commit in the last 12 weeks".to_owned(),
        n => format!("{n} commits in the last 12 weeks"),
    };
    Some(GitActivityView { levels, label })
}

fn file_of(dto: CommitFileDto, status: Option<&str>) -> GitCommitFileView {
    let (name, folder) = split_path(&dto.path);
    GitCommitFileView {
        path: dto.path,
        name,
        folder,
        orig_path: dto.orig_path,
        status: status.map_or(dto.status, str::to_owned),
        additions: dto.additions,
        deletions: dto.deletions,
        binary: dto.binary,
    }
}

/// The counts and the summary line, from the files.
fn shape_commit(commit: &mut GitCommitView) {
    commit.additions = commit.files.iter().map(|f| f.additions).sum();
    commit.deletions = commit.files.iter().map(|f| f.deletions).sum();
    let count = commit.files.len();
    commit.files_label = match (count, commit.truncated) {
        (1, false) => "1 file changed".to_owned(),
        (n, false) => format!("{n} files changed"),
        (n, true) => format!("{n}+ files changed"),
    };
}

fn fill_commit(commit: &mut GitCommitView, dto: DetailDto, now_ms: i64) {
    commit.when = when_of(&dto.commit.date, now_ms);
    commit.date = date_label(&dto.commit.date);
    commit.short_hash = if dto.commit.short_hash.is_empty() {
        short(&dto.commit.hash)
    } else {
        dto.commit.short_hash
    };
    commit.subject = dto.commit.subject;
    commit.body = dto.body;
    commit.author = dto.commit.author;
    commit.email = dto.email;
    commit.parents = dto.commit.parents.iter().map(|p| short(p)).collect();
    commit.tags = dto.commit.tags;
    commit.files = dto.files.into_iter().map(|f| file_of(f, None)).collect();
    commit.truncated = dto.truncated;
    shape_commit(commit);
}

/// The message to show for a failed call, or none when the link itself ended.
fn problem_of(error: RpcError) -> Option<String> {
    match error {
        RpcError::Closed => None,
        other => Some(other.to_string()),
    }
}

impl Runner {
    /// Reads the first page of a branch's history, the current branch when none is named.
    pub(crate) fn show_history(&mut self, branch: Option<String>) {
        self.view.git.tab = GitTab::History;
        self.view.git.selection = None;
        self.load_history(branch);
    }

    pub(crate) fn open_one_commit(&mut self, hash: String) {
        let title = format!("Commit {}", short(&hash));
        self.open_commit(hash, title, None, None);
    }

    pub(crate) fn load_history(&mut self, branch: Option<String>) {
        let Some(project) = self.view.selected_project.clone() else {
            return;
        };
        let checked_out = self.view.git.state.as_ref().and_then(|s| s.branch.clone());
        let current = branch.is_none() || branch == checked_out;
        let shown = branch.clone().or(checked_out).unwrap_or_default();
        let keep = self.view.git.history.take().filter(|h| h.branch == shown);
        self.view.git.history = Some(GitHistoryView {
            branch: shown.clone(),
            current,
            loading: true,
            // What was on show stays until the new page comes, so a refresh doesn't blink.
            commits: keep.as_ref().map(|h| h.commits.clone()).unwrap_or_default(),
            activity: keep.and_then(|h| h.activity),
            ..GitHistoryView::default()
        });

        let mut params = json!({ "projectId": project, "limit": PAGE });
        if !current {
            params["branch"] = Value::String(shown.clone());
        }
        self.more_call("git.history", params, move |runner, outcome| {
            let Some(history) = runner
                .view
                .git
                .history
                .as_mut()
                .filter(|h| h.branch == shown || h.branch.is_empty())
            else {
                return;
            };
            history.loading = false;
            match outcome.map(serde_json::from_value::<HistoryDto>) {
                Ok(Ok(dto)) => {
                    let now = now_ms();
                    if !dto.branch.is_empty() {
                        history.branch = dto.branch;
                    }
                    history.commits = dto.commits.into_iter().map(|c| row_of(c, now)).collect();
                    history.more = dto.more;
                    history.activity = activity_of(&dto.activity);
                    history.problem = None;
                }
                Ok(Err(_)) => history.problem = Some("That history could not be read.".to_owned()),
                Err(error) => history.problem = problem_of(error),
            }
        });
    }

    /// Reads the page after the commits on show.
    fn load_more_history(&mut self) {
        let Some(project) = self.view.selected_project.clone() else {
            return;
        };
        let Some(history) = self.view.git.history.as_mut() else {
            return;
        };
        if history.loading || history.loading_more || !history.more {
            return;
        }
        history.loading_more = true;
        let branch = history.branch.clone();
        let mut params = json!({
            "projectId": project,
            "limit": PAGE,
            "skip": history.commits.len(),
        });
        if !history.current {
            params["branch"] = Value::String(branch.clone());
        }
        self.more_call("git.history", params, move |runner, outcome| {
            let Some(history) = runner
                .view
                .git
                .history
                .as_mut()
                .filter(|h| h.branch == branch)
            else {
                return;
            };
            history.loading_more = false;
            match outcome.map(serde_json::from_value::<HistoryDto>) {
                Ok(Ok(dto)) => {
                    let now = now_ms();
                    history
                        .commits
                        .extend(dto.commits.into_iter().map(|c| row_of(c, now)));
                    history.more = dto.more;
                }
                Ok(Err(_)) => {
                    runner.view.error = Some("That history could not be read.".to_owned())
                }
                Err(error) => runner.view.error = problem_of(error),
            }
        });
    }

    /// Reads the history again after a change, when it is on show.
    pub(crate) fn refresh_history(&mut self) {
        if self.view.git.tab != GitTab::History {
            return;
        }
        let branch = self
            .view
            .git
            .history
            .as_ref()
            .filter(|h| !h.current)
            .map(|h| h.branch.clone());
        self.load_history(branch);
    }

    fn open_commit(
        &mut self,
        hash: String,
        title: String,
        stash: Option<String>,
        untracked: Option<String>,
    ) {
        let Some(project) = self.view.selected_project.clone() else {
            return;
        };
        self.view.git.commit = Some(GitCommitView {
            hash: hash.clone(),
            title,
            short_hash: short(&hash),
            loading: true,
            stash,
            ..GitCommitView::default()
        });
        let asked = hash.clone();
        self.more_call(
            "git.commitDetail",
            json!({ "projectId": project.clone(), "hash": hash }),
            move |runner, outcome| {
                let still_open =
                    |view: &AppView| view.git.commit.as_ref().is_some_and(|c| c.hash == asked);
                if !still_open(&runner.view) {
                    return;
                }
                match outcome.map(serde_json::from_value::<DetailDto>) {
                    Ok(Ok(dto)) => {
                        if let Some(commit) = runner.view.git.commit.as_mut() {
                            fill_commit(commit, dto, now_ms());
                            commit.loading = untracked.is_some();
                        }
                        if let Some(untracked) = untracked {
                            runner.load_untracked(project, asked, untracked);
                        }
                    }
                    Ok(Err(_)) => {
                        runner.view.git.commit = None;
                        runner.view.error = Some("That commit could not be read.".to_owned());
                    }
                    Err(error) => {
                        runner.view.git.commit = None;
                        runner.view.error = problem_of(error);
                    }
                }
            },
        );
    }

    /// A stash keeps its new files in a commit of their own; they show as new files of the stash.
    fn load_untracked(&mut self, project: String, stash_hash: String, untracked: String) {
        self.more_call(
            "git.commitDetail",
            json!({ "projectId": project, "hash": untracked }),
            move |runner, outcome| {
                let Some(commit) = runner
                    .view
                    .git
                    .commit
                    .as_mut()
                    .filter(|c| c.hash == stash_hash)
                else {
                    return;
                };
                commit.loading = false;
                match outcome.map(serde_json::from_value::<DetailDto>) {
                    Ok(Ok(dto)) => {
                        commit
                            .files
                            .extend(dto.files.into_iter().map(|f| file_of(f, Some("A"))));
                        commit.truncated |= dto.truncated;
                        shape_commit(commit);
                    }
                    Ok(Err(_)) => {
                        runner.view.error =
                            Some("Some files of that stash could not be read.".to_owned())
                    }
                    Err(error) => runner.view.error = problem_of(error),
                }
            },
        );
    }

    fn open_stash(&mut self, reference: String) {
        let Some(stash) = self
            .view
            .git
            .stashes
            .iter()
            .find(|s| s.reference == reference)
            .cloned()
        else {
            return;
        };
        let Some(hash) = stash.hash else {
            self.view.notice = Some("Update Runova on the computer to open a stash.".to_owned());
            return;
        };
        let title = if stash.message.is_empty() {
            reference.clone()
        } else {
            stash.message
        };
        self.open_commit(hash, title, Some(reference), stash.untracked_hash);
    }
}

#[uniffi::export]
impl Engine {
    /// Shows the history of a branch, the current one when none is named.
    pub fn git_show_history(&self, branch: Option<String>) {
        self.run(move |r| r.show_history(branch));
    }

    /// Reads the next page of the history on show.
    pub fn git_history_more(&self) {
        self.run(|r| r.load_more_history());
    }

    /// Opens a commit in full.
    pub fn git_open_commit(&self, hash: String) {
        self.run(move |r| r.open_one_commit(hash));
    }

    /// Opens a stash like a commit: its message and the files it holds.
    pub fn git_open_stash(&self, reference: String) {
        self.run(move |r| r.open_stash(reference));
    }

    pub fn git_close_commit(&self) {
        self.run(|r| {
            r.view.git.commit = None;
            r.view.git.diff = None;
        });
    }

    /// Opens one file of the commit on show, read only.
    pub fn git_open_commit_file(&self, path: String) {
        self.run(move |r| r.open_commit_diff(path));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn days(counts: &[u32]) -> Vec<DayDto> {
        counts.iter().map(|&count| DayDto { count }).collect()
    }

    #[test]
    fn the_busiest_day_is_four_and_a_quiet_one_still_shows() {
        let activity = activity_of(&days(&[0, 1, 2, 3, 8])).unwrap();
        assert_eq!(activity.levels, vec![0, 1, 1, 2, 4]);
        assert_eq!(activity.label, "14 commits in the last 12 weeks");
    }

    #[test]
    fn activity_says_when_there_is_none_or_one() {
        assert_eq!(
            activity_of(&days(&[0, 0])).unwrap().label,
            "No commits in the last 12 weeks"
        );
        assert_eq!(
            activity_of(&days(&[1, 0])).unwrap().label,
            "1 commit in the last 12 weeks"
        );
        assert!(activity_of(&[]).is_none());
    }

    #[test]
    fn a_date_reads_as_the_author_wrote_it() {
        assert_eq!(
            date_label("2026-12-01T10:04:00+01:00"),
            "1 Dec 2026 at 10:04"
        );
        assert_eq!(date_label("2026-03-09T23:59:59Z"), "9 Mar 2026 at 23:59");
        assert_eq!(date_label("soon"), "soon");
    }

    #[test]
    fn when_is_how_long_ago() {
        let now = "2026-12-20T12:00:00Z"
            .parse::<jiff::Timestamp>()
            .unwrap()
            .as_millisecond();
        assert_eq!(when_of("2026-12-20T09:00:00Z", now), "3h ago");
        assert_eq!(when_of("2026-12-18T12:00:00+02:00", now), "2d ago");
        assert_eq!(when_of("not a date", now), "");
    }

    #[test]
    fn the_files_line_counts_what_was_sent() {
        let file = |additions| GitCommitFileView {
            path: "a".into(),
            name: "a".into(),
            folder: None,
            orig_path: None,
            status: "M".into(),
            additions,
            deletions: 1,
            binary: false,
        };
        let mut commit = GitCommitView {
            files: vec![file(2)],
            ..GitCommitView::default()
        };
        shape_commit(&mut commit);
        assert_eq!(
            (
                commit.files_label.as_str(),
                commit.additions,
                commit.deletions
            ),
            ("1 file changed", 2, 1)
        );
        commit.files.push(file(3));
        commit.truncated = true;
        shape_commit(&mut commit);
        assert_eq!(commit.files_label, "2+ files changed");
    }
}
