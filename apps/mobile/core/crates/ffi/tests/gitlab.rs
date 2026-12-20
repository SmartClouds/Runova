//! A project on GitLab speaks GitLab on the phone: merge requests with `!12`, pipelines, and
//! GitLab's name wherever a page opens there. The computer says which host each project is on.

mod common;

use common::{World, connected};
use runova_ffi::view::{GitTab, Section};
use serde_json::{Value, json};

fn state(host: Value) -> Value {
    json!({"isRepo": true, "branch": "fix/login", "ahead": 0, "behind": 0, "hasRemote": true,
           "host": host, "conflicts": [], "staged": [], "unstaged": [], "untracked": []})
}

fn status(host: Value, pr: Value) -> Value {
    json!({"cliAvailable": true, "authenticated": true, "repo": "team/app", "host": host,
           "branch": "fix/login", "defaultBranch": "main", "onDefaultBranch": false, "ahead": 2,
           "dirty": false, "pr": pr, "error": null})
}

fn open_change() -> Value {
    json!({"number": 12, "title": "Fix login", "url": "https://git.acme.dev/team/app/-/merge_requests/12",
           "state": "OPEN", "isDraft": false, "base": "main", "review": null, "additions": 1,
           "deletions": 0, "checksTotal": 0, "checksFailed": 0, "checksRunning": 0, "unresolved": 0})
}

async fn on_git(host: Value) -> World {
    let world = connected().await;
    world.computer.answer("git.state", state(host));
    world.engine.select_project(Some("p1".to_owned()));
    world.engine.open_section(Some(Section::Git));
    world
        .until(|v| v.git.state.is_some(), "the git state")
        .await;
    world
}

async fn on_change(host: Value, answer: Value) -> World {
    let world = on_git(host).await;
    world.computer.answer("git.pr", answer);
    world.engine.git_show_tab(GitTab::PullRequest);
    world
        .until(
            |v| v.git_more.pr.as_ref().is_some_and(|p| !p.loading),
            "the status",
        )
        .await;
    world
}

#[tokio::test(flavor = "multi_thread")]
async fn the_git_tab_offers_a_merge_request_on_gitlab() {
    let world = on_git(json!("gitlab")).await;
    let state = world.latest().and_then(|v| v.git.state).expect("state");
    assert_eq!(state.change_label, "Merge request");

    let world = on_git(json!("github")).await;
    let state = world.latest().and_then(|v| v.git.state).expect("state");
    assert_eq!(state.change_label, "Pull request");

    // An older computer says nothing about the host, and GitHub is what it always meant.
    let world = on_git(Value::Null).await;
    let state = world.latest().and_then(|v| v.git.state).expect("state");
    assert_eq!(state.change_label, "Pull request");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_merge_request_is_numbered_and_opened_the_gitlab_way() {
    let world = on_change(json!("gitlab"), status(json!("gitlab"), open_change())).await;
    let view = world.latest().and_then(|v| v.git_more.pr).expect("pr");
    assert_eq!(view.title, "Merge request");
    assert_eq!(view.open_label, "Open on GitLab");
    assert_eq!(view.create_label, "Open merge request");
    assert_eq!(view.finish_label, "Finish on GitLab");
    assert_eq!(view.pr.expect("info").number_label, "!12");

    let world = on_change(json!("github"), status(json!("github"), open_change())).await;
    let view = world.latest().and_then(|v| v.git_more.pr).expect("pr");
    assert_eq!(view.title, "Pull request");
    assert_eq!(view.open_label, "Open on GitHub");
    assert_eq!(view.pr.expect("info").number_label, "#12");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_gitlab_server_that_is_not_connected_says_so_and_not_gh() {
    let mut answer = status(json!("gitlab"), Value::Null);
    answer["authenticated"] = json!(false);
    answer["hostProblem"] = json!("Connect git.acme.dev in Runova on your computer.");
    let world = on_change(json!("gitlab"), answer).await;
    let view = world.latest().and_then(|v| v.git_more.pr).expect("pr");
    assert_eq!(
        view.note.as_deref(),
        Some("Connect git.acme.dev in Runova on your computer.")
    );
    assert!(!view.can_create);

    let mut answer = status(json!("gitlab"), Value::Null);
    answer["onDefaultBranch"] = json!(true);
    let world = on_change(json!("gitlab"), answer).await;
    let view = world.latest().and_then(|v| v.git_more.pr).expect("pr");
    assert_eq!(
        view.note.as_deref(),
        Some("Switch to a branch to open a merge request.")
    );

    let mut answer = status(Value::Null, Value::Null);
    answer["repo"] = Value::Null;
    let world = on_change(Value::Null, answer).await;
    let view = world.latest().and_then(|v| v.git_more.pr).expect("pr");
    assert_eq!(
        view.note.as_deref(),
        Some("This project isn't on GitHub or GitLab.")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn creating_a_merge_request_asks_in_gitlab_words() {
    let world = on_change(json!("gitlab"), status(json!("gitlab"), Value::Null)).await;
    world
        .engine
        .git_create_pr("Fix login".into(), String::new(), false);
    let view = world.until(|v| v.confirm.is_some(), "the question").await;
    let confirm = view.confirm.expect("confirm");
    assert_eq!(confirm.title, "Open this merge request?");
    assert!(confirm.detail.contains("GitLab"), "{}", confirm.detail);
    assert!(!confirm.detail.contains("GitHub"), "{}", confirm.detail);
}

fn pipelines(host: Value) -> Value {
    json!({"problem": null, "host": host, "workflows": [{
        "id": 1, "name": "Pipeline", "canDispatch": true,
        "run": {"id": 100, "title": "Fix it", "branch": "main", "number": 12,
                "status": "in_progress", "conclusion": null},
    }]})
}

async fn on_pipelines(answer: Value) -> World {
    let world = connected().await;
    world.computer.answer("pipelines.status", answer);
    world.engine.select_project(Some("p1".into()));
    world
        .until(|v| v.selected_project.is_some(), "project")
        .await;
    world.engine.open_section(Some(Section::Pipelines));
    world
        .until(|v| v.pipelines.status.is_some(), "the status")
        .await;
    world
}

#[tokio::test(flavor = "multi_thread")]
async fn gitlab_pipelines_are_run_and_stopped_in_gitlab_words() {
    let world = on_pipelines(pipelines(json!("gitlab"))).await;
    let status = world
        .latest()
        .and_then(|v| v.pipelines.status)
        .expect("status");
    assert_eq!(status.dispatch_label, "Run pipeline");
    assert_eq!(status.empty_title, "No pipelines");
    assert_eq!(
        status.empty_body,
        "This project has no GitLab CI/CD configuration."
    );

    world.engine.pipelines_dispatch(1);
    let view = world.until(|v| v.confirm.is_some(), "the question").await;
    assert_eq!(view.confirm.expect("confirm").title, "Run this pipeline?");
    world.engine.dismiss_confirm();
    world.until(|v| v.confirm.is_none(), "answered").await;

    world.engine.pipelines_cancel(100);
    let view = world.until(|v| v.confirm.is_some(), "the question").await;
    let confirm = view.confirm.expect("confirm");
    assert_eq!(confirm.title, "Cancel this pipeline?");
    assert_eq!(confirm.detail, "It stops on GitLab and can't be resumed.");
}

#[tokio::test(flavor = "multi_thread")]
async fn github_workflows_keep_their_words() {
    let world = on_pipelines(pipelines(json!("github"))).await;
    let status = world
        .latest()
        .and_then(|v| v.pipelines.status)
        .expect("status");
    assert_eq!(status.dispatch_label, "Run workflow");
    assert_eq!(status.empty_title, "No workflows");
    assert_eq!(
        status.empty_body,
        "This repository has no GitHub Actions workflows."
    );
    world.engine.pipelines_cancel(100);
    let view = world.until(|v| v.confirm.is_some(), "the question").await;
    assert_eq!(
        view.confirm.expect("confirm").detail,
        "It stops on GitHub and can't be resumed."
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn the_overview_counts_gitlab_pipelines_as_pipelines() {
    let world = connected().await;
    world.computer.answer(
        "pipelines.overview",
        json!({"problem": null, "projects": [
            {"projectId": "p1", "projectName": "Shop", "problem": null, "host": "gitlab", "runs": [
                {"id": 1, "title": "Polish", "branch": "main", "number": 9, "status": "completed",
                 "conclusion": "success", "workflowName": "Pipeline"}]},
            {"projectId": "p2", "projectName": "Site", "problem": null, "runs": [
                {"id": 2, "title": "Polish", "branch": "main", "number": 9, "status": "completed",
                 "conclusion": "success", "workflowName": "CI"}]},
        ]}),
    );
    world.engine.open_section(Some(Section::Pipelines));
    let view = world
        .until(|v| v.pipelines.overview.is_some(), "the overview")
        .await;
    let overview = view.pipelines.overview.expect("overview");
    let shop = overview
        .projects
        .iter()
        .find(|p| p.name == "Shop")
        .expect("shop");
    assert_eq!(shop.summary, "1 pipeline");
    let site = overview
        .projects
        .iter()
        .find(|p| p.name == "Site")
        .expect("site");
    assert_eq!(site.summary, "1 workflow");
}
