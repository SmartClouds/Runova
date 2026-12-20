//! Monitoring as the desktop shows it: a summary of every monitor, a filter by state, cards with
//! their recent checks, and a monitor's own screen with its services, incidents and a day of
//! response times.

mod common;

use common::{connected, signed_in};
use jiff::{SignedDuration, Timestamp};
use runova_ffi::view::{
    MonitorCheckView, MonitorFactView, MonitorFilter, MonitorIncidentView, MonitorServiceView,
    MonitorState, Section,
};
use serde_json::{Value, json};

const CLOUD: &str = "/api/v1/cloud-monitors";

fn ago(minutes: i64) -> String {
    (Timestamp::now() - SignedDuration::from_mins(minutes)).to_string()
}

fn api() -> Value {
    json!({"id": "h1", "name": "API", "state": "pass", "paused": false, "latencyMs": 42,
        "uptime24h": 99.5, "headline": "All good", "samples": [40.0, 900.0],
        "address": "https://api.example.com/health", "serverLabel": "web-1", "version": "1.4.2",
        "intervalSec": 60, "checkedAgoMs": 90_000, "nextInMs": 30_000,
        "servicesTotal": 3, "servicesFailing": 1,
        "checks": [{"state": "pass", "latencyMs": 40}, {"state": "warn", "latencyMs": 900},
                   {"state": "unreachable", "latencyMs": null}]})
}

fn local(state: &str, id: &str, paused: bool, uptime: Option<f64>) -> Value {
    json!({"id": id, "name": id, "state": state, "paused": paused, "latencyMs": null,
        "uptime24h": uptime, "headline": null, "samples": []})
}

fn shop() -> Value {
    json!({"id": 7, "name": "Shop", "projectName": "Northwind", "environmentName": "Production",
        "url": "https://shop.example.com/health?key=secret", "intervalSec": 120,
        "paused": false, "canWrite": true,
        "status": {"verdict": "down", "state": "fail", "lastCheckedAt": ago(5), "latencyMs": null,
            "httpStatus": 503, "problem": "Timed out", "region": "Frankfurt", "confirming": false,
            "uptime24h": 0.9,
            "services": [{"key": "db", "status": "fail", "observedValue": null,
                "observedUnit": null, "message": "Too many connections"}]}})
}

fn cloud(items: Vec<Value>) -> Value {
    json!({ "items": items })
}

fn detail() -> Value {
    json!({"httpStatus": 200,
        "services": [
            {"key": "postgres:connection", "status": "pass", "reading": "12 ms", "message": null},
            {"key": "redis", "status": "fail", "reading": null, "message": "Connection refused"}],
        "incidents": [
            {"state": "fail", "summary": "Redis was down", "openedAgoMs": 3_600_000, "lastedMs": 600_000},
            {"state": "warn", "summary": "Slow answers", "openedAgoMs": 60_000, "lastedMs": null}],
        "latency": [{"p50": 40, "p95": 80}, {"p50": null, "p95": null}, {"p50": 60, "p95": 240}]})
}

fn fact(label: &str, value: &str) -> MonitorFactView {
    MonitorFactView {
        label: label.to_owned(),
        value: value.to_owned(),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_local_monitor_carries_what_the_desktop_card_shows() {
    let world = connected().await;
    world.computer.answer("monitoring.list", json!([api()]));
    world.backend.answer(CLOUD, cloud(vec![]));

    world.engine.open_section(Some(Section::Monitoring));
    let view = world
        .until(|v| !v.monitoring.local.is_empty(), "the list")
        .await;

    let api = &view.monitoring.local[0];
    assert_eq!(api.state_label, "Up");
    // Shown without its scheme, which says nothing on a phone.
    assert_eq!(api.address.as_deref(), Some("api.example.com/health"));
    assert_eq!(api.place.as_deref(), Some("web-1"));
    assert_eq!(api.version.as_deref(), Some("1.4.2"));
    assert_eq!(api.interval_label.as_deref(), Some("1m"));
    assert_eq!(api.checked_label.as_deref(), Some("Checked 1m ago"));
    assert_eq!(api.next_label.as_deref(), Some("Next check in 1m"));
    assert_eq!(api.services_label.as_deref(), Some("3 services, 1 failing"));
    assert_eq!(api.checks_label, "Last 3 checks");
    assert_eq!(
        api.checks,
        vec![
            MonitorCheckView {
                state: MonitorState::Up,
                latency_ms: Some(40.0)
            },
            MonitorCheckView {
                state: MonitorState::Degraded,
                latency_ms: Some(900.0)
            },
            MonitorCheckView {
                state: MonitorState::Down,
                latency_ms: None
            },
        ]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn an_older_computer_still_lists_its_monitors() {
    let world = connected().await;
    world.computer.answer(
        "monitoring.list",
        json!([{"id": "h1", "name": "API", "state": "pass", "paused": false, "latencyMs": 42,
            "uptime24h": 99.5, "headline": null, "samples": [40.0]}]),
    );
    world.backend.answer(CLOUD, cloud(vec![]));

    world.engine.open_section(Some(Section::Monitoring));
    let view = world
        .until(|v| !v.monitoring.local.is_empty(), "the list")
        .await;

    let api = &view.monitoring.local[0];
    assert_eq!(api.address, None);
    assert_eq!(api.checked_label, None);
    assert!(api.checks.is_empty());
    assert_eq!(api.checks_label, "No checks yet");
    assert_eq!(api.services_label, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn states_are_read_the_way_the_desktop_reads_them() {
    let world = connected().await;
    world.computer.answer(
        "monitoring.list",
        json!([
            local("warn", "a", false, None),
            local("unauthorized", "b", false, None),
            local("invalid", "c", false, None),
            local("locked", "d", false, None),
            local("pending", "e", false, None),
        ]),
    );
    world.backend.answer(CLOUD, cloud(vec![]));

    world.engine.open_section(Some(Section::Monitoring));
    let view = world
        .until(|v| v.monitoring.local.len() == 5, "the list")
        .await;

    let states: Vec<_> = view
        .monitoring
        .local
        .iter()
        .map(|m| (m.state, m.state_label.as_str()))
        .collect();
    assert_eq!(
        states,
        vec![
            (MonitorState::Degraded, "Degraded"),
            (MonitorState::Down, "Down"),
            (MonitorState::Down, "Down"),
            (MonitorState::Paused, "Paused"),
            (MonitorState::Unknown, "Waiting"),
        ]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn the_summary_counts_each_state_and_averages_the_watched_uptime() {
    let world = connected().await;
    world.computer.answer(
        "monitoring.list",
        json!([
            local("pass", "a", false, Some(99.5)),
            local("fail", "b", false, Some(90.0)),
            local("pass", "c", true, None),
        ]),
    );
    world.backend.answer(CLOUD, cloud(vec![shop()]));

    world.engine.open_section(Some(Section::Monitoring));
    let view = world
        .until(
            |v| v.monitoring.local.len() == 3 && !v.monitoring.cloud.is_empty(),
            "both lists",
        )
        .await;

    let summary = &view.monitoring.summary;
    assert_eq!(
        (summary.up, summary.degraded, summary.down, summary.paused),
        (1, 0, 2, 1)
    );
    // 99.5, 90 and the cloud's 90: the paused one is left out.
    assert_eq!(summary.uptime_label.as_deref(), Some("93.2%"));
    assert_eq!(summary.caption, "Uptime, last 24 hours, 3 of 4 watched");
    assert_eq!(summary.headline, "2 monitors down");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_filter_narrows_both_groups_and_says_when_nothing_is_left() {
    let world = connected().await;
    world.computer.answer(
        "monitoring.list",
        json!([
            local("pass", "a", false, None),
            local("fail", "b", false, None)
        ]),
    );
    world.backend.answer(CLOUD, cloud(vec![shop()]));
    world.engine.open_section(Some(Section::Monitoring));
    let view = world
        .until(
            |v| v.monitoring.local.len() == 2 && !v.monitoring.cloud.is_empty(),
            "both lists",
        )
        .await;
    let titles: Vec<_> = view
        .monitoring
        .groups
        .iter()
        .map(|g| (g.title.as_str(), g.monitors.len()))
        .collect();
    assert_eq!(titles, vec![("On this computer", 2), ("Runova Cloud", 1)]);

    world.engine.monitoring_filter(MonitorFilter::Down);
    let view = world
        .until(|v| v.monitoring.filter == MonitorFilter::Down, "down")
        .await;
    let ids: Vec<_> = view
        .monitoring
        .groups
        .iter()
        .flat_map(|g| g.monitors.iter().map(|m| m.id.as_str()))
        .collect();
    assert_eq!(ids, vec!["b", "7"]);
    assert_eq!(view.monitoring.empty_note, None);

    world.engine.monitoring_filter(MonitorFilter::Degraded);
    let view = world
        .until(
            |v| v.monitoring.filter == MonitorFilter::Degraded,
            "degraded",
        )
        .await;
    assert!(view.monitoring.groups.is_empty());
    assert_eq!(
        view.monitoring.empty_note.as_deref(),
        Some("No monitor is degraded right now.")
    );

    // A second tap on the chosen state shows every monitor again.
    world.engine.monitoring_filter(MonitorFilter::Degraded);
    let view = world
        .until(|v| v.monitoring.filter == MonitorFilter::All, "all again")
        .await;
    assert_eq!(view.monitoring.groups.len(), 2);
    assert_eq!(view.monitoring.empty_note, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn opening_a_local_monitor_reads_its_services_incidents_and_day() {
    let world = connected().await;
    world.computer.answer("monitoring.list", json!([api()]));
    world.computer.answer("monitoring.detail", detail());
    world.backend.answer(CLOUD, cloud(vec![]));
    world.engine.open_section(Some(Section::Monitoring));
    world
        .until(|v| !v.monitoring.local.is_empty(), "the list")
        .await;

    world.engine.monitor_open("h1".into());
    let view = world
        .until(
            |v| {
                v.monitoring
                    .detail
                    .as_ref()
                    .is_some_and(|d| !d.loading && !d.services.is_empty())
            },
            "the detail",
        )
        .await;

    assert_eq!(
        world.computer.params_of("monitoring.detail")[0],
        Some(json!({"id": "h1"}))
    );
    let detail = view.monitoring.detail.unwrap();
    assert_eq!(detail.monitor.id, "h1");
    assert_eq!(
        detail.services,
        vec![
            MonitorServiceView {
                name: "postgres:connection".into(),
                state: MonitorState::Up,
                state_label: "Passing".into(),
                reading: Some("12 ms".into()),
                message: None,
            },
            MonitorServiceView {
                name: "redis".into(),
                state: MonitorState::Down,
                state_label: "Failing".into(),
                reading: None,
                message: Some("Connection refused".into()),
            },
        ]
    );
    assert_eq!(
        detail.incidents,
        vec![
            MonitorIncidentView {
                title: "Redis was down".into(),
                state: MonitorState::Down,
                when_label: "1h ago".into(),
                lasted_label: "Lasted 10m".into(),
                open: false,
            },
            MonitorIncidentView {
                title: "Slow answers".into(),
                state: MonitorState::Degraded,
                when_label: "1m ago".into(),
                lasted_label: "Still open".into(),
                open: true,
            },
        ]
    );
    let chart = detail.chart.expect("a day of response times");
    assert_eq!(chart.points, vec![Some(40.0), None, Some(60.0)]);
    assert_eq!(chart.peaks, vec![Some(80.0), None, Some(240.0)]);
    assert_eq!(chart.max, 500.0);
    assert_eq!(chart.y_labels, vec!["500 ms", "250 ms", "0"]);
    assert_eq!(
        (chart.line_label.as_str(), chart.peak_label.as_str()),
        ("Median", "Slowest 5%")
    );
    assert_eq!(
        (chart.start_label.as_str(), chart.end_label.as_str()),
        ("24h ago", "Now")
    );
    assert_eq!(
        detail.stats,
        vec![
            fact("Response time", "42 ms"),
            fact("Uptime, 24 h", "99.5%"),
            fact("Average", "470 ms"),
            fact("Slowest", "900 ms"),
        ]
    );
    assert_eq!(
        detail.facts,
        vec![
            fact("Address", "https://api.example.com/health"),
            fact("Runs on", "web-1"),
            fact("Checks every", "1m"),
            fact("Last check", "1m ago"),
            fact("Next check", "in 1m"),
            fact("HTTP status", "200"),
            fact("Version", "1.4.2"),
        ]
    );
    assert_eq!(view.error, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn an_older_computer_still_opens_a_monitor_and_says_what_it_lacks() {
    let world = connected().await;
    world.computer.answer("monitoring.list", json!([api()]));
    world
        .computer
        .refuse("monitoring.detail", "unknown-method", "No such method.");
    world.backend.answer(CLOUD, cloud(vec![]));
    world.engine.open_section(Some(Section::Monitoring));
    world
        .until(|v| !v.monitoring.local.is_empty(), "the list")
        .await;

    world.engine.monitor_open("h1".into());
    let view = world
        .until(
            |v| {
                v.monitoring
                    .detail
                    .as_ref()
                    .is_some_and(|d| d.services_note.is_some())
            },
            "the note",
        )
        .await;

    let detail = view.monitoring.detail.unwrap();
    assert!(detail.services.is_empty());
    assert_eq!(
        detail.services_note.as_deref(),
        Some("Update Runova on this computer to see services and incidents here.")
    );
    assert_eq!(view.error, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_cloud_monitor_is_described_from_what_runova_keeps() {
    let world = signed_in().await;
    world.backend.answer(CLOUD, cloud(vec![shop()]));
    world.backend.answer(
        "/api/v1/cloud-monitors/7/samples",
        json!({"items": [
            {"at": ago(4), "state": "pass", "latencyMs": 120, "httpStatus": 200, "region": "Frankfurt", "problem": null},
            {"at": ago(2), "state": "fail", "latencyMs": null, "httpStatus": 503, "region": "Frankfurt", "problem": "Timed out"}]}),
    );
    world.backend.answer(
        "/api/v1/cloud-monitors/7/hours",
        json!({"items": [{"hour": ago(60), "checks": 30, "failures": 0, "warnings": 0,
            "avgLatencyMs": 100, "maxLatencyMs": 300}]}),
    );
    world.backend.answer(
        "/api/v1/cloud-monitors/7/incidents",
        json!({"items": [{"id": 1, "monitorId": 7, "openedAt": ago(120), "resolvedAt": null,
            "state": "fail", "problem": "Timed out", "region": "Frankfurt", "confirmedFrom": null}],
            "page": 1, "pageSize": 10, "totalItems": 1, "totalPages": 1}),
    );
    world.engine.open_section(Some(Section::Monitoring));
    let view = world
        .until(
            |v| {
                v.monitoring
                    .cloud
                    .first()
                    .is_some_and(|m| m.checks.len() == 2)
            },
            "the card's checks",
        )
        .await;

    let card = &view.monitoring.cloud[0];
    assert_eq!(card.place.as_deref(), Some("Northwind, Production"));
    // The query can hold a key, so it never reaches the screen.
    assert_eq!(card.address.as_deref(), Some("shop.example.com/health"));
    assert_eq!(card.checked_label.as_deref(), Some("Checked 5m ago"));
    assert_eq!(card.next_label.as_deref(), Some("From Frankfurt"));
    assert_eq!(card.services_label.as_deref(), Some("1 service, 1 failing"));
    assert_eq!(
        card.checks.iter().map(|c| c.state).collect::<Vec<_>>(),
        vec![MonitorState::Up, MonitorState::Down]
    );

    world.engine.monitor_open("7".into());
    let view = world
        .until(
            |v| {
                v.monitoring
                    .detail
                    .as_ref()
                    .is_some_and(|d| d.chart.is_some() && !d.incidents.is_empty())
            },
            "the detail",
        )
        .await;
    let detail = view.monitoring.detail.unwrap();
    assert_eq!(
        detail.services,
        vec![MonitorServiceView {
            name: "db".into(),
            state: MonitorState::Down,
            state_label: "Failing".into(),
            reading: None,
            message: Some("Too many connections".into()),
        }]
    );
    assert_eq!(
        detail.incidents,
        vec![MonitorIncidentView {
            title: "Timed out".into(),
            state: MonitorState::Down,
            when_label: "2h ago".into(),
            lasted_label: "Still open".into(),
            open: true,
        }]
    );
    let chart = detail.chart.unwrap();
    assert_eq!(chart.points, vec![Some(100.0)]);
    assert_eq!(chart.peaks, vec![Some(300.0)]);
    assert_eq!(
        (chart.line_label.as_str(), chart.peak_label.as_str()),
        ("Average", "Slowest")
    );
    assert_eq!(
        detail.facts,
        vec![
            fact("Address", "https://shop.example.com/health"),
            fact("Project", "Northwind, Production"),
            fact("Checks every", "2m"),
            fact("Last check", "5m ago"),
            fact("Checked from", "Frankfurt"),
            fact("HTTP status", "503"),
        ]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn closing_a_monitor_lets_its_detail_go() {
    let world = connected().await;
    world.computer.answer("monitoring.list", json!([api()]));
    world.computer.answer("monitoring.detail", detail());
    world.backend.answer(CLOUD, cloud(vec![]));
    world.engine.open_section(Some(Section::Monitoring));
    world
        .until(|v| !v.monitoring.local.is_empty(), "the list")
        .await;
    world.engine.monitor_open("h1".into());
    world.until(|v| v.monitoring.detail.is_some(), "open").await;

    world.engine.monitor_close();

    world
        .until(
            |v| v.monitoring.detail.is_none() && v.monitoring.open.is_none(),
            "closed",
        )
        .await;
}
