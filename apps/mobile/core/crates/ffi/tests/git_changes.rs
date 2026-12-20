//! The Git tab's header, its tabs and the changes list (E173).

mod common;

use common::{World, connected};
use runova_ffi::view::{GitFileAction, GitGroup, GitTab, GitTone, Section};
use serde_json::{Value, json};

const OK: fn() -> Value = || json!({"ok": true, "message": "Done."});

fn state(ahead: u32, behind: u32, upstream: Option<&str>) -> Value {
    json!({
        "isRepo": true,
        "branch": "master",
        "detached": false,
        "upstream": upstream,
        "ahead": ahead,
        "behind": behind,
        "hasRemote": true,
        "operation": null,
        "conflicts": [{"path": "src/c.ts", "status": "U", "conflict": "UU"}],
        "staged": [
            {"path": "src/app/a.ts", "status": "M", "additions": 3, "deletions": 1},
            {"path": "README.md", "status": "A", "additions": 9, "deletions": 0},
        ],
        "unstaged": [
            {"path": "lib/b.ts", "origPath": "lib/old.ts", "status": "R"},
            {"path": "gone.ts", "status": "D", "additions": 0, "deletions": 4},
        ],
        "untracked": [{"path": "notes/n.md", "status": "?"}],
        "untrackedTruncated": false,
    })
}

async fn with(state: Value) -> World {
    let world = connected().await;
    world.computer.answer("git.state", state);
    world.engine.select_project(Some("p1".into()));
    world
        .until(|v| v.selected_project.is_some(), "project")
        .await;
    world.engine.load_git();
    world.until(|v| v.git.state.is_some(), "the state").await;
    world
}

async fn in_project() -> World {
    with(state(1, 2, Some("origin/master"))).await
}

#[tokio::test(flavor = "multi_thread")]
async fn each_file_has_its_name_folder_letter_and_tone() {
    let world = in_project().await;

    let state = world.latest().unwrap().git.state.unwrap();
    let file = |path: &str| state.files.iter().find(|f| f.path == path).unwrap().clone();

    let a = file("src/app/a.ts");
    assert_eq!(
        (a.name.as_str(), a.folder.as_deref()),
        ("a.ts", Some("src/app"))
    );
    assert_eq!(
        (a.letter.as_str(), a.status_label.as_str()),
        ("M", "Modified")
    );
    assert_eq!(a.tone, GitTone::Warning);

    let readme = file("README.md");
    assert_eq!(readme.folder, None);
    assert_eq!(
        (readme.letter.as_str(), readme.tone),
        ("A", GitTone::Success)
    );

    let renamed = file("lib/b.ts");
    assert_eq!(
        (renamed.letter.as_str(), renamed.tone),
        ("R", GitTone::Primary)
    );
    assert_eq!(renamed.status_label, "Renamed from lib/old.ts");

    assert_eq!(file("gone.ts").tone, GitTone::Danger);
    assert_eq!(file("src/c.ts").letter, "!");
    assert_eq!(file("src/c.ts").status_label, "Conflict");
    let untracked = file("notes/n.md");
    assert_eq!(
        (untracked.letter.as_str(), untracked.status_label.as_str()),
        ("U", "Untracked")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn groups_come_in_order_with_their_counts_and_actions() {
    let world = in_project().await;

    let groups = world.latest().unwrap().git.state.unwrap().groups;
    let summary: Vec<(GitGroup, String, u32, Option<String>, bool)> = groups
        .into_iter()
        .map(|g| (g.group, g.title, g.count, g.action_label, g.can_discard))
        .collect();

    assert_eq!(
        summary,
        [
            (GitGroup::Conflict, "Conflicts".into(), 1, None, false),
            (
                GitGroup::Staged,
                "Staged".into(),
                2,
                Some("Unstage all".into()),
                false
            ),
            (
                GitGroup::Unstaged,
                "Changes".into(),
                2,
                Some("Stage all".into()),
                true
            ),
            (
                GitGroup::Untracked,
                "Untracked".into(),
                1,
                Some("Stage all".into()),
                true
            ),
        ]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn the_header_offers_the_sync_that_fits() {
    let both = in_project().await.latest().unwrap().git.state.unwrap();
    assert_eq!(both.sync_label, "Sync");
    assert_eq!(both.sync_detail, "1 to push, 2 to pull");
    assert!(both.can_sync);
    assert_eq!(both.commit_label, "Commit 2 files");

    let ahead = with(state(3, 0, Some("origin/master")))
        .await
        .latest()
        .unwrap()
        .git
        .state
        .unwrap();
    assert_eq!(
        (ahead.sync_label.as_str(), ahead.sync_detail.as_str()),
        ("Push 3", "origin/master")
    );

    let behind = with(state(0, 1, Some("origin/master")))
        .await
        .latest()
        .unwrap();
    let behind = behind.git.state.unwrap();
    assert_eq!(behind.sync_label, "Pull 1");

    let current = with(state(0, 0, Some("origin/master")))
        .await
        .latest()
        .unwrap();
    let current = current.git.state.unwrap();
    assert_eq!(
        (current.sync_label.as_str(), current.sync_detail.as_str()),
        ("Sync", "Up to date")
    );

    let unpublished = with(state(0, 0, None))
        .await
        .latest()
        .unwrap()
        .git
        .state
        .unwrap();
    assert_eq!(unpublished.sync_label, "Publish");
    assert_eq!(unpublished.sync_detail, "Not on the remote yet");
}

#[tokio::test(flavor = "multi_thread")]
async fn sync_runs_fetch_pull_and_push_and_shows_it_is_working() {
    let world = in_project().await;
    world.computer.keep_silent_on("git.sync");

    world.engine.git_sync();
    let view = world.until(|v| v.git.working.is_some(), "working").await;
    assert_eq!(view.git.working.as_deref(), Some("Syncing"));
    world
        .until(
            |_| !world.computer.params_of("git.sync").is_empty(),
            "heard",
        )
        .await;
    world.computer.answer_late("git.sync", OK());

    world
        .until(|v| v.git.working.is_none() && v.notice.is_some(), "done")
        .await;
    assert_eq!(
        world.computer.params_of("git.sync"),
        vec![Some(json!({"projectId": "p1"}))]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_branch_not_on_the_remote_is_published_by_pushing() {
    let world = with(state(0, 0, None)).await;
    world.computer.answer("git.push", OK());

    world.engine.git_sync();
    world.until(|v| v.notice.is_some(), "pushed").await;

    assert!(world.computer.params_of("git.sync").is_empty());
    assert_eq!(world.computer.params_of("git.push").len(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_whole_group_can_be_staged_or_unstaged() {
    let world = in_project().await;
    world.computer.answer("git.stage", OK());
    world.computer.answer("git.unstage", OK());

    world
        .engine
        .git_act_on_group(GitGroup::Unstaged, GitFileAction::Stage);
    world
        .until(
            |_| !world.computer.params_of("git.stage").is_empty(),
            "staged",
        )
        .await;
    world
        .engine
        .git_act_on_group(GitGroup::Staged, GitFileAction::Unstage);
    world
        .until(
            |_| !world.computer.params_of("git.unstage").is_empty(),
            "unstaged",
        )
        .await;

    assert_eq!(
        world.computer.params_of("git.stage"),
        vec![Some(
            json!({"projectId": "p1", "paths": ["lib/b.ts", "gone.ts"]})
        )]
    );
    assert_eq!(
        world.computer.params_of("git.unstage"),
        vec![Some(
            json!({"projectId": "p1", "paths": ["src/app/a.ts", "README.md"]})
        )]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn selecting_files_marks_them_and_acts_on_just_those() {
    let world = in_project().await;
    world.computer.answer("git.stage", OK());

    world
        .engine
        .git_toggle_select("lib/b.ts".into(), GitGroup::Unstaged);
    let view = world
        .until(|v| v.git.selection.is_some(), "a selection")
        .await;
    let selection = view.git.selection.unwrap();
    assert_eq!(selection.label, "1 file selected");
    assert_eq!(
        selection.actions,
        [GitFileAction::Stage, GitFileAction::Discard]
    );
    let marked: Vec<String> = view
        .git
        .state
        .unwrap()
        .files
        .into_iter()
        .filter(|f| f.selected)
        .map(|f| f.path)
        .collect();
    assert_eq!(marked, ["lib/b.ts"]);

    world
        .engine
        .git_toggle_select("gone.ts".into(), GitGroup::Unstaged);
    world
        .until(
            |v| v.git.selection.as_ref().is_some_and(|s| s.count == 2),
            "two",
        )
        .await;
    world.engine.git_act_on_selection(GitFileAction::Stage);
    world
        .until(
            |_| !world.computer.params_of("git.stage").is_empty(),
            "staged",
        )
        .await;

    assert_eq!(
        world.computer.params_of("git.stage"),
        vec![Some(
            json!({"projectId": "p1", "paths": ["lib/b.ts", "gone.ts"]})
        )]
    );
    world
        .until(|v| v.git.selection.is_none(), "cleared after")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_selection_stays_in_one_group_and_can_be_cleared() {
    let world = in_project().await;

    world
        .engine
        .git_toggle_select("lib/b.ts".into(), GitGroup::Unstaged);
    world.until(|v| v.git.selection.is_some(), "one").await;
    world
        .engine
        .git_toggle_select("README.md".into(), GitGroup::Staged);
    let view = world
        .until(
            |v| {
                v.git
                    .selection
                    .as_ref()
                    .is_some_and(|s| s.group == GitGroup::Staged)
            },
            "moved to staged",
        )
        .await;
    assert_eq!(view.git.selection.unwrap().count, 1);

    world
        .engine
        .git_toggle_select("README.md".into(), GitGroup::Staged);
    world
        .until(|v| v.git.selection.is_none(), "unselected the last one")
        .await;

    world
        .engine
        .git_toggle_select("src/c.ts".into(), GitGroup::Conflict);
    tokio::time::sleep(std::time::Duration::from_millis(40)).await;
    assert!(world.latest().unwrap().git.selection.is_none());

    world
        .engine
        .git_toggle_select("gone.ts".into(), GitGroup::Unstaged);
    world.until(|v| v.git.selection.is_some(), "again").await;
    world.engine.git_clear_selection();
    world.until(|v| v.git.selection.is_none(), "cleared").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn discarding_a_group_asks_then_offers_to_put_it_back() {
    let world = in_project().await;
    world.computer.answer(
        "git.discard",
        json!({"ok": true, "message": "Discarded changes in 2 files.", "undoToken": "tok-9"}),
    );
    world.computer.answer("git.undoDiscard", OK());

    world
        .engine
        .git_act_on_group(GitGroup::Unstaged, GitFileAction::Discard);
    let view = world.until(|v| v.confirm.is_some(), "the question").await;
    let confirm = view.confirm.unwrap();
    assert_eq!(confirm.title, "Discard 2 files?");
    assert!(confirm.detail.contains("undo"));
    assert!(world.computer.params_of("git.discard").is_empty());

    world.engine.confirm();
    let view = world.until(|v| v.git.undo.is_some(), "the undo").await;
    assert_eq!(
        view.git.undo.unwrap().label,
        "Discarded changes in 2 files."
    );
    assert_eq!(
        world.computer.params_of("git.discard"),
        vec![Some(
            json!({"projectId": "p1", "paths": ["lib/b.ts", "gone.ts"], "side": "unstaged"})
        )]
    );

    world.engine.git_undo_discard();
    world.until(|v| v.git.undo.is_none(), "used").await;
    world
        .until(
            |_| !world.computer.params_of("git.undoDiscard").is_empty(),
            "sent",
        )
        .await;
    assert_eq!(
        world.computer.params_of("git.undoDiscard"),
        vec![Some(json!({"projectId": "p1", "token": "tok-9"}))]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn an_undo_can_be_waved_away() {
    let world = in_project().await;
    world.computer.answer(
        "git.discard",
        json!({"ok": true, "message": "Discarded.", "undoToken": "tok-1"}),
    );

    world
        .engine
        .git_discard("lib/b.ts".into(), GitGroup::Unstaged);
    world.until(|v| v.confirm.is_some(), "the question").await;
    world.engine.confirm();
    world.until(|v| v.git.undo.is_some(), "the undo").await;
    world.engine.git_dismiss_undo();
    world.until(|v| v.git.undo.is_none(), "gone").await;

    assert!(world.computer.params_of("git.undoDiscard").is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_failed_discard_says_why_and_offers_no_undo() {
    let world = in_project().await;
    world.computer.answer(
        "git.discard",
        json!({"ok": false, "message": "gone.ts has no changes to discard.", "undoToken": null}),
    );

    world
        .engine
        .git_discard("gone.ts".into(), GitGroup::Unstaged);
    world.until(|v| v.confirm.is_some(), "the question").await;
    world.engine.confirm();
    let view = world.until(|v| v.error.is_some(), "the reason").await;

    assert_eq!(
        view.error.as_deref(),
        Some("gone.ts has no changes to discard.")
    );
    assert!(view.git.undo.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn stashing_sends_its_options_and_a_stash_can_be_applied() {
    let world = in_project().await;
    world.computer.answer("git.stashPush", OK());
    world.computer.answer("git.stashApply", OK());

    world
        .engine
        .git_stash_push(Some("Half done".into()), true, false);
    world
        .until(
            |_| !world.computer.params_of("git.stashPush").is_empty(),
            "stashed",
        )
        .await;
    world.engine.git_stash_apply("stash@{1}".into());
    world
        .until(
            |_| !world.computer.params_of("git.stashApply").is_empty(),
            "applied",
        )
        .await;

    assert_eq!(
        world.computer.params_of("git.stashPush"),
        vec![Some(json!({
            "projectId": "p1",
            "message": "Half done",
            "includeUntracked": true,
            "keepIndex": false
        }))]
    );
    assert_eq!(
        world.computer.params_of("git.stashApply"),
        vec![Some(json!({"projectId": "p1", "ref": "stash@{1}"}))]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn tabs_switch_and_load_what_they_show() {
    let world = in_project().await;
    world.computer.answer(
        "git.branches",
        json!([{"name": "master", "current": true, "local": true}]),
    );
    world.computer.answer("git.stashes", json!([]));
    assert_eq!(world.latest().unwrap().git.tab, GitTab::Changes);

    world.engine.git_show_tab(GitTab::Branches);
    world
        .until(
            |v| v.git.tab == GitTab::Branches && !v.git.branches.is_empty(),
            "branches",
        )
        .await;

    world.engine.git_show_tab(GitTab::PullRequest);
    world
        .until(
            |v| v.git.tab == GitTab::PullRequest && v.git_more.pr.is_some(),
            "the pull request",
        )
        .await;
    world
        .until(|_| !world.computer.params_of("git.pr").is_empty(), "asked")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_branches_tab_keeps_its_lists_current_after_a_change() {
    let world = in_project().await;
    world.computer.answer("git.branches", json!([]));
    world.computer.answer("git.stashes", json!([]));
    world.computer.answer("git.stashPop", OK());
    world.engine.git_show_tab(GitTab::Branches);
    world
        .until(
            |_| world.computer.params_of("git.stashes").len() == 1,
            "first",
        )
        .await;

    world.engine.git_stash_pop("stash@{0}".into());

    world
        .until(
            |_| world.computer.params_of("git.stashes").len() >= 2,
            "again",
        )
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn choosing_another_project_goes_back_to_its_changes() {
    let world = in_project().await;
    world.engine.open_section(Some(Section::Git));
    world.computer.answer("git.branches", json!([]));
    world.computer.answer("git.stashes", json!([]));
    world.engine.git_show_tab(GitTab::Branches);
    world
        .until(|v| v.git.tab == GitTab::Branches, "branches")
        .await;

    world.engine.select_project(Some("p2".into()));

    world
        .until(|v| v.git.tab == GitTab::Changes, "back to changes")
        .await;
}
