//! Reviewing one file's diff: line numbers, hunks, picking lines to stage, unstage or discard,
//! hiding whitespace, stepping through the files of a group, conflicts and pictures (E174).
//!
//! The computer works out the diff and does every line action; the phone only picks lines and
//! hands back the versions it read them from, so an action never lands on a file that moved.

use crate::engine::{Engine, Runner};
use crate::git::{danger, first_line, split_path};
use crate::view::{
    AppView, DiffHunkView, DiffLineKind, DiffLineView, GitDiffView, GitFileAction, GitGroup,
    GitImageDiffView, GitImageSideView, GitUndoView,
};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use runova_rpc::RpcError;
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiffLineDto {
    kind: String,
    text: String,
    old_line: Option<u32>,
    new_line: Option<u32>,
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
    original_id: Option<String>,
    modified_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImageSideDto {
    data_url: String,
    bytes: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImageDto {
    original: Option<ImageSideDto>,
    modified: Option<ImageSideDto>,
    #[serde(default)]
    too_large: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LinesDto {
    ok: bool,
    #[serde(default)]
    message: String,
    undo_token: Option<String>,
}

/// Pictures the computer can show both sides of. Others open as text or say they are binary.
const PICTURES: [&str; 8] = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif"];

fn is_picture(path: &str) -> bool {
    path.rsplit_once('.')
        .is_some_and(|(_, ext)| PICTURES.contains(&ext.to_ascii_lowercase().as_str()))
}

fn side_of(group: GitGroup) -> &'static str {
    match group {
        GitGroup::Staged => "staged",
        GitGroup::Unstaged => "unstaged",
        GitGroup::Untracked => "untracked",
        GitGroup::Conflict => "conflict",
    }
}

/// What lines of a file in `group` can have done to them, in the order they are offered.
fn actions_of(group: GitGroup) -> Vec<GitFileAction> {
    match group {
        GitGroup::Staged => vec![GitFileAction::Unstage],
        GitGroup::Unstaged | GitGroup::Untracked => {
            vec![GitFileAction::Stage, GitFileAction::Discard]
        }
        GitGroup::Conflict => Vec::new(),
    }
}

fn line_of(dto: DiffLineDto) -> DiffLineView {
    DiffLineView {
        kind: match dto.kind.as_str() {
            "hunk" => DiffLineKind::Hunk,
            "add" => DiffLineKind::Added,
            "del" => DiffLineKind::Removed,
            "marker" => DiffLineKind::Marker,
            _ => DiffLineKind::Context,
        },
        text: dto.text,
        old_line: dto.old_line,
        new_line: dto.new_line,
        hunk: None,
        selected: false,
    }
}

fn changed(line: &DiffLineView) -> bool {
    matches!(line.kind, DiffLineKind::Added | DiffLineKind::Removed)
}

fn lines_label(count: usize) -> String {
    if count == 1 {
        "1 line".to_owned()
    } else {
        format!("{count} lines")
    }
}

/// "3 bytes", "12 KB" or "1.4 MB".
fn size_label(bytes: u64) -> String {
    const KB: u64 = 1024;
    match bytes {
        1 => "1 byte".to_owned(),
        b if b < KB => format!("{b} bytes"),
        b if b < KB * KB => format!("{} KB", (b + KB / 2) / KB),
        b => format!("{:.1} MB", b as f64 / (KB * KB) as f64),
    }
}

/// "Line 12", "Lines 12 to 15", or the same for the old version when the hunk only removes.
fn range_title(numbers: &[u32], prefix: &str) -> Option<String> {
    let (first, last) = (numbers.iter().min()?, numbers.iter().max()?);
    Some(if first == last {
        format!("{prefix}ine {first}")
    } else {
        format!("{prefix}ines {first} to {last}")
    })
}

/// What git says a hunk is in: the text after its header's closing `@@`.
fn hunk_context(header: &str) -> Option<String> {
    let rest = header.strip_prefix("@@")?;
    let (_, after) = rest.split_once("@@")?;
    let context = after.trim();
    (!context.is_empty()).then(|| context.to_owned())
}

/// Consecutive line numbers as 1-based `[from, to]` ranges.
fn ranges_of(mut numbers: Vec<u32>) -> Vec<[u32; 2]> {
    numbers.sort_unstable();
    numbers.dedup();
    let mut ranges: Vec<[u32; 2]> = Vec::new();
    for number in numbers {
        match ranges.last_mut() {
            Some(last) if last[1] + 1 == number => last[1] = number,
            _ => ranges.push([number, number]),
        }
    }
    ranges
}

fn image_side(dto: Option<ImageSideDto>) -> Option<GitImageSideView> {
    let dto = dto?;
    let (_, data) = dto.data_url.split_once(',')?;
    let bytes = STANDARD.decode(data).ok()?;
    Some(GitImageSideView {
        bytes,
        label: size_label(dto.bytes),
    })
}

/// Works out everything the screen shows from the lines and the group: hunks and their bands,
/// counts, what can be picked and done, and the file's place in its group.
fn shape(view: &mut AppView) {
    let files: Vec<String> = match view.git.diff.as_ref() {
        Some(diff) if diff.commit.is_some() => view
            .git
            .commit
            .as_ref()
            .map(|c| c.files.iter().map(|f| f.path.clone()).collect())
            .unwrap_or_default(),
        Some(diff) => view
            .git
            .state
            .as_ref()
            .map(|s| {
                s.files
                    .iter()
                    .filter(|f| f.group == diff.group)
                    .map(|f| f.path.clone())
                    .collect()
            })
            .unwrap_or_default(),
        None => return,
    };
    let Some(diff) = view.git.diff.as_mut() else {
        return;
    };

    let mut index: Option<u32> = None;
    for line in &mut diff.lines {
        if line.kind == DiffLineKind::Hunk {
            index = Some(index.map_or(0, |i| i + 1));
        }
        line.hunk = index;
    }

    diff.additions = diff
        .lines
        .iter()
        .filter(|l| l.kind == DiffLineKind::Added)
        .count() as u32;
    diff.deletions = diff
        .lines
        .iter()
        .filter(|l| l.kind == DiffLineKind::Removed)
        .count() as u32;
    // A file of a commit is history: it is read, never changed.
    let history = diff.commit.is_some();
    diff.actions = if history {
        Vec::new()
    } else {
        actions_of(diff.group)
    };
    diff.can_pick = !history
        && diff.group != GitGroup::Conflict
        && !diff.binary
        && !diff.too_large
        && diff.image.is_none()
        && !diff.hide_whitespace
        && diff.original_id.is_some()
        && diff.modified_id.is_some()
        && diff.lines.iter().any(changed);
    if !diff.can_pick {
        for line in &mut diff.lines {
            line.selected = false;
        }
    }

    diff.hunks = diff
        .lines
        .iter()
        .enumerate()
        .filter(|(_, line)| line.kind == DiffLineKind::Hunk)
        .map(|(at, header)| {
            let hunk = header.hunk;
            let body: Vec<&DiffLineView> = diff
                .lines
                .iter()
                .filter(|l| l.hunk == hunk && l.kind != DiffLineKind::Hunk)
                .collect();
            let new: Vec<u32> = body.iter().filter_map(|l| l.new_line).collect();
            let old: Vec<u32> = body.iter().filter_map(|l| l.old_line).collect();
            let edits: Vec<&&DiffLineView> = body.iter().filter(|l| changed(l)).collect();
            DiffHunkView {
                index: hunk.unwrap_or_default(),
                line: at as u32,
                title: range_title(&new, "L")
                    .or_else(|| range_title(&old, "Old l"))
                    .unwrap_or_else(|| "Changes".to_owned()),
                context: hunk_context(&header.text),
                additions: body
                    .iter()
                    .filter(|l| l.kind == DiffLineKind::Added)
                    .count() as u32,
                deletions: body
                    .iter()
                    .filter(|l| l.kind == DiffLineKind::Removed)
                    .count() as u32,
                selected: !edits.is_empty() && edits.iter().all(|l| l.selected),
            }
        })
        .collect();

    let picked = diff.lines.iter().filter(|l| l.selected).count();
    diff.selection_label = (picked > 0).then(|| format!("{} picked", lines_label(picked)));

    let conflicts = diff
        .lines
        .iter()
        .filter(|l| l.kind == DiffLineKind::Marker && l.text.starts_with("<<<<<<<"))
        .count();
    diff.note = if diff.group == GitGroup::Conflict {
        Some(match conflicts {
            1 => "1 conflict in this file".to_owned(),
            n => format!("{n} conflicts in this file"),
        })
    } else if diff.hide_whitespace {
        Some("Changes to whitespace are hidden, so lines can't be picked.".to_owned())
    } else {
        None
    };

    let at = files.iter().position(|path| *path == diff.path);
    diff.position = at
        .map(|at| format!("{} of {}", at + 1, files.len()))
        .unwrap_or_default();
    diff.has_previous = at.is_some_and(|at| at > 0);
    diff.has_next = at.is_some_and(|at| at + 1 < files.len());
}

impl Runner {
    /// Opens a file's diff, keeping how the last one was shown (wrapped, whitespace hidden).
    pub(crate) fn open_diff(&mut self, path: String, group: GitGroup) {
        let (wrap, hide_whitespace) = self
            .view
            .git
            .diff
            .as_ref()
            .map_or((false, false), |d| (d.wrap, d.hide_whitespace));
        self.load_diff(path, group, wrap, hide_whitespace, None);
    }

    /// Opens one file of the commit on show, read only, keeping how the last diff was shown.
    pub(crate) fn open_commit_diff(&mut self, path: String) {
        let Some(hash) = self.view.git.commit.as_ref().map(|c| c.hash.clone()) else {
            return;
        };
        let wrap = self.view.git.diff.as_ref().is_some_and(|d| d.wrap);
        // The group means nothing for history; the screen goes by `commit`.
        self.load_diff(path, GitGroup::Staged, wrap, false, Some(hash));
    }

    /// Reads the open diff again, after a change to the project, with nothing picked.
    pub(crate) fn reload_diff(&mut self) {
        // History doesn't change when the project does.
        if let Some(diff) = self.view.git.diff.clone().filter(|d| d.commit.is_none()) {
            self.load_diff(diff.path, diff.group, diff.wrap, diff.hide_whitespace, None);
        }
    }

    fn load_diff(
        &mut self,
        path: String,
        group: GitGroup,
        wrap: bool,
        hide_whitespace: bool,
        commit: Option<String>,
    ) {
        let Some(project) = self.view.selected_project.clone() else {
            return;
        };
        let orig_path = match &commit {
            Some(_) => self
                .view
                .git
                .commit
                .as_ref()
                .and_then(|c| c.files.iter().find(|f| f.path == path))
                .and_then(|f| f.orig_path.clone()),
            None => self
                .view
                .git
                .state
                .as_ref()
                .and_then(|s| s.files.iter().find(|f| f.path == path && f.group == group))
                .and_then(|f| f.orig_path.clone()),
        };
        let (name, folder) = split_path(&path);
        self.view.git.diff = Some(GitDiffView {
            path: path.clone(),
            group,
            loading: true,
            binary: false,
            too_large: false,
            lines: Vec::new(),
            name,
            folder,
            orig_path: orig_path.clone(),
            additions: 0,
            deletions: 0,
            hunks: Vec::new(),
            actions: actions_of(group),
            can_pick: false,
            selection_label: None,
            hide_whitespace,
            wrap,
            position: String::new(),
            has_previous: false,
            has_next: false,
            image: None,
            note: None,
            original_id: None,
            modified_id: None,
            commit: commit.clone(),
        });
        shape(&mut self.view);

        let mut params = match &commit {
            Some(hash) => json!({ "projectId": project, "hash": hash, "path": path }),
            None => json!({ "projectId": project, "path": path, "side": side_of(group) }),
        };
        if let Some(orig_path) = orig_path {
            params["origPath"] = Value::String(orig_path);
        }
        let asked_for = (path.clone(), group);
        let still_open = move |view: &AppView| {
            view.git
                .diff
                .as_ref()
                .is_some_and(|d| (d.path.clone(), d.group) == asked_for)
        };
        let failed = {
            let still_open = still_open.clone();
            move |view: &mut AppView| {
                if still_open(view)
                    && let Some(diff) = view.git.diff.as_mut()
                {
                    diff.loading = false;
                }
            }
        };

        if is_picture(&path) && group != GitGroup::Conflict {
            self.call(
                if commit.is_some() {
                    "git.commitImageDiff"
                } else {
                    "git.imageDiff"
                },
                Some(params),
                move |view: &mut AppView, dto: ImageDto| {
                    if !still_open(view) {
                        return;
                    }
                    if let Some(diff) = view.git.diff.as_mut() {
                        diff.loading = false;
                        diff.image = Some(GitImageDiffView {
                            before: image_side(dto.original),
                            after: image_side(dto.modified),
                            too_large: dto.too_large,
                        });
                    }
                    shape(view);
                },
                failed,
            );
            return;
        }

        if hide_whitespace && commit.is_none() {
            params["whitespace"] = Value::String("hide".to_owned());
        }
        self.call(
            if commit.is_some() {
                "git.commitDiff"
            } else {
                "git.diff"
            },
            Some(params),
            move |view: &mut AppView, dto: DiffDto| {
                if !still_open(view) {
                    return;
                }
                if let Some(diff) = view.git.diff.as_mut() {
                    diff.loading = false;
                    diff.binary = dto.binary;
                    diff.too_large = dto.too_large;
                    diff.lines = dto.lines.into_iter().map(line_of).collect();
                    diff.original_id = dto.original_id;
                    diff.modified_id = dto.modified_id;
                }
                shape(view);
            },
            failed,
        );
    }

    fn act_on_lines(&mut self, action: GitFileAction, hunk: Option<u32>) {
        let Some(diff) = self.view.git.diff.as_ref() else {
            return;
        };
        if !diff.can_pick || !diff.actions.contains(&action) {
            return;
        }
        let picked: Vec<&DiffLineView> = diff
            .lines
            .iter()
            .filter(|l| changed(l))
            .filter(|l| match hunk {
                Some(hunk) => l.hunk == Some(hunk),
                None => l.selected,
            })
            .collect();
        if picked.is_empty() {
            return;
        }
        let original = ranges_of(
            picked
                .iter()
                .filter(|l| l.kind == DiffLineKind::Removed)
                .filter_map(|l| l.old_line)
                .collect(),
        );
        let modified = ranges_of(
            picked
                .iter()
                .filter(|l| l.kind == DiffLineKind::Added)
                .filter_map(|l| l.new_line)
                .collect(),
        );
        let (Some(original_id), Some(modified_id)) = (&diff.original_id, &diff.modified_id) else {
            return;
        };
        let mut params = json!({
            "path": diff.path,
            "side": side_of(diff.group),
            "ranges": { "original": original, "modified": modified },
            "originalId": original_id,
            "modifiedId": modified_id,
        });
        if let Some(orig_path) = &diff.orig_path {
            params["origPath"] = Value::String(orig_path.clone());
        }
        let count = picked.len();
        match action {
            GitFileAction::Stage | GitFileAction::Unstage => {
                let word = if action == GitFileAction::Stage {
                    "stage"
                } else {
                    "unstage"
                };
                params["action"] = Value::String(word.to_owned());
                self.line_change("git.applyLines", params);
            }
            GitFileAction::Discard => {
                let title = format!("Discard {}?", lines_label(count));
                let detail = if count == 1 {
                    "This line goes back to how it was. You can undo this for a few minutes."
                        .to_owned()
                } else {
                    format!(
                        "These {count} lines go back to how they were. You can undo this for a \
                         few minutes."
                    )
                };
                self.ask(danger(&title, detail, "Discard"), move |runner| {
                    runner.line_change("git.discardLines", params);
                });
            }
        }
    }

    fn line_change(&mut self, method: &'static str, mut params: Value) {
        let Some(project) = self.view.selected_project.clone() else {
            return;
        };
        params["projectId"] = Value::String(project);
        self.view.busy = true;
        self.view.error = None;
        self.view.notice = None;
        if method == "git.discardLines" {
            self.view.git.undo = None;
        }
        self.more_call(method, params, |runner, outcome| {
            runner.view.busy = false;
            match outcome.map(serde_json::from_value::<LinesDto>) {
                Ok(Ok(dto)) if dto.ok => match dto.undo_token {
                    Some(token) => {
                        runner.view.git.undo = Some(GitUndoView {
                            label: first_line(&dto.message),
                            token,
                        });
                    }
                    None => runner.view.notice = Some(first_line(&dto.message)),
                },
                Ok(Ok(dto)) => runner.view.error = Some(dto.message),
                Ok(Err(_)) => runner.view.error = Some(crate::engine::UNREADABLE.to_owned()),
                Err(RpcError::Closed) => {}
                Err(error) => runner.view.error = Some(error.to_string()),
            }
            runner.after_git_change();
        });
    }

    fn step_diff(&mut self, forward: bool) {
        let Some(diff) = self.view.git.diff.as_ref() else {
            return;
        };
        if diff.commit.is_some() {
            let files: Vec<String> = self
                .view
                .git
                .commit
                .as_ref()
                .map(|c| c.files.iter().map(|f| f.path.clone()).collect())
                .unwrap_or_default();
            let at = files.iter().position(|path| *path == diff.path);
            let next = at.and_then(|at| {
                if forward {
                    at.checked_add(1).filter(|next| *next < files.len())
                } else {
                    at.checked_sub(1)
                }
            });
            if let Some(next) = next {
                self.open_commit_diff(files[next].clone());
            }
            return;
        }
        let group = diff.group;
        let files: Vec<String> = self
            .view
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
            .unwrap_or_default();
        let Some(at) = files.iter().position(|path| *path == diff.path) else {
            return;
        };
        let next = if forward {
            at.checked_add(1).filter(|next| *next < files.len())
        } else {
            at.checked_sub(1)
        };
        if let Some(next) = next {
            self.open_diff(files[next].clone(), group);
        }
    }
}

#[uniffi::export]
impl Engine {
    /// Picks or lets go of one changed line.
    pub fn git_diff_toggle_line(&self, index: u32) {
        self.run(move |r| {
            if let Some(diff) = r.view.git.diff.as_mut()
                && diff.can_pick
                && let Some(line) = diff.lines.get_mut(index as usize)
                && changed(line)
            {
                line.selected = !line.selected;
            }
            shape(&mut r.view);
        });
    }

    /// Picks every changed line of a hunk, or lets them all go when they already are.
    pub fn git_diff_toggle_hunk(&self, hunk: u32) {
        self.run(move |r| {
            if let Some(diff) = r.view.git.diff.as_mut()
                && diff.can_pick
            {
                let all = diff
                    .lines
                    .iter()
                    .filter(|l| l.hunk == Some(hunk) && changed(l))
                    .all(|l| l.selected);
                for line in diff.lines.iter_mut() {
                    if line.hunk == Some(hunk) && changed(line) {
                        line.selected = !all;
                    }
                }
            }
            shape(&mut r.view);
        });
    }

    pub fn git_diff_clear_selection(&self) {
        self.run(|r| {
            if let Some(diff) = r.view.git.diff.as_mut() {
                for line in diff.lines.iter_mut() {
                    line.selected = false;
                }
            }
            shape(&mut r.view);
        });
    }

    /// Stages, unstages or discards a hunk, or with no hunk the lines picked. A discard asks first.
    pub fn git_diff_act(&self, action: GitFileAction, hunk: Option<u32>) {
        self.run(move |r| r.act_on_lines(action, hunk));
    }

    /// Opens the next or the previous file of the same group.
    pub fn git_diff_step(&self, forward: bool) {
        self.run(move |r| r.step_diff(forward));
    }

    /// Hides changes that are only whitespace, or shows them again.
    pub fn git_diff_toggle_whitespace(&self) {
        self.run(|r| {
            if let Some(diff) = r.view.git.diff.clone().filter(|d| d.commit.is_none()) {
                r.load_diff(
                    diff.path,
                    diff.group,
                    diff.wrap,
                    !diff.hide_whitespace,
                    None,
                );
            }
        });
    }

    /// Wraps long lines, or lets them run on to scroll sideways.
    pub fn git_diff_toggle_wrap(&self) {
        self.run(|r| {
            if let Some(diff) = r.view.git.diff.as_mut() {
                diff.wrap = !diff.wrap;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn line_numbers_become_ranges() {
        assert_eq!(
            ranges_of(vec![14, 12, 13, 20, 22, 21, 30]),
            vec![[12, 14], [20, 22], [30, 30]]
        );
        assert_eq!(ranges_of(vec![5, 5]), vec![[5, 5]]);
        assert!(ranges_of(Vec::new()).is_empty());
    }

    #[test]
    fn sizes_read_as_people_say_them() {
        assert_eq!(size_label(1), "1 byte");
        assert_eq!(size_label(900), "900 bytes");
        assert_eq!(size_label(2048), "2 KB");
        assert_eq!(size_label(1536 * 1024), "1.5 MB");
    }

    #[test]
    fn a_hunk_header_gives_what_it_is_in() {
        assert_eq!(
            hunk_context("@@ -1,2 +1,3 @@ fn top()").as_deref(),
            Some("fn top()")
        );
        assert_eq!(hunk_context("@@ -1 +1 @@"), None);
        assert_eq!(hunk_context("not a header"), None);
    }

    #[test]
    fn pictures_are_known_by_their_ending() {
        assert!(is_picture("img/Logo.PNG"));
        assert!(is_picture("a.webp"));
        assert!(!is_picture("icon.svg"));
        assert!(!is_picture("README"));
    }
}
