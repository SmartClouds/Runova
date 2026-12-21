//! E177: a pull request read and worked from the phone: its checks, its review threads, and
//! marking it ready, merging it and cleaning up after.

mod common;

use common::{World, connected};
use runova_ffi::view::{GitPrCheckState, GitPrInfoView, GitPrView, GitTab, Section};
use serde_json::{Value, json};

fn state() -> Value {
    json!({"isRepo": true, "branch": "feat/cart", "ahead": 0, "behind": 0, "hasRemote": true,
           "conflicts": [], "staged": [], "unstaged": [], "untracked": []})
}

fn status(pr: Value, dirty: bool) -> Value {
    json!({"cliAvailable": true, "authenticated": true, "repo": "a/b", "branch": "feat/cart",
           "defaultBranch": "main", "onDefaultBranch": false, "ahead": 0, "dirty": dirty, "pr": pr,
           "error": null})
}

fn comment(author: &str, body: &str) -> Value {
    json!({"author": author, "body": body, "at": "2026-12-19T10:00:00Z"})
}

fn pr(change: Value) -> Value {
    let mut pr = json!({
        "number": 12, "title": "Pay with gift cards", "url": "https://x/12", "state": "OPEN",
        "isDraft": false, "base": "main", "head": "feat/cart", "review": "APPROVED",
        "additions": 40, "deletions": 3, "checksTotal": 3, "checksFailed": 1, "checksRunning": 1,
        "unresolved": 1,
        "checks": [
            {"name": "lint", "state": "running", "url": null},
            {"name": "build", "state": "passed", "url": "https://ci/1"},
            {"name": "test", "state": "failed", "url": "https://ci/2"}
        ],
        "threads": [
            {"id": "t2", "path": "README.md", "line": null, "resolved": true, "outdated": false,
             "comments": [comment("ana", "Typo")]},
            {"id": "t1", "path": "src/cart.ts", "line": 12, "resolved": false, "outdated": false,
             "comments": [comment("ana", "Round this?"), comment("sam", "Will do.")]}
        ],
        "blockers": [
            {"kind": "failing-checks", "message": "1 check failed."},
            {"kind": "running-checks", "message": "1 check still running."}
        ],
        "mergeMethods": ["squash", "merge", "rebase"]
    });
    if let (Some(target), Some(source)) = (pr.as_object_mut(), change.as_object()) {
        for (key, value) in source {
            target.insert(key.clone(), value.clone());
        }
    }
    pr
}

async fn on_pr_with(pr: Value, dirty: bool) -> World {
    let world = connected().await;
    world.computer.answer("git.state", state());
    world.engine.select_project(Some("p1".to_owned()));
    world.engine.open_section(Some(Section::Git));
    world
        .until(|v| v.git.state.is_some(), "the git state")
        .await;
    world.computer.answer("git.pr", status(pr, dirty));
    world.engine.git_show_tab(GitTab::PullRequest);
    world
        .until(
            |v| v.git_more.pr.as_ref().is_some_and(|p| !p.loading),
            "the status",
        )
        .await;
    world
}

async fn on_pr(pr: Value) -> World {
    on_pr_with(pr, false).await
}

fn page(world: &World) -> GitPrView {
    world.latest().and_then(|v| v.git_more.pr).expect("pr page")
}

fn info(world: &World) -> GitPrInfoView {
    page(world).pr.expect("pr")
}

fn calls(world: &World, method: &str) -> usize {
    world.computer.params_of(method).len()
}

#[tokio::test(flavor = "multi_thread")]
async fn the_checks_come_failed_first_with_their_links() {
    let world = on_pr(pr(json!({}))).await;
    let info = info(&world);

    let checks: Vec<(&str, GitPrCheckState)> = info
        .checks
        .iter()
        .map(|c| (c.name.as_str(), c.state))
        .collect();
    assert_eq!(
        checks,
        vec![
            ("test", GitPrCheckState::Failed),
            ("lint", GitPrCheckState::Running),
            ("build", GitPrCheckState::Passed),
        ]
    );
    assert_eq!(info.checks[0].url.as_deref(), Some("https://ci/2"));
    assert_eq!(info.checks_label, "1 failed · 1 running · 1 passed");
    assert_eq!(info.meta, "+40 -3");
    assert_eq!(info.head, "feat/cart");
    assert_eq!(info.base, "main");
}

#[tokio::test(flavor = "multi_thread")]
async fn open_threads_come_before_resolved_ones_with_where_they_are() {
    let world = on_pr(pr(json!({}))).await;
    let info = info(&world);

    assert_eq!(info.open_threads.len(), 1);
    let open = &info.open_threads[0];
    assert_eq!(open.id, "t1");
    assert_eq!(open.place, "src/cart.ts · line 12");
    assert_eq!(open.comments.len(), 2);
    assert_eq!(open.comments[0].author, "ana");
    assert_eq!(open.comments[1].body, "Will do.");
    assert!(open.comments[0].ago.ends_with("ago"));
    assert_eq!(info.resolved_threads.len(), 1);
    assert_eq!(info.resolved_threads[0].place, "README.md");
    assert_eq!(info.threads_label, "1 open · 1 resolved");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_reply_goes_to_its_thread_and_the_page_reloads() {
    let world = on_pr(pr(json!({}))).await;
    world
        .computer
        .answer("git.prReply", json!({"ok": true, "message": "Replied."}));
    let loads = calls(&world, "git.pr");

    world
        .engine
        .git_pr_reply("t1".to_owned(), "  Rounded in 3f2a.  ".to_owned());

    world
        .until(|v| v.notice.as_deref() == Some("Replied."), "the reply")
        .await;
    let sent = world
        .computer
        .params_of("git.prReply")
        .pop()
        .flatten()
        .expect("params");
    assert_eq!(
        sent,
        json!({"projectId": "p1", "threadId": "t1", "body": "Rounded in 3f2a."})
    );
    world
        .until(|_| calls(&world, "git.pr") > loads, "a reload")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn an_empty_reply_is_not_sent() {
    let world = on_pr(pr(json!({}))).await;

    world.engine.git_pr_reply("t1".to_owned(), "   ".to_owned());

    let view = world.until(|v| v.error.is_some(), "the error").await;
    assert_eq!(view.error.as_deref(), Some("Write a reply first."));
    assert_eq!(calls(&world, "git.prReply"), 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_thread_is_resolved_and_opened_again() {
    let world = on_pr(pr(json!({}))).await;
    world.computer.answer(
        "git.prResolveThread",
        json!({"ok": true, "message": "Resolved."}),
    );

    world.engine.git_pr_resolve_thread("t1".to_owned(), true);
    world
        .until(|_| calls(&world, "git.prResolveThread") == 1, "the call")
        .await;
    world.engine.git_pr_resolve_thread("t2".to_owned(), false);
    world
        .until(|_| calls(&world, "git.prResolveThread") == 2, "the call")
        .await;

    let sent: Vec<Value> = world
        .computer
        .params_of("git.prResolveThread")
        .into_iter()
        .flatten()
        .collect();
    assert!(sent.contains(&json!({"projectId": "p1", "threadId": "t1", "resolved": true})));
    assert!(sent.contains(&json!({"projectId": "p1", "threadId": "t2", "resolved": false})));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_draft_cannot_be_merged_until_it_is_marked_ready() {
    let world = on_pr(pr(json!({
        "isDraft": true,
        "blockers": [{"kind": "draft", "message": "It is still a draft. Mark it ready for review."}]
    })))
    .await;
    let info = info(&world);
    assert!(info.can_mark_ready);
    assert!(!info.can_merge);
    assert_eq!(
        info.blockers,
        vec!["It is still a draft. Mark it ready for review.".to_owned()]
    );
    world.computer.answer(
        "git.prMarkReady",
        json!({"ok": true, "message": "Ready for review."}),
    );

    world.engine.git_pr_mark_ready();
    let asked = world.until(|v| v.confirm.is_some(), "the question").await;
    let question = asked.confirm.expect("question");
    assert_eq!(question.title, "Mark #12 ready for review?");
    assert!(question.danger);
    world.engine.confirm();

    world
        .until(|_| calls(&world, "git.prMarkReady") == 1, "the call")
        .await;
    let sent = world
        .computer
        .params_of("git.prMarkReady")
        .pop()
        .flatten()
        .expect("params");
    assert_eq!(sent, json!({"projectId": "p1", "number": 12}));
}

#[tokio::test(flavor = "multi_thread")]
async fn failing_checks_warn_but_do_not_stop_a_merge() {
    let world = on_pr(pr(json!({}))).await;
    let info = info(&world);

    assert!(info.is_open);
    assert!(info.can_merge);
    assert!(info.blockers.is_empty());
    assert_eq!(
        info.warnings,
        vec![
            "1 check failed.".to_owned(),
            "1 check still running.".to_owned()
        ]
    );
    let methods: Vec<&str> = info.methods.iter().map(|m| m.label.as_str()).collect();
    assert_eq!(
        methods,
        vec![
            "Squash and merge",
            "Create a merge commit",
            "Rebase and merge"
        ]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn only_the_ways_the_project_allows_are_offered() {
    let world = on_pr(pr(json!({"mergeMethods": ["rebase"]}))).await;
    let methods: Vec<String> = info(&world).methods.into_iter().map(|m| m.key).collect();
    assert_eq!(methods, vec!["rebase".to_owned()]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_merge_asks_then_shows_how_each_step_went() {
    let world = on_pr(pr(json!({}))).await;
    world.computer.answer(
        "git.prMerge",
        json!({"ok": false, "merged": true, "message": "feat/cart has commits nowhere else.",
        "steps": [
            {"step": "merge", "ok": true, "message": "Merged #12."},
            {"step": "checkout", "ok": true, "message": "Switched to main."},
            {"step": "pull", "ok": true, "message": "Pulled."},
            {"step": "delete", "ok": false, "message": "feat/cart has commits nowhere else."}
        ]}),
    );
    let states = calls(&world, "git.state");

    world.engine.git_pr_merge("squash".to_owned(), true);
    let asked = world.until(|v| v.confirm.is_some(), "the question").await;
    let question = asked.confirm.expect("question");
    assert_eq!(question.title, "Merge #12 into main?");
    assert!(
        question
            .detail
            .contains("Squash the commits of feat/cart into one")
    );
    assert!(question.detail.contains("deletes feat/cart"));
    assert!(question.danger);
    world.engine.confirm();

    let view = world
        .until(
            |v| {
                v.git_more
                    .pr
                    .as_ref()
                    .is_some_and(|p| p.merge_result.is_some())
            },
            "the result",
        )
        .await;
    let sent = world
        .computer
        .params_of("git.prMerge")
        .pop()
        .flatten()
        .expect("params");
    assert_eq!(
        sent,
        json!({"projectId": "p1", "number": 12, "base": "main", "head": "feat/cart",
               "method": "squash", "cleanup": true})
    );
    let result = view.git_more.pr.expect("pr").merge_result.expect("result");
    assert!(result.merged);
    assert!(!result.ok);
    assert_eq!(result.title, "Merged, but the cleanup stopped");
    let steps: Vec<(&str, bool)> = result
        .steps
        .iter()
        .map(|s| (s.label.as_str(), s.ok))
        .collect();
    assert_eq!(
        steps,
        vec![
            ("Merge on GitHub", true),
            ("Switch to main", true),
            ("Pull main", true),
            ("Delete feat/cart", false),
        ]
    );
    assert_eq!(
        result.steps[3].message,
        "feat/cart has commits nowhere else."
    );
    assert!(result.can_retry_cleanup);
    world
        .until(|_| calls(&world, "git.state") > states, "the changes again")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn cleaning_up_needs_a_clean_tree() {
    let world = on_pr_with(pr(json!({})), true).await;
    assert!(
        info(&world)
            .cleanup_note
            .expect("note")
            .contains("Commit or stash")
    );

    world.engine.git_pr_merge("merge".to_owned(), true);

    let view = world.until(|v| v.error.is_some(), "the error").await;
    assert!(view.error.expect("error").contains("Commit or stash"));
    assert!(view.confirm.is_none());

    world.engine.git_pr_merge("merge".to_owned(), false);
    let asked = world.until(|v| v.confirm.is_some(), "the question").await;
    assert!(!asked.confirm.expect("question").detail.contains("deletes"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_way_the_project_turned_off_is_refused() {
    let world = on_pr(pr(json!({"mergeMethods": ["squash"]}))).await;

    world.engine.git_pr_merge("rebase".to_owned(), false);

    let view = world.until(|v| v.error.is_some(), "the error").await;
    assert_eq!(
        view.error.as_deref(),
        Some("This project doesn't merge that way.")
    );
    assert!(view.confirm.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_merged_one_still_checked_out_offers_the_cleanup() {
    let world = on_pr(pr(json!({"state": "MERGED", "blockers": [
        {"kind": "not-open", "message": "This pull request is merged."}
    ]})))
    .await;
    let info = info(&world);
    assert!(!info.is_open);
    assert!(info.can_clean_up);
    assert!(!info.can_merge);
    assert!(!info.can_mark_ready);
    world.computer.answer(
        "git.prCleanup",
        json!({"ok": true, "merged": true, "message": "Deleted feat/cart.",
               "steps": [{"step": "checkout", "ok": true, "message": "Switched to main."},
                         {"step": "delete", "ok": true, "message": "Deleted feat/cart."}]}),
    );

    world.engine.git_pr_clean_up();
    let asked = world.until(|v| v.confirm.is_some(), "the question").await;
    assert_eq!(
        asked.confirm.expect("question").title,
        "Clean up after #12?"
    );
    world.engine.confirm();

    let view = world
        .until(
            |v| {
                v.git_more
                    .pr
                    .as_ref()
                    .is_some_and(|p| p.merge_result.is_some())
            },
            "the result",
        )
        .await;
    let sent = world
        .computer
        .params_of("git.prCleanup")
        .pop()
        .flatten()
        .expect("params");
    assert_eq!(
        sent,
        json!({"projectId": "p1", "base": "main", "head": "feat/cart"})
    );
    let result = view.git_more.pr.expect("pr").merge_result.expect("result");
    assert_eq!(result.title, "Cleaned up");
    assert!(!result.can_retry_cleanup);

    world.engine.git_pr_merge_result_seen();
    world
        .until(
            |v| {
                v.git_more
                    .pr
                    .as_ref()
                    .is_some_and(|p| p.merge_result.is_none())
            },
            "the result put away",
        )
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_merge_request_speaks_gitlab() {
    let world = connected().await;
    world.computer.answer("git.state", state());
    world.engine.select_project(Some("p1".to_owned()));
    world.engine.open_section(Some(Section::Git));
    world
        .until(|v| v.git.state.is_some(), "the git state")
        .await;
    let mut answer = status(pr(json!({})), false);
    answer["host"] = json!("gitlab");
    world.computer.answer("git.pr", answer);
    world.engine.git_show_tab(GitTab::PullRequest);
    world
        .until(
            |v| v.git_more.pr.as_ref().is_some_and(|p| !p.loading),
            "the status",
        )
        .await;

    world.engine.git_pr_merge("squash".to_owned(), false);

    let asked = world.until(|v| v.confirm.is_some(), "the question").await;
    let question = asked.confirm.expect("question");
    assert_eq!(question.title, "Merge !12 into main?");
    assert!(question.detail.contains("on GitLab"));
}
