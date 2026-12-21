//! The dashboard the phone opens on (E179): the computer's live numbers, its addresses and the AI
//! tokens it went through, every label ready to read.

mod common;

use common::{World, connected};
use runova_ffi::view::{GaugeTone, PingQuality, Section};
use serde_json::{Value, json};

const GB: u64 = 1024 * 1024 * 1024;

fn live() -> Value {
    json!({
        "cpuPercent": 37.5,
        "cpuCorePercents": [10.0, 20.0, 50.0, 70.0],
        "cpuTempC": 61.0,
        "memPercent": 50.0,
        "memUsedBytes": 8 * GB,
        "memTotalBytes": 16 * GB,
        "netRxBytesPerSec": 1536 * 1024,
        "netTxBytesPerSec": 2048,
        "gpus": [{"label": "RTX 4090", "percent": 92.0, "memUsedBytes": 2 * GB, "memTotalBytes": 24 * GB, "tempC": 55.0}],
        "disks": [
            {"label": "C:", "readBytesPerSec": 1024 * 1024, "writeBytesPerSec": 0, "tempC": 40.0},
            {"label": "D:", "readBytesPerSec": 0, "writeBytesPerSec": 512, "tempC": null},
        ],
        "pings": [
            {"host": "1.1.1.1", "alive": true, "latencyMs": 12.0},
            {"host": "8.8.8.8", "alive": true, "latencyMs": 95.0},
            {"host": "github.com", "alive": true, "latencyMs": 240.0},
            {"host": "10.0.0.9", "alive": false, "latencyMs": null},
        ],
    })
}

fn info() -> Value {
    json!({
        "computer": {
            "hostname": "studio-pc",
            "platform": "windows",
            "osName": "Windows 11",
            "osVersion": "10.0.26300",
            "arch": "x64",
            "uptimeSeconds": 93_600 + 120,
            "cpuModel": "AMD Ryzen 9 7950X",
            "cpuCoreCount": 32,
            "memTotalBytes": 64 * GB,
        },
        "network": {
            "addresses": [{"name": "Ethernet", "address": "192.168.1.20"}, {"name": "vEthernet (WSL)", "address": "172.20.0.1"}],
            "publicIp": "203.0.113.7",
            "country": "Germany",
            "countryCode": "DE",
        },
        "tokens": {
            "todayTokens": 1_240_000,
            "weekTokens": 8_000_000,
            "monthTokens": 31_500_000,
            "todayUsd": 3.2,
            "weekUsd": 21.0,
            "monthUsd": null,
            "series": [0, 500_000, 1_000_000, 1_240_000],
            "providers": [
                {"providerId": "claude-code", "name": "Claude Code", "accentColor": "#D97757",
                 "todayTokens": 1_000_000, "weekTokens": 6_000_000, "monthTokens": 20_000_000, "todayUsd": 3.0},
                {"providerId": "cursor", "name": "Cursor", "accentColor": "#111111",
                 "todayTokens": 240_000, "weekTokens": 2_000_000, "monthTokens": 11_500_000, "todayUsd": 0.2},
            ],
        },
        "agents": {"working": 2, "waiting": 1},
    })
}

async fn on_dashboard(world: World) -> World {
    world.engine.open_section(Some(Section::Dashboard));
    world
        .until(
            |v| !v.dashboard.gauges.is_empty() && v.dashboard.tokens.is_some(),
            "the dashboard",
        )
        .await;
    world
}

async fn dashboard() -> World {
    let world = connected().await;
    world.computer.answer("dashboard.live", live());
    world.computer.answer("dashboard.info", info());
    on_dashboard(world).await
}

#[tokio::test(flavor = "multi_thread")]
async fn says_which_computer_it_is_and_how_long_it_has_been_up() {
    let world = dashboard().await;

    let hero = world.latest().unwrap().dashboard.hero.unwrap();

    assert_eq!(hero.name, "studio-pc");
    assert_eq!(hero.system_label, "Windows 11 · x64");
    assert_eq!(hero.version_label, "10.0.26300");
    assert_eq!(hero.uptime_label, "Up 1 day, 2 hours");
    assert_eq!(hero.chip_label, "AMD Ryzen 9 7950X · 32 cores · 64 GB");
    assert_eq!(hero.platform, "windows");
}

#[tokio::test(flavor = "multi_thread")]
async fn rings_for_the_processor_memory_and_graphics_card() {
    let world = dashboard().await;

    let gauges = world.latest().unwrap().dashboard.gauges;

    let ids: Vec<_> = gauges.iter().map(|g| g.id.as_str()).collect();
    assert_eq!(ids, ["cpu", "memory", "gpu"]);
    assert_eq!(gauges[0].label, "CPU");
    assert_eq!(gauges[0].value_label, "38%");
    assert_eq!(gauges[0].detail.as_deref(), Some("61 °C"));
    assert_eq!(gauges[0].tone, GaugeTone::Calm);
    assert_eq!(gauges[1].detail.as_deref(), Some("8 of 16 GB"));
    assert_eq!(gauges[2].label, "GPU");
    assert_eq!(gauges[2].detail.as_deref(), Some("2 of 24 GB"));
    assert_eq!(gauges[2].tone, GaugeTone::Hot);
    assert_eq!(gauges[2].description, "GPU 92%, 2 of 24 GB");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_ring_warms_up_at_three_quarters_and_runs_hot_at_ninety() {
    for (percent, tone) in [
        (74.9, GaugeTone::Calm),
        (75.0, GaugeTone::Busy),
        (89.9, GaugeTone::Busy),
        (90.0, GaugeTone::Hot),
    ] {
        let world = connected().await;
        let mut sample = live();
        sample["cpuPercent"] = json!(percent);
        world.computer.answer("dashboard.live", sample);
        world.computer.answer("dashboard.info", info());
        let world = on_dashboard(world).await;

        assert_eq!(
            world.latest().unwrap().dashboard.gauges[0].tone,
            tone,
            "{percent}"
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn without_a_graphics_card_there_are_two_rings_and_no_temperature_names_the_cores() {
    let world = connected().await;
    let mut sample = live();
    sample["gpus"] = json!([]);
    sample["cpuTempC"] = Value::Null;
    world.computer.answer("dashboard.live", sample);
    world.computer.answer("dashboard.info", info());
    let world = on_dashboard(world).await;

    let gauges = world.latest().unwrap().dashboard.gauges;

    assert_eq!(gauges.len(), 2);
    assert_eq!(gauges[0].detail.as_deref(), Some("32 cores"));
}

#[tokio::test(flavor = "multi_thread")]
async fn each_core_is_a_share_of_one() {
    let world = dashboard().await;

    assert_eq!(
        world.latest().unwrap().dashboard.cores,
        [0.1, 0.2, 0.5, 0.7]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn the_charts_keep_the_last_thirty_samples() {
    let world = dashboard().await;

    let view = world
        .until(
            |v| {
                v.dashboard
                    .trends
                    .first()
                    .is_some_and(|t| t.points.len() == 30)
            },
            "a full chart",
        )
        .await;
    // Ticks keep coming every 20 ms, and the chart still holds 30.
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    let later = world.latest().unwrap();

    let ids: Vec<_> = view
        .dashboard
        .trends
        .iter()
        .map(|t| t.id.as_str())
        .collect();
    assert_eq!(ids, ["cpu", "memory", "network"]);
    assert_eq!(later.dashboard.trends[0].points.len(), 30);
    let cpu = &later.dashboard.trends[0];
    assert!(cpu.points.iter().all(|p| (*p - 0.375).abs() < 1e-9));
    assert_eq!(cpu.value_label, "38%");
    assert_eq!(cpu.scale_label, "100%");
    assert_eq!(cpu.summary, "Average 38%, peak 38%");
    let network = &later.dashboard.trends[2];
    assert_eq!(network.value_label, "↓ 1.5 MB/s");
    assert_eq!(network.points.len(), network.second.len());
    assert_eq!(network.summary, "Peak 1.5 MB/s down, 2 KB/s up");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_network_shows_the_rates_and_both_kinds_of_address() {
    let world = dashboard().await;

    let network = world.latest().unwrap().dashboard.network.unwrap();

    assert_eq!(network.down_label, "1.5 MB/s");
    assert_eq!(network.up_label, "2 KB/s");
    assert_eq!(network.public_ip.as_deref(), Some("203.0.113.7"));
    assert_eq!(network.country.as_deref(), Some("Germany"));
    assert_eq!(network.flag.as_deref(), Some("🇩🇪"));
    assert_eq!(network.addresses.len(), 2);
    assert_eq!(network.addresses[0].name, "Ethernet");
    assert_eq!(network.addresses[0].address, "192.168.1.20");
}

#[tokio::test(flavor = "multi_thread")]
async fn pings_are_graded_by_how_long_they_take() {
    let world = dashboard().await;

    let pings = world.latest().unwrap().dashboard.network.unwrap().pings;

    let graded: Vec<_> = pings
        .iter()
        .map(|p| (p.host.as_str(), p.latency_label.as_str(), p.quality))
        .collect();
    assert_eq!(
        graded,
        [
            ("1.1.1.1", "12 ms", PingQuality::Good),
            ("8.8.8.8", "95 ms", PingQuality::Fair),
            ("github.com", "240 ms", PingQuality::Poor),
            ("10.0.0.9", "No reply", PingQuality::Down),
        ]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_public_address_without_a_country_has_no_flag() {
    let world = connected().await;
    let mut details = info();
    details["network"] =
        json!({"addresses": [], "publicIp": null, "country": null, "countryCode": null});
    world.computer.answer("dashboard.live", live());
    world.computer.answer("dashboard.info", details);
    let world = on_dashboard(world).await;

    let network = world.latest().unwrap().dashboard.network.unwrap();

    assert_eq!(network.public_ip, None);
    assert_eq!(network.flag, None);
    assert!(network.addresses.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn tokens_read_short_with_their_cost_and_each_providers_share() {
    let world = dashboard().await;

    let tokens = world.latest().unwrap().dashboard.tokens.unwrap();

    assert_eq!(tokens.today_label, "1.2M");
    assert_eq!(tokens.today_cost_label.as_deref(), Some("$3.20"));
    assert_eq!(tokens.week_label, "8M");
    assert_eq!(tokens.week_cost_label.as_deref(), Some("$21.00"));
    assert_eq!(tokens.month_label, "31.5M");
    assert_eq!(tokens.month_cost_label, None);
    assert_eq!(tokens.providers.len(), 2);
    assert_eq!(tokens.providers[0].name, "Claude Code");
    assert_eq!(tokens.providers[0].share, 0.75);
    assert_eq!(tokens.providers[0].percent_label, "75%");
    assert_eq!(tokens.providers[0].tokens_label, "6M");
    assert_eq!(tokens.providers[0].color, "#D97757");
    // Too dark to see on a dark card, so it gets one of the chart colours.
    assert_ne!(tokens.providers[1].color, "#111111");
    assert!(!tokens.empty);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_token_chart_has_a_bar_a_day_with_today_last() {
    let world = dashboard().await;

    let tokens = world.latest().unwrap().dashboard.tokens.unwrap();

    assert_eq!(tokens.bars.len(), 4);
    assert_eq!(tokens.bars[3].axis, "Today");
    assert_eq!(tokens.bars[3].readout, "Today: 1.2M tokens");
    assert_eq!(tokens.bars[2].axis, "Yesterday");
    assert_eq!(tokens.bars[3].value, 1.0);
    assert_eq!(tokens.bars[0].value, 0.0);
    assert_eq!(tokens.average_label, "Average 685K a day");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_week_without_tokens_says_so() {
    let world = connected().await;
    let mut details = info();
    details["tokens"] = json!({
        "todayTokens": 0, "weekTokens": 0, "monthTokens": 0,
        "todayUsd": null, "weekUsd": null, "monthUsd": null,
        "series": [], "providers": [],
    });
    world.computer.answer("dashboard.live", live());
    world.computer.answer("dashboard.info", details);
    let world = on_dashboard(world).await;

    let tokens = world.latest().unwrap().dashboard.tokens.unwrap();

    assert!(tokens.empty);
    assert_eq!(tokens.today_label, "0");
    assert!(tokens.bars.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn disks_and_agents_read_ready() {
    let world = dashboard().await;

    let view = world.latest().unwrap().dashboard;

    assert_eq!(view.disks.len(), 2);
    assert_eq!(view.disks[0].label, "C:");
    assert_eq!(view.disks[0].read_label, "1 MB/s");
    assert_eq!(view.disks[0].write_label, "0 B/s");
    assert_eq!(view.disks[0].temp_label.as_deref(), Some("40 °C"));
    assert_eq!(view.disks[1].temp_label, None);
    let agents = view.agents.unwrap();
    assert_eq!((agents.working, agents.waiting), (2, 1));
}

#[tokio::test(flavor = "multi_thread")]
async fn an_older_computer_gets_a_note_and_still_shows_its_processor_and_memory() {
    let world = connected().await;
    world
        .computer
        .refuse("dashboard.live", "unknown-method", "Unknown method");
    world
        .computer
        .refuse("dashboard.info", "unknown-method", "Unknown method");
    world.computer.answer(
        "status.system",
        json!({
            "cpuModel": "Ryzen 9", "cpuCoreCount": 16, "cpuPercent": 12.5, "memPercent": 80.0,
            "memUsedBytes": 8 * GB, "memTotalBytes": 10 * GB,
            "netRxBytesPerSec": 1024, "netTxBytesPerSec": 0,
        }),
    );
    world.engine.open_section(Some(Section::Dashboard));

    let view = world
        .until(
            |v| v.dashboard.outdated.is_some() && !v.dashboard.gauges.is_empty(),
            "the older computer's numbers",
        )
        .await;

    assert!(view.dashboard.outdated.unwrap().contains("Update Runova"));
    assert_eq!(view.dashboard.gauges.len(), 2);
    assert_eq!(view.dashboard.gauges[1].tone, GaugeTone::Busy);
    assert_eq!(view.dashboard.gauges[0].detail.as_deref(), Some("16 cores"));
    assert!(view.dashboard.tokens.is_none());
    assert!(!view.dashboard.loading);
    assert_eq!(view.error, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn shows_it_is_loading_until_the_first_numbers() {
    let world = connected().await;
    world.computer.keep_silent_on("dashboard.live");
    world.computer.keep_silent_on("dashboard.info");
    world.engine.open_section(Some(Section::Dashboard));

    let view = world.until(|v| v.dashboard.loading, "loading").await;

    assert!(view.dashboard.gauges.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn the_dashboard_is_cleared_when_the_computer_goes() {
    let world = dashboard().await;

    world.engine.disconnect();
    let view = world
        .until(|v| v.connection.is_none(), "disconnected")
        .await;

    assert!(view.dashboard.gauges.is_empty());
    assert!(view.dashboard.trends.is_empty());
    assert!(view.dashboard.hero.is_none());
}
