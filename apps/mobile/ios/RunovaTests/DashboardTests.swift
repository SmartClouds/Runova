import SwiftUI
import XCTest

@testable import Runova

/// The same fixtures and file names as `DashboardTest.kt`, for the comparison with Android (E179).
@MainActor
final class DashboardTests: XCTestCase {
    private let desk = ConnectionView(
        systemId: 1, systemName: "Sam's desk", phase: .connected, safetyCode: nil, direct: true, error: nil)

    private let wave = [
        0.22, 0.31, 0.27, 0.42, 0.38, 0.51, 0.46, 0.62, 0.55, 0.41, 0.36, 0.48, 0.58, 0.44, 0.39, 0.52, 0.61, 0.47,
        0.35, 0.38,
    ]

    private var gauges: [GaugeView] {
        [
            GaugeView(
                id: "cpu", label: "CPU", percent: 38, valueLabel: "38%", detail: "58 °C", tone: .calm,
                description: "CPU 38%, 58 °C"),
            GaugeView(
                id: "memory", label: "Memory", percent: 81, valueLabel: "81%", detail: "26 of 32 GB", tone: .busy,
                description: "Memory 81%, 26 of 32 GB"),
            GaugeView(
                id: "gpu", label: "GPU", percent: 93, valueLabel: "93%", detail: "6.4 of 16 GB", tone: .hot,
                description: "GPU 93%, 6.4 of 16 GB"),
        ]
    }

    private var trends: [TrendView] {
        [
            TrendView(
                id: "cpu", label: "CPU", valueLabel: "38%", points: wave, second: [], scaleLabel: "100%",
                summary: "Average 44%, peak 62%"),
            TrendView(
                id: "memory", label: "Memory", valueLabel: "81%", points: wave.map { 0.7 + $0 / 10 }, second: [],
                scaleLabel: "100%", summary: "Average 79%, peak 81%"),
            TrendView(
                id: "network", label: "Network", valueLabel: "↓ 2.3 MB/s", points: wave.map { $0 * 1.4 },
                second: wave.map { $0 / 4 }, scaleLabel: "3.1 MB/s", summary: "Peak 2.9 MB/s down, 340 KB/s up"),
        ]
    }

    private var tokens: DashboardTokensView {
        let days = [0.34, 0.51, 0.27, 0.79, 0.93, 0.46, 0.16, 0.4, 0.61, 0.85, 0.68, 1.0, 0.73, 0.76]
        let bars = days.enumerated().map { index, value -> TokenBarView in
            let back = days.count - 1 - index
            let axis = back == 0 ? "Today" : back == 1 ? "Yesterday" : "\(back) days ago"
            return TokenBarView(value: value, axis: axis, readout: "\(axis): 1.2M tokens")
        }
        return DashboardTokensView(
            todayLabel: "1.8M", todayCostLabel: "$4.12", weekLabel: "11.2M", weekCostLabel: "$26.80",
            monthLabel: "43.9M", monthCostLabel: "$98.45", bars: bars, averageLabel: "Average 1.5M a day",
            providers: [
                TokenShareView(
                    providerId: "claude-code", name: "Claude Code", color: "#D97757", share: 0.65, percentLabel: "65%",
                    tokensLabel: "7.3M"),
                TokenShareView(
                    providerId: "codex", name: "Codex", color: "#10A37F", share: 0.26, percentLabel: "26%",
                    tokensLabel: "3M"),
                TokenShareView(
                    providerId: "gemini-cli", name: "Gemini CLI", color: "#4F9DFF", share: 0.09, percentLabel: "9%",
                    tokensLabel: "960K"),
            ],
            empty: false)
    }

    private func window(
        _ label: String, _ used: Double, _ left: String, _ tone: GaugeTone, _ reset: String, _ resetIn: String,
        usedLabel: String? = nil
    ) -> CliLimitWindowView {
        let usedText = usedLabel ?? "\(Int(used * 100))% used"
        return CliLimitWindowView(
            label: label, used: used, usedLabel: usedText, leftLabel: left, tone: tone, resetLabel: reset,
            resetInLabel: resetIn, description: "\(label): \(usedText), \(left), \(reset.prefix(1).lowercased() + reset.dropFirst())")
    }

    private var limits: [CliLimitView] {
        [
            CliLimitView(
                providerId: "claude-code", name: "Claude Code", color: "#D97757", plan: "Max 5x", state: .ok,
                stateLabel: nil, note: nil, todayLabel: "1.2M today", weekLabel: "8.4M this week",
                windows: [
                    window("Session (5h)", 0.62, "38% left", .calm, "Resets today at 14:40", "in 3h 12m"),
                    window("Weekly", 0.34, "66% left", .calm, "Resets Friday at 09:00", "in 3d 18h"),
                    window("Weekly (Opus)", 0.81, "19% left", .busy, "Resets Friday at 09:00", "in 3d 18h"),
                ]),
            CliLimitView(
                providerId: "codex", name: "Codex", color: "#10A37F", plan: "Plus", state: .ok, stateLabel: nil,
                note: nil, todayLabel: "470K today", weekLabel: "2.9M this week",
                windows: [
                    window("Session (5h)", 0.18, "82% left", .calm, "Resets today at 13:41", "in 2h 13m"),
                    window("Weekly", 0.47, "53% left", .calm, "Resets Sunday at 08:20", "in 4d 18h"),
                ]),
            CliLimitView(
                providerId: "cursor", name: "Cursor", color: "#4F9DFF", plan: "Pro", state: .ok, stateLabel: nil,
                note: nil, todayLabel: "120K today", weekLabel: "940K this week",
                windows: [
                    window("Auto + Composer", 0.93, "7% left", .hot, "Resets Dec 31 at 11:28", "in 10d 0h"),
                    window("API", 0.22, "78% left", .calm, "Resets Dec 31 at 11:28", "in 10d 0h"),
                ]),
            CliLimitView(
                providerId: "gemini-cli", name: "Gemini CLI", color: "#1C69FF", plan: "Google sign-in",
                state: .estimate, stateLabel: "Estimate",
                note:
                    "Estimated against the 1,000 requests a day of a free Google sign-in. AI Pro allows 1,500 and AI Ultra 2,000.",
                todayLabel: "96K today", weekLabel: "960K this week",
                windows: [
                    window(
                        "Today", 0.312, "69% left", .calm, "Resets tomorrow at 03:00", "in 16h 30m",
                        usedLabel: "312 of 1,000 requests")
                ]),
        ]
    }

    private var full: DashboardScreen {
        DashboardScreen(
            loading: false, outdated: nil,
            hero: DashboardHeroView(
                name: "studio-pc", platform: "windows", systemLabel: "Windows 11 · x64", versionLabel: "10.0.26100",
                uptimeLabel: "Up 3 days, 4 hours", chipLabel: "AMD Ryzen 9 7950X · 16 cores · 32 GB"),
            gauges: gauges,
            cores: [0.31, 0.12, 0.44, 0.08, 0.19, 0.27, 0.62, 0.15, 0.09, 0.22, 0.37, 0.11, 0.18, 0.26, 0.41, 0.13],
            trends: trends,
            network: DashboardNetworkView(
                downLabel: "2.3 MB/s", upLabel: "340 KB/s", publicIp: "203.0.113.24", country: "Netherlands",
                flag: "🇳🇱",
                addresses: [
                    AddressView(name: "Ethernet", address: "192.168.1.42"),
                    AddressView(name: "vEthernet (WSL)", address: "172.24.160.1"),
                ],
                pings: [
                    PingView(host: "1.1.1.1", latencyLabel: "14 ms", quality: .good),
                    PingView(host: "github.com", latencyLabel: "96 ms", quality: .fair),
                    PingView(host: "10.0.0.9", latencyLabel: "No reply", quality: .down),
                ]),
            tokens: tokens,
            disks: [
                DiskView(label: "C:", readLabel: "18 MB/s", writeLabel: "4 MB/s", tempLabel: "41 °C"),
                DiskView(label: "D:", readLabel: "512 KB/s", writeLabel: "0 B/s", tempLabel: nil),
            ],
            agents: DashboardAgentsView(working: 2, waiting: 1), limits: limits)
    }

    private func view(_ dashboard: DashboardScreen? = nil) -> AppView {
        fixtureView(
            connection: desk,
            projects: [
                fixtureProject("p1", "northwind-shop"), fixtureProject("p2", "api"), fixtureProject("p3", "docs"),
            ],
            dashboard: dashboard ?? full)
    }

    func testTheBarStartsWithTheDashboardAndStatusIsInTheMenu() {
        XCTAssertEqual(deviceTabs.map(\.id), ["dashboard", "projects", "clis", "notifications", "pipelines"])
        XCTAssertTrue(menuSections.contains { $0.id == "status" })
    }

    func testDashboard() throws { try renderSnapshot(view(), "dashboard", tab: "dashboard") }

    func testAComputerOpensOnItsDashboard() throws {
        // The app remembers the tab it had before connecting, which is no tab of the device screen.
        try renderSnapshot(view(), "dashboard-from-systems", tab: "systems")
    }

    func testDashboardLight() throws { try renderSnapshot(view(), "dashboard-light", tab: "dashboard", dark: false) }

    func testDashboardOutdated() throws {
        let older = DashboardScreen(
            loading: false,
            outdated:
                "Update Runova on this computer to see its whole dashboard. Until then only its processor and memory show.",
            hero: nil, gauges: Array(gauges.prefix(2)), cores: [], trends: Array(trends.prefix(2)), network: nil,
            tokens: nil, disks: [], agents: nil, limits: [])
        try renderSnapshot(view(older), "dashboard-outdated", tab: "dashboard")
    }

    func testDashboardLoading() throws {
        let loading = DashboardScreen(
            loading: true, outdated: nil, hero: nil, gauges: [], cores: [], trends: [], network: nil, tokens: nil,
            disks: [], agents: nil, limits: [])
        try renderSnapshot(view(loading), "dashboard-loading", tab: "dashboard")
    }

    /// The limits sit below the first screen, so their picture is the card on its own.
    func testDashboardLimits() throws {
        let cards = limits
        try renderSnapshot(
            RunovaTheme(dark: true) {
                VStack(spacing: 12) {
                    ForEach(Array(cards.enumerated()), id: \.offset) { _, limit in
                        CliLimitCard(limit: limit)
                    }
                    Spacer(minLength: 0)
                }
                .padding(16)
                .background(RunovaTokens.dark.background)
            },
            "dashboard-limits")
    }

    func testRingToneFollowsTheProgressBarsColours() {
        let palette = RunovaTokens.dark
        XCTAssertEqual(RingTone.calm.color(palette), palette.primary)
        XCTAssertEqual(RingTone.busy.color(palette), palette.warning)
        XCTAssertEqual(RingTone.hot.color(palette), palette.destructive)
    }
}
