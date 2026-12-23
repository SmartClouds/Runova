//! Coming back to the app: after the phone was locked, after a while in another app, or after the
//! phone ended it, the screen that was open last is the one on show again.

mod common;

use common::{World, connected, opened_again, signed_in};
use runova_ffi::boards::view::BoardIntent;
use runova_ffi::engine::AppLifecycle;
use runova_ffi::secure::SecureStore;
use runova_ffi::view::{
    AppView, AuthState, ConnectionPhase, GitGroup, GitTab, Section, SystemView,
};
use serde_json::{Value, json};
use std::time::Duration;

const PLACE: &str = "place";

fn projects() -> Value {
    json!([
        {"id": "shop", "name": "Shop", "tags": [], "pinned": false, "archived": false,
         "hasRepository": true},
        {"id": "api", "name": "API", "tags": [], "pinned": false, "archived": false},
    ])
}

fn terminals() -> Value {
    json!([
        {"sessionId": "t1", "title": "Claude", "projectId": "shop", "cliId": "claude-code",
         "status": "working", "createdAt": 1},
    ])
}

fn git_state() -> Value {
    json!({
        "isRepo": true, "branch": "master", "detached": false, "upstream": null, "ahead": 0,
        "behind": 0, "hasRemote": false, "operation": null, "conflicts": [], "staged": [],
        "unstaged": [{"path": "a.ts", "status": "M"}], "untracked": [],
        "untrackedTruncated": false,
    })
}

fn servers() -> Value {
    json!([{"id": "srv1", "name": "Prod", "host": "10.0.0.1", "state": "online", "problem": null}])
}

fn overview() -> Value {
    json!({
        "reachable": true, "version": "1.2.3",
        "containers": [{"id": "c1", "name": "web", "image": "nginx", "state": "running",
                        "status": "Up 2 hours", "health": "healthy"}],
        "stacks": [], "problems": [], "lastBackup": null,
    })
}

fn is_connected(view: &AppView) -> bool {
    view.connection
        .as_ref()
        .is_some_and(|c| c.phase == ConnectionPhase::Connected)
}

async fn on_computer() -> World {
    let world = signed_in().await;
    world.computer.answer("projects.list", projects());
    world.computer.answer("terminals.list", terminals());
    world.engine.connect(5);
    world.until(|v| v.projects.len() == 2, "the projects").await;
    world
}

/// The phone is locked for longer than the link is kept.
async fn lock(world: &World) {
    world
        .engine
        .lifecycle(AppLifecycle::Backgrounded { grace_ms: 0 });
    world.until(|v| !v.hub_connected, "the link let go").await;
}

fn unlock(world: &World) {
    world.engine.lifecycle(AppLifecycle::Foregrounded);
}

fn saved(world: &World) -> Option<String> {
    world.store.get(PLACE.to_owned())
}

async fn until_saved(world: &World, check: impl Fn(&str) -> bool, label: &str) {
    for _ in 0..800 {
        if saved(world).is_some_and(|s| check(&s)) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    panic!("timed out waiting for {label}: {:?}", saved(world));
}

async fn in_terminal() -> World {
    let world = on_computer().await;
    world.engine.show_tab("project:clis".into());
    world.engine.open_project(Some("shop".into()));
    world.engine.open_section(Some(Section::Clis));
    world.until(|v| !v.terminals.is_empty(), "the CLIs").await;
    world.engine.open_terminal("t1".into());
    world.until(|v| v.terminal.is_some(), "the terminal").await;
    until_saved(&world, |s| s.contains("t1"), "the terminal kept").await;
    world
}

#[tokio::test(flavor = "multi_thread")]
async fn unlocking_the_phone_comes_back_to_the_open_terminal() {
    let world = in_terminal().await;

    lock(&world).await;
    unlock(&world);

    let view = world
        .until(|v| v.terminal.is_some(), "the terminal again")
        .await;
    assert!(is_connected(&view));
    assert_eq!(view.selected_project.as_deref(), Some("shop"));
    let terminal = view.terminal.unwrap();
    assert_eq!(terminal.session_id, "t1");
    // Opened with the list at hand, so it has its name and not an empty bar.
    assert_eq!(terminal.title, "Claude");
}

#[tokio::test(flavor = "multi_thread")]
async fn while_it_reconnects_the_computer_is_on_show_and_not_the_list_of_computers() {
    let world = in_terminal().await;
    let before = world.views.0.lock().unwrap().len();

    lock(&world).await;
    unlock(&world);
    world.until(|v| v.terminal.is_some(), "back").await;

    let views = world.views.0.lock().unwrap();
    assert!(views[before..].iter().all(|v| v.connection.is_some()));
}

#[tokio::test(flavor = "multi_thread")]
async fn opening_the_app_after_the_phone_ended_it_comes_back_to_the_open_terminal() {
    let world = in_terminal().await;

    let again = opened_again(&world);
    let place = again.engine.saved_place();
    assert_eq!(place.tab.as_deref(), Some("project:clis"));
    assert!(place.on_computer);

    let view = again.until(|v| v.terminal.is_some(), "the terminal").await;
    assert_eq!(view.terminal.unwrap().session_id, "t1");
    assert_eq!(view.selected_project.as_deref(), Some("shop"));
    let views = again.views.0.lock().unwrap();
    assert!(
        views
            .iter()
            .filter(|v| v.auth == AuthState::SignedIn)
            .all(|v| v.connection.is_some())
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_terminal_that_is_gone_leaves_its_project_open() {
    let world = in_terminal().await;
    lock(&world).await;
    world.computer.answer("terminals.list", json!([]));

    unlock(&world);
    let view = world
        .until(
            |v| is_connected(v) && v.project_page.project.is_some() && !v.terminals_loading,
            "the project",
        )
        .await;

    assert!(view.terminal.is_none());
    assert_eq!(view.error, None);
    until_saved(&world, |s| !s.contains("t1"), "the terminal forgotten").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_project_that_is_gone_leaves_the_computer_open() {
    let world = in_terminal().await;
    lock(&world).await;
    world.computer.answer("projects.list", json!([]));

    unlock(&world);
    world
        .until(
            |v| is_connected(v) && !v.projects_loading && v.selected_project.is_none(),
            "no project",
        )
        .await;
    until_saved(&world, |s| !s.contains("shop"), "the project forgotten").await;
    assert!(world.latest().unwrap().terminal.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn an_open_diff_comes_back_on_its_tab_of_git() {
    let world = on_computer().await;
    world.computer.answer("git.state", git_state());
    world.computer.answer(
        "git.diff",
        json!({"path": "a.ts", "binary": false, "tooLarge": false, "lines": []}),
    );
    world.engine.open_project(Some("shop".into()));
    world.engine.open_section(Some(Section::Git));
    world.until(|v| v.git.state.is_some(), "the changes").await;
    world
        .engine
        .open_git_diff("a.ts".into(), GitGroup::Unstaged);
    until_saved(&world, |s| s.contains("a.ts"), "the diff kept").await;

    lock(&world).await;
    unlock(&world);

    let view = world.until(|v| v.git.diff.is_some(), "the diff").await;
    let diff = view.git.diff.unwrap();
    assert_eq!(
        (diff.path.as_str(), diff.group),
        ("a.ts", GitGroup::Unstaged)
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn the_tab_of_git_comes_back() {
    let world = on_computer().await;
    world.computer.answer("git.state", git_state());
    world.engine.open_project(Some("shop".into()));
    world.engine.git_show_tab(GitTab::Branches);
    until_saved(&world, |s| s.contains("Branches"), "the tab kept").await;

    let again = opened_again(&world);

    again
        .until(|v| v.git.tab == GitTab::Branches, "the branches")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_servers_logs_come_back_over_the_server() {
    let world = on_computer().await;
    world.computer.answer("deploy.servers", servers());
    world.computer.answer("deploy.overview", overview());
    world.engine.open_section(Some(Section::Deploy));
    world
        .until(|v| !v.deploy.servers.is_empty(), "the servers")
        .await;
    world.engine.deploy_open_server("srv1".into());
    world
        .until(
            |v| v.deploy.server.as_ref().is_some_and(|s| !s.loading),
            "the server",
        )
        .await;
    world.engine.deploy_open_logs("c1".into());
    until_saved(&world, |s| s.contains("c1"), "the logs kept").await;

    lock(&world).await;
    unlock(&world);

    let view = world.until(|v| v.deploy.logs.is_some(), "the logs").await;
    assert_eq!(view.deploy.server.unwrap().name, "Prod");
    assert_eq!(view.deploy.logs.unwrap().name, "web");
}

#[tokio::test(flavor = "multi_thread")]
async fn an_open_task_comes_back() {
    let world = on_computer().await;
    world.engine.open_project(Some("shop".into()));
    world.engine.tasks_open_task("T001".into());
    until_saved(&world, |s| s.contains("T001"), "the task kept").await;

    lock(&world).await;
    unlock(&world);

    let view = world
        .until(|v| v.tasks.open_task.is_some(), "the task")
        .await;
    assert_eq!(view.tasks.open_task.as_deref(), Some("T001"));
}

#[tokio::test(flavor = "multi_thread")]
async fn an_open_board_comes_back_with_no_computer() {
    let world = signed_in().await;
    world.engine.show_tab("boards".into());
    world.engine.boards(BoardIntent::OpenBoard { id: 42 });
    until_saved(&world, |s| s.contains("42"), "the board kept").await;

    let again = opened_again(&world);
    let place = again.engine.saved_place();
    assert_eq!(
        (place.tab.as_deref(), place.on_computer),
        (Some("boards"), false)
    );

    let view = again
        .until(
            |v| v.boards.board_loading || v.boards.board_problem.is_some(),
            "the board",
        )
        .await;
    assert!(view.connection.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn leaving_the_computer_is_remembered_too() {
    let world = in_terminal().await;

    world.engine.disconnect();
    world.until(|v| v.connection.is_none(), "left").await;
    until_saved(&world, |s| !s.contains("t1"), "the computer forgotten").await;

    let again = opened_again(&world);
    assert!(!again.engine.saved_place().on_computer);
    again
        .until(|v| v.hub_connected && !v.systems.is_empty(), "started")
        .await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(again.latest().unwrap().connection.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn going_elsewhere_while_it_comes_back_wins() {
    let world = in_terminal().await;
    lock(&world).await;
    world.computer.keep_silent_on("terminals.list");
    unlock(&world);
    world
        .until(|v| v.project_page.project.is_some(), "the project")
        .await;

    world.engine.show_tab("dashboard".into());
    world.engine.open_project(None);
    world
        .until(|v| v.selected_project.is_none(), "no project")
        .await;
    world.computer.answer_late("terminals.list", terminals());
    world.until(|v| !v.terminals.is_empty(), "the CLIs").await;
    tokio::time::sleep(Duration::from_millis(50)).await;

    assert!(world.latest().unwrap().terminal.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn signing_out_forgets_the_place() {
    let world = in_terminal().await;

    world.engine.sign_out();
    world
        .until(|v| v.auth == AuthState::SignedOut, "signed out")
        .await;

    assert_eq!(saved(&world), None);
}

#[tokio::test(flavor = "multi_thread")]
async fn nothing_secret_is_kept_in_the_place() {
    let world = connected().await;
    world.engine.show_tab("vault".into());
    world.engine.vault_open_entry("entry-1".into());
    until_saved(&world, |s| s.contains("vault"), "the tab kept").await;
    tokio::time::sleep(Duration::from_millis(30)).await;

    assert!(!saved(&world).unwrap().contains("entry-1"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_place_that_can_not_be_read_starts_the_app_afresh() {
    let world = signed_in().await;
    world.store.set(PLACE.to_owned(), "{not json".to_owned());

    let again = opened_again(&world);

    assert_eq!(again.engine.saved_place().tab, None);
    let view = again
        .until(|v| v.hub_connected && !v.systems.is_empty(), "started")
        .await;
    assert!(view.connection.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_place_the_app_never_came_out_of_is_given_up() {
    let world = in_terminal().await;
    // The page ends the app each time it opens, before it can go to the background.
    let mut place: Value = serde_json::from_str(&saved(&world).unwrap()).unwrap();
    place["tries"] = json!(3);
    world.store.set(PLACE.to_owned(), place.to_string());

    let again = opened_again(&world);
    let place = again.engine.saved_place();

    assert_eq!((place.tab, place.on_computer), (None, false));
    let view = again
        .until(|v| v.hub_connected && !v.systems.is_empty(), "started")
        .await;
    assert!(view.connection.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn with_no_connection_it_says_so_and_trying_again_comes_back() {
    let world = in_terminal().await;
    world
        .backend
        .down
        .store(true, std::sync::atomic::Ordering::SeqCst);

    let again = opened_again(&world);
    let view = again
        .until(
            |v| {
                v.connection
                    .as_ref()
                    .is_some_and(|c| c.phase == ConnectionPhase::Failed)
            },
            "the failure",
        )
        .await;
    let connection = view.connection.unwrap();
    assert_eq!(connection.system_name, "Sam's desk");
    assert!(connection.error.is_some());

    world
        .backend
        .down
        .store(false, std::sync::atomic::Ordering::SeqCst);
    again.engine.connect(connection.system_id);

    let view = again.until(|v| v.terminal.is_some(), "the terminal").await;
    let names: Vec<&SystemView> = view.systems.iter().collect();
    assert_eq!(names.len(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_tapped_notification_goes_where_it_is_about_and_not_to_the_terminal() {
    let world = in_terminal().await;
    lock(&world).await;

    world
        .engine
        .notification_tapped(None, "tasks".into(), Some("api".into()), None);
    unlock(&world);

    let view = world
        .until(|v| v.project_page.project.is_some(), "the project")
        .await;
    assert_eq!(view.selected_project.as_deref(), Some("api"));
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(world.latest().unwrap().terminal.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn an_open_monitor_comes_back_once_the_list_is_read() {
    let world = signed_in().await;
    world.backend.answer(
        "/api/v1/cloud-monitors",
        json!({"items": [
            {"id": 7, "name": "Shop", "paused": false, "canWrite": true,
             "status": {"verdict": "up", "latencyMs": 80, "uptime24h": 1.0, "problem": null}},
        ]}),
    );
    world.engine.open_section(Some(Section::Monitoring));
    world
        .until(|v| !v.monitoring.cloud.is_empty(), "the list")
        .await;
    world.engine.monitor_open("7".into());
    until_saved(&world, |s| s.contains(r#""monitor":"7""#), "the monitor").await;

    let again = opened_again(&world);
    again.engine.open_section(Some(Section::Monitoring));

    again
        .until(|v| v.monitoring.detail.is_some(), "the monitor again")
        .await;
}
