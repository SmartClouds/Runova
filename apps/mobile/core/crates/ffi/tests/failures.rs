//! Errors are told to the user in plain words: no URLs, library names or OS error codes.

mod common;

use common::*;
use runova_ffi::failures::{FailureKind, describe_failure};
use serde_json::json;
use std::sync::atomic::Ordering;

const RAW_NETWORK: [&str; 6] = [
    "could not reach the hub: IO error: failed to lookup address information: No address associated with hostname",
    "error sending request for url (https://runovahq.com/api/v1/remote-devices)",
    "could not reach Runova: error sending request for url (https://runovahq.com/connect/token)",
    "operation timed out",
    "Connection refused (os error 111)",
    "the connection to the hub closed",
];

#[test]
fn a_network_failure_says_the_phone_is_offline() {
    for raw in RAW_NETWORK {
        let problem = describe_failure(raw.to_owned());
        assert_eq!(problem.kind, FailureKind::Offline, "{raw}");
        assert_eq!(problem.title, "No connection", "{raw}");
        assert_eq!(
            problem.message,
            "Runova can't be reached right now. Check your internet connection and try again.",
            "{raw}"
        );
    }
}

#[test]
fn a_server_failure_blames_the_server_not_the_user() {
    for raw in [
        "HTTP status server error (502 Bad Gateway) for url (https://runovahq.com/api/v1/me)",
        "503 Service Unavailable",
    ] {
        let problem = describe_failure(raw.to_owned());
        assert_eq!(problem.kind, FailureKind::Server, "{raw}");
        assert_eq!(problem.title, "Runova is having trouble");
        assert_eq!(
            problem.message,
            "Something went wrong on our side. Try again in a moment."
        );
    }
}

#[test]
fn code_details_are_never_shown() {
    for raw in [
        "invalid type: integer `3`, expected a string at line 1 column 12",
        "thread 'tokio-runtime-worker' panicked at src/engine.rs:12:5",
        "Os { code: 13, kind: PermissionDenied, message: \"Access is denied.\" }",
        "missing field `items`",
        "the hub sent something that is not its protocol: expected value at line 1 column 1",
    ] {
        let problem = describe_failure(raw.to_owned());
        assert_eq!(problem.kind, FailureKind::General, "{raw}");
        assert_eq!(problem.title, "Something went wrong");
        assert_eq!(problem.message, "That didn't work. Try again in a moment.");
    }
}

#[test]
fn a_message_already_in_plain_words_is_kept() {
    let problem = describe_failure("That project is no longer on this computer.".into());
    assert_eq!(problem.kind, FailureKind::General);
    assert_eq!(problem.title, "Something went wrong");
    assert_eq!(
        problem.message,
        "That project is no longer on this computer."
    );
}

#[test]
fn a_lowercase_library_sentence_reads_as_a_sentence() {
    let problem = describe_failure("the phone fell behind this stream".into());
    assert_eq!(problem.message, "The phone fell behind this stream.");
}

#[test]
fn a_reason_starting_with_a_path_or_a_name_is_left_as_it_is() {
    for raw in [
        "src/main.rs: permission denied",
        "npm ERR! missing script: build",
        "origin/main is ahead by 2 commits",
    ] {
        assert_eq!(describe_failure(raw.to_owned()).message, raw);
    }
}

#[test]
fn a_lost_link_to_the_computer_is_named() {
    let problem = describe_failure("the connection to the computer closed".into());
    assert_eq!(problem.kind, FailureKind::Offline);
    assert_eq!(problem.title, "Connection lost");
    assert_eq!(
        problem.message,
        "The connection to the computer was lost. Connect again to carry on."
    );
}

#[test]
fn describing_a_described_problem_changes_nothing() {
    for raw in RAW_NETWORK.iter().copied().chain([
        "503 Service Unavailable",
        "missing field `items`",
        "the connection to the computer closed",
        "Give the branch a name.",
    ]) {
        let once = describe_failure(raw.to_owned());
        let twice = describe_failure(once.message.clone());
        assert_eq!(once, twice, "{raw}");
    }
}

#[test]
fn an_empty_message_still_says_something() {
    let problem = describe_failure("  ".into());
    assert_eq!(problem.message, "That didn't work. Try again in a moment.");
}

/// Connected to a computer with one project on it.
async fn with_a_project() -> World {
    let world = signed_in().await;
    world.computer.answer(
        "projects.list",
        json!([{"id": "api", "name": "API", "description": "", "tags": [],
                "agentType": "codex", "agentLabel": "Codex", "pinned": false,
                "archived": false, "hasRepository": true}]),
    );
    world.engine.connect(5);
    world
        .until(|v| !v.projects.is_empty(), "the projects")
        .await;
    world
}

#[tokio::test(flavor = "multi_thread")]
async fn a_raw_error_from_the_computer_reaches_the_screen_in_plain_words() {
    let world = with_a_project().await;
    world.computer.refuse(
        "projects.setArchived",
        "failed",
        "error sending request for url (https://api.example.com/v1/things)",
    );

    world.engine.project_set_archived("api".into(), true);
    let view = world.until(|v| v.error.is_some(), "the refusal").await;

    assert_eq!(
        view.error.as_deref(),
        Some("Runova can't be reached right now. Check your internet connection and try again.")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn an_error_can_be_put_away() {
    let world = with_a_project().await;
    world
        .computer
        .refuse("projects.setArchived", "failed", "That project is gone.");
    world.engine.project_set_archived("api".into(), true);
    world.until(|v| v.error.is_some(), "the refusal").await;

    world.engine.dismiss_error();

    world
        .until(|v| v.error.is_none(), "the error put away")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn no_connection_goes_away_once_runova_answers_again() {
    let world = signed_in().await;
    world.backend.down.store(true, Ordering::SeqCst);

    world.engine.refresh();
    let view = world
        .until(|v| v.error.is_some() && !v.systems_loading, "the failure")
        .await;
    assert_eq!(
        describe_failure(view.error.unwrap()).kind,
        FailureKind::Offline
    );

    world.backend.down.store(false, Ordering::SeqCst);
    world.engine.refresh();
    world
        .until(
            |v| v.error.is_none() && !v.systems_loading,
            "the error cleared",
        )
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_refusal_is_not_cleared_by_the_computers_loading() {
    let world = with_a_project().await;
    world
        .computer
        .refuse("projects.setArchived", "failed", "That project is gone.");
    world.engine.project_set_archived("api".into(), true);
    world.until(|v| v.error.is_some(), "the refusal").await;

    let before = world.views.0.lock().unwrap().len();
    world.engine.refresh();
    let reloaded = || {
        let views = world.views.0.lock().unwrap();
        views[before..].iter().any(|v| v.systems_loading)
    };
    let view = world
        .until(|v| !v.systems_loading && reloaded(), "the computers")
        .await;

    assert_eq!(view.error.as_deref(), Some("That project is gone."));
}
