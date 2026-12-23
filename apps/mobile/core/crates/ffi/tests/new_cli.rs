//! Starting a CLI on the computer from a project's page: what is installed there is offered, and
//! the one picked opens on the phone.

mod common;

use common::{World, signed_in};
use runova_ffi::view::AppView;
use serde_json::{Value, json};
use std::time::Duration;

fn choices() -> Value {
    json!([
        {"id": "codex-cli", "name": "Codex CLI", "isDefault": true},
        {"id": "claude-code", "name": "Claude Code CLI", "isDefault": false}
    ])
}

async fn in_project() -> World {
    let world = signed_in().await;
    world.computer.answer(
        "projects.list",
        json!([
            {"id": "shop", "name": "Shop", "tags": [], "pinned": false, "archived": false},
            {"id": "api", "name": "API", "tags": [], "pinned": false, "archived": false}
        ]),
    );
    world.computer.answer("terminals.list", json!([]));
    world.computer.answer("clis.choices", choices());
    world.computer.answer(
        "clis.start",
        json!({"sessionId": "tab-9", "title": "Codex CLI · from phone"}),
    );
    world.computer.answer(
        "terminals.follow",
        json!({"cols": 80, "rows": 24, "data": ""}),
    );
    world.engine.connect(5);
    world.until(|v| v.projects.len() == 2, "the projects").await;
    world.engine.open_project(Some("shop".into()));
    world
        .until(|v| v.project_page.project.is_some(), "the page")
        .await;
    world
}

fn offered(view: &AppView) -> usize {
    view.cli_list
        .new_cli
        .as_ref()
        .map_or(0, |n| n.choices.len())
}

async fn choosing() -> World {
    let world = in_project().await;
    world.engine.clis_new();
    world.until(|v| offered(v) == 2, "the choices").await;
    world
}

#[tokio::test(flavor = "multi_thread")]
async fn a_project_offers_the_clis_installed_on_the_computer() {
    let world = in_project().await;
    assert!(world.latest().unwrap().cli_list.can_start);

    world.engine.clis_new();
    let view = world.until(|v| offered(v) == 2, "the choices").await;

    let new_cli = view.cli_list.new_cli.unwrap();
    assert!(!new_cli.loading);
    assert_eq!(new_cli.project_name, "Shop");
    assert_eq!(new_cli.message, None);
    let first = &new_cli.choices[0];
    assert_eq!(
        (first.id.as_str(), first.name.as_str(), first.is_default),
        ("codex-cli", "Codex CLI", true)
    );
    assert_eq!(
        world.computer.params_of("clis.choices"),
        vec![Some(json!({"projectId": "shop"}))]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn without_a_project_there_is_nowhere_to_start_one() {
    let world = in_project().await;
    world.engine.open_project(None);
    world
        .until(|v| !v.cli_list.can_start, "no project open")
        .await;

    world.engine.clis_new();
    tokio::time::sleep(Duration::from_millis(50)).await;

    assert!(world.latest().unwrap().cli_list.new_cli.is_none());
    assert!(world.computer.params_of("clis.choices").is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn the_one_picked_starts_in_the_project_and_opens() {
    let world = choosing().await;
    let asked = world.computer.params_of("terminals.list").len();

    world.engine.clis_start("codex-cli".into());
    let view = world.until(|v| v.terminal.is_some(), "the terminal").await;

    let terminal = view.terminal.unwrap();
    assert_eq!(terminal.session_id, "tab-9");
    assert_eq!(terminal.title, "Codex CLI · from phone");
    assert_eq!(terminal.detail.as_deref(), Some("Shop · Codex"));
    assert!(view.cli_list.new_cli.is_none());
    assert_eq!(
        world.computer.params_of("clis.start"),
        vec![Some(json!({"projectId": "shop", "cliId": "codex-cli"}))]
    );
    // Closing the terminal goes back to a list that already has it.
    for _ in 0..200 {
        if world.computer.params_of("terminals.list").len() > asked {
            return;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    panic!("the list was not asked for again");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_second_tap_does_not_start_a_second_one() {
    let world = choosing().await;
    world.computer.keep_silent_on("clis.start");

    world.engine.clis_start("codex-cli".into());
    world.engine.clis_start("claude-code".into());
    let view = world
        .until(
            |v| {
                v.cli_list
                    .new_cli
                    .as_ref()
                    .is_some_and(|n| n.starting.is_some())
            },
            "the start",
        )
        .await;
    tokio::time::sleep(Duration::from_millis(50)).await;

    assert_eq!(
        view.cli_list.new_cli.unwrap().starting.as_deref(),
        Some("codex-cli")
    );
    assert_eq!(world.computer.params_of("clis.start").len(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn one_that_would_not_start_says_why_and_can_be_tried_again() {
    let world = choosing().await;
    world
        .computer
        .refuse("clis.start", "failed", "The terminal could not start.");

    world.engine.clis_start("codex-cli".into());
    let view = world
        .until(
            |v| {
                v.cli_list
                    .new_cli
                    .as_ref()
                    .is_some_and(|n| n.message.is_some())
            },
            "the reason",
        )
        .await;

    let new_cli = view.cli_list.new_cli.unwrap();
    assert_eq!(
        new_cli.message.as_deref(),
        Some("The terminal could not start.")
    );
    assert_eq!(new_cli.starting, None);
    assert_eq!(new_cli.choices.len(), 2);
    assert!(view.terminal.is_none());
    assert_eq!(view.error, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn an_older_computer_asks_for_its_update() {
    let world = in_project().await;
    world.computer.refuse(
        "clis.choices",
        "unknown-method",
        "This computer does not know that command.",
    );

    world.engine.clis_new();
    let view = world
        .until(
            |v| v.cli_list.new_cli.as_ref().is_some_and(|n| !n.loading),
            "the answer",
        )
        .await;

    assert_eq!(
        view.cli_list.new_cli.unwrap().message.as_deref(),
        Some("Update Runova on this computer to start CLIs from here.")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_computer_with_none_installed_says_so() {
    let world = in_project().await;
    world.computer.answer("clis.choices", json!([]));

    world.engine.clis_new();
    let view = world
        .until(
            |v| v.cli_list.new_cli.as_ref().is_some_and(|n| !n.loading),
            "the answer",
        )
        .await;

    assert_eq!(
        view.cli_list.new_cli.unwrap().message.as_deref(),
        Some("No AI CLI is installed on this computer. Install one from Runova there first.")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn closing_the_choices_or_leaving_the_project_puts_them_away() {
    let world = choosing().await;
    world.engine.clis_new_close();
    world
        .until(|v| v.cli_list.new_cli.is_none(), "them closed")
        .await;

    world.engine.clis_new();
    world.until(|v| offered(v) == 2, "the choices again").await;
    world.engine.open_project(Some("api".into()));
    world
        .until(
            |v| v.selected_project.as_deref() == Some("api") && v.cli_list.new_cli.is_none(),
            "the other project",
        )
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn one_that_starts_after_the_choices_were_closed_does_not_take_over_the_screen() {
    let world = choosing().await;
    world.computer.keep_silent_on("clis.start");
    world.engine.clis_start("codex-cli".into());
    for _ in 0..200 {
        if !world.computer.params_of("clis.start").is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    world.engine.clis_new_close();
    world
        .until(|v| v.cli_list.new_cli.is_none(), "them closed")
        .await;
    let asked = world.computer.params_of("terminals.list").len();
    world.computer.answer(
        "terminals.list",
        json!([{"sessionId": "tab-9", "title": "Codex", "projectId": "shop",
                "cliId": "codex-cli", "status": null, "createdAt": 1}]),
    );

    world.computer.answer_late(
        "clis.start",
        json!({"sessionId": "tab-9", "title": "Codex CLI · from phone"}),
    );
    let view = world
        .until(|v| v.terminals.len() == 1, "it in the list")
        .await;

    assert!(view.terminal.is_none());
    assert!(world.computer.params_of("terminals.list").len() > asked);
}
