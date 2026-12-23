//! Monitors, from both the computer and Runova itself, drawn the way the desktop's Monitoring page
//! draws them: a summary of the day, a filter by state, cards with each monitor's recent checks,
//! and a screen for one monitor with its services, incidents and a day of response times.
//!
//! What the computer and Runova sent is kept as it came, and every view is drawn again from it
//! whenever any of it changes, so the list, the summary and the open monitor always agree.

use crate::backend::BackendError;
use crate::engine::{Done, Engine, Runner, Task, UNREADABLE};
use crate::labels::{ago_label, percent_label};
use crate::traffic::{in_label, nice_max, now_ms};
use crate::view::{
    MonitorChartView, MonitorCheckView, MonitorDetailView, MonitorFactView, MonitorFilter,
    MonitorGroupView, MonitorIncidentView, MonitorServiceView, MonitorSource, MonitorState,
    MonitorSummaryView, MonitorView, MonitoringScreen,
};
use jiff::Timestamp;
use runova_rpc::RpcError;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::collections::HashMap;

const CLOUD_MONITORS: &str = "/api/v1/cloud-monitors";
/// Runova's own numbers change slowly, and this is a request to its servers.
const CLOUD_EVERY_TICKS: u32 = 4;
/// A card's strip of cloud checks is read again every few list reads, about once a minute.
const CLOUD_CHECKS_EVERY_LOADS: u32 = 4;
/// Enough history for a monitor checked every five minutes to fill most of its strip.
const CLOUD_CHECKS_WINDOW_MS: i64 = 2 * 3_600_000;
const DAY_MS: i64 = 24 * 3_600_000;
/// The strips of so many cloud monitors are read; a longer list shows the rest without one.
const MAX_CLOUD_STRIPS: usize = 20;
/// The desktop's cards show the last thirty checks.
const CHECKS_SHOWN: usize = 30;
const OFFLINE_NOTE: &str = "Connect to a computer to see the monitors it runs.";
const NO_LOCAL: &str = "This computer runs no monitors.";
const NO_CLOUD: &str = "Runova Cloud checks your monitors day and night, with every computer off.";
const OUTDATED_DETAIL: &str = "Update Runova on this computer to see services and incidents here.";
const NO_SERVICES: &str = "The endpoint lists no checks of its own.";
const CONFIRMING: &str = "A change waits for a second check before it counts.";

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CheckDto {
    state: String,
    latency_ms: Option<f64>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocalDto {
    id: String,
    name: String,
    state: String,
    #[serde(default)]
    paused: bool,
    latency_ms: Option<f64>,
    uptime24h: Option<f64>,
    headline: Option<String>,
    #[serde(default)]
    samples: Vec<f64>,
    // Sent by computers from Runova 4.12 on; older ones leave them out.
    #[serde(default)]
    address: Option<String>,
    #[serde(default)]
    server_label: Option<String>,
    #[serde(default)]
    version: Option<String>,
    #[serde(default)]
    interval_sec: Option<u32>,
    #[serde(default)]
    checked_ago_ms: Option<i64>,
    #[serde(default)]
    next_in_ms: Option<i64>,
    #[serde(default)]
    services_total: Option<u32>,
    #[serde(default)]
    services_failing: Option<u32>,
    #[serde(default)]
    checks: Vec<CheckDto>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LocalServiceDto {
    key: String,
    status: String,
    reading: Option<String>,
    message: Option<String>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LocalIncidentDto {
    state: String,
    summary: String,
    opened_ago_ms: i64,
    lasted_ms: Option<i64>,
}

#[derive(Clone, Deserialize)]
struct LatencyDto {
    p50: Option<f64>,
    p95: Option<f64>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LocalDetailDto {
    http_status: Option<u32>,
    #[serde(default)]
    services: Vec<LocalServiceDto>,
    #[serde(default)]
    incidents: Vec<LocalIncidentDto>,
    #[serde(default)]
    latency: Vec<LatencyDto>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CloudServiceDto {
    key: String,
    status: String,
    observed_value: Option<String>,
    observed_unit: Option<String>,
    message: Option<String>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CloudStatusDto {
    verdict: Option<String>,
    #[serde(default)]
    last_checked_at: Option<String>,
    latency_ms: Option<f64>,
    #[serde(default)]
    http_status: Option<u32>,
    problem: Option<String>,
    #[serde(default)]
    region: Option<String>,
    #[serde(default)]
    confirming: bool,
    uptime24h: Option<f64>,
    #[serde(default)]
    services: Vec<CloudServiceDto>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CloudDto {
    #[serde(deserialize_with = "id_text")]
    id: String,
    name: String,
    #[serde(default)]
    project_name: Option<String>,
    #[serde(default)]
    environment_name: Option<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    interval_sec: Option<u32>,
    #[serde(default)]
    paused: bool,
    #[serde(default)]
    can_write: bool,
    status: Option<CloudStatusDto>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CloudSampleDto {
    at: String,
    state: String,
    latency_ms: Option<f64>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CloudHourDto {
    avg_latency_ms: Option<f64>,
    max_latency_ms: Option<f64>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CloudIncidentDto {
    opened_at: String,
    resolved_at: Option<String>,
    state: String,
    problem: Option<String>,
}

#[derive(Deserialize)]
struct Items<T> {
    #[serde(default = "Vec::new")]
    items: Vec<T>,
}

/// The website numbers its monitors and the computer names its own, and a monitor's id is text on
/// the phone either way.
fn id_text<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<String, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Id {
        Number(i64),
        Text(String),
    }
    Ok(match Id::deserialize(deserializer)? {
        Id::Number(number) => number.to_string(),
        Id::Text(text) => text,
    })
}

/// What the computer and Runova said about the monitors, as they said it.
#[derive(Default)]
pub(crate) struct MonitorsState {
    local: Vec<LocalDto>,
    cloud: Vec<CloudDto>,
    /// Each cloud monitor's recent checks, oldest first, by id.
    cloud_checks: HashMap<String, Vec<CloudSampleDto>>,
    cloud_loads: u32,
    /// The open local monitor's detail, or why there is none.
    local_detail: Option<(String, Result<LocalDetailDto, String>)>,
    cloud_hours: Option<(String, Vec<CloudHourDto>)>,
    cloud_incidents: Option<(String, Vec<CloudIncidentDto>)>,
}

// ---- Reading states and numbers the way the desktop does ----

/// The desktop's buckets: a warning is degraded, every kind of failure is down, and a monitor
/// that is locked waits like a paused one.
fn monitor_state(state: &str, paused: bool) -> MonitorState {
    if paused {
        return MonitorState::Paused;
    }
    match state {
        "pass" | "up" => MonitorState::Up,
        "warn" | "degraded" => MonitorState::Degraded,
        "fail" | "down" | "unreachable" | "unauthorized" | "invalid" => MonitorState::Down,
        "paused" | "locked" => MonitorState::Paused,
        _ => MonitorState::Unknown,
    }
}

fn state_label(state: MonitorState) -> &'static str {
    match state {
        MonitorState::Up => "Up",
        MonitorState::Degraded => "Degraded",
        MonitorState::Down => "Down",
        MonitorState::Paused => "Paused",
        MonitorState::Unknown => "Waiting",
    }
}

fn service_state(status: &str) -> (MonitorState, &'static str) {
    match status {
        "pass" => (MonitorState::Up, "Passing"),
        "warn" => (MonitorState::Degraded, "Warning"),
        _ => (MonitorState::Down, "Failing"),
    }
}

fn latency_label(ms: Option<f64>) -> Option<String> {
    ms.map(ms_label)
}

fn ms_label(ms: f64) -> String {
    format!("{ms:.0} ms")
}

/// A scale mark: milliseconds up to a second, then seconds.
fn scale_label(ms: f64) -> String {
    if ms <= 0.0 {
        return "0".to_owned();
    }
    if ms < 1000.0 {
        return ms_label(ms);
    }
    let seconds = format!("{:.1}", ms / 1000.0);
    format!("{} s", seconds.trim_end_matches(".0"))
}

fn every_label(seconds: u32) -> String {
    match seconds {
        0..60 => format!("{seconds}s"),
        _ if seconds.is_multiple_of(3600) => format!("{}h", seconds / 3600),
        _ if seconds.is_multiple_of(60) => format!("{}m", seconds / 60),
        _ => format!("{}m {}s", seconds / 60, seconds % 60),
    }
}

fn plural(count: usize, one: &str) -> String {
    if count == 1 {
        format!("1 {one}")
    } else {
        format!("{count} {one}s")
    }
}

fn services_label(total: usize, failing: usize) -> Option<String> {
    (total > 0).then(|| {
        let services = plural(total, "service");
        if failing == 0 {
            format!("{services}, all passing")
        } else {
            format!("{services}, {failing} failing")
        }
    })
}

fn checks_label(count: usize) -> String {
    if count == 0 {
        "No checks yet".to_owned()
    } else {
        format!("Last {}", plural(count, "check"))
    }
}

/// The address without credentials, query or fragment, which can carry a key.
fn clean_address(url: &str) -> Option<String> {
    let url = url.split(['?', '#']).next().unwrap_or_default();
    let (scheme, rest) = url.split_once("://")?;
    let (authority, path) = rest.split_at(rest.find('/').unwrap_or(rest.len()));
    let host = authority.rsplit('@').next().unwrap_or(authority);
    if host.is_empty() {
        return None;
    }
    let path = if path == "/" { "" } else { path };
    Some(format!("{scheme}://{host}{path}"))
}

fn bare_address(address: &str) -> String {
    address
        .split_once("://")
        .map_or(address, |(_, rest)| rest)
        .to_owned()
}

fn millis_since(at: &str, now: i64) -> Option<i64> {
    let at: Timestamp = at.parse().ok()?;
    Some((now - at.as_millisecond()).max(0))
}

fn joined(parts: &[Option<&String>]) -> Option<String> {
    let parts: Vec<&str> = parts
        .iter()
        .flatten()
        .map(|part| part.as_str())
        .filter(|part| !part.is_empty())
        .collect();
    (!parts.is_empty()).then(|| parts.join(", "))
}

fn checks_of<'a>(checks: impl Iterator<Item = (&'a str, Option<f64>)>) -> Vec<MonitorCheckView> {
    let all: Vec<MonitorCheckView> = checks
        .map(|(state, latency_ms)| MonitorCheckView {
            state: monitor_state(state, false),
            latency_ms,
        })
        .collect();
    let skip = all.len().saturating_sub(CHECKS_SHOWN);
    all.into_iter().skip(skip).collect()
}

// ---- The views ----

fn local_view(dto: &LocalDto) -> MonitorView {
    let state = monitor_state(&dto.state, dto.paused);
    let checks = checks_of(dto.checks.iter().map(|c| (c.state.as_str(), c.latency_ms)));
    let address = dto.address.as_deref().and_then(clean_address);
    MonitorView {
        id: dto.id.clone(),
        name: dto.name.clone(),
        source: MonitorSource::Local,
        state,
        state_label: state_label(state).to_owned(),
        detail: dto.headline.clone(),
        latency_label: latency_label(dto.latency_ms),
        uptime_label: dto.uptime24h.map(percent_label),
        paused: dto.paused,
        can_check: true,
        can_pause: true,
        samples: dto.samples.clone(),
        address: address.as_deref().map(bare_address),
        place: dto.server_label.clone().filter(|label| !label.is_empty()),
        version: dto.version.clone(),
        interval_label: dto.interval_sec.map(every_label),
        checked_label: dto
            .checked_ago_ms
            .map(|ms| format!("Checked {}", ago_label(ms))),
        next_label: dto
            .next_in_ms
            .map(|ms| format!("Next check in {}", in_label(ms))),
        checks_label: checks_label(checks.len()),
        checks,
        services_label: services_label(
            dto.services_total.unwrap_or(0) as usize,
            dto.services_failing.unwrap_or(0) as usize,
        ),
    }
}

fn cloud_view(dto: &CloudDto, samples: Option<&Vec<CloudSampleDto>>, now: i64) -> MonitorView {
    let status = dto.status.as_ref();
    let state = monitor_state(
        status
            .and_then(|s| s.verdict.as_deref())
            .unwrap_or_default(),
        dto.paused,
    );
    let checks = samples.map_or_else(Vec::new, |samples| {
        checks_of(samples.iter().map(|s| (s.state.as_str(), s.latency_ms)))
    });
    let services = status.map_or(&[][..], |s| s.services.as_slice());
    let failing = services.iter().filter(|s| s.status != "pass").count();
    MonitorView {
        id: dto.id.clone(),
        name: dto.name.clone(),
        source: MonitorSource::Cloud,
        state,
        state_label: state_label(state).to_owned(),
        detail: status.and_then(|s| s.problem.clone()),
        latency_label: latency_label(status.and_then(|s| s.latency_ms)),
        // The website gives a fraction of the day's checks; the computer gives a percent.
        uptime_label: status
            .and_then(|s| s.uptime24h)
            .map(|fraction| percent_label(fraction * 100.0)),
        paused: dto.paused,
        can_check: false,
        can_pause: dto.can_write,
        samples: checks.iter().filter_map(|c| c.latency_ms).collect(),
        address: dto
            .url
            .as_deref()
            .and_then(clean_address)
            .map(|a| bare_address(&a)),
        place: joined(&[dto.project_name.as_ref(), dto.environment_name.as_ref()]),
        version: None,
        interval_label: dto.interval_sec.map(every_label),
        checked_label: status
            .and_then(|s| s.last_checked_at.as_deref())
            .and_then(|at| millis_since(at, now))
            .map(|ms| format!("Checked {}", ago_label(ms))),
        next_label: status
            .and_then(|s| s.region.as_ref())
            .map(|region| format!("From {region}")),
        checks_label: checks_label(checks.len()),
        checks,
        services_label: services_label(services.len(), failing),
    }
}

fn summary(monitors: &[(MonitorState, Option<f64>)]) -> MonitorSummaryView {
    let count = |state: MonitorState| monitors.iter().filter(|(s, _)| *s == state).count() as u32;
    let (up, degraded, down, paused) = (
        count(MonitorState::Up),
        count(MonitorState::Degraded),
        count(MonitorState::Down),
        count(MonitorState::Paused),
    );
    let total = monitors.len();
    let watched = total - paused as usize;
    let uptimes: Vec<f64> = monitors
        .iter()
        .filter(|(state, _)| *state != MonitorState::Paused)
        .filter_map(|(_, uptime)| *uptime)
        .collect();
    let uptime_label = (!uptimes.is_empty())
        .then(|| percent_label(uptimes.iter().sum::<f64>() / uptimes.len() as f64));
    let headline = if down > 0 {
        format!("{} down", plural(down as usize, "monitor"))
    } else if degraded > 0 {
        format!("{} degraded", plural(degraded as usize, "monitor"))
    } else if up > 0 {
        "All monitors up".to_owned()
    } else if total == 0 {
        "No monitors yet".to_owned()
    } else if watched == 0 {
        "Every monitor is paused".to_owned()
    } else {
        "Waiting for the first checks".to_owned()
    };
    let caption = if total == 0 {
        "Uptime, last 24 hours".to_owned()
    } else {
        format!("Uptime, last 24 hours, {watched} of {total} watched")
    };
    MonitorSummaryView {
        headline,
        uptime_label,
        caption,
        up,
        degraded,
        down,
        paused,
    }
}

fn shown(filter: MonitorFilter, state: MonitorState) -> bool {
    match filter {
        MonitorFilter::All => true,
        MonitorFilter::Up => state == MonitorState::Up,
        MonitorFilter::Degraded => state == MonitorState::Degraded,
        MonitorFilter::Down => state == MonitorState::Down,
        MonitorFilter::Paused => state == MonitorState::Paused,
    }
}

fn empty_note(filter: MonitorFilter) -> Option<String> {
    let note = match filter {
        MonitorFilter::All => return None,
        MonitorFilter::Up => "No monitor is up right now.",
        MonitorFilter::Degraded => "No monitor is degraded right now.",
        MonitorFilter::Down => "No monitor is down right now.",
        MonitorFilter::Paused => "No monitor is paused.",
    };
    Some(note.to_owned())
}

fn groups(screen: &MonitoringScreen) -> Vec<MonitorGroupView> {
    let filter = screen.filter;
    let group = |title: &str, monitors: &[MonitorView], note: Option<String>| {
        let monitors: Vec<MonitorView> = monitors
            .iter()
            .filter(|m| shown(filter, m.state))
            .cloned()
            .collect();
        if filter != MonitorFilter::All && monitors.is_empty() {
            return None;
        }
        let note = if monitors.is_empty() { note } else { None };
        Some(MonitorGroupView {
            title: title.to_owned(),
            note,
            monitors,
        })
    };
    let local_note = screen
        .local_note
        .clone()
        .or_else(|| Some(NO_LOCAL.to_owned()));
    // The cloud list is still on its way: say nothing yet rather than that there is none.
    let cloud_note = (!screen.loading).then(|| NO_CLOUD.to_owned());
    [
        group("On this computer", &screen.local, local_note),
        group("Runova Cloud", &screen.cloud, cloud_note),
    ]
    .into_iter()
    .flatten()
    .collect()
}

fn stats(monitor: &MonitorView) -> Vec<MonitorFactView> {
    let fact = |label: &str, value: String| MonitorFactView {
        label: label.to_owned(),
        value,
    };
    let none = || "None".to_owned();
    let mut stats = vec![
        fact(
            "Response time",
            monitor.latency_label.clone().unwrap_or_else(none),
        ),
        fact(
            "Uptime, 24 h",
            monitor.uptime_label.clone().unwrap_or_else(none),
        ),
    ];
    let answered: Vec<f64> = monitor.checks.iter().filter_map(|c| c.latency_ms).collect();
    if !answered.is_empty() {
        let average = answered.iter().sum::<f64>() / answered.len() as f64;
        let slowest = answered.iter().copied().fold(f64::MIN, f64::max);
        stats.push(fact("Average", ms_label(average)));
        stats.push(fact("Slowest", ms_label(slowest)));
    }
    stats
}

fn chart(
    points: Vec<Option<f64>>,
    peaks: Vec<Option<f64>>,
    line_label: &str,
    peak_label: &str,
) -> Option<MonitorChartView> {
    let highest = points
        .iter()
        .chain(peaks.iter())
        .flatten()
        .copied()
        .fold(None, |top: Option<f64>, v| {
            Some(top.map_or(v, |t| t.max(v)))
        })?;
    let max = nice_max(highest);
    Some(MonitorChartView {
        points,
        peaks,
        max,
        y_labels: vec![scale_label(max), scale_label(max / 2.0), "0".to_owned()],
        line_label: line_label.to_owned(),
        peak_label: peak_label.to_owned(),
        start_label: "24h ago".to_owned(),
        end_label: "Now".to_owned(),
    })
}

fn fact(label: &str, value: impl Into<String>) -> MonitorFactView {
    MonitorFactView {
        label: label.to_owned(),
        value: value.into(),
    }
}

fn incident(
    title: String,
    state: &str,
    opened_ago_ms: i64,
    lasted_ms: Option<i64>,
) -> MonitorIncidentView {
    MonitorIncidentView {
        title,
        state: monitor_state(state, false),
        when_label: ago_label(opened_ago_ms),
        lasted_label: lasted_ms.map_or_else(
            || "Still open".to_owned(),
            |ms| format!("Lasted {}", in_label(ms)),
        ),
        open: lasted_ms.is_none(),
    }
}

fn local_detail(
    monitor: MonitorView,
    dto: &LocalDto,
    loaded: Option<&Result<LocalDetailDto, String>>,
) -> MonitorDetailView {
    let found = loaded.and_then(|l| l.as_ref().ok());
    let mut facts = Vec::new();
    if let Some(address) = dto.address.as_deref().and_then(clean_address) {
        facts.push(fact("Address", address));
    }
    if let Some(place) = &monitor.place {
        facts.push(fact("Runs on", place.as_str()));
    }
    if let Some(every) = &monitor.interval_label {
        facts.push(fact("Checks every", every.as_str()));
    }
    if let Some(ms) = dto.checked_ago_ms {
        facts.push(fact("Last check", ago_label(ms)));
    }
    if let Some(ms) = dto.next_in_ms {
        facts.push(fact("Next check", format!("in {}", in_label(ms))));
    }
    if let Some(status) = found.and_then(|d| d.http_status) {
        facts.push(fact("HTTP status", status.to_string()));
    }
    if let Some(version) = &monitor.version {
        facts.push(fact("Version", version.as_str()));
    }
    let services: Vec<MonitorServiceView> = found.map_or_else(Vec::new, |d| {
        d.services
            .iter()
            .map(|s| {
                let (state, label) = service_state(&s.status);
                MonitorServiceView {
                    name: s.key.clone(),
                    state,
                    state_label: label.to_owned(),
                    reading: s.reading.clone(),
                    message: s.message.clone(),
                }
            })
            .collect()
    });
    let services_note = match loaded {
        Some(Err(note)) => Some(note.clone()),
        Some(Ok(_)) if services.is_empty() => Some(NO_SERVICES.to_owned()),
        _ => None,
    };
    MonitorDetailView {
        stats: stats(&monitor),
        chart: found.and_then(|d| {
            chart(
                d.latency.iter().map(|p| p.p50).collect(),
                d.latency.iter().map(|p| p.p95).collect(),
                "Median",
                "Slowest 5%",
            )
        }),
        services,
        services_note,
        incidents: found.map_or_else(Vec::new, |d| {
            d.incidents
                .iter()
                .map(|i| incident(i.summary.clone(), &i.state, i.opened_ago_ms, i.lasted_ms))
                .collect()
        }),
        facts,
        confirming_note: None,
        loading: loaded.is_none(),
        monitor,
    }
}

fn cloud_detail(
    monitor: MonitorView,
    dto: &CloudDto,
    hours: Option<&Vec<CloudHourDto>>,
    incidents: Option<&Vec<CloudIncidentDto>>,
    now: i64,
) -> MonitorDetailView {
    let status = dto.status.as_ref();
    let mut facts = Vec::new();
    if let Some(address) = dto.url.as_deref().and_then(clean_address) {
        facts.push(fact("Address", address));
    }
    if let Some(place) = &monitor.place {
        facts.push(fact("Project", place.as_str()));
    }
    if let Some(every) = &monitor.interval_label {
        facts.push(fact("Checks every", every.as_str()));
    }
    if let Some(ms) = status
        .and_then(|s| s.last_checked_at.as_deref())
        .and_then(|at| millis_since(at, now))
    {
        facts.push(fact("Last check", ago_label(ms)));
    }
    if let Some(region) = status.and_then(|s| s.region.as_ref()) {
        facts.push(fact("Checked from", region.as_str()));
    }
    if let Some(code) = status.and_then(|s| s.http_status) {
        facts.push(fact("HTTP status", code.to_string()));
    }
    let services: Vec<MonitorServiceView> = status.map_or_else(Vec::new, |s| {
        s.services
            .iter()
            .map(|service| {
                let (state, label) = service_state(&service.status);
                MonitorServiceView {
                    name: service.key.clone(),
                    state,
                    state_label: label.to_owned(),
                    reading: service.observed_value.as_ref().map(|value| {
                        match service.observed_unit.as_deref() {
                            Some(unit) if !unit.is_empty() => format!("{value} {unit}"),
                            _ => value.clone(),
                        }
                    }),
                    message: service.message.clone(),
                }
            })
            .collect()
    });
    let checked = status.is_some_and(|s| s.last_checked_at.is_some());
    MonitorDetailView {
        stats: stats(&monitor),
        chart: hours.and_then(|hours| {
            chart(
                hours.iter().map(|h| h.avg_latency_ms).collect(),
                hours.iter().map(|h| h.max_latency_ms).collect(),
                "Average",
                "Slowest",
            )
        }),
        services_note: (services.is_empty() && checked).then(|| NO_SERVICES.to_owned()),
        services,
        incidents: incidents.map_or_else(Vec::new, |list| {
            list.iter()
                .map(|i| {
                    let opened = millis_since(&i.opened_at, now).unwrap_or(0);
                    let lasted = i.resolved_at.as_deref().and_then(|end| {
                        let end: Timestamp = end.parse().ok()?;
                        let start: Timestamp = i.opened_at.parse().ok()?;
                        Some((end.as_millisecond() - start.as_millisecond()).max(0))
                    });
                    let title = i
                        .problem
                        .clone()
                        .unwrap_or_else(|| state_label(monitor_state(&i.state, false)).to_owned());
                    incident(title, &i.state, opened, lasted)
                })
                .collect()
        }),
        facts,
        confirming_note: status
            .is_some_and(|s| s.confirming)
            .then(|| CONFIRMING.to_owned()),
        loading: hours.is_none() || incidents.is_none(),
        monitor,
    }
}

fn iso(ms: i64) -> String {
    Timestamp::from_millisecond(ms)
        .map(|t| t.to_string())
        .unwrap_or_default()
}

impl Runner {
    /// Draws every monitoring view again from what the computer and Runova last said.
    fn arrange_monitoring(&mut self) {
        let now = now_ms();
        let state = &self.monitors;
        let local: Vec<MonitorView> = state.local.iter().map(local_view).collect();
        let cloud: Vec<MonitorView> = state
            .cloud
            .iter()
            .map(|dto| cloud_view(dto, state.cloud_checks.get(&dto.id), now))
            .collect();
        let uptimes: Vec<(MonitorState, Option<f64>)> = local
            .iter()
            .zip(state.local.iter().map(|d| d.uptime24h))
            .chain(cloud.iter().zip(state.cloud.iter().map(|d| {
                d.status
                    .as_ref()
                    .and_then(|s| s.uptime24h)
                    .map(|f| f * 100.0)
            })))
            .map(|(view, uptime)| (view.state, uptime))
            .collect();
        let detail = self.view.monitoring.open.as_ref().and_then(|id| {
            if let Some(i) = state.local.iter().position(|d| &d.id == id) {
                let loaded = state
                    .local_detail
                    .as_ref()
                    .filter(|(open, _)| open == id)
                    .map(|(_, loaded)| loaded);
                return Some(local_detail(local[i].clone(), &state.local[i], loaded));
            }
            let i = state.cloud.iter().position(|d| &d.id == id)?;
            let hours = state
                .cloud_hours
                .as_ref()
                .filter(|(open, _)| open == id)
                .map(|(_, h)| h);
            let incidents = state
                .cloud_incidents
                .as_ref()
                .filter(|(open, _)| open == id)
                .map(|(_, list)| list);
            Some(cloud_detail(
                cloud[i].clone(),
                &state.cloud[i],
                hours,
                incidents,
                now,
            ))
        });
        let screen = &mut self.view.monitoring;
        screen.summary = summary(&uptimes);
        screen.local = local;
        screen.cloud = cloud;
        screen.detail = detail;
        screen.groups = groups(screen);
        screen.empty_note = if screen.groups.is_empty() {
            empty_note(screen.filter)
        } else {
            None
        };
    }

    /// Calls the computer and hands the answer, or the refusal, to `done` with the whole runner.
    /// A link that ended says nothing: the connection has its own message.
    fn monitor_call<T: DeserializeOwned + Send + 'static>(
        &mut self,
        method: &'static str,
        params: Option<Value>,
        done: impl FnOnce(&mut Runner, Result<T, RpcError>) + Send + 'static,
    ) {
        let Some(client) = self.client() else {
            return;
        };
        let attempt = self.attempt;
        let tx = self.done_tx.clone();
        tokio::spawn(async move {
            let outcome = client.call(method, params).await;
            let task: Task = Box::new(move |runner| {
                let parsed = outcome.and_then(|value| {
                    serde_json::from_value::<T>(value).map_err(|_| RpcError::Refused {
                        code: "unreadable".to_owned(),
                        message: UNREADABLE.to_owned(),
                    })
                });
                if !matches!(parsed, Err(RpcError::Closed)) {
                    done(runner, parsed);
                }
            });
            let _ = tx.send(Done::Run { attempt, task });
        });
    }

    /// Reads from Runova and hands the answer to `done` with the whole runner.
    fn monitor_get<T: DeserializeOwned + Send + 'static>(
        &mut self,
        path: String,
        done: impl FnOnce(&mut Runner, Result<T, String>) + Send + 'static,
    ) {
        let backend = self.deps_backend();
        let attempt = self.attempt;
        let tx = self.done_tx.clone();
        tokio::spawn(async move {
            let outcome = backend.get_json(&path).await;
            let task: Task = Box::new(move |runner| match outcome {
                Ok(value) => match serde_json::from_value::<T>(value) {
                    Ok(value) => done(runner, Ok(value)),
                    Err(_) => done(runner, Err(UNREADABLE.to_owned())),
                },
                Err(BackendError::SignedOut) => runner.on_signed_out(),
                Err(BackendError::Failed(message)) => done(runner, Err(message)),
            });
            let _ = tx.send(Done::Run { attempt, task });
        });
    }

    pub(crate) fn refresh_monitoring(&mut self) {
        let tick = self.ticks;
        let cloud_due = tick.is_multiple_of(CLOUD_EVERY_TICKS);
        self.ticks = self.ticks.wrapping_add(1);
        if self.client().is_some() {
            self.view.monitoring.local_note = None;
            self.monitor_call(
                "monitoring.list",
                None,
                |runner, outcome: Result<Vec<LocalDto>, RpcError>| {
                    match outcome {
                        Ok(list) => runner.monitors.local = list,
                        Err(error) => runner.view.error = Some(error.to_string()),
                    }
                    runner.arrange_monitoring();
                },
            );
            self.load_local_detail();
        } else {
            self.monitors.local.clear();
            self.view.monitoring.local_note = Some(OFFLINE_NOTE.to_owned());
            self.arrange_monitoring();
        }
        if cloud_due {
            self.load_cloud();
        }
        self.refresh_errors_on(tick);
    }

    pub(crate) fn reload_cloud(&mut self) {
        self.load_cloud();
    }

    fn load_cloud(&mut self) {
        self.view.monitoring.loading = self.view.monitoring.cloud.is_empty();
        let strips_due = self
            .monitors
            .cloud_loads
            .is_multiple_of(CLOUD_CHECKS_EVERY_LOADS);
        self.monitors.cloud_loads = self.monitors.cloud_loads.wrapping_add(1);
        self.monitor_get(
            CLOUD_MONITORS.to_owned(),
            move |runner, outcome: Result<Items<CloudDto>, String>| {
                runner.view.monitoring.loading = false;
                match outcome {
                    Ok(list) => {
                        let ids: Vec<String> = list.items.iter().map(|m| m.id.clone()).collect();
                        runner.monitors.cloud = list.items;
                        runner
                            .monitors
                            .cloud_checks
                            .retain(|id, _| ids.contains(id));
                        for id in ids.into_iter().take(MAX_CLOUD_STRIPS) {
                            let known = runner.monitors.cloud_checks.contains_key(&id);
                            let open = runner.view.monitoring.open.as_ref() == Some(&id);
                            if strips_due || !known || open {
                                runner.load_cloud_checks(id);
                            }
                        }
                    }
                    Err(message) => runner.view.error = Some(message),
                }
                runner.arrange_monitoring();
            },
        );
        self.load_cloud_detail();
    }

    fn load_cloud_checks(&mut self, id: String) {
        let from = iso(now_ms() - CLOUD_CHECKS_WINDOW_MS);
        let path = format!("{CLOUD_MONITORS}/{id}/samples?from={from}");
        self.monitor_get(
            path,
            move |runner, outcome: Result<Items<CloudSampleDto>, String>| {
                // A strip is a nicety: without it the card still says how the monitor is.
                if let Ok(list) = outcome {
                    let mut samples = list.items;
                    samples.sort_by(|a, b| a.at.cmp(&b.at));
                    runner.monitors.cloud_checks.insert(id, samples);
                    runner.arrange_monitoring();
                }
            },
        );
    }

    /// Reads the open local monitor's services, incidents and day of response times.
    fn load_local_detail(&mut self) {
        let Some(id) = self.view.monitoring.open.clone() else {
            return;
        };
        if !self.monitors.local.iter().any(|m| m.id == id) {
            return;
        }
        let params = json!({ "id": id });
        self.monitor_call(
            "monitoring.detail",
            Some(params),
            move |runner, outcome: Result<LocalDetailDto, RpcError>| {
                let loaded = outcome.map_err(|error| match error {
                    RpcError::Refused { code, .. } if code == "unknown-method" => {
                        OUTDATED_DETAIL.to_owned()
                    }
                    error => error.to_string(),
                });
                if runner.view.monitoring.open.as_ref() == Some(&id) {
                    runner.monitors.local_detail = Some((id, loaded));
                    runner.arrange_monitoring();
                }
            },
        );
    }

    /// Reads the open cloud monitor's day of hours and its incidents from Runova.
    fn load_cloud_detail(&mut self) {
        let Some(id) = self.view.monitoring.open.clone() else {
            return;
        };
        if !self.monitors.cloud.iter().any(|m| m.id == id) {
            return;
        }
        let from = iso(now_ms() - DAY_MS);
        let hours_id = id.clone();
        self.monitor_get(
            format!("{CLOUD_MONITORS}/{id}/hours?from={from}"),
            move |runner, outcome: Result<Items<CloudHourDto>, String>| {
                if runner.view.monitoring.open.as_ref() == Some(&hours_id) {
                    let hours = outcome.map(|list| list.items).unwrap_or_default();
                    runner.monitors.cloud_hours = Some((hours_id, hours));
                    runner.arrange_monitoring();
                }
            },
        );
        self.monitor_get(
            format!("{CLOUD_MONITORS}/{id}/incidents?pageSize=10"),
            move |runner, outcome: Result<Items<CloudIncidentDto>, String>| {
                if runner.view.monitoring.open.as_ref() == Some(&id) {
                    let list = outcome.map(|list| list.items).unwrap_or_default();
                    runner.monitors.cloud_incidents = Some((id, list));
                    runner.arrange_monitoring();
                }
            },
        );
    }

    /// The monitor has been read, from the computer or from Runova Cloud, so it can be opened.
    pub(crate) fn knows_monitor(&self, id: &str) -> bool {
        self.monitors.local.iter().any(|m| m.id == id)
            || self.monitors.cloud.iter().any(|m| m.id == id)
    }

    pub(crate) fn open_monitor(&mut self, id: String) {
        self.view.monitoring.open = Some(id.clone());
        self.monitors.local_detail = None;
        self.monitors.cloud_hours = None;
        self.monitors.cloud_incidents = None;
        self.arrange_monitoring();
        self.load_local_detail();
        if self.monitors.cloud.iter().any(|m| m.id == id) {
            self.load_cloud_checks(id);
            self.load_cloud_detail();
        }
    }

    fn close_monitor(&mut self) {
        self.view.monitoring.open = None;
        self.monitors.local_detail = None;
        self.monitors.cloud_hours = None;
        self.monitors.cloud_incidents = None;
        self.arrange_monitoring();
    }

    fn set_cloud_paused(&mut self, id: String, paused: bool) {
        let backend = self.deps_backend();
        let done = self.done_tx.clone();
        let attempt = self.attempt;
        self.view.busy = true;
        tokio::spawn(async move {
            let path = format!("{CLOUD_MONITORS}/{id}");
            let outcome = backend
                .send_json("PATCH", &path, json!({ "paused": paused }))
                .await;
            let task = move |runner: &mut Runner| {
                runner.view.busy = false;
                match outcome {
                    Ok(_) => {
                        runner.view.notice =
                            Some(if paused { "Paused." } else { "Resumed." }.to_owned());
                        runner.load_cloud();
                    }
                    Err(BackendError::SignedOut) => runner.on_signed_out(),
                    Err(BackendError::Failed(message)) => runner.view.error = Some(message),
                }
            };
            let _ = done.send(Done::Run {
                attempt,
                task: Box::new(task),
            });
        });
    }
}

#[uniffi::export]
impl Engine {
    pub fn monitor_open(&self, id: String) {
        self.run(move |r| r.open_monitor(id));
    }

    pub fn monitor_close(&self) {
        self.run(|r| r.close_monitor());
    }

    /// Narrows the list to one state. The state already chosen, or `All`, shows every monitor.
    pub fn monitoring_filter(&self, filter: MonitorFilter) {
        self.run(move |r| {
            let current = r.view.monitoring.filter;
            r.view.monitoring.filter = if current == filter {
                MonitorFilter::All
            } else {
                filter
            };
            r.arrange_monitoring();
        });
    }

    pub fn monitor_check(&self, id: String) {
        self.run(move |r| {
            r.op(
                "monitoring.check",
                Some(json!({ "id": id })),
                Runner::refresh_section,
            );
        });
    }

    pub fn monitor_set_paused(&self, id: String, source: MonitorSource, paused: bool) {
        self.run(move |r| match source {
            MonitorSource::Local => r.op(
                "monitoring.pause",
                Some(json!({ "id": id, "paused": paused })),
                Runner::refresh_section,
            ),
            MonitorSource::Cloud => r.set_cloud_paused(id, paused),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_loses_its_credentials_query_and_fragment() {
        assert_eq!(
            clean_address("https://user:pw@api.example.com/health?token=abc#top").as_deref(),
            Some("https://api.example.com/health")
        );
        assert_eq!(
            clean_address("http://example.com/").as_deref(),
            Some("http://example.com")
        );
        assert_eq!(clean_address("not a url"), None);
        assert_eq!(bare_address("https://example.com/a"), "example.com/a");
    }

    #[test]
    fn intervals_and_scales_read_like_the_desktop() {
        assert_eq!(every_label(30), "30s");
        assert_eq!(every_label(60), "1m");
        assert_eq!(every_label(90), "1m 30s");
        assert_eq!(every_label(7200), "2h");
        assert_eq!(scale_label(500.0), "500 ms");
        assert_eq!(scale_label(2000.0), "2 s");
        assert_eq!(scale_label(2500.0), "2.5 s");
        assert_eq!(scale_label(0.0), "0");
    }

    #[test]
    fn a_strip_keeps_the_last_thirty_checks() {
        let states: Vec<(&str, Option<f64>)> = (0..40).map(|_| ("pass", Some(1.0))).collect();
        assert_eq!(checks_of(states.into_iter()).len(), CHECKS_SHOWN);
    }

    #[test]
    fn the_headline_names_the_worst_state_first() {
        let up = (MonitorState::Up, Some(100.0));
        let degraded = (MonitorState::Degraded, Some(99.0));
        let paused = (MonitorState::Paused, None);
        let waiting = (MonitorState::Unknown, None);
        assert_eq!(summary(&[up, degraded]).headline, "1 monitor degraded");
        assert_eq!(summary(&[up, up]).headline, "All monitors up");
        assert_eq!(summary(&[]).headline, "No monitors yet");
        assert_eq!(summary(&[]).caption, "Uptime, last 24 hours");
        assert_eq!(summary(&[paused]).headline, "Every monitor is paused");
        assert_eq!(summary(&[waiting]).headline, "Waiting for the first checks");
        assert_eq!(summary(&[paused]).uptime_label, None);
    }
}
