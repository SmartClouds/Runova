//! Branches the way the desktop manages them, and the project's worktrees (E176).
//!
//! The branch list comes pinned (the current and the default branch), then the rest on this
//! computer, then those only on the remote, each saying how it stands against its upstream. A
//! search narrows every group. Anything that loses work asks first, and says what is lost.

use crate::engine::{Engine, Runner, UNREADABLE};
use crate::git::{danger, first_line};
use crate::view::{
    AppView, ConfirmView, GitBranchGroupView, GitBranchView, GitScreen, GitWorktreeView,
};
use runova_rpc::RpcError;
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
pub(crate) struct BranchDto {
    name: String,
    #[serde(default)]
    current: bool,
    #[serde(default)]
    local: bool,
    #[serde(default)]
    remote: bool,
    #[serde(default, rename = "default")]
    is_default: bool,
    upstream: Option<String>,
    #[serde(default)]
    ahead: u32,
    #[serde(default)]
    behind: u32,
    #[serde(default)]
    gone: bool,
    worktree: Option<String>,
}

#[derive(Deserialize)]
struct WorktreeDto {
    id: String,
    #[serde(default)]
    folder: String,
    branch: Option<String>,
    base: Option<String>,
    #[serde(default)]
    missing: bool,
    #[serde(default)]
    locked: bool,
    changes: Option<u32>,
    #[serde(default)]
    ahead: u32,
    #[serde(default)]
    behind: u32,
}

#[derive(Deserialize)]
struct DeleteDto {
    ok: bool,
    #[serde(default)]
    message: String,
    reason: Option<String>,
}

#[derive(Deserialize)]
struct RemovalDto {
    branch: Option<String>,
    base: Option<String>,
    #[serde(default)]
    missing: bool,
    #[serde(default)]
    changes: u32,
    #[serde(default)]
    ahead: u32,
    #[serde(default)]
    merged: bool,
}

#[derive(Deserialize)]
struct MergeCheckDto {
    ok: bool,
    blocker: Option<String>,
    #[serde(default)]
    changes: u32,
    current: Option<String>,
}

/// "1 change" or "3 changes".
fn count(n: u32, one: &str, many: &str) -> String {
    if n == 1 {
        format!("1 {one}")
    } else {
        format!("{n} {many}")
    }
}

/// "is" or "are", to agree with a count.
fn are(n: u32) -> &'static str {
    if n == 1 { "is" } else { "are" }
}

fn branch_detail(dto: &BranchDto) -> String {
    let mut parts = Vec::new();
    if let Some(folder) = &dto.worktree {
        parts.push(format!("Open in {folder}"));
    }
    match &dto.upstream {
        _ if !dto.local => parts.push("Only on the remote".to_owned()),
        Some(upstream) if dto.gone => parts.push(format!("{upstream} was deleted")),
        Some(upstream) => {
            let mut line = upstream.clone();
            if dto.ahead > 0 {
                line.push_str(&format!(" · {} to push", dto.ahead));
            }
            if dto.behind > 0 {
                line.push_str(&format!(" · {} to pull", dto.behind));
            }
            if dto.ahead == 0 && dto.behind == 0 {
                line.push_str(" · Up to date");
            }
            parts.push(line);
        }
        None if dto.remote => parts.push("Not tracking the remote".to_owned()),
        None => parts.push("Only on this computer".to_owned()),
    }
    parts.join(" · ")
}

pub(crate) fn branch_view(dto: BranchDto) -> GitBranchView {
    let detail = branch_detail(&dto);
    GitBranchView {
        name: dto.name,
        current: dto.current,
        local: dto.local,
        remote: dto.remote,
        is_default: dto.is_default,
        upstream: dto.upstream,
        ahead: dto.ahead,
        behind: dto.behind,
        gone: dto.gone,
        worktree: dto.worktree,
        detail,
    }
}

/// Puts the branches that match the search under their headings, again.
pub(crate) fn regroup(git: &mut GitScreen) {
    let query = git.branch_query.trim().to_lowercase();
    let matching = git
        .branches
        .iter()
        .filter(|b| query.is_empty() || b.name.to_lowercase().contains(&query));
    let mut pinned = Vec::new();
    let mut local = Vec::new();
    let mut remote = Vec::new();
    for branch in matching {
        if branch.current || branch.is_default {
            pinned.push(branch.clone());
        } else if branch.local {
            local.push(branch.clone());
        } else {
            remote.push(branch.clone());
        }
    }
    // The branch you are on comes first.
    pinned.sort_by_key(|b| !b.current);
    git.branch_groups = [
        ("Pinned", pinned),
        ("On this computer", local),
        ("Only on the remote", remote),
    ]
    .into_iter()
    .filter(|(_, branches)| !branches.is_empty())
    .map(|(title, branches)| GitBranchGroupView {
        title: title.to_owned(),
        branches,
    })
    .collect();
}

fn worktree_view(dto: WorktreeDto) -> GitWorktreeView {
    let detail = if dto.missing {
        "Its folder is gone".to_owned()
    } else if let Some(changes) = dto.changes {
        let mut parts = vec![if changes == 0 {
            "No changes".to_owned()
        } else {
            count(changes, "change", "changes")
        }];
        if let Some(base) = &dto.base {
            if dto.ahead > 0 {
                parts.push(format!("{} ahead of {base}", dto.ahead));
            }
            if dto.behind > 0 {
                parts.push(format!("{} behind", dto.behind));
            }
        }
        parts.join(" · ")
    } else {
        "Could not be read".to_owned()
    };
    let detail = if dto.locked {
        format!("Locked · {detail}")
    } else {
        detail
    };
    GitWorktreeView {
        title: dto.branch.clone().unwrap_or_else(|| "Detached".to_owned()),
        can_merge: dto.branch.is_some() && dto.base.is_some() && !dto.missing,
        id: dto.id,
        folder: dto.folder,
        branch: dto.branch,
        base: dto.base,
        missing: dto.missing,
        locked: dto.locked,
        detail,
    }
}

/// What removing a worktree throws away, in the words of its question.
fn removal_detail(check: &RemovalDto, delete_branch: bool) -> String {
    let mut parts = Vec::new();
    parts.push(if check.missing {
        "Its folder is already gone.".to_owned()
    } else if check.changes > 0 {
        format!(
            "{} {} thrown away.",
            count(check.changes, "uncommitted change", "uncommitted changes"),
            are(check.changes)
        )
    } else {
        "Its folder is deleted.".to_owned()
    });
    if let Some(branch) = &check.branch {
        let base = check.base.as_deref().unwrap_or("its base");
        let unmerged = !check.merged && check.ahead > 0;
        let commits = count(check.ahead, "commit", "commits");
        let are = are(check.ahead);
        parts.push(match (unmerged, delete_branch) {
            (true, true) => format!(
                "{commits} {are} not on {base} yet, and the branch {branch} goes too, so they are lost."
            ),
            (true, false) => {
                format!("{commits} {are} not on {base} yet. They stay on the branch {branch}.")
            }
            (false, true) => format!("The branch {branch} goes too."),
            (false, false) => format!("The branch {branch} stays."),
        });
    }
    parts.join(" ")
}

impl Runner {
    pub(crate) fn load_worktrees(&mut self) {
        let Some(project) = self.chosen() else {
            return;
        };
        self.call(
            "git.worktrees",
            Some(json!({ "projectId": project })),
            |view: &mut AppView, items: Vec<WorktreeDto>| {
                view.git.worktrees = items.into_iter().map(worktree_view).collect();
            },
            |_| {},
        );
    }

    fn search_branches(&mut self, query: String) {
        self.view.git.branch_query = query;
        regroup(&mut self.view.git);
    }

    fn changed_files(&self) -> u32 {
        self.view
            .git
            .state
            .as_ref()
            .map_or(0, |s| s.files.len() as u32)
    }

    /// Switches branch. Changed files go along, so with any it asks first.
    fn checkout(&mut self, name: String) {
        let changed = self.changed_files();
        if changed == 0 {
            self.on_project("git.checkout", json!({ "name": name }));
            return;
        }
        let files = count(changed, "changed file", "changed files");
        let verb = if changed == 1 { "comes" } else { "come" };
        let confirm = ConfirmView {
            title: format!("Switch to {name}?"),
            detail: format!(
                "Your {files} {verb} along. If one of them clashes with {name}, git stops and nothing moves."
            ),
            action: "Switch".to_owned(),
            danger: false,
        };
        self.ask_then_git(confirm, "git.checkout", json!({ "name": name }));
    }

    fn ask_delete_branch(&mut self, name: String, delete_remote: bool) {
        let detail = if delete_remote {
            format!("{name} is deleted on this computer and on the remote, for everyone.")
        } else {
            format!("{name} is deleted on this computer. The remote keeps its copy.")
        };
        self.ask(
            danger(&format!("Delete {name}?"), detail, "Delete"),
            move |runner| runner.delete_branch(name, delete_remote, false),
        );
    }

    fn delete_branch(&mut self, name: String, delete_remote: bool, force: bool) {
        let Some(project) = self.chosen() else {
            return;
        };
        let mut params =
            json!({ "projectId": project, "name": name, "deleteRemote": delete_remote });
        if force {
            params["force"] = Value::Bool(true);
        }
        self.view.busy = true;
        self.view.error = None;
        self.view.notice = None;
        self.more_call("git.deleteBranch", params, move |runner, outcome| {
            runner.view.busy = false;
            match outcome.map(serde_json::from_value::<DeleteDto>) {
                Ok(Ok(dto)) if dto.ok => runner.view.notice = Some(first_line(&dto.message)),
                Ok(Ok(dto)) if !force && dto.reason.as_deref() == Some("unmerged") => {
                    let detail = format!(
                        "{name} has commits that are on no other branch. They are lost with it."
                    );
                    runner.ask(
                        danger(&format!("Delete {name} anyway?"), detail, "Delete anyway"),
                        move |runner| runner.delete_branch(name, delete_remote, true),
                    );
                }
                Ok(Ok(dto)) => runner.view.error = Some(dto.message),
                Ok(Err(_)) => runner.view.error = Some(UNREADABLE.to_owned()),
                Err(RpcError::Closed) => {}
                Err(error) => runner.view.error = Some(error.to_string()),
            }
            runner.after_git_change();
        });
    }

    fn rename_branch(&mut self, name: String, to: String, update_remote: bool) {
        let to = to.trim().to_owned();
        if to.is_empty() {
            self.view.error = Some("Give the branch a name.".to_owned());
            return;
        }
        self.on_project(
            "git.renameBranch",
            json!({ "name": name, "to": to, "updateRemote": update_remote }),
        );
    }

    fn ask_set_default(&mut self, name: String) {
        let detail = format!(
            "New pull requests aim at {name}, and the repository's default changes on its host too."
        );
        self.ask_then_git(
            danger(
                &format!("Make {name} the default branch?"),
                detail,
                "Make default",
            ),
            "git.setDefaultBranch",
            json!({ "name": name }),
        );
    }

    fn worktree(&self, id: &str) -> Option<GitWorktreeView> {
        self.view.git.worktrees.iter().find(|w| w.id == id).cloned()
    }

    /// Makes a worktree on the branch, which is made from `base` when there is no such branch.
    fn create_worktree(&mut self, branch: String, base: Option<String>) {
        let branch = branch.trim().to_owned();
        if branch.is_empty() {
            self.view.error = Some("Give the branch a name.".to_owned());
            return;
        }
        let exists = self
            .view
            .git
            .branches
            .iter()
            .any(|b| b.local && b.name == branch);
        let mut params = json!({
            "branch": branch,
            "mode": if exists { "existing" } else { "new" },
        });
        if let Some(base) = base.filter(|_| !exists) {
            params["base"] = Value::String(base);
        }
        self.on_project("git.worktreeCreate", params);
    }

    /// Reads what removing the worktree would lose, then asks with that in words.
    fn ask_remove_worktree(&mut self, id: String, delete_branch: bool) {
        let Some(project) = self.chosen() else {
            return;
        };
        let folder = self
            .worktree(&id)
            .map_or_else(|| "this worktree".to_owned(), |w| w.folder);
        self.view.error = None;
        self.more_call(
            "git.worktreeRemovePreflight",
            json!({ "projectId": project, "id": id }),
            move |runner, outcome| match outcome.map(serde_json::from_value::<RemovalDto>) {
                Ok(Ok(check)) => {
                    let force = check.changes > 0;
                    let detail = removal_detail(&check, delete_branch);
                    runner.ask_then_git(
                        danger(&format!("Remove {folder}?"), detail, "Remove"),
                        "git.worktreeRemove",
                        json!({ "id": id, "force": force, "deleteBranch": delete_branch }),
                    );
                }
                Ok(Err(_)) => runner.view.error = Some(UNREADABLE.to_owned()),
                Err(RpcError::Closed) => {}
                Err(error) => runner.view.error = Some(error.to_string()),
            },
        );
    }

    /// Checks that the merge can go ahead, then asks; or says what is in the way.
    fn ask_merge_worktree(&mut self, id: String) {
        let Some(project) = self.chosen() else {
            return;
        };
        let Some(worktree) = self.worktree(&id) else {
            return;
        };
        self.view.error = None;
        self.more_call(
            "git.worktreeMergePreflight",
            json!({ "projectId": project, "id": id }),
            move |runner, outcome| {
                let branch = worktree.title.clone();
                let base = worktree.base.clone().unwrap_or_default();
                match outcome.map(serde_json::from_value::<MergeCheckDto>) {
                    Ok(Ok(check)) if check.ok => runner.ask_then_git(
                        danger(
                            &format!("Merge {branch} into {base}?"),
                            format!(
                                "The merge happens in the main checkout, on {base}. If files clash, it is backed out and nothing changes."
                            ),
                            "Merge",
                        ),
                        "git.worktreeMerge",
                        json!({ "id": id }),
                    ),
                    Ok(Ok(check)) => {
                        let changes = count(check.changes, "change", "changes");
                        runner.view.error = Some(match check.blocker.as_deref() {
                            Some("worktree-dirty") => format!(
                                "Commit or stash the {changes} in {} first.",
                                worktree.folder
                            ),
                            Some("main-dirty") => {
                                format!("Commit or stash the {changes} in the main checkout first.")
                            }
                            Some("main-not-on-base") => format!(
                                "Switch the main checkout to {base} first. It is on {}.",
                                check.current.as_deref().unwrap_or("no branch")
                            ),
                            Some("nothing-to-merge") => {
                                format!("{branch} has nothing that {base} does not have already.")
                            }
                            _ => "This worktree cannot be merged yet.".to_owned(),
                        });
                    }
                    Ok(Err(_)) => runner.view.error = Some(UNREADABLE.to_owned()),
                    Err(RpcError::Closed) => {}
                    Err(error) => runner.view.error = Some(error.to_string()),
                }
            },
        );
    }
}

#[uniffi::export]
impl Engine {
    /// Narrows the branch list to the branches whose name has this in it.
    pub fn git_search_branches(&self, query: String) {
        self.run(move |r| r.search_branches(query));
    }

    /// Switches to a branch, asking first when changed files would come along.
    pub fn git_checkout(&self, name: String) {
        self.run(move |r| r.checkout(name));
    }

    /// Deletes a branch after asking, on the remote too when told. An unmerged one is asked about
    /// again before it goes by force.
    pub fn git_delete_branch(&self, name: String, delete_remote: bool) {
        self.run(move |r| r.ask_delete_branch(name, delete_remote));
    }

    pub fn git_rename_branch(&self, name: String, to: String, update_remote: bool) {
        self.run(move |r| r.rename_branch(name, to, update_remote));
    }

    pub fn git_set_default_branch(&self, name: String) {
        self.run(move |r| r.ask_set_default(name));
    }

    /// Makes a worktree on `branch`, a new branch from `base` when there is none by that name.
    pub fn git_create_worktree(&self, branch: String, base: Option<String>) {
        self.run(move |r| r.create_worktree(branch, base));
    }

    pub fn git_remove_worktree(&self, id: String, delete_branch: bool) {
        self.run(move |r| r.ask_remove_worktree(id, delete_branch));
    }

    /// Merges a worktree's branch into its base, once nothing is in the way and after asking.
    pub fn git_merge_worktree(&self, id: String) {
        self.run(move |r| r.ask_merge_worktree(id));
    }

    /// Brings the base's new commits into the worktree.
    pub fn git_update_worktree(&self, id: String) {
        self.run(move |r| r.on_project("git.worktreeMergeBaseIn", json!({ "id": id })));
    }

    /// Forgets the worktrees whose folders are gone.
    pub fn git_prune_worktrees(&self) {
        self.run(|r| r.on_project("git.worktreePrune", json!({})));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn branch(name: &str) -> BranchDto {
        BranchDto {
            name: name.to_owned(),
            current: false,
            local: true,
            remote: true,
            is_default: false,
            upstream: Some(format!("origin/{name}")),
            ahead: 0,
            behind: 0,
            gone: false,
            worktree: None,
        }
    }

    #[test]
    fn a_branch_level_with_its_upstream_is_up_to_date() {
        assert_eq!(branch_detail(&branch("main")), "origin/main · Up to date");
        let both = BranchDto {
            ahead: 1,
            behind: 2,
            ..branch("main")
        };
        assert_eq!(branch_detail(&both), "origin/main · 1 to push · 2 to pull");
        let untracked = BranchDto {
            upstream: None,
            ..branch("dev")
        };
        assert_eq!(branch_detail(&untracked), "Not tracking the remote");
    }

    #[test]
    fn a_detached_or_unreadable_worktree_still_reads_well() {
        let view = worktree_view(WorktreeDto {
            id: "w".into(),
            folder: "shop-x".into(),
            branch: None,
            base: None,
            missing: false,
            locked: true,
            changes: None,
            ahead: 0,
            behind: 0,
        });
        assert_eq!(view.title, "Detached");
        assert_eq!(view.detail, "Locked · Could not be read");
        assert!(!view.can_merge);

        let clean = worktree_view(WorktreeDto {
            id: "w".into(),
            folder: "shop-x".into(),
            branch: Some("x".into()),
            base: Some("main".into()),
            missing: false,
            locked: false,
            changes: Some(0),
            ahead: 0,
            behind: 0,
        });
        assert_eq!(clean.detail, "No changes");
    }

    #[test]
    fn removing_a_gone_folder_keeps_the_branch_and_says_so() {
        let check = RemovalDto {
            branch: Some("x".into()),
            base: Some("main".into()),
            missing: true,
            changes: 0,
            ahead: 1,
            merged: false,
        };
        assert_eq!(
            removal_detail(&check, false),
            "Its folder is already gone. 1 commit is not on main yet. They stay on the branch x."
        );
        let detached = RemovalDto {
            branch: None,
            changes: 1,
            missing: false,
            ..check
        };
        assert_eq!(
            removal_detail(&detached, true),
            "1 uncommitted change is thrown away."
        );
    }
}
