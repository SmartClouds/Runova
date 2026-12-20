//! A project's git, worked out on the computer. Everything here is about the chosen project.

use crate::engine::{Engine, Runner};
use crate::host::HostWords;
use crate::view::{
    AppView, ConfirmView, DiffLineKind, DiffLineView, GitBranchView, GitDiffView, GitFileAction,
    GitFileView, GitGroup, GitGroupView, GitScreen, GitSelectionView, GitStashView, GitStateView,
    GitTab, GitTone, GitUndoView,
};
use runova_rpc::RpcError;
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChangeDto {
    path: String,
    orig_path: Option<String>,
    #[serde(default)]
    status: String,
    conflict: Option<String>,
    additions: Option<u32>,
    deletions: Option<u32>,
    #[serde(default)]
    binary: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StateDto {
    #[serde(default)]
    is_repo: bool,
    branch: Option<String>,
    #[serde(default)]
    detached: bool,
    upstream: Option<String>,
    #[serde(default)]
    ahead: u32,
    #[serde(default)]
    behind: u32,
    #[serde(default)]
    has_remote: bool,
    operation: Option<String>,
    #[serde(default)]
    conflicts: Vec<ChangeDto>,
    #[serde(default)]
    staged: Vec<ChangeDto>,
    #[serde(default)]
    unstaged: Vec<ChangeDto>,
    #[serde(default)]
    untracked: Vec<ChangeDto>,
    #[serde(default)]
    untracked_truncated: bool,
    #[serde(default)]
    host: Option<String>,
}

#[derive(Deserialize)]
struct DiffLineDto {
    kind: String,
    text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiffDto {
    #[serde(default)]
    binary: bool,
    #[serde(default)]
    too_large: bool,
    #[serde(default)]
    lines: Vec<DiffLineDto>,
}

#[derive(Deserialize)]
struct BranchDto {
    name: String,
    #[serde(default)]
    current: bool,
    #[serde(default)]
    local: bool,
}

#[derive(Deserialize)]
struct StashDto {
    #[serde(rename = "ref")]
    reference: String,
    #[serde(default)]
    message: String,
}

/// The letter, its meaning and its colour, the way the desktop's changes panel shows a status.
fn status_meta(group: GitGroup, status: &str) -> (&'static str, &'static str, GitTone) {
    if group == GitGroup::Conflict || status == "U" {
        return ("!", "Conflict", GitTone::Danger);
    }
    if group == GitGroup::Untracked || status == "?" {
        return ("U", "Untracked", GitTone::Success);
    }
    match status {
        "A" => ("A", "Added", GitTone::Success),
        "D" => ("D", "Deleted", GitTone::Danger),
        "R" => ("R", "Renamed", GitTone::Primary),
        "C" => ("C", "Copied", GitTone::Primary),
        "T" => ("T", "Type changed", GitTone::Warning),
        _ => ("M", "Modified", GitTone::Warning),
    }
}

/// "a.ts" and "src/app" from "src/app/a.ts".
pub(crate) fn split_path(path: &str) -> (String, Option<String>) {
    let trimmed = path.trim_end_matches('/');
    match trimmed.rsplit_once('/') {
        Some((folder, name)) if !folder.is_empty() => (name.to_owned(), Some(folder.to_owned())),
        _ => (trimmed.to_owned(), None),
    }
}

fn file_of(group: GitGroup) -> impl Fn(ChangeDto) -> GitFileView {
    move |change| {
        let (letter, label, tone) = status_meta(group, &change.status);
        let status_label = match (&change.orig_path, letter) {
            (Some(from), "R" | "C") => format!("{label} from {from}"),
            _ => label.to_owned(),
        };
        let (name, folder) = split_path(&change.path);
        GitFileView {
            group,
            path: change.path,
            orig_path: change.orig_path,
            status: change.status,
            conflict: change.conflict,
            additions: change.additions,
            deletions: change.deletions,
            binary: change.binary,
            name,
            folder,
            letter: letter.to_owned(),
            status_label,
            tone,
            selected: false,
        }
    }
}

fn files_label(count: usize) -> String {
    if count == 1 {
        "1 file".to_owned()
    } else {
        format!("{count} files")
    }
}

const GROUPS: [(GitGroup, &str); 4] = [
    (GitGroup::Conflict, "Conflicts"),
    (GitGroup::Staged, "Staged"),
    (GitGroup::Unstaged, "Changes"),
    (GitGroup::Untracked, "Untracked"),
];

fn group_view(group: GitGroup, title: &str, count: usize) -> GitGroupView {
    let action = match group {
        GitGroup::Staged => Some(GitFileAction::Unstage),
        GitGroup::Unstaged | GitGroup::Untracked => Some(GitFileAction::Stage),
        GitGroup::Conflict => None,
    };
    GitGroupView {
        group,
        title: title.to_owned(),
        count: u32::try_from(count).unwrap_or(u32::MAX),
        action,
        action_label: action.map(|a| {
            if a == GitFileAction::Unstage {
                "Unstage all".to_owned()
            } else {
                "Stage all".to_owned()
            }
        }),
        can_discard: matches!(group, GitGroup::Unstaged | GitGroup::Untracked),
    }
}

/// What the one sync button does for a branch, and what it says.
fn sync_words(dto: &StateDto) -> (String, String, bool) {
    if !dto.has_remote {
        return (String::new(), "No remote yet".to_owned(), false);
    }
    if dto.branch.is_none() || dto.detached {
        return (String::new(), "Not on a branch".to_owned(), false);
    }
    let Some(upstream) = dto.upstream.as_ref() else {
        return (
            "Publish".to_owned(),
            "Not on the remote yet".to_owned(),
            true,
        );
    };
    let (label, detail) = match (dto.ahead, dto.behind) {
        (0, 0) => ("Sync".to_owned(), "Up to date".to_owned()),
        (ahead, 0) => (format!("Push {ahead}"), upstream.clone()),
        (0, behind) => (format!("Pull {behind}"), upstream.clone()),
        (ahead, behind) => (
            "Sync".to_owned(),
            format!("{ahead} to push, {behind} to pull"),
        ),
    };
    (label, detail, true)
}

fn state_of(dto: StateDto) -> GitStateView {
    let (sync_label, sync_detail, can_sync) = sync_words(&dto);
    let staged_count = dto.staged.len();
    let files: Vec<GitFileView> = dto
        .conflicts
        .into_iter()
        .map(file_of(GitGroup::Conflict))
        .chain(dto.staged.into_iter().map(file_of(GitGroup::Staged)))
        .chain(dto.unstaged.into_iter().map(file_of(GitGroup::Unstaged)))
        .chain(dto.untracked.into_iter().map(file_of(GitGroup::Untracked)))
        .collect();
    let groups = GROUPS
        .iter()
        .filter_map(|(group, title)| {
            let count = files.iter().filter(|f| f.group == *group).count();
            (count > 0).then(|| group_view(*group, title, count))
        })
        .collect();
    let words = HostWords::of(dto.host.as_deref());
    GitStateView {
        is_repo: dto.is_repo,
        branch: dto.branch,
        detached: dto.detached,
        upstream: dto.upstream,
        ahead: dto.ahead,
        behind: dto.behind,
        has_remote: dto.has_remote,
        operation_label: dto
            .operation
            .as_ref()
            .map(|op| format!("A {op} is in progress")),
        operation: dto.operation,
        files,
        truncated: dto.untracked_truncated,
        host_name: words.name.to_owned(),
        change_label: words.change_title.to_owned(),
        groups,
        sync_label,
        sync_detail,
        can_sync,
        staged_count: u32::try_from(staged_count).unwrap_or(u32::MAX),
        commit_label: format!("Commit {}", files_label(staged_count)),
    }
}

/// What a selection in `group` can have done to it.
fn selection_actions(group: GitGroup) -> Vec<GitFileAction> {
    match group {
        GitGroup::Staged => vec![GitFileAction::Unstage],
        GitGroup::Unstaged | GitGroup::Untracked => {
            vec![GitFileAction::Stage, GitFileAction::Discard]
        }
        GitGroup::Conflict => Vec::new(),
    }
}

fn selection_of(group: GitGroup, paths: Vec<String>) -> Option<GitSelectionView> {
    if paths.is_empty() {
        return None;
    }
    Some(GitSelectionView {
        group,
        count: u32::try_from(paths.len()).unwrap_or(u32::MAX),
        label: format!("{} selected", files_label(paths.len())),
        paths,
        actions: selection_actions(group),
    })
}

/// Marks the selected files, and forgets any that are no longer in their group.
fn mark_selection(git: &mut GitScreen) {
    let Some(state) = git.state.as_mut() else {
        git.selection = None;
        return;
    };
    let Some(selection) = git.selection.take() else {
        for file in &mut state.files {
            file.selected = false;
        }
        return;
    };
    let still: Vec<String> = selection
        .paths
        .into_iter()
        .filter(|path| {
            state
                .files
                .iter()
                .any(|f| f.group == selection.group && &f.path == path)
        })
        .collect();
    for file in &mut state.files {
        file.selected = file.group == selection.group && still.contains(&file.path);
    }
    git.selection = selection_of(selection.group, still);
}

fn line_of(dto: DiffLineDto) -> DiffLineView {
    DiffLineView {
        kind: match dto.kind.as_str() {
            "hunk" => DiffLineKind::Hunk,
            "add" => DiffLineKind::Added,
            "del" => DiffLineKind::Removed,
            _ => DiffLineKind::Context,
        },
        text: dto.text,
    }
}

fn side_name(group: GitGroup) -> Option<&'static str> {
    match group {
        GitGroup::Staged => Some("staged"),
        GitGroup::Unstaged => Some("unstaged"),
        GitGroup::Untracked => Some("untracked"),
        GitGroup::Conflict => None,
    }
}

impl Runner {
    fn chosen(&self) -> Option<String> {
        self.view.selected_project.clone()
    }

    pub(crate) fn select_project(&mut self, project_id: Option<String>) {
        if self.view.selected_project == project_id {
            return;
        }
        self.view.selected_project = project_id;
        // Another project's workflows and runs must not show under this one, even for a moment.
        self.view.pipelines.status = None;
        self.view.pipelines.run = None;
        self.view.pipelines.log = None;
        self.view.pipelines.dispatch_form = None;
        self.view.git = GitScreen::default();
        self.view.git_tools = Default::default();
        self.view.git_more = Default::default();
        self.refresh_section();
    }

    pub(crate) fn load_git(&mut self) {
        let Some(project) = self.chosen() else {
            return;
        };
        self.view.git.loading = self.view.git.state.is_none();
        let asked_for = project.clone();
        self.call(
            "git.state",
            Some(json!({ "projectId": project })),
            move |view: &mut AppView, dto: StateDto| {
                // A slow answer about a project that is no longer the chosen one is not shown.
                if view.selected_project.as_deref() == Some(asked_for.as_str()) {
                    view.git.state = Some(state_of(dto));
                    view.git.loading = false;
                    mark_selection(&mut view.git);
                }
            },
            |view| view.git.loading = false,
        );
    }

    fn after_git_change(&mut self) {
        self.view.git.working = None;
        self.load_git();
        if self.view.git.tab == GitTab::Branches {
            self.load_branches();
        }
    }

    /// Runs a git change that takes a while, saying what is going on until it ends.
    fn git_working(&mut self, method: &'static str, label: &str) {
        if self.chosen().is_none() {
            return;
        }
        self.view.git.working = Some(label.to_owned());
        self.on_project(method, json!({}));
    }

    pub(crate) fn show_git_tab(&mut self, tab: GitTab) {
        self.view.git.tab = tab;
        self.view.git.selection = None;
        mark_selection(&mut self.view.git);
        match tab {
            GitTab::Branches => self.load_branches(),
            GitTab::PullRequest => self.open_pr(),
            GitTab::Changes | GitTab::History => {}
        }
    }

    /// The files of `group` that an action on the whole group would touch.
    fn group_paths(&self, group: GitGroup) -> Vec<String> {
        self.view
            .git
            .state
            .as_ref()
            .map(|s| {
                s.files
                    .iter()
                    .filter(|f| f.group == group)
                    .map(|f| f.path.clone())
                    .collect()
            })
            .unwrap_or_default()
    }

    fn act_on(&mut self, group: GitGroup, paths: Vec<String>, action: GitFileAction) {
        if paths.is_empty() || !selection_actions(group).contains(&action) {
            return;
        }
        self.view.git.selection = None;
        mark_selection(&mut self.view.git);
        match action {
            GitFileAction::Stage => self.on_project("git.stage", json!({ "paths": paths })),
            GitFileAction::Unstage => self.on_project("git.unstage", json!({ "paths": paths })),
            GitFileAction::Discard => self.ask_discard(group, paths),
        }
    }

    fn ask_discard(&mut self, group: GitGroup, paths: Vec<String>) {
        let Some(side) = side_name(group).filter(|side| *side != "staged") else {
            return;
        };
        let title = match paths.as_slice() {
            [_] => "Discard these changes?".to_owned(),
            _ => format!("Discard {}?", files_label(paths.len())),
        };
        let what = match paths.as_slice() {
            [one] => one.clone(),
            _ => "These files".to_owned(),
        };
        let detail = if group == GitGroup::Untracked {
            format!(
                "{what} will be moved to the computer's trash. You can undo this for a few minutes."
            )
        } else {
            format!("{what} goes back to how it was. You can undo this for a few minutes.")
        };
        self.ask(danger(&title, detail, "Discard"), move |runner| {
            runner.discard(paths, side);
        });
    }

    fn discard(&mut self, paths: Vec<String>, side: &'static str) {
        let Some(project) = self.chosen() else {
            return;
        };
        self.view.busy = true;
        self.view.error = None;
        self.view.notice = None;
        self.view.git.undo = None;
        self.more_call(
            "git.discard",
            json!({ "projectId": project, "paths": paths, "side": side }),
            |runner, outcome| {
                runner.view.busy = false;
                match outcome.map(serde_json::from_value::<DiscardDto>) {
                    Ok(Ok(dto)) if dto.ok => {
                        runner.view.git.undo = dto.undo_token.map(|token| GitUndoView {
                            label: first_line(&dto.message),
                            token,
                        });
                    }
                    Ok(Ok(dto)) => runner.view.error = Some(dto.message),
                    Ok(Err(_)) => runner.view.error = Some(crate::engine::UNREADABLE.to_owned()),
                    Err(RpcError::Closed) => {}
                    Err(error) => runner.view.error = Some(error.to_string()),
                }
                runner.after_git_change();
            },
        );
    }

    fn git_op(&mut self, method: &'static str, project: String, mut params: Value) {
        params["projectId"] = Value::String(project);
        self.op(method, Some(params), Self::after_git_change);
    }

    /// Runs a git change on the chosen project, or does nothing with no project chosen.
    fn on_project(&mut self, method: &'static str, params: Value) {
        if let Some(project) = self.chosen() {
            self.git_op(method, project, params);
        }
    }

    fn ask_then_git(&mut self, confirm: ConfirmView, method: &'static str, params: Value) {
        self.ask(confirm, move |runner| runner.on_project(method, params));
    }

    fn open_diff(&mut self, path: String, group: GitGroup) {
        let (Some(project), Some(side)) = (self.chosen(), side_name(group)) else {
            return;
        };
        let orig_path = self
            .view
            .git
            .state
            .as_ref()
            .and_then(|s| s.files.iter().find(|f| f.path == path && f.group == group))
            .and_then(|f| f.orig_path.clone());
        self.view.git.diff = Some(GitDiffView {
            path: path.clone(),
            group,
            loading: true,
            binary: false,
            too_large: false,
            lines: Vec::new(),
        });
        let mut params = json!({ "projectId": project, "path": path, "side": side });
        if let Some(orig_path) = orig_path {
            params["origPath"] = Value::String(orig_path);
        }
        let asked_for = path;
        self.call(
            "git.diff",
            Some(params),
            move |view: &mut AppView, dto: DiffDto| {
                if let Some(diff) = view.git.diff.as_mut()
                    && diff.path == asked_for
                {
                    diff.loading = false;
                    diff.binary = dto.binary;
                    diff.too_large = dto.too_large;
                    diff.lines = dto.lines.into_iter().map(line_of).collect();
                }
            },
            |view| {
                if let Some(diff) = view.git.diff.as_mut() {
                    diff.loading = false;
                }
            },
        );
    }

    fn load_branches(&mut self) {
        let Some(project) = self.chosen() else {
            return;
        };
        self.call(
            "git.branches",
            Some(json!({ "projectId": project })),
            |view: &mut AppView, items: Vec<BranchDto>| {
                view.git.branches = items
                    .into_iter()
                    .map(|b| GitBranchView {
                        name: b.name,
                        current: b.current,
                        local: b.local,
                    })
                    .collect();
            },
            |_| {},
        );
        self.call(
            "git.stashes",
            Some(json!({ "projectId": project })),
            |view: &mut AppView, items: Vec<StashDto>| {
                view.git.stashes = items
                    .into_iter()
                    .map(|s| GitStashView {
                        reference: s.reference,
                        message: s.message,
                    })
                    .collect();
            },
            |_| {},
        );
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiscardDto {
    ok: bool,
    #[serde(default)]
    message: String,
    undo_token: Option<String>,
}

fn first_line(text: &str) -> String {
    text.lines().next().unwrap_or_default().trim().to_owned()
}

fn danger(title: &str, detail: String, action: &str) -> ConfirmView {
    ConfirmView {
        title: title.to_owned(),
        detail,
        action: action.to_owned(),
        danger: true,
    }
}

#[uniffi::export]
impl Engine {
    pub fn load_git(&self) {
        self.run(Runner::load_git);
    }

    pub fn open_git_diff(&self, path: String, group: GitGroup) {
        self.run(move |r| r.open_diff(path, group));
    }

    pub fn close_git_diff(&self) {
        self.run(|r| r.view.git.diff = None);
    }

    /// Shows one part of the Git section, loading what it needs.
    pub fn git_show_tab(&self, tab: GitTab) {
        self.run(move |r| r.show_git_tab(tab));
    }

    /// Adds a file to the selection, or takes it out. Picking from another group starts afresh.
    pub fn git_toggle_select(&self, path: String, group: GitGroup) {
        self.run(move |r| {
            if selection_actions(group).is_empty() {
                return;
            }
            let mut paths = match r.view.git.selection.take() {
                Some(selection) if selection.group == group => selection.paths,
                _ => Vec::new(),
            };
            if let Some(at) = paths.iter().position(|p| *p == path) {
                paths.remove(at);
            } else {
                paths.push(path);
            }
            r.view.git.selection = selection_of(group, paths);
            mark_selection(&mut r.view.git);
        });
    }

    pub fn git_clear_selection(&self) {
        self.run(|r| {
            r.view.git.selection = None;
            mark_selection(&mut r.view.git);
        });
    }

    pub fn git_act_on_selection(&self, action: GitFileAction) {
        self.run(move |r| {
            if let Some(selection) = r.view.git.selection.clone() {
                r.act_on(selection.group, selection.paths, action);
            }
        });
    }

    /// Stage all, unstage all or discard all of one group.
    pub fn git_act_on_group(&self, group: GitGroup, action: GitFileAction) {
        self.run(move |r| {
            let paths = r.group_paths(group);
            r.act_on(group, paths, action);
        });
    }

    pub fn git_undo_discard(&self) {
        self.run(|r| {
            if let Some(undo) = r.view.git.undo.take() {
                r.on_project("git.undoDiscard", json!({ "token": undo.token }));
            }
        });
    }

    pub fn git_dismiss_undo(&self) {
        self.run(|r| r.view.git.undo = None);
    }

    /// One tap to bring the branch level with its remote: publishes it when it has never been
    /// pushed, and otherwise fetches, pulls and pushes.
    pub fn git_sync(&self) {
        self.run(|r| {
            let Some(state) = r.view.git.state.as_ref().filter(|s| s.can_sync) else {
                return;
            };
            if state.upstream.is_none() {
                r.git_working("git.push", "Publishing");
            } else {
                r.git_working("git.sync", "Syncing");
            }
        });
    }

    pub fn git_stage(&self, paths: Vec<String>) {
        self.run(move |r| r.on_project("git.stage", json!({ "paths": paths })));
    }

    pub fn git_unstage(&self, paths: Vec<String>) {
        self.run(move |r| r.on_project("git.unstage", json!({ "paths": paths })));
    }

    pub fn git_discard(&self, path: String, group: GitGroup) {
        self.run(move |r| r.ask_discard(group, vec![path]));
    }

    pub fn git_commit(&self, message: String, push: bool) {
        self.run(move |r| {
            r.on_project("git.commit", json!({ "message": message, "push": push }));
        });
    }

    pub fn git_fetch(&self) {
        self.run(|r| r.git_working("git.fetch", "Fetching"));
    }

    pub fn git_pull(&self) {
        self.run(|r| r.git_working("git.pull", "Pulling"));
    }

    pub fn git_push(&self) {
        self.run(|r| r.git_working("git.push", "Pushing"));
    }

    pub fn git_checkout(&self, name: String) {
        self.run(move |r| r.on_project("git.checkout", json!({ "name": name })));
    }

    pub fn git_create_branch(&self, name: String) {
        self.run(move |r| r.on_project("git.createBranch", json!({ "name": name })));
    }

    pub fn git_delete_branch(&self, name: String) {
        self.run(move |r| {
            let detail = format!("{name} is deleted on this computer.");
            r.ask_then_git(
                danger("Delete this branch?", detail, "Delete"),
                "git.deleteBranch",
                json!({ "name": name }),
            );
        });
    }

    /// Stashes the changes, with new files too or keeping what is staged when asked.
    pub fn git_stash_push(
        &self,
        message: Option<String>,
        include_untracked: bool,
        keep_index: bool,
    ) {
        self.run(move |r| {
            let mut params =
                json!({ "includeUntracked": include_untracked, "keepIndex": keep_index });
            if let Some(message) = message.filter(|m| !m.trim().is_empty()) {
                params["message"] = Value::String(message);
            }
            r.on_project("git.stashPush", params);
        });
    }

    /// Puts a stash's changes back and keeps the stash.
    pub fn git_stash_apply(&self, reference: String) {
        self.run(move |r| r.on_project("git.stashApply", json!({ "ref": reference })));
    }

    pub fn git_stash_pop(&self, reference: String) {
        self.run(move |r| r.on_project("git.stashPop", json!({ "ref": reference })));
    }

    pub fn git_stash_drop(&self, reference: String) {
        self.run(move |r| {
            r.ask_then_git(
                danger(
                    "Drop this stash?",
                    format!("{reference} is lost for good."),
                    "Drop",
                ),
                "git.stashDrop",
                json!({ "ref": reference }),
            );
        });
    }

    pub fn git_resolve(&self, path: String, pick: String) {
        self.run(move |r| r.on_project("git.resolve", json!({ "path": path, "pick": pick })));
    }

    pub fn git_abort(&self) {
        self.run(|r| {
            r.ask_then_git(
                danger(
                    "Stop this operation?",
                    "The repository goes back to how it was before it started.".to_owned(),
                    "Stop",
                ),
                "git.abort",
                json!({}),
            );
        });
    }
}
