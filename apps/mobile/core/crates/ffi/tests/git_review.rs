//! Reviewing a diff on the phone: line numbers, hunks, picking lines, whitespace, stepping
//! through files, conflicts and pictures (E174).

mod common;

use common::{World, connected};
use runova_ffi::view::{DiffLineKind, GitFileAction, GitGroup};
use serde_json::{Value, json};

const ORIGINAL: &str = "1111111111111111111111111111111111111111";
const MODIFIED: &str = "2222222222222222222222222222222222222222";

fn state() -> Value {
    json!({
        "isRepo": true,
        "branch": "master",
        "detached": false,
        "upstream": "origin/master",
        "ahead": 0,
        "behind": 0,
        "hasRemote": true,
        "operation": "merge",
        "conflicts": [{"path": "src/c.ts", "status": "U", "conflict": "UU"}],
        "staged": [{"path": "src/app/a.ts", "status": "M", "additions": 1, "deletions": 1}],
        "unstaged": [
            {"path": "lib/b.ts", "origPath": "lib/old.ts", "status": "R"},
            {"path": "gone.ts", "status": "M", "additions": 2, "deletions": 2},
            {"path": "img/logo.png", "status": "M"},
        ],
        "untracked": [],
        "untrackedTruncated": false,
    })
}

/// Two hunks: one that changes lines in the middle, one that only takes a line away.
fn two_hunks() -> Value {
    json!({
        "path": "gone.ts",
        "binary": false,
        "tooLarge": false,
        "originalId": ORIGINAL,
        "modifiedId": MODIFIED,
        "lines": [
            {"kind": "hunk", "text": "@@ -10,3 +12,4 @@ fn top"},
            {"kind": "ctx", "text": "a", "oldLine": 10, "newLine": 12},
            {"kind": "del", "text": "b", "oldLine": 11},
            {"kind": "add", "text": "c", "newLine": 13},
            {"kind": "add", "text": "d", "newLine": 14},
            {"kind": "ctx", "text": "e", "oldLine": 12, "newLine": 15},
            {"kind": "hunk", "text": "@@ -40 +43,0 @@"},
            {"kind": "del", "text": "gone", "oldLine": 40},
        ],
    })
}

async fn in_project() -> World {
    let world = connected().await;
    world.computer.answer("git.state", state());
    world.computer.answer("git.diff", two_hunks());
    world.engine.select_project(Some("p1".into()));
    world
        .until(|v| v.selected_project.is_some(), "project")
        .await;
    world.engine.load_git();
    world.until(|v| v.git.state.is_some(), "the state").await;
    world
}

async fn open(world: &World, path: &str, group: GitGroup) {
    world.engine.open_git_diff(path.to_owned(), group);
    let wanted = path.to_owned();
    world
        .until(
            |v| {
                v.git
                    .diff
                    .as_ref()
                    .is_some_and(|d| d.path == wanted && !d.loading)
            },
            "the diff",
        )
        .await;
}

async fn sent(world: &World, method: &str, count: usize) -> Vec<Option<Value>> {
    world
        .until(
            |_| world.computer.params_of(method).len() >= count,
            "the call",
        )
        .await;
    world.computer.params_of(method)
}

#[tokio::test(flavor = "multi_thread")]
async fn a_diff_numbers_its_lines_and_names_its_hunks() {
    let world = in_project().await;
    open(&world, "gone.ts", GitGroup::Unstaged).await;

    let diff = world.latest().unwrap().git.diff.unwrap();
    assert_eq!(
        (diff.name.as_str(), diff.folder.as_deref()),
        ("gone.ts", None)
    );
    assert_eq!((diff.additions, diff.deletions), (2, 2));
    assert_eq!(
        diff.actions,
        vec![GitFileAction::Stage, GitFileAction::Discard]
    );
    assert!(diff.can_pick);
    assert_eq!(diff.position, "2 of 3");
    assert!(diff.has_previous && diff.has_next);

    let numbers: Vec<_> = diff
        .lines
        .iter()
        .map(|l| (l.old_line, l.new_line))
        .collect();
    assert_eq!(
        numbers,
        vec![
            (None, None),
            (Some(10), Some(12)),
            (Some(11), None),
            (None, Some(13)),
            (None, Some(14)),
            (Some(12), Some(15)),
            (None, None),
            (Some(40), None),
        ]
    );
    assert_eq!(diff.lines[3].hunk, Some(0));
    assert_eq!(diff.lines[7].hunk, Some(1));

    assert_eq!(diff.hunks.len(), 2);
    let first = &diff.hunks[0];
    assert_eq!(first.line, 0);
    assert_eq!(first.title, "Lines 12 to 15");
    assert_eq!(first.context.as_deref(), Some("fn top"));
    assert_eq!((first.additions, first.deletions), (2, 1));
    assert_eq!(diff.hunks[1].title, "Old line 40");
    assert_eq!(diff.hunks[1].context, None);

    assert_eq!(
        world.computer.params_of("git.diff"),
        vec![Some(
            json!({"projectId": "p1", "path": "gone.ts", "side": "unstaged"})
        )]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn picked_lines_are_staged_on_their_own() {
    let world = in_project().await;
    world.computer.answer(
        "git.applyLines",
        json!({"ok": true, "message": "Staged 2 lines."}),
    );
    open(&world, "gone.ts", GitGroup::Unstaged).await;

    world.engine.git_diff_toggle_line(2);
    world.engine.git_diff_toggle_line(3);
    // A line that did not change cannot be picked.
    world.engine.git_diff_toggle_line(1);
    let view = world
        .until(
            |v| {
                v.git
                    .diff
                    .as_ref()
                    .is_some_and(|d| d.selection_label.is_some())
            },
            "picked",
        )
        .await;
    let diff = view.git.diff.unwrap();
    let picked: Vec<_> = diff.lines.iter().map(|l| l.selected).collect();
    assert_eq!(
        picked,
        vec![false, false, true, true, false, false, false, false]
    );
    world
        .until(
            |v| {
                v.git.diff.as_ref().and_then(|d| d.selection_label.clone())
                    == Some("2 lines picked".to_owned())
            },
            "the label",
        )
        .await;

    world.engine.git_diff_act(GitFileAction::Stage, None);
    let params = sent(&world, "git.applyLines", 1).await;
    assert_eq!(
        params,
        vec![Some(json!({
            "projectId": "p1",
            "path": "gone.ts",
            "side": "unstaged",
            "action": "stage",
            "ranges": {"original": [[11, 11]], "modified": [[13, 13]]},
            "originalId": ORIGINAL,
            "modifiedId": MODIFIED,
        }))]
    );

    // The file is read again, and what was picked is gone with what it picked.
    sent(&world, "git.diff", 2).await;
    world
        .until(
            |v| {
                v.git
                    .diff
                    .as_ref()
                    .is_some_and(|d| d.selection_label.is_none() && !d.loading)
            },
            "cleared",
        )
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_hunk_is_picked_and_acted_on_as_a_whole() {
    let world = in_project().await;
    world.computer.answer(
        "git.applyLines",
        json!({"ok": true, "message": "Staged 3 lines."}),
    );
    open(&world, "gone.ts", GitGroup::Unstaged).await;

    world.engine.git_diff_toggle_hunk(0);
    let view = world
        .until(
            |v| v.git.diff.as_ref().is_some_and(|d| d.hunks[0].selected),
            "the hunk",
        )
        .await;
    assert_eq!(
        view.git.diff.unwrap().selection_label.as_deref(),
        Some("3 lines picked")
    );
    world.engine.git_diff_toggle_hunk(0);
    world
        .until(
            |v| {
                v.git
                    .diff
                    .as_ref()
                    .is_some_and(|d| !d.hunks[0].selected && d.selection_label.is_none())
            },
            "let go",
        )
        .await;

    world.engine.git_diff_act(GitFileAction::Stage, Some(0));
    let params = sent(&world, "git.applyLines", 1).await;
    assert_eq!(
        params[0].as_ref().unwrap()["ranges"],
        json!({"original": [[11, 11]], "modified": [[13, 14]]})
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn discarding_lines_asks_first_and_can_be_undone() {
    let world = in_project().await;
    world.computer.answer(
        "git.discardLines",
        json!({"ok": true, "message": "Discarded 1 line.", "undoToken": "tok-3"}),
    );
    open(&world, "gone.ts", GitGroup::Unstaged).await;

    world.engine.git_diff_act(GitFileAction::Discard, Some(1));
    let view = world.until(|v| v.confirm.is_some(), "the question").await;
    let confirm = view.confirm.unwrap();
    assert_eq!(confirm.title, "Discard 1 line?");
    assert!(confirm.detail.contains("undo"));
    assert!(world.computer.params_of("git.discardLines").is_empty());

    world.engine.confirm();
    let params = sent(&world, "git.discardLines", 1).await;
    assert_eq!(
        params,
        vec![Some(json!({
            "projectId": "p1",
            "path": "gone.ts",
            "side": "unstaged",
            "ranges": {"original": [[40, 40]], "modified": []},
            "originalId": ORIGINAL,
            "modifiedId": MODIFIED,
        }))]
    );
    let view = world.until(|v| v.git.undo.is_some(), "the undo").await;
    assert_eq!(view.git.undo.unwrap().token, "tok-3");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_staged_diff_can_only_be_unstaged() {
    let world = in_project().await;
    open(&world, "src/app/a.ts", GitGroup::Staged).await;

    let diff = world.latest().unwrap().git.diff.unwrap();
    assert_eq!(diff.actions, vec![GitFileAction::Unstage]);
    assert_eq!(diff.folder.as_deref(), Some("src/app"));

    world.engine.git_diff_act(GitFileAction::Stage, Some(0));
    world.engine.git_diff_act(GitFileAction::Discard, Some(0));
    world.engine.git_diff_toggle_line(2);
    world
        .until(
            |v| {
                v.git
                    .diff
                    .as_ref()
                    .is_some_and(|d| d.selection_label.is_some())
            },
            "picked",
        )
        .await;
    assert!(world.computer.params_of("git.applyLines").is_empty());
    assert!(world.latest().unwrap().confirm.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn whitespace_can_be_hidden_and_then_no_line_is_picked() {
    let world = in_project().await;
    open(&world, "gone.ts", GitGroup::Unstaged).await;
    world.engine.git_diff_toggle_line(2);

    world.engine.git_diff_toggle_whitespace();
    let params = sent(&world, "git.diff", 2).await;
    assert_eq!(
        params[1],
        Some(json!({
            "projectId": "p1",
            "path": "gone.ts",
            "side": "unstaged",
            "whitespace": "hide",
        }))
    );
    let view = world
        .until(
            |v| {
                v.git
                    .diff
                    .as_ref()
                    .is_some_and(|d| d.hide_whitespace && !d.loading)
            },
            "hidden",
        )
        .await;
    let diff = view.git.diff.unwrap();
    assert!(!diff.can_pick);
    assert!(diff.selection_label.is_none());
    assert!(diff.note.unwrap().contains("whitespace"));

    world.engine.git_diff_toggle_line(3);
    world.engine.git_diff_act(GitFileAction::Stage, Some(0));
    world.engine.git_diff_toggle_wrap();
    world
        .until(|v| v.git.diff.as_ref().is_some_and(|d| d.wrap), "wrapped")
        .await;
    assert!(world.computer.params_of("git.applyLines").is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn stepping_moves_through_the_group_and_keeps_the_settings() {
    let world = in_project().await;
    open(&world, "lib/b.ts", GitGroup::Unstaged).await;
    let diff = world.latest().unwrap().git.diff.unwrap();
    assert_eq!(diff.position, "1 of 3");
    assert!(!diff.has_previous);
    assert_eq!(
        world.computer.params_of("git.diff")[0],
        Some(json!({
            "projectId": "p1",
            "path": "lib/b.ts",
            "side": "unstaged",
            "origPath": "lib/old.ts",
        }))
    );

    world.engine.git_diff_toggle_wrap();
    world.engine.git_diff_step(false);
    world.engine.git_diff_step(true);
    let view = world
        .until(
            |v| {
                v.git
                    .diff
                    .as_ref()
                    .is_some_and(|d| d.path == "gone.ts" && !d.loading)
            },
            "the next file",
        )
        .await;
    let diff = view.git.diff.unwrap();
    assert_eq!(diff.position, "2 of 3");
    assert!(diff.wrap);
    assert_eq!(world.computer.params_of("git.diff").len(), 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_conflict_opens_as_the_file_with_its_markers() {
    let world = in_project().await;
    world.computer.answer(
        "git.diff",
        json!({
            "path": "src/c.ts",
            "binary": false,
            "tooLarge": false,
            "lines": [
                {"kind": "marker", "text": "<<<<<<< HEAD", "newLine": 1},
                {"kind": "ctx", "text": "mine", "newLine": 2},
                {"kind": "marker", "text": "=======", "newLine": 3},
                {"kind": "ctx", "text": "theirs", "newLine": 4},
                {"kind": "marker", "text": ">>>>>>> dev", "newLine": 5},
            ],
        }),
    );
    open(&world, "src/c.ts", GitGroup::Conflict).await;

    let diff = world.latest().unwrap().git.diff.unwrap();
    assert_eq!(diff.lines[0].kind, DiffLineKind::Marker);
    assert_eq!(diff.lines[1].new_line, Some(2));
    assert!(diff.actions.is_empty());
    assert!(!diff.can_pick);
    assert_eq!(diff.note.as_deref(), Some("1 conflict in this file"));
    assert_eq!(
        world.computer.params_of("git.diff")[0],
        Some(json!({"projectId": "p1", "path": "src/c.ts", "side": "conflict"}))
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_picture_shows_what_it_was_and_what_it_is() {
    let world = in_project().await;
    world.computer.answer(
        "git.imageDiff",
        json!({
            "path": "img/logo.png",
            "original": {"dataUrl": "data:image/png;base64,AAEC", "bytes": 3},
            "modified": {"dataUrl": "data:image/png;base64,AAECAw==", "bytes": 2048},
            "tooLarge": false,
        }),
    );
    open(&world, "img/logo.png", GitGroup::Unstaged).await;

    let diff = world.latest().unwrap().git.diff.unwrap();
    let image = diff.image.expect("a picture");
    let before = image.before.unwrap();
    assert_eq!(before.bytes, vec![0, 1, 2]);
    assert_eq!(before.label, "3 bytes");
    assert_eq!(image.after.unwrap().label, "2 KB");
    assert!(!image.too_large);
    assert!(!diff.can_pick);
    assert!(world.computer.params_of("git.diff").is_empty());
    assert_eq!(
        world.computer.params_of("git.imageDiff"),
        vec![Some(
            json!({"projectId": "p1", "path": "img/logo.png", "side": "unstaged"})
        )]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_line_action_that_fails_says_why() {
    let world = in_project().await;
    world.computer.answer(
        "git.applyLines",
        json!({"ok": false, "message": "gone.ts changed after the diff was shown. Try again."}),
    );
    open(&world, "gone.ts", GitGroup::Unstaged).await;

    world.engine.git_diff_act(GitFileAction::Stage, Some(1));
    let view = world.until(|v| v.error.is_some(), "the error").await;
    assert!(view.error.unwrap().contains("changed after"));
    sent(&world, "git.diff", 2).await;
}
