mod common;

use common::{World, connected};
use runova_ffi::view::{ComputerItemView, LimitState, ProviderState, Section, UsageBarView};
use serde_json::{Value, json};

fn system() -> Value {
    json!({
        "cpuModel": "Ryzen 9",
        "cpuCoreCount": 16,
        "cpuPercent": 12.5,
        "memPercent": 50.0,
        "memUsedBytes": 8u64 * 1024 * 1024 * 1024,
        "memTotalBytes": 16u64 * 1024 * 1024 * 1024,
        "netRxBytesPerSec": 1536 * 1024,
        "netTxBytesPerSec": 2048,
    })
}

fn bar() -> Value {
    json!({
        "agents": {"working": 2, "waiting": 1, "finished": 0, "idle": 3},
        "terminals": 4,
        "relays": {"running": 1, "paused": 0, "scheduled": 1, "needsYou": 1},
        "transfers": 2,
        "sync": {"needsSignIn": false, "conflicts": 2, "phase": "idle", "keysNeeded": 0},
        "github": {"login": "sam", "signedIn": true, "checkFailed": false},
        "docker": {"running": 2, "total": 5},
        "android": {"running": 1, "booting": 1},
        "keepAwake": {"mode": "agent", "awake": true, "busy": ["agents", "sftp"]},
    })
}

fn usage() -> Value {
    json!({
        "limits": [
            {"providerId": "claude-code", "name": "Claude", "plan": "Max", "state": "ok", "problem": null,
             "windows": [{"label": "5 hours", "percent": 25.0, "resetInMs": 11_520_000}]},
            {"providerId": "codex", "name": "Codex", "plan": null, "state": "stale", "problem": "Offline",
             "windows": [{"label": "Week", "percent": 90.0, "resetInMs": null}]},
            {"providerId": "cursor", "name": "Cursor", "plan": null, "state": "unavailable", "problem": "Signed out", "windows": []},
            {"providerId": "x", "name": "X", "plan": null, "state": "estimate", "problem": null, "windows": []},
        ],
        "providers": [
            {"providerId": "claude-code", "name": "Claude", "status": "ok", "error": null,
             "todayUsd": 1.5, "weekUsd": 10.0, "monthUsd": null, "series": [1.0, 2.0]},
            {"providerId": "codex", "name": "Codex", "status": "connect", "error": null,
             "todayUsd": null, "weekUsd": null, "monthUsd": null, "series": []},
            {"providerId": "cursor", "name": "Cursor", "status": "error", "error": "Bad key",
             "todayUsd": null, "weekUsd": null, "monthUsd": null, "series": []},
        ],
    })
}

async fn on_status() -> World {
    let world = connected().await;
    world.computer.answer("status.system", system());
    world.computer.answer("status.usage", usage());
    world.engine.open_section(Some(Section::Status));
    world
        .until(
            |v| v.status.system.is_some() && !v.status.limits.is_empty(),
            "the status",
        )
        .await;
    world
}

#[tokio::test(flavor = "multi_thread")]
async fn the_computers_numbers_arrive_ready_to_read() {
    let world = on_status().await;

    let system = world.latest().unwrap().status.system.unwrap();

    assert_eq!(system.cpu_percent, 12.5);
    assert_eq!(system.cpu_label, "12.5%");
    assert_eq!(system.cpu_detail, "Ryzen 9, 16 cores");
    assert_eq!(system.mem_label, "8 GB of 16 GB");
    assert_eq!(system.net_down_label, "1.5 MB/s");
    assert_eq!(system.net_up_label, "2 KB/s");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_rest_of_the_status_bar_arrives_ready_to_read_in_its_order() {
    let world = connected().await;
    world.computer.answer("status.system", system());
    world.computer.answer("status.bar", bar());

    world.engine.open_section(Some(Section::Status));
    let view = world
        .until(|v| !v.status.computer.is_empty(), "the list")
        .await;

    let items = view.status.computer;
    let ids: Vec<&str> = items.iter().map(|i| i.id.as_str()).collect();
    assert_eq!(
        ids,
        [
            "agents",
            "relay",
            "transfers",
            "terminals",
            "sync",
            "github",
            "docker",
            "android",
            "keep-awake"
        ]
    );
    assert_eq!(items[0].value, "1 waiting on you, 2 working, 3 idle");
    assert!(items[0].attention);
    assert_eq!(items[1].value, "1 needs you, 1 running, 1 scheduled");
    assert_eq!(items[2].value, "2 running");
    assert_eq!(items[3].value, "4 running");
    assert_eq!(items[4].value, "2 to review");
    assert_eq!(items[5].value, "@sam");
    assert_eq!(items[6].value, "2 running");
    assert_eq!(items[7].value, "1 running");
    assert_eq!(items[7].detail.as_deref(), Some("1 starting"));
    assert_eq!(items[8].value, "Awake now");
    assert_eq!(
        items[8].detail.as_deref(),
        Some("Set to Agent, awake for an agent at work, file transfers")
    );
}

async fn list_of(bar: Value) -> Vec<ComputerItemView> {
    let world = connected().await;
    world.computer.answer("status.bar", bar);
    world.engine.open_section(Some(Section::Status));
    world
        .until(|v| !v.status.computer.is_empty(), "the list")
        .await
        .status
        .computer
}

fn found<'a>(items: &'a [ComputerItemView], id: &str) -> &'a ComputerItemView {
    items.iter().find(|i| i.id == id).expect(id)
}

#[tokio::test(flavor = "multi_thread")]
async fn runs_show_what_they_use_and_where_to_reach_them() {
    let items = list_of(json!({"windowOpen": true, "plans": [], "runs": [
        {"id": "s1", "title": "dev", "state": "running", "cpuPercent": 12.0, "memBytes": 1048576,
         "urls": ["http://localhost:3000/", "http://localhost:4000/"], "device": "Pixel 8"},
        {"id": "s2", "title": "worker", "state": "starting", "cpuPercent": null, "memBytes": null, "urls": [], "device": null},
        {"id": "s3", "title": "", "state": "idle", "urls": []},
        {"id": "s4", "title": "api", "state": "paused", "urls": []},
    ]}))
    .await;

    let dev = found(&items, "run:s1");
    assert_eq!(dev.title, "dev");
    assert_eq!(dev.value, "Running");
    let detail = dev.detail.as_deref().expect("detail");
    assert!(detail.contains("CPU"), "{detail}");
    assert!(detail.contains("localhost:3000"), "{detail}");
    assert!(!detail.contains("http"), "{detail}");
    assert!(detail.ends_with("Pixel 8"), "{detail}");
    assert_eq!(found(&items, "run:s2").value, "Starting");
    assert_eq!(found(&items, "run:s2").detail, None);
    assert_eq!(found(&items, "run:s3").title, "Run");
    assert_eq!(found(&items, "run:s3").value, "Finished");
    assert_eq!(found(&items, "run:s4").value, "Paused");
}

#[tokio::test(flavor = "multi_thread")]
async fn relay_plans_count_up_and_call_for_attention_when_finished() {
    let items = list_of(json!({"windowOpen": true, "runs": [], "plans": [
        {"key": "split:a", "kind": "split", "projectName": "Shop", "status": "running", "elapsedMs": 65000, "error": null},
        {"key": "revise:b", "kind": "revise", "projectName": "", "status": "running", "elapsedMs": 9000, "error": null},
        {"key": "catch-up:c", "kind": "catch-up", "projectName": "Blog", "status": "done", "elapsedMs": 1, "error": null},
        {"key": "split:d", "kind": "split", "projectName": "Api", "status": "failed", "elapsedMs": 1, "error": "out of credit"},
        {"key": "split:e", "kind": "split", "projectName": "Mail", "status": "failed", "elapsedMs": 1, "error": null},
        {"key": "split:f", "kind": "split", "projectName": "Shop", "status": "questions", "elapsedMs": 1, "error": null},
    ]}))
    .await;

    assert_eq!(found(&items, "plan:split:a").value, "Splitting 1:05");
    assert!(!found(&items, "plan:split:a").attention);
    assert_eq!(found(&items, "plan:revise:b").value, "Revising 0:09");
    assert!(
        found(&items, "plan:revise:b")
            .detail
            .as_deref()
            .expect("detail")
            .contains("a project")
    );
    assert_eq!(found(&items, "plan:catch-up:c").value, "Tasks ready");
    assert!(found(&items, "plan:catch-up:c").attention);
    let failed = found(&items, "plan:split:d");
    assert_eq!(failed.value, "Planning failed");
    assert!(
        failed
            .detail
            .as_deref()
            .expect("detail")
            .ends_with("out of credit")
    );
    assert!(
        found(&items, "plan:split:e")
            .detail
            .as_deref()
            .expect("detail")
            .ends_with("no answer")
    );
    let asking = found(&items, "plan:split:f");
    assert_eq!(asking.value, "Planner asks");
    assert!(asking.attention);
    assert!(
        asking
            .detail
            .as_deref()
            .expect("detail")
            .contains("questions about Shop")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn plans_and_runs_sit_after_relay_like_the_desktop() {
    let items = list_of(json!({
        "relays": {"running": 1, "paused": 0, "scheduled": 0, "needsYou": 0},
        "terminals": 1, "windowOpen": true,
        "plans": [{"key": "k", "kind": "split", "projectName": "P", "status": "running", "elapsedMs": 0, "error": null}],
        "runs": [{"id": "r", "title": "dev", "state": "running", "urls": []}],
    }))
    .await;

    let ids: Vec<&str> = items.iter().map(|i| i.id.as_str()).collect();
    assert_eq!(ids, ["agents", "relay", "plan:k", "run:r", "terminals"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_closed_window_says_why_runs_are_missing() {
    let items = list_of(json!({"windowOpen": false, "runs": [], "plans": []})).await;

    let hint = found(&items, "window");
    assert_eq!(hint.value, "No window open");
    assert!(
        hint.detail
            .as_deref()
            .expect("detail")
            .contains("Open Runova")
    );
    assert!(!hint.attention);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_computer_too_old_to_say_shows_no_hint() {
    let items = list_of(json!({"terminals": 1})).await;

    assert!(items.iter().all(|i| i.id != "window"));
}

#[tokio::test(flavor = "multi_thread")]
async fn what_the_computer_lacks_stays_off_the_list() {
    let world = connected().await;
    world.computer.answer(
        "status.bar",
        json!({"agents": {"working": 0, "waiting": 0, "finished": 0, "idle": 0}, "terminals": 0,
               "relays": {"running": 0, "paused": 0, "scheduled": 0, "needsYou": 0}, "transfers": 0,
               "sync": null, "github": null, "docker": null, "android": null,
               "keepAwake": {"mode": "off", "awake": false, "busy": []}}),
    );

    world.engine.open_section(Some(Section::Status));
    let view = world
        .until(|v| !v.status.computer.is_empty(), "the list")
        .await;

    let items = view.status.computer;
    let ids: Vec<&str> = items.iter().map(|i| i.id.as_str()).collect();
    assert_eq!(ids, ["agents", "keep-awake"]);
    assert_eq!(items[0].value, "None running");
    assert_eq!(items[1].value, "Sleep allowed");
    assert_eq!(items[1].detail.as_deref(), Some("Set to Off"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_github_check_that_failed_keeps_the_login_and_says_so() {
    let world = connected().await;
    world.computer.answer(
        "status.bar",
        json!({"github": {"login": "sam", "signedIn": true, "checkFailed": true}}),
    );

    world.engine.open_section(Some(Section::Status));
    let view = world
        .until(
            |v| v.status.computer.iter().any(|i| i.id == "github"),
            "the list",
        )
        .await;

    let github = view
        .status
        .computer
        .iter()
        .find(|i| i.id == "github")
        .unwrap();
    assert_eq!(github.value, "@sam");
    assert_eq!(github.detail.as_deref(), Some("Couldn't check it just now"));
}

#[tokio::test(flavor = "multi_thread")]
async fn sync_says_the_most_pressing_thing() {
    let cases = [
        (
            json!({"needsSignIn": true, "conflicts": 2, "phase": "error", "keysNeeded": 1}),
            "Sign in again",
            true,
        ),
        (
            json!({"needsSignIn": false, "conflicts": 0, "phase": "syncing", "keysNeeded": 0}),
            "Syncing",
            false,
        ),
        (
            json!({"needsSignIn": false, "conflicts": 0, "phase": "offline", "keysNeeded": 0}),
            "Offline",
            false,
        ),
        (
            json!({"needsSignIn": false, "conflicts": 0, "phase": "error", "keysNeeded": 0}),
            "Sync stopped",
            true,
        ),
        (
            json!({"needsSignIn": false, "conflicts": 0, "phase": "idle", "keysNeeded": 1}),
            "Key needed",
            false,
        ),
        (
            json!({"needsSignIn": false, "conflicts": 0, "phase": "idle", "keysNeeded": 0}),
            "Synced",
            false,
        ),
    ];
    for (sync, label, attention) in cases {
        let world = connected().await;
        world.computer.answer("status.bar", json!({"sync": sync}));
        world.engine.open_section(Some(Section::Status));
        let view = world
            .until(
                |v| v.status.computer.iter().any(|i| i.id == "sync"),
                "the list",
            )
            .await;
        let line = view
            .status
            .computer
            .iter()
            .find(|i| i.id == "sync")
            .unwrap()
            .clone();
        assert_eq!(line.value, label);
        assert_eq!(line.attention, attention);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_computer_that_cannot_answer_the_list_shows_no_error() {
    let world = connected().await;
    world.computer.answer("status.system", system());
    world
        .computer
        .refuse("status.bar", "unknown-method", "Unknown method.");

    world.engine.open_section(Some(Section::Status));
    world
        .until(|v| v.status.system.is_some(), "the numbers")
        .await;
    world
        .until(
            |_| world.computer.params_of("status.bar").len() >= 2,
            "asked twice",
        )
        .await;

    let view = world.latest().unwrap();
    assert_eq!(view.error, None);
    assert!(view.status.computer.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn each_limit_says_how_it_was_read() {
    let world = on_status().await;

    let limits = world.latest().unwrap().status.limits;

    let states: Vec<LimitState> = limits.iter().map(|l| l.state).collect();
    assert_eq!(
        states,
        [
            LimitState::Ok,
            LimitState::Stale,
            LimitState::Unavailable,
            LimitState::Estimate
        ]
    );
    assert_eq!(limits[0].plan.as_deref(), Some("Max"));
    assert_eq!(limits[0].windows[0].percent_label, "25%");
    assert_eq!(
        limits[0].windows[0].resets_label.as_deref(),
        Some("Resets in 3h 12m")
    );
    assert_eq!(limits[1].windows[0].resets_label, None);
    assert_eq!(limits[2].problem.as_deref(), Some("Signed out"));
}

#[tokio::test(flavor = "multi_thread")]
async fn each_provider_shows_what_it_cost() {
    let world = on_status().await;

    let providers = world.latest().unwrap().status.providers;

    assert_eq!(providers[0].state, ProviderState::Ok);
    assert_eq!(providers[0].today_label.as_deref(), Some("$1.50"));
    assert_eq!(providers[0].month_label, None);
    assert_eq!(providers[1].state, ProviderState::Connect);
    assert_eq!(providers[2].state, ProviderState::Error);
    assert_eq!(providers[2].error.as_deref(), Some("Bad key"));
}

#[tokio::test(flavor = "multi_thread")]
async fn daily_spend_reads_as_a_chart_that_ends_today() {
    let world = on_status().await;

    let providers = world.latest().unwrap().status.providers;
    let chart = providers[0].chart.clone().unwrap();

    assert_eq!(chart.title, "Daily spend");
    assert_eq!(chart.subtitle, "Last 2 days");
    assert_eq!(
        chart.bars,
        [
            UsageBarView {
                value: 1.0,
                axis: "Yesterday".into(),
                readout: "Yesterday: $1.00".into(),
            },
            UsageBarView {
                value: 2.0,
                axis: "Today".into(),
                readout: "Today: $2.00".into(),
            },
        ]
    );
    assert_eq!(chart.max, 2.0);
    assert_eq!(chart.y_labels, ["$2", "$1", "$0"]);
    assert_eq!(chart.average, 1.5);
    assert_eq!(chart.summary, "Average $1.50 a day");
    assert_eq!(providers[1].chart, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_scale_rounds_up_and_a_quiet_fortnight_says_so() {
    let world = connected().await;
    world.computer.answer("status.system", system());
    let mut spent = vec![0.0; 14];
    spent[3] = 6.2;
    world.computer.answer(
        "status.usage",
        json!({"limits": [], "providers": [
            {"providerId": "a", "name": "A", "status": "ok", "error": null,
             "todayUsd": 0.0, "weekUsd": 0.0, "monthUsd": 6.2, "series": spent},
            {"providerId": "b", "name": "B", "status": "ok", "error": null,
             "todayUsd": 0.0, "weekUsd": 0.0, "monthUsd": 0.0, "series": vec![0.0; 14]},
            {"providerId": "c", "name": "C", "status": "ok", "error": null,
             "todayUsd": 0.3, "weekUsd": 0.3, "monthUsd": 0.3, "series": [0.3]},
        ]}),
    );
    world.engine.open_section(Some(Section::Status));

    let providers = world
        .until(|v| v.status.providers.len() == 3, "the providers")
        .await
        .status
        .providers;
    let busy = providers[0].chart.clone().unwrap();
    let quiet = providers[1].chart.clone().unwrap();
    let single = providers[2].chart.clone().unwrap();

    assert_eq!(busy.subtitle, "Last 14 days");
    assert_eq!(busy.bars[0].axis, "13 days ago");
    assert_eq!(busy.bars[3].readout, "10 days ago: $6.20");
    assert_eq!(busy.max, 8.0);
    assert_eq!(busy.y_labels, ["$8", "$4", "$0"]);
    assert_eq!(quiet.max, 1.0);
    assert_eq!(quiet.y_labels, ["$1", "$0.50", "$0"]);
    assert_eq!(quiet.summary, "Nothing spent in these 14 days");
    assert_eq!(single.subtitle, "Today");
    assert_eq!(single.y_labels, ["$0.40", "$0.20", "$0"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_computer_refreshes_often_and_usage_rarely() {
    let world = on_status().await;

    world
        .until(
            |_| world.computer.params_of("status.system").len() >= 5,
            "system samples",
        )
        .await;

    assert!(world.computer.params_of("status.usage").len() < 3);
}

#[tokio::test(flavor = "multi_thread")]
async fn nothing_is_asked_once_the_screen_closes() {
    let world = on_status().await;
    let asked = || world.computer.params_of("status.system").len();

    world.engine.open_section(None);
    tokio::time::sleep(std::time::Duration::from_millis(60)).await;
    let after_closing = asked();
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;

    assert_eq!(asked(), after_closing);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_provider_opens_and_closes_its_detail() {
    let world = on_status().await;

    world.engine.open_usage_provider("codex".into());
    world
        .until(
            |v| v.status.detail.as_deref() == Some("codex"),
            "the detail",
        )
        .await;

    world.engine.close_usage_provider();
    world.until(|v| v.status.detail.is_none(), "closed").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn leaving_the_computer_forgets_its_numbers() {
    let world = on_status().await;

    world.engine.disconnect();

    let view = world
        .until(|v| v.connection.is_none(), "disconnected")
        .await;
    assert!(view.status.system.is_none());
    assert!(view.status.limits.is_empty());
    assert!(view.status.computer.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn connected_gitlab_servers_get_a_row_of_their_own() {
    let cases = [
        (
            json!({"hosts": ["git.acme.dev"], "locked": false, "attention": 0}),
            "git.acme.dev",
            None,
            false,
        ),
        (
            json!({"hosts": ["gitlab.com", "git.acme.dev"], "locked": false, "attention": 1}),
            "2 servers",
            Some("A token needs a look on the computer"),
            true,
        ),
        (
            json!({"hosts": ["gitlab.com"], "locked": true, "attention": 0}),
            "gitlab.com",
            Some("Locked until the Servers passkey is entered"),
            false,
        ),
    ];
    for (gitlab, value, detail, attention) in cases {
        let world = connected().await;
        world
            .computer
            .answer("status.bar", json!({"github": null, "gitlab": gitlab}));
        world.engine.open_section(Some(Section::Status));
        let view = world
            .until(
                |v| v.status.computer.iter().any(|i| i.id == "gitlab"),
                "the list",
            )
            .await;
        let row = view
            .status
            .computer
            .iter()
            .find(|i| i.id == "gitlab")
            .unwrap();
        assert_eq!(row.title, "GitLab");
        assert_eq!(row.value, value);
        assert_eq!(row.detail.as_deref(), detail);
        assert_eq!(row.attention, attention);
    }
}
