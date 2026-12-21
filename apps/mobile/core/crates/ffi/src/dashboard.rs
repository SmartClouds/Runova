//! The dashboard the device screen opens on (E179). The live numbers come every tick and the
//! slower facts (which computer, its addresses, the AI tokens) once a minute. The core keeps the
//! last samples for the charts and writes every label, so both phones read the same.

use crate::engine::{Done, Runner, Task, UNREADABLE};
use crate::labels::{bytes_label, usd_label};
use crate::view::{
    AddressView, DashboardAgentsView, DashboardHeroView, DashboardNetworkView, DashboardScreen,
    DashboardTokensView, DiskView, GaugeTone, GaugeView, PingQuality, PingView, TokenBarView,
    TokenShareView, TrendView,
};
use runova_rpc::RpcError;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use std::collections::VecDeque;

/// Two minutes at the phone's 4 seconds a tick.
pub(crate) const HISTORY: usize = 30;
/// The slower facts once a minute, like the AI usage on the Status tab.
const INFO_EVERY_TICKS: u32 = 15;
const OUTDATED: &str = "Update Runova on this computer to see its whole dashboard. Until then \
     only its processor and memory show.";
/// Under this luminance a provider's colour disappears on a dark card.
const DARKEST: f64 = 0.08;
/// Chart colours for providers too dark to see: Runova green first.
const STAND_INS: [&str; 5] = ["#00E673", "#4F9DFF", "#F59F0A", "#C084FC", "#2DD4BF"];

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GpuDto {
    #[serde(default)]
    percent: f64,
    #[serde(default)]
    mem_used_bytes: f64,
    #[serde(default)]
    mem_total_bytes: f64,
    temp_c: Option<f64>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiskDto {
    #[serde(default)]
    label: String,
    #[serde(default)]
    read_bytes_per_sec: f64,
    #[serde(default)]
    write_bytes_per_sec: f64,
    temp_c: Option<f64>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PingDto {
    host: String,
    #[serde(default)]
    alive: bool,
    latency_ms: Option<f64>,
}

#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct LiveDto {
    cpu_percent: f64,
    cpu_core_percents: Vec<f64>,
    cpu_temp_c: Option<f64>,
    mem_percent: f64,
    mem_used_bytes: f64,
    mem_total_bytes: f64,
    net_rx_bytes_per_sec: f64,
    net_tx_bytes_per_sec: f64,
    gpus: Vec<GpuDto>,
    disks: Vec<DiskDto>,
    pings: Vec<PingDto>,
}

/// What a computer without the dashboard still answers, for its status bar.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", default)]
#[derive(Default)]
struct SystemDto {
    cpu_core_count: u32,
    cpu_percent: f64,
    mem_percent: f64,
    mem_used_bytes: f64,
    mem_total_bytes: f64,
    net_rx_bytes_per_sec: f64,
    net_tx_bytes_per_sec: f64,
}

#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct ComputerDto {
    hostname: String,
    platform: String,
    os_name: String,
    os_version: String,
    arch: String,
    uptime_seconds: u64,
    cpu_model: String,
    cpu_core_count: u32,
    mem_total_bytes: f64,
}

#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct NetworkDto {
    addresses: Vec<AddressDto>,
    public_ip: Option<String>,
    country: Option<String>,
    country_code: Option<String>,
}

#[derive(Clone, Deserialize)]
struct AddressDto {
    name: String,
    address: String,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProviderDto {
    provider_id: String,
    name: String,
    #[serde(default)]
    accent_color: String,
    #[serde(default)]
    week_tokens: f64,
}

#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct TokensDto {
    today_tokens: f64,
    week_tokens: f64,
    month_tokens: f64,
    today_usd: Option<f64>,
    week_usd: Option<f64>,
    month_usd: Option<f64>,
    series: Vec<f64>,
    providers: Vec<ProviderDto>,
}

#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct AgentsDto {
    working: u32,
    waiting: u32,
}

#[derive(Clone, Default, Deserialize)]
#[serde(default)]
struct InfoDto {
    computer: ComputerDto,
    network: NetworkDto,
    tokens: TokensDto,
    agents: AgentsDto,
}

/// One point of each chart.
#[derive(Clone, Copy)]
struct Sample {
    cpu: f64,
    memory: f64,
    down: f64,
    up: f64,
}

/// What the runner keeps between ticks, cleared with the computer.
#[derive(Default)]
pub(crate) struct DashboardState {
    live: Option<LiveDto>,
    /// The cores a computer without the dashboard said it has.
    fallback_cores: Option<u32>,
    info: Option<InfoDto>,
    history: VecDeque<Sample>,
    /// The computer answers neither dashboard method.
    outdated: bool,
}

impl Runner {
    pub(crate) fn refresh_dashboard(&mut self) {
        let info_due = self.ticks.is_multiple_of(INFO_EVERY_TICKS);
        self.ticks = self.ticks.wrapping_add(1);
        if self.dashboard.outdated {
            self.load_dashboard_fallback();
        } else {
            self.load_dashboard_live();
            if info_due {
                self.load_dashboard_info();
            }
        }
        self.arrange_dashboard();
    }

    pub(crate) fn clear_dashboard(&mut self) {
        self.dashboard = DashboardState::default();
        self.view.dashboard = DashboardScreen::default();
    }

    fn load_dashboard_live(&mut self) {
        self.dashboard_call(
            "dashboard.live",
            |runner, outcome: Result<LiveDto, RpcError>| match outcome {
                Ok(live) => {
                    runner.dashboard.fallback_cores = None;
                    runner.remember_sample(Sample {
                        cpu: live.cpu_percent,
                        memory: live.mem_percent,
                        down: live.net_rx_bytes_per_sec,
                        up: live.net_tx_bytes_per_sec,
                    });
                    runner.dashboard.live = Some(live);
                    runner.arrange_dashboard();
                }
                Err(error) => runner.dashboard_failed(error),
            },
        );
    }

    fn load_dashboard_info(&mut self) {
        self.dashboard_call(
            "dashboard.info",
            |runner, outcome: Result<InfoDto, RpcError>| match outcome {
                Ok(info) => {
                    runner.dashboard.info = Some(info);
                    runner.arrange_dashboard();
                }
                Err(error) => runner.dashboard_failed(error),
            },
        );
    }

    fn load_dashboard_fallback(&mut self) {
        self.dashboard_call(
            "status.system",
            |runner, outcome: Result<SystemDto, RpcError>| {
                if let Ok(system) = outcome {
                    runner.remember_sample(Sample {
                        cpu: system.cpu_percent,
                        memory: system.mem_percent,
                        down: system.net_rx_bytes_per_sec,
                        up: system.net_tx_bytes_per_sec,
                    });
                    runner.dashboard.fallback_cores = Some(system.cpu_core_count);
                    runner.dashboard.live = Some(LiveDto {
                        cpu_percent: system.cpu_percent,
                        mem_percent: system.mem_percent,
                        mem_used_bytes: system.mem_used_bytes,
                        mem_total_bytes: system.mem_total_bytes,
                        net_rx_bytes_per_sec: system.net_rx_bytes_per_sec,
                        net_tx_bytes_per_sec: system.net_tx_bytes_per_sec,
                        ..LiveDto::default()
                    });
                }
                runner.arrange_dashboard();
            },
        );
    }

    /// An older computer does not know the dashboard, so it falls back to what it does know.
    /// Anything else only shows while there is nothing to look at.
    fn dashboard_failed(&mut self, error: RpcError) {
        match error {
            RpcError::Refused { code, .. } if code == "unknown-method" => {
                if !self.dashboard.outdated {
                    self.dashboard.outdated = true;
                    self.dashboard.live = None;
                    self.dashboard.info = None;
                    self.load_dashboard_fallback();
                }
            }
            error if self.dashboard.live.is_none() => {
                self.view.error = Some(error.to_string());
            }
            _ => {}
        }
        self.arrange_dashboard();
    }

    fn remember_sample(&mut self, sample: Sample) {
        let history = &mut self.dashboard.history;
        if history.len() == HISTORY {
            history.pop_front();
        }
        history.push_back(sample);
    }

    /// Calls the computer and hands the answer to `done` with the whole runner, which keeps the
    /// history. A closed link says nothing: the connection has its own message.
    fn dashboard_call<T: DeserializeOwned + Send + 'static>(
        &mut self,
        method: &'static str,
        done: impl FnOnce(&mut Runner, Result<T, RpcError>) + Send + 'static,
    ) {
        let Some(client) = self.client() else {
            return;
        };
        let attempt = self.attempt;
        let tx = self.done_tx.clone();
        tokio::spawn(async move {
            let outcome = client.call(method, None).await;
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

    fn arrange_dashboard(&mut self) {
        let state = &self.dashboard;
        let info = state.info.as_ref();
        let live = state.live.as_ref();
        let cores = info
            .map(|i| i.computer.cpu_core_count)
            .filter(|n| *n > 0)
            .or(state.fallback_cores)
            .or_else(|| live.map(|l| l.cpu_core_percents.len() as u32));
        self.view.dashboard = DashboardScreen {
            loading: live.is_none() && info.is_none() && self.view.error.is_none(),
            outdated: state.outdated.then(|| OUTDATED.to_owned()),
            hero: info.map(|i| hero_of(&i.computer)),
            gauges: live.map(|l| gauges_of(l, cores)).unwrap_or_default(),
            cores: live
                .map(|l| {
                    l.cpu_core_percents
                        .iter()
                        .map(|p| (p / 100.0).clamp(0.0, 1.0))
                        .collect()
                })
                .unwrap_or_default(),
            trends: trends_of(&state.history),
            network: network_of(live, info.map(|i| &i.network)),
            tokens: info.map(|i| tokens_of(&i.tokens)),
            disks: live
                .map(|l| l.disks.iter().map(disk_of).collect())
                .unwrap_or_default(),
            agents: info.map(|i| DashboardAgentsView {
                working: i.agents.working,
                waiting: i.agents.waiting,
            }),
        };
    }
}

fn tone_of(percent: f64) -> GaugeTone {
    if percent >= 90.0 {
        GaugeTone::Hot
    } else if percent >= 75.0 {
        GaugeTone::Busy
    } else {
        GaugeTone::Calm
    }
}

fn whole_percent(percent: f64) -> String {
    format!("{:.0}%", percent.round())
}

fn degrees(celsius: f64) -> String {
    format!("{:.0} °C", celsius.round())
}

fn rate(bytes_per_sec: f64) -> String {
    format!("{}/s", bytes_label(bytes_per_sec.max(0.0) as u64))
}

/// "8 of 16 GB": the part in the whole's unit, so the two read together.
fn part_of(used: f64, total: f64) -> String {
    let whole = bytes_label(total.max(0.0) as u64);
    let (number, unit) = whole.split_once(' ').unwrap_or((whole.as_str(), ""));
    let steps = ["B", "KB", "MB", "GB", "TB"]
        .iter()
        .position(|u| *u == unit)
        .unwrap_or(0);
    let part = used.max(0.0) / 1024f64.powi(steps as i32);
    let part = if part >= 10.0 || part.fract() == 0.0 {
        format!("{part:.0}")
    } else {
        format!("{part:.1}")
    };
    format!("{part} of {number} {unit}")
}

/// Tokens the short way: 950, 1.2K, 685K, 31.5M, 2B.
pub(crate) fn tokens_label(tokens: f64) -> String {
    let tokens = tokens.max(0.0);
    let (value, unit) = if tokens >= 1e9 {
        (tokens / 1e9, "B")
    } else if tokens >= 1e6 {
        (tokens / 1e6, "M")
    } else if tokens >= 1e3 {
        (tokens / 1e3, "K")
    } else {
        return format!("{tokens:.0}");
    };
    if value >= 100.0 {
        format!("{value:.0}{unit}")
    } else {
        let short = format!("{value:.1}");
        format!("{}{unit}", short.strip_suffix(".0").unwrap_or(&short))
    }
}

fn plural(count: u64, one: &str) -> String {
    if count == 1 {
        format!("1 {one}")
    } else {
        format!("{count} {one}s")
    }
}

fn uptime_label(seconds: u64) -> String {
    let (days, hours, minutes) = (
        seconds / 86_400,
        (seconds % 86_400) / 3600,
        (seconds % 3600) / 60,
    );
    let parts = match (days, hours, minutes) {
        (0, 0, 0) => return "Up less than a minute".to_owned(),
        (0, 0, m) => plural(m, "minute"),
        (0, h, 0) => plural(h, "hour"),
        (0, h, m) => format!("{}, {}", plural(h, "hour"), plural(m, "minute")),
        (d, 0, _) => plural(d, "day"),
        (d, h, _) => format!("{}, {}", plural(d, "day"), plural(h, "hour")),
    };
    format!("Up {parts}")
}

fn hero_of(computer: &ComputerDto) -> DashboardHeroView {
    let mut chip = vec![computer.cpu_model.clone()];
    if computer.cpu_core_count > 0 {
        chip.push(format!("{} cores", computer.cpu_core_count));
    }
    if computer.mem_total_bytes > 0.0 {
        chip.push(bytes_label(computer.mem_total_bytes as u64));
    }
    let system = [computer.os_name.as_str(), computer.arch.as_str()]
        .into_iter()
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" · ");
    DashboardHeroView {
        name: computer.hostname.clone(),
        platform: computer.platform.clone(),
        system_label: system,
        version_label: computer.os_version.clone(),
        uptime_label: uptime_label(computer.uptime_seconds),
        chip_label: chip
            .into_iter()
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join(" · "),
    }
}

fn gauge(id: &str, label: &str, percent: f64, detail: Option<String>) -> GaugeView {
    let percent = percent.clamp(0.0, 100.0);
    let value_label = whole_percent(percent);
    let description = match &detail {
        Some(detail) => format!("{label} {value_label}, {detail}"),
        None => format!("{label} {value_label}"),
    };
    GaugeView {
        id: id.to_owned(),
        label: label.to_owned(),
        percent,
        value_label,
        detail,
        tone: tone_of(percent),
        description,
    }
}

fn gauges_of(live: &LiveDto, cores: Option<u32>) -> Vec<GaugeView> {
    let cpu_detail = live
        .cpu_temp_c
        .map(degrees)
        .or_else(|| cores.filter(|n| *n > 0).map(|n| format!("{n} cores")));
    let mut gauges = vec![
        gauge("cpu", "CPU", live.cpu_percent, cpu_detail),
        gauge(
            "memory",
            "Memory",
            live.mem_percent,
            (live.mem_total_bytes > 0.0)
                .then(|| part_of(live.mem_used_bytes, live.mem_total_bytes)),
        ),
    ];
    if let Some(gpu) = live.gpus.first() {
        let detail = if gpu.mem_total_bytes > 0.0 {
            Some(part_of(gpu.mem_used_bytes, gpu.mem_total_bytes))
        } else {
            gpu.temp_c.map(degrees)
        };
        gauges.push(gauge("gpu", "GPU", gpu.percent, detail));
    }
    gauges
}

fn share_line(values: impl Iterator<Item = f64>, top: f64) -> Vec<f64> {
    values
        .map(|v| {
            if top > 0.0 {
                (v / top).clamp(0.0, 1.0)
            } else {
                0.0
            }
        })
        .collect()
}

fn percent_trend(id: &str, label: &str, values: Vec<f64>) -> TrendView {
    let latest = values.last().copied().unwrap_or(0.0);
    let average = values.iter().sum::<f64>() / values.len().max(1) as f64;
    let peak = values.iter().copied().fold(0.0, f64::max);
    TrendView {
        id: id.to_owned(),
        label: label.to_owned(),
        value_label: whole_percent(latest),
        points: share_line(values.into_iter(), 100.0),
        second: Vec::new(),
        scale_label: "100%".to_owned(),
        summary: format!(
            "Average {}, peak {}",
            whole_percent(average),
            whole_percent(peak)
        ),
    }
}

fn trends_of(history: &VecDeque<Sample>) -> Vec<TrendView> {
    let Some(latest) = history.back() else {
        return Vec::new();
    };
    let peak_down = history.iter().map(|s| s.down).fold(0.0, f64::max);
    let peak_up = history.iter().map(|s| s.up).fold(0.0, f64::max);
    let top = peak_down.max(peak_up).max(1024.0);
    vec![
        percent_trend("cpu", "CPU", history.iter().map(|s| s.cpu).collect()),
        percent_trend(
            "memory",
            "Memory",
            history.iter().map(|s| s.memory).collect(),
        ),
        TrendView {
            id: "network".to_owned(),
            label: "Network".to_owned(),
            value_label: format!("↓ {}", rate(latest.down)),
            points: share_line(history.iter().map(|s| s.down), top),
            second: share_line(history.iter().map(|s| s.up), top),
            scale_label: rate(top),
            summary: format!("Peak {} down, {} up", rate(peak_down), rate(peak_up)),
        },
    ]
}

fn ping_of(ping: &PingDto) -> PingView {
    let (latency_label, quality) = match ping.latency_ms.filter(|_| ping.alive) {
        None => ("No reply".to_owned(), PingQuality::Down),
        Some(ms) => (
            format!("{:.0} ms", ms.round()),
            if ms < 80.0 {
                PingQuality::Good
            } else if ms < 150.0 {
                PingQuality::Fair
            } else {
                PingQuality::Poor
            },
        ),
    };
    PingView {
        host: ping.host.clone(),
        latency_label,
        quality,
    }
}

/// Two letters become the regional indicators that draw the country's flag.
fn flag_of(code: &str) -> Option<String> {
    let code = code.trim();
    if code.len() != 2 || !code.chars().all(|c| c.is_ascii_alphabetic()) {
        return None;
    }
    code.to_ascii_uppercase()
        .chars()
        .map(|c| char::from_u32(0x1F1E6 + (c as u32 - 'A' as u32)))
        .collect()
}

fn network_of(live: Option<&LiveDto>, info: Option<&NetworkDto>) -> Option<DashboardNetworkView> {
    if live.is_none() && info.is_none() {
        return None;
    }
    let public_ip = info
        .and_then(|i| i.public_ip.clone())
        .filter(|ip| !ip.is_empty());
    let known = |value: Option<&String>| {
        value
            .filter(|_| public_ip.is_some())
            .filter(|v| !v.is_empty())
            .cloned()
    };
    Some(DashboardNetworkView {
        down_label: rate(live.map_or(0.0, |l| l.net_rx_bytes_per_sec)),
        up_label: rate(live.map_or(0.0, |l| l.net_tx_bytes_per_sec)),
        country: known(info.and_then(|i| i.country.as_ref())),
        flag: known(info.and_then(|i| i.country_code.as_ref())).and_then(|c| flag_of(&c)),
        public_ip,
        addresses: info
            .map(|i| {
                i.addresses
                    .iter()
                    .map(|a| AddressView {
                        name: a.name.clone(),
                        address: a.address.clone(),
                    })
                    .collect()
            })
            .unwrap_or_default(),
        pings: live
            .map(|l| l.pings.iter().map(ping_of).collect())
            .unwrap_or_default(),
    })
}

fn disk_of(disk: &DiskDto) -> DiskView {
    DiskView {
        label: disk.label.clone(),
        read_label: rate(disk.read_bytes_per_sec),
        write_label: rate(disk.write_bytes_per_sec),
        temp_label: disk.temp_c.map(degrees),
    }
}

/// The colour's own, unless it is too dark to see on a dark card.
fn visible_color(color: &str, index: usize) -> String {
    let channel = |at: usize| {
        color
            .get(at..at + 2)
            .and_then(|hex| u8::from_str_radix(hex, 16).ok())
            .map(|v| {
                let v = f64::from(v) / 255.0;
                if v <= 0.03928 {
                    v / 12.92
                } else {
                    ((v + 0.055) / 1.055).powf(2.4)
                }
            })
    };
    let luminance = match (color.len(), channel(1), channel(3), channel(5)) {
        (7, Some(r), Some(g), Some(b)) if color.starts_with('#') => {
            0.2126 * r + 0.7152 * g + 0.0722 * b
        }
        _ => 0.0,
    };
    if luminance < DARKEST {
        STAND_INS[index % STAND_INS.len()].to_owned()
    } else {
        color.to_owned()
    }
}

fn tokens_of(tokens: &TokensDto) -> DashboardTokensView {
    let busiest = tokens.series.iter().copied().fold(0.0, f64::max);
    let days = tokens.series.len();
    let bars = tokens
        .series
        .iter()
        .enumerate()
        .map(|(i, value)| {
            let axis = crate::status::days_ago(days - 1 - i);
            TokenBarView {
                value: if busiest > 0.0 {
                    (value / busiest).clamp(0.0, 1.0)
                } else {
                    0.0
                },
                readout: format!("{axis}: {} tokens", tokens_label(*value)),
                axis,
            }
        })
        .collect();
    let average = tokens.series.iter().sum::<f64>() / days.max(1) as f64;
    let week: f64 = tokens
        .providers
        .iter()
        .map(|p| p.week_tokens.max(0.0))
        .sum();
    let providers = tokens
        .providers
        .iter()
        .filter(|p| p.week_tokens > 0.0)
        .enumerate()
        .map(|(index, p)| {
            let share = if week > 0.0 {
                p.week_tokens / week
            } else {
                0.0
            };
            TokenShareView {
                provider_id: p.provider_id.clone(),
                name: p.name.clone(),
                color: visible_color(&p.accent_color, index),
                share,
                percent_label: whole_percent(share * 100.0),
                tokens_label: tokens_label(p.week_tokens),
            }
        })
        .collect();
    DashboardTokensView {
        today_label: tokens_label(tokens.today_tokens),
        today_cost_label: tokens.today_usd.map(usd_label),
        week_label: tokens_label(tokens.week_tokens),
        week_cost_label: tokens.week_usd.map(usd_label),
        month_label: tokens_label(tokens.month_tokens),
        month_cost_label: tokens.month_usd.map(usd_label),
        bars,
        average_label: if days == 0 {
            "No tokens yet".to_owned()
        } else {
            format!("Average {} a day", tokens_label(average))
        },
        providers,
        empty: tokens.week_tokens <= 0.0 && tokens.today_tokens <= 0.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_read_short() {
        assert_eq!(tokens_label(0.0), "0");
        assert_eq!(tokens_label(950.0), "950");
        assert_eq!(tokens_label(1_240.0), "1.2K");
        assert_eq!(tokens_label(685_000.0), "685K");
        assert_eq!(tokens_label(8_000_000.0), "8M");
        assert_eq!(tokens_label(31_500_000.0), "31.5M");
        assert_eq!(tokens_label(2_000_000_000.0), "2B");
        assert_eq!(tokens_label(-5.0), "0");
    }

    #[test]
    fn uptime_names_the_two_biggest_units() {
        assert_eq!(uptime_label(30), "Up less than a minute");
        assert_eq!(uptime_label(60), "Up 1 minute");
        assert_eq!(uptime_label(3600), "Up 1 hour");
        assert_eq!(uptime_label(2 * 3600 + 5 * 60), "Up 2 hours, 5 minutes");
        assert_eq!(uptime_label(86_400 + 59 * 60), "Up 1 day");
        assert_eq!(uptime_label(3 * 86_400 + 4 * 3600), "Up 3 days, 4 hours");
    }

    #[test]
    fn a_part_reads_in_the_wholes_unit() {
        const GB: f64 = 1024.0 * 1024.0 * 1024.0;
        assert_eq!(part_of(8.0 * GB, 16.0 * GB), "8 of 16 GB");
        assert_eq!(part_of(12.5 * GB, 32.0 * GB), "12 of 32 GB");
        assert_eq!(part_of(1.5 * GB, 8.0 * GB), "1.5 of 8 GB");
        assert_eq!(part_of(512.0 * 1024.0 * 1024.0, 4.0 * GB), "0.5 of 4 GB");
    }

    #[test]
    fn a_flag_needs_two_letters() {
        assert_eq!(flag_of("de").as_deref(), Some("🇩🇪"));
        assert_eq!(flag_of("USA"), None);
        assert_eq!(flag_of("1A"), None);
        assert_eq!(flag_of(""), None);
    }

    #[test]
    fn a_colour_too_dark_for_a_dark_card_gets_a_stand_in() {
        assert_eq!(visible_color("#D97757", 0), "#D97757");
        assert_eq!(visible_color("#111111", 1), "#4F9DFF");
        assert_eq!(visible_color("nonsense", 0), "#00E673");
    }
}
