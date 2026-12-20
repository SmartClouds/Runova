//! A branch's history on the phone, a commit or a stash opened in full, and one of its files read
//! as a diff (E175).

mod common;

use common::{World, connected};
use runova_ffi::view::{GitFileAction, GitTab};
use serde_json::{Value, json};

const HASH: &str = "c0ffee1234567890c0ffee1234567890c0ffee12";
const STASH: &str = "5ea5e01234567890abcdef1234567890abcdef12";

fn state() -> Value {
    json!({
        "isRepo": true,
        "branch": "master",
        "detached": false,
        "upstream": "origin/master",
        "ahead": 0,
        "behind": 0,
        "hasRemote": true,
        "operation": null,
        "conflicts": [],
        "staged": [],
        "unstaged": [{"path": "a.ts", "status": "M"}],
        "untracked": [],
        "untrackedTruncated": false,
    })
}

/// An ISO date this many hours before now, so the "ago" labels hold whenever the test runs.
fn hours_ago(hours: i64) -> String {
    (jiff::Timestamp::now() - jiff::SignedDuration::from_hours(hours)).to_string()
}

fn commit(n: u32, hours: i64) -> Value {
    json!({
        "hash": format!("{n:040}"),
        "shortHash": format!("{n:07}"),
        "author": "Sam Doe",
        "date": hours_ago(hours),
        "subject": format!("change {n}"),
        "parents": if n == 2 { json!(["a", "b"]) } else { json!(["a"]) },
        "tags": if n == 1 { json!(["v1.0.0"]) } else { json!([]) },
    })
}

fn first_page() -> Value {
    let mut activity = vec![json!({"date": "2026-09-28", "count": 0}); 84];
    activity[80] = json!({"date": "2026-12-17", "count": 1});
    activity[83] = json!({"date": "2026-12-20", "count": 4});
    json!({
        "branch": "master",
        "commits": [commit(1, 3), commit(2, 50)],
        "more": true,
        "activity": activity,
    })
}

fn detail() -> Value {
    json!({
        "hash": HASH,
        "shortHash": "c0ffee1",
        "author": "Sam Doe",
        "email": "sam@example.com",
        "date": "2026-12-01T10:04:00+01:00",
        "subject": "Fix the total",
        "body": "Gift cards now count.\n\nCloses #12.",
        "parents": ["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
        "tags": ["v1.2.0"],
        "files": [
            {"path": "src/cart/total.ts", "status": "M", "additions": 3, "deletions": 1, "binary": false},
            {"path": "public/logo.png", "status": "A", "additions": 0, "deletions": 0, "binary": true},
            {"path": "src/new.ts", "origPath": "src/old.ts", "status": "R", "additions": 0, "deletions": 0, "binary": false},
        ],
        "truncated": false,
    })
}

async fn in_project() -> World {
    let world = connected().await;
    world.computer.answer("git.state", state());
    world.computer.answer("git.history", first_page());
    world.computer.answer("git.commitDetail", detail());
    world.computer.answer(
        "git.commitDiff",
        json!({
            "path": "src/cart/total.ts",
            "binary": false,
            "tooLarge": false,
            "lines": [
                {"kind": "hunk", "text": "@@ -1 +1 @@"},
                {"kind": "del", "text": "old", "oldLine": 1},
                {"kind": "add", "text": "new", "newLine": 1},
            ],
        }),
    );
    world.engine.select_project(Some("p1".into()));
    world
        .until(|v| v.selected_project.is_some(), "project")
        .await;
    world.engine.load_git();
    world.until(|v| v.git.state.is_some(), "the state").await;
    world
}

async fn history_tab(world: &World) {
    world.engine.git_show_tab(GitTab::History);
    world
        .until(
            |v| v.git.history.as_ref().is_some_and(|h| !h.loading),
            "the history",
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
async fn the_history_tab_reads_the_current_branch() {
    let world = in_project().await;
    history_tab(&world).await;

    let params = sent(&world, "git.history", 1).await;
    assert_eq!(params[0], Some(json!({"projectId": "p1", "limit": 50})));

    let history = world.latest().unwrap().git.history.unwrap();
    assert_eq!(history.branch, "master");
    assert!(history.current);
    assert!(history.more);
    let rows: Vec<(&str, &str, &str, bool)> = history
        .commits
        .iter()
        .map(|c| {
            (
                c.subject.as_str(),
                c.short_hash.as_str(),
                c.when.as_str(),
                c.merge,
            )
        })
        .collect();
    assert_eq!(
        rows,
        vec![
            ("change 1", "0000001", "3h ago", false),
            ("change 2", "0000002", "2d ago", true),
        ]
    );
    assert_eq!(history.commits[0].tags, vec!["v1.0.0".to_owned()]);
    assert_eq!(history.commits[0].author, "Sam Doe");
}

#[tokio::test(flavor = "multi_thread")]
async fn activity_becomes_a_strip_of_twelve_weeks() {
    let world = in_project().await;
    history_tab(&world).await;

    let activity = world
        .latest()
        .unwrap()
        .git
        .history
        .unwrap()
        .activity
        .unwrap();
    assert_eq!(activity.levels.len(), 84);
    assert_eq!(activity.levels[83], 4);
    assert_eq!(activity.levels[80], 1);
    assert_eq!(activity.levels.iter().filter(|l| **l > 0).count(), 2);
    assert_eq!(activity.label, "5 commits in the last 12 weeks");
}

#[tokio::test(flavor = "multi_thread")]
async fn more_history_is_read_after_what_is_on_show() {
    let world = in_project().await;
    history_tab(&world).await;
    world.computer.answer(
        "git.history",
        json!({"branch": "master", "commits": [commit(3, 100)], "more": false, "activity": []}),
    );

    world.engine.git_history_more();
    world
        .until(
            |v| v.git.history.as_ref().is_some_and(|h| h.commits.len() == 3),
            "the next page",
        )
        .await;

    let params = sent(&world, "git.history", 2).await;
    assert_eq!(
        params[1],
        Some(json!({"projectId": "p1", "limit": 50, "skip": 2}))
    );
    let history = world.latest().unwrap().git.history.unwrap();
    assert!(!history.more);
    assert!(!history.loading_more);
    // The first page's activity stays; a later page sends none.
    assert!(history.activity.is_some());
}

#[tokio::test(flavor = "multi_thread")]
async fn another_branch_can_be_read_from_the_branch_list() {
    let world = in_project().await;
    world.computer.answer(
        "git.history",
        json!({"branch": "dev", "commits": [commit(7, 1)], "more": false, "activity": []}),
    );

    world.engine.git_show_history(Some("dev".to_owned()));
    world
        .until(
            |v| {
                v.git
                    .history
                    .as_ref()
                    .is_some_and(|h| h.branch == "dev" && !h.loading)
            },
            "dev's history",
        )
        .await;

    let view = world.latest().unwrap();
    assert_eq!(view.git.tab, GitTab::History);
    assert!(!view.git.history.unwrap().current);
    let params = sent(&world, "git.history", 1).await;
    assert_eq!(
        params.last().cloned().flatten(),
        Some(json!({"projectId": "p1", "limit": 50, "branch": "dev"}))
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_history_that_cannot_be_read_says_why() {
    let world = in_project().await;
    world.computer.refuse(
        "git.history",
        "failed",
        "Check out a branch to see its history.",
    );
    world.engine.git_show_tab(GitTab::History);
    world
        .until(
            |v| v.git.history.as_ref().is_some_and(|h| h.problem.is_some()),
            "the problem",
        )
        .await;

    let history = world.latest().unwrap().git.history.unwrap();
    assert!(!history.loading);
    assert_eq!(
        history.problem.as_deref(),
        Some("Check out a branch to see its history.")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_commit_opens_with_its_message_and_files() {
    let world = in_project().await;
    history_tab(&world).await;

    world.engine.git_open_commit(HASH.to_owned());
    world
        .until(
            |v| v.git.commit.as_ref().is_some_and(|c| !c.loading),
            "the commit",
        )
        .await;

    assert_eq!(
        sent(&world, "git.commitDetail", 1).await[0],
        Some(json!({"projectId": "p1", "hash": HASH}))
    );
    let commit = world.latest().unwrap().git.commit.unwrap();
    assert_eq!(commit.title, "Commit c0ffee1");
    assert_eq!(commit.subject, "Fix the total");
    assert_eq!(commit.body, "Gift cards now count.\n\nCloses #12.");
    assert_eq!(commit.date, "1 Dec 2026 at 10:04");
    assert_eq!(commit.parents, vec!["aaaaaaa".to_owned()]);
    assert_eq!(commit.tags, vec!["v1.2.0".to_owned()]);
    assert_eq!((commit.additions, commit.deletions), (3, 1));
    assert_eq!(commit.files_label, "3 files changed");
    assert_eq!(commit.stash, None);
    let files: Vec<(&str, Option<&str>, &str, Option<&str>)> = commit
        .files
        .iter()
        .map(|f| {
            (
                f.name.as_str(),
                f.folder.as_deref(),
                f.status.as_str(),
                f.orig_path.as_deref(),
            )
        })
        .collect();
    assert_eq!(
        files,
        vec![
            ("total.ts", Some("src/cart"), "M", None),
            ("logo.png", Some("public"), "A", None),
            ("new.ts", Some("src"), "R", Some("src/old.ts")),
        ]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_of_a_commit_reads_like_a_diff_but_changes_nothing() {
    let world = in_project().await;
    world.engine.git_open_commit(HASH.to_owned());
    world
        .until(
            |v| v.git.commit.as_ref().is_some_and(|c| !c.loading),
            "the commit",
        )
        .await;

    world
        .engine
        .git_open_commit_file("src/cart/total.ts".to_owned());
    world
        .until(
            |v| v.git.diff.as_ref().is_some_and(|d| !d.loading),
            "the file",
        )
        .await;

    assert_eq!(
        sent(&world, "git.commitDiff", 1).await[0],
        Some(json!({"projectId": "p1", "hash": HASH, "path": "src/cart/total.ts"}))
    );
    let diff = world.latest().unwrap().git.diff.unwrap();
    assert_eq!(diff.commit.as_deref(), Some(HASH));
    assert!(diff.actions.is_empty());
    assert!(!diff.can_pick);
    assert_eq!(diff.position, "1 of 3");
    assert!(diff.has_next);
    assert_eq!(diff.hunks.len(), 1);
    assert_eq!((diff.additions, diff.deletions), (1, 1));

    // Lines of history can't be picked.
    world.engine.git_diff_toggle_line(1);
    world.engine.git_diff_act(GitFileAction::Stage, Some(0));
    world.engine.git_diff_step(true);
    world
        .until(
            |v| {
                v.git
                    .diff
                    .as_ref()
                    .is_some_and(|d| d.path == "public/logo.png")
            },
            "the next file",
        )
        .await;
    assert!(world.computer.params_of("git.applyLines").is_empty());

    // Closing the file goes back to the commit, and closing that back to the history.
    world.engine.close_git_diff();
    world
        .until(|v| v.git.diff.is_none(), "the commit again")
        .await;
    assert!(world.latest().unwrap().git.commit.is_some());
    world.engine.git_close_commit();
    world.until(|v| v.git.commit.is_none(), "the list").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_renamed_file_of_a_commit_sends_where_it_came_from() {
    let world = in_project().await;
    world.engine.git_open_commit(HASH.to_owned());
    world
        .until(
            |v| v.git.commit.as_ref().is_some_and(|c| !c.loading),
            "the commit",
        )
        .await;

    world.engine.git_open_commit_file("src/new.ts".to_owned());

    assert_eq!(
        sent(&world, "git.commitDiff", 1).await[0],
        Some(
            json!({"projectId": "p1", "hash": HASH, "path": "src/new.ts", "origPath": "src/old.ts"})
        )
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_picture_in_a_commit_shows_both_sides() {
    let world = in_project().await;
    world.computer.answer(
        "git.commitImageDiff",
        json!({"path": "public/logo.png", "original": null, "modified": null, "tooLarge": true}),
    );
    world.engine.git_open_commit(HASH.to_owned());
    world
        .until(
            |v| v.git.commit.as_ref().is_some_and(|c| !c.loading),
            "the commit",
        )
        .await;

    world
        .engine
        .git_open_commit_file("public/logo.png".to_owned());
    world
        .until(
            |v| v.git.diff.as_ref().is_some_and(|d| d.image.is_some()),
            "the picture",
        )
        .await;

    assert_eq!(
        sent(&world, "git.commitImageDiff", 1).await[0],
        Some(json!({"projectId": "p1", "hash": HASH, "path": "public/logo.png"}))
    );
    assert!(
        world
            .latest()
            .unwrap()
            .git
            .diff
            .unwrap()
            .image
            .unwrap()
            .too_large
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_stash_opens_with_its_files_and_its_own_actions() {
    let world = in_project().await;
    world.computer.answer(
        "git.stashes",
        json!([{"ref": "stash@{0}", "message": "On master: wip", "hash": STASH}]),
    );
    world.computer.answer("git.branches", json!([]));
    world.engine.git_show_tab(GitTab::Branches);
    world
        .until(|v| !v.git.stashes.is_empty(), "the stashes")
        .await;

    world.engine.git_open_stash("stash@{0}".to_owned());
    world
        .until(
            |v| v.git.commit.as_ref().is_some_and(|c| !c.loading),
            "the stash",
        )
        .await;

    assert_eq!(
        sent(&world, "git.commitDetail", 1).await[0],
        Some(json!({"projectId": "p1", "hash": STASH}))
    );
    let commit = world.latest().unwrap().git.commit.unwrap();
    assert_eq!(commit.title, "On master: wip");
    assert_eq!(commit.stash.as_deref(), Some("stash@{0}"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_stash_with_new_files_shows_them_too() {
    let world = in_project().await;
    world.computer.answer(
        "git.stashes",
        json!([{"ref": "stash@{0}", "message": "wip", "hash": STASH, "untrackedHash": HASH}]),
    );
    world.computer.answer("git.branches", json!([]));
    world.engine.git_show_tab(GitTab::Branches);
    world
        .until(|v| !v.git.stashes.is_empty(), "the stashes")
        .await;

    world.engine.git_open_stash("stash@{0}".to_owned());
    world
        .until(
            |_| world.computer.params_of("git.commitDetail").len() >= 2,
            "both commits",
        )
        .await;
    world
        .until(
            |v| {
                v.git
                    .commit
                    .as_ref()
                    .is_some_and(|c| !c.loading && c.files.len() == 6)
            },
            "the files of both",
        )
        .await;

    let commit = world.latest().unwrap().git.commit.unwrap();
    // The untracked commit's files are new files in the stash.
    assert!(commit.files[3..].iter().all(|f| f.status == "A"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_stash_from_an_older_computer_says_it_cannot_open() {
    let world = in_project().await;
    world.computer.answer(
        "git.stashes",
        json!([{"ref": "stash@{0}", "message": "wip"}]),
    );
    world.computer.answer("git.branches", json!([]));
    world.engine.git_show_tab(GitTab::Branches);
    world
        .until(|v| !v.git.stashes.is_empty(), "the stashes")
        .await;

    world.engine.git_open_stash("stash@{0}".to_owned());
    world.until(|v| v.notice.is_some(), "the notice").await;

    let view = world.latest().unwrap();
    assert!(view.git.commit.is_none());
    assert_eq!(
        view.notice.as_deref(),
        Some("Update Runova on the computer to open a stash.")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_commit_made_on_the_phone_shows_in_the_history() {
    let world = in_project().await;
    history_tab(&world).await;
    world
        .computer
        .answer("git.commit", json!({"ok": true, "message": "Committed."}));

    world.engine.git_commit("Fix".to_owned(), false);

    sent(&world, "git.history", 2).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn popping_a_stash_from_its_screen_closes_it() {
    let world = in_project().await;
    world.computer.answer(
        "git.stashes",
        json!([{"ref": "stash@{0}", "message": "wip", "hash": STASH}]),
    );
    world.computer.answer("git.branches", json!([]));
    world
        .computer
        .answer("git.stashPop", json!({"ok": true, "message": "Popped."}));
    world.engine.git_show_tab(GitTab::Branches);
    world
        .until(|v| !v.git.stashes.is_empty(), "the stashes")
        .await;
    world.engine.git_open_stash("stash@{0}".to_owned());
    world
        .until(
            |v| v.git.commit.as_ref().is_some_and(|c| !c.loading),
            "the stash",
        )
        .await;
    world.computer.answer("git.stashes", json!([]));

    world.engine.git_stash_pop("stash@{0}".to_owned());

    world
        .until(
            |v| v.git.commit.is_none() && v.git.stashes.is_empty(),
            "the stash gone",
        )
        .await;
}
