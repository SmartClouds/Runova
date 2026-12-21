import SwiftUI
import UIKit

/// The first tab after picking a computer (E179): how it is doing, where it is, and its AI use.
struct DashboardTab: View {
    let view: AppView
    let connection: ConnectionView
    let go: (String) -> Void

    var body: some View {
        let board = view.dashboard
        if board.loading {
            DashboardLoading()
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    DashboardHero(board: board, connection: connection)
                    if let note = board.outdated { OutdatedCard(note: note) }
                    if !board.gauges.isEmpty { GaugesCard(gauges: board.gauges) }
                    if !board.trends.isEmpty { ActivityCard(trends: board.trends, cores: board.cores) }
                    if let network = board.network { NetworkCard(network: network) }
                    if let tokens = board.tokens { TokensCard(tokens: tokens) { go("status") } }
                    if !board.limits.isEmpty {
                        LimitsHeading()
                        ForEach(Array(board.limits.enumerated()), id: \.offset) { _, limit in
                            CliLimitCard(limit: limit)
                        }
                    }
                    if !board.disks.isEmpty { DisksCard(disks: board.disks) }
                    DashboardTiles(projects: view.projects.count, agents: board.agents, go: go)
                }
                .padding(.horizontal, 16)
                .padding(.top, 14)
                .padding(.bottom, 28)
            }
        }
    }
}

private func ringTone(_ tone: GaugeTone) -> RingTone {
    switch tone {
    case .calm: return .calm
    case .busy: return .busy
    case .hot: return .hot
    }
}

/// `#rrggbb` to a colour, or `nil` when it is not one.
private func hexColor(_ text: String) -> Color? {
    guard text.count == 7, text.hasPrefix("#"), let value = UInt32(text.dropFirst(), radix: 16) else { return nil }
    return Color(hex: value)
}

private struct DashboardLoading: View {
    var body: some View {
        VStack(spacing: 12) {
            ForEach([120.0, 150.0, 200.0], id: \.self) { height in
                RunovaCard {
                    VStack(alignment: .leading, spacing: 12) {
                        RunovaSkeleton(width: 140)
                        RunovaSkeleton(width: 260)
                        RunovaSkeleton(width: 200)
                    }
                    .frame(maxWidth: .infinity, minHeight: height - 32, alignment: .topLeading)
                }
            }
        }
        .padding(16)
        .frame(maxHeight: .infinity, alignment: .top)
    }
}

/// A dot that breathes while the numbers keep coming.
private struct LiveDot: View {
    @Environment(\.palette) private var palette
    @Environment(\.runovaMotion) private var motion
    @State private var grow = false

    var body: some View {
        HStack(spacing: 6) {
            ZStack {
                Circle()
                    .fill(palette.primary.opacity(grow ? 0 : 0.45))
                    .frame(width: 8, height: 8)
                    .scaleEffect(grow ? 2 : 1)
                Circle().fill(palette.primary).frame(width: 6, height: 6)
            }
            RunovaText("Live", style: RunovaType.caption, color: palette.primary)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 3)
        .background(Capsule().fill(palette.primary.opacity(0.12)))
        .onAppear {
            guard motion else { return }
            withAnimation(.linear(duration: 1.6).repeatForever(autoreverses: false)) { grow = true }
        }
    }
}

private struct DashboardHero: View {
    let board: DashboardScreen
    let connection: ConnectionView

    @Environment(\.palette) private var palette

    var body: some View {
        let hero = board.hero
        RunovaCard(padding: 18) {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 14) {
                    RunovaIconTile(icon: RunovaIcons.systems, tone: .primary, size: 48)
                    VStack(alignment: .leading, spacing: 2) {
                        RunovaText(
                            hero?.name ?? connection.systemName,
                            style: RunovaTextStyle(size: 20, lineHeight: 26, weight: 600), maxLines: 1)
                        if let hero {
                            RunovaText(hero.systemLabel, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                        }
                    }
                    Spacer(minLength: 0)
                    if board.outdated == nil && !board.gauges.isEmpty { LiveDot() }
                }
                HStack(spacing: 8) {
                    if let hero { RunovaBadge(text: hero.uptimeLabel) }
                    if let version = hero?.versionLabel, !version.isEmpty { RunovaBadge(text: version) }
                }
                if let chip = hero?.chipLabel, !chip.isEmpty {
                    HStack(spacing: 8) {
                        RunovaIcon(glyph: RunovaIcons.cpu, size: 13, color: palette.mutedForeground)
                        RunovaText(chip, style: RunovaType.small, color: palette.mutedForeground, maxLines: 2)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(
            GeometryReader { geometry in
                RadialGradient(
                    colors: [palette.primary.opacity(0.22), .clear],
                    center: UnitPoint(x: 0.92, y: 0), startRadius: 0, endRadius: geometry.size.width * 0.75)
            }
            .clipShape(RoundedRectangle(cornerRadius: RunovaShape.lg + 2)))
    }
}

private struct OutdatedCard: View {
    let note: String

    var body: some View {
        RunovaCard {
            HStack(spacing: 12) {
                RunovaIconTile(icon: RunovaIcons.info, tone: .warning, size: 34)
                RunovaText(note, style: RunovaType.small)
                Spacer(minLength: 0)
            }
        }
    }
}

private struct GaugesCard: View {
    let gauges: [GaugeView]

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard(padding: 12) {
            HStack(spacing: 0) {
                ForEach(gauges, id: \.id) { gauge in
                    VStack(spacing: 6) {
                        RunovaRing(
                            fraction: gauge.percent / 100, tone: ringTone(gauge.tone), description: gauge.description,
                            size: gauges.count > 2 ? 92 : 108
                        ) {
                            VStack(spacing: 0) {
                                RunovaText(gauge.valueLabel, style: RunovaTextStyle(size: 19, lineHeight: 22, weight: 600))
                                RunovaText(gauge.label, style: RunovaType.caption, color: palette.mutedForeground)
                            }
                        }
                        RunovaText(gauge.detail ?? " ", style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
        }
    }
}

private struct CardHeading<Trailing: View>: View {
    let title: String
    @ViewBuilder var trailing: () -> Trailing

    var body: some View {
        HStack {
            RunovaSectionTitle(text: title)
            Spacer(minLength: 0)
            trailing()
        }
    }
}

extension CardHeading where Trailing == EmptyView {
    init(title: String) {
        self.title = title
        self.trailing = { EmptyView() }
    }
}

private struct LegendDot: View {
    let color: Color
    let text: String

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 8, height: 8)
            RunovaText(text, style: RunovaType.caption, color: palette.mutedForeground)
        }
    }
}

private struct ActivityCard: View {
    let trends: [TrendView]
    let cores: [Double]

    @Environment(\.palette) private var palette
    @State private var picked = 0

    var body: some View {
        let trend = trends.indices.contains(picked) ? trends[picked] : trends[0]
        RunovaCard {
            VStack(alignment: .leading, spacing: 14) {
                CardHeading(title: "Activity") {
                    RunovaText("Last 2 minutes", style: RunovaType.caption, color: palette.mutedForeground)
                }
                RunovaSegmented(items: trends.map(\.label), selected: picked) { picked = $0 }
                HStack(alignment: .lastTextBaseline, spacing: 10) {
                    RunovaText(trend.valueLabel, style: RunovaTextStyle(size: 26, lineHeight: 30, weight: 600))
                    RunovaText(trend.summary, style: RunovaType.small, color: palette.mutedForeground, maxLines: 2)
                    Spacer(minLength: 0)
                }
                ZStack(alignment: .topLeading) {
                    RunovaSparkline(
                        points: trend.points, description: "\(trend.label), \(trend.summary)", second: trend.second)
                    RunovaText(
                        trend.scaleLabel, style: RunovaTextStyle(size: 10, lineHeight: 12, weight: 500),
                        color: palette.mutedForeground.opacity(0.8))
                }
                .frame(height: 118)
                if !trend.second.isEmpty {
                    HStack(spacing: 14) {
                        LegendDot(color: palette.primary, text: "Download")
                        LegendDot(color: palette.foreground.opacity(0.45), text: "Upload")
                    }
                }
                if !cores.isEmpty && trend.id == "cpu" { CoreStrip(cores: cores) }
            }
        }
    }
}

/// Each core as a small bar, in the ring's colours.
private struct CoreStrip: View {
    let cores: [Double]

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            RunovaText("\(cores.count) cores", style: RunovaType.caption, color: palette.mutedForeground)
            HStack(alignment: .bottom, spacing: 3) {
                ForEach(Array(cores.enumerated()), id: \.offset) { _, load in
                    let share = min(max(load, 0), 1)
                    let ink = share >= 0.9 ? palette.destructive : share >= 0.75 ? palette.warning : palette.primary
                    ZStack(alignment: .bottom) {
                        RoundedRectangle(cornerRadius: 3).fill(palette.foreground.opacity(0.07))
                        RoundedRectangle(cornerRadius: 3).fill(ink).frame(height: max(30 * share, 2))
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .frame(height: 30)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Load on each of \(cores.count) cores")
        }
    }
}

private struct CopyRow<Leading: View>: View {
    let label: String
    let value: String
    @ViewBuilder let leading: () -> Leading

    @Environment(\.palette) private var palette
    @State private var copied = false

    var body: some View {
        Button {
            UIPasteboard.general.string = value
            copied = true
            Task {
                try? await Task.sleep(nanoseconds: 1_600_000_000)
                copied = false
            }
        } label: {
            HStack(spacing: 12) {
                leading()
                VStack(alignment: .leading, spacing: 1) {
                    RunovaText(label, style: RunovaType.caption, color: palette.mutedForeground, maxLines: 1)
                    Text(value)
                        .font(.system(size: 13, weight: .semibold, design: .monospaced))
                        .foregroundColor(palette.foreground)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                if copied {
                    RunovaBadge(text: "Copied", tone: .primary)
                } else {
                    RunovaIcon(glyph: RunovaIcons.copy, size: 14, color: palette.mutedForeground)
                }
            }
            .padding(.vertical, 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Copy \(value)")
    }
}

private struct RoundIcon<Content: View>: View {
    @ViewBuilder let content: () -> Content

    @Environment(\.palette) private var palette

    var body: some View {
        content()
            .frame(width: 34, height: 34)
            .background(Circle().fill(palette.foreground.opacity(0.06)))
    }
}

private struct Rate: View {
    let icon: String
    let label: String
    let value: String
    let tint: Color

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 10) {
            RunovaIcon(glyph: icon, size: 14, color: tint)
                .frame(width: 34, height: 34)
                .background(Circle().fill(tint.opacity(0.13)))
            VStack(alignment: .leading, spacing: 0) {
                RunovaText(value, style: RunovaType.title, maxLines: 1)
                RunovaText(label, style: RunovaType.caption, color: palette.mutedForeground)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct Hairline: View {
    @Environment(\.palette) private var palette

    var body: some View {
        Rectangle().fill(palette.foreground.opacity(0.07)).frame(height: 1)
    }
}

private struct NetworkCard: View {
    let network: DashboardNetworkView

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard {
            VStack(alignment: .leading, spacing: 12) {
                CardHeading(title: "Network")
                HStack {
                    Rate(icon: RunovaIcons.pull, label: "Download", value: network.downLabel, tint: palette.primary)
                    Rate(
                        icon: RunovaIcons.push, label: "Upload", value: network.upLabel,
                        tint: palette.foreground.opacity(0.75))
                }
                Hairline()
                if let ip = network.publicIp {
                    CopyRow(label: (["Public address"] + [network.country].compactMap { $0 }).joined(separator: " · "), value: ip) {
                        RoundIcon {
                            if let flag = network.flag {
                                Text(flag).font(.system(size: 18))
                            } else {
                                RunovaIcon(glyph: RunovaIcons.globe, size: 14, color: palette.primary)
                            }
                        }
                    }
                } else {
                    RunovaText(
                        "The public address is unknown. The computer may be offline.", style: RunovaType.small,
                        color: palette.mutedForeground)
                }
                ForEach(network.addresses, id: \.address) { address in
                    CopyRow(label: address.name, value: address.address) {
                        RoundIcon { RunovaIcon(glyph: RunovaIcons.network, size: 13, color: palette.mutedForeground) }
                    }
                }
                if !network.pings.isEmpty {
                    Hairline()
                    RunovaText("Reaching out", style: RunovaType.caption, color: palette.mutedForeground)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(network.pings, id: \.host) { PingChip(ping: $0) }
                        }
                    }
                }
            }
        }
    }
}

private struct PingChip: View {
    let ping: PingView

    @Environment(\.palette) private var palette

    var body: some View {
        let ink: Color = {
            switch ping.quality {
            case .good: return palette.primary
            case .fair: return palette.warning
            case .poor: return palette.destructive
            case .down: return palette.mutedForeground
            }
        }()
        HStack(spacing: 7) {
            Circle().fill(ink).frame(width: 7, height: 7)
            RunovaText(ping.host, style: RunovaType.small, maxLines: 1)
            RunovaText(
                ping.latencyLabel, style: RunovaTextStyle(size: 12, lineHeight: 16, weight: 600), color: ink, maxLines: 1)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Capsule().fill(palette.foreground.opacity(0.05)))
        .accessibilityElement(children: .combine)
    }
}

private struct Figure: View {
    let label: String
    let value: String
    let cost: String?

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            RunovaText(label, style: RunovaType.caption, color: palette.mutedForeground)
            HStack(alignment: .lastTextBaseline, spacing: 6) {
                RunovaText(value, style: RunovaType.title)
                if let cost { RunovaText(cost, style: RunovaType.small, color: palette.mutedForeground) }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 12).fill(palette.foreground.opacity(0.04)))
    }
}

private struct TokensCard: View {
    let tokens: DashboardTokensView
    let onLimits: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard {
            VStack(alignment: .leading, spacing: 14) {
                CardHeading(title: "AI tokens") {
                    Button(action: onLimits) {
                        HStack(spacing: 4) {
                            RunovaText(
                                "See limits", style: RunovaTextStyle(size: 12, lineHeight: 16, weight: 600),
                                color: palette.primary)
                            RunovaIcon(glyph: RunovaIcons.forward, size: 10, color: palette.primary)
                        }
                        .padding(.horizontal, 6)
                        .padding(.vertical, 4)
                    }
                    .buttonStyle(.plain)
                }
                HStack(alignment: .lastTextBaseline, spacing: 10) {
                    RunovaText(tokens.todayLabel, style: RunovaTextStyle(size: 32, lineHeight: 36, weight: 600))
                    RunovaText("tokens today", style: RunovaType.small, color: palette.mutedForeground)
                    Spacer(minLength: 0)
                    if let cost = tokens.todayCostLabel { RunovaBadge(text: cost, tone: .primary) }
                }
                HStack(spacing: 10) {
                    Figure(label: "7 days", value: tokens.weekLabel, cost: tokens.weekCostLabel)
                    Figure(label: "30 days", value: tokens.monthLabel, cost: tokens.monthCostLabel)
                }
                if tokens.empty {
                    RunovaText("No AI tokens this week", style: RunovaType.small, color: palette.mutedForeground)
                }
                if !tokens.bars.isEmpty { TokenBars(tokens: tokens) }
                if !tokens.providers.isEmpty { Shares(tokens: tokens) }
            }
        }
    }
}

/// A bar a day, today brightest, and a finger on a day reads it out.
private struct TokenBars: View {
    let tokens: DashboardTokensView

    @Environment(\.palette) private var palette
    @State private var picked: Int?

    var body: some View {
        let bars = tokens.bars
        VStack(alignment: .leading, spacing: 6) {
            RunovaText(
                picked.flatMap { bars.indices.contains($0) ? bars[$0].readout : nil } ?? tokens.averageLabel,
                style: RunovaType.small, color: picked == nil ? palette.mutedForeground : palette.foreground, maxLines: 1)
            HStack(alignment: .bottom, spacing: 4) {
                ForEach(Array(bars.enumerated()), id: \.offset) { index, bar in
                    let on = picked == index || index == bars.count - 1
                    Button {
                        picked = picked == index ? nil : index
                    } label: {
                        VStack(spacing: 0) {
                            Spacer(minLength: 0)
                            UnevenRoundedRectangle(
                                topLeadingRadius: 4, bottomLeadingRadius: 2, bottomTrailingRadius: 2,
                                topTrailingRadius: 4
                            )
                            .fill(on ? palette.primary : palette.primary.opacity(0.38))
                            .frame(height: 64 * min(max(bar.value, 0.04), 1))
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(bar.readout)
                }
            }
            .frame(height: 64)
            HStack {
                RunovaText(
                    bars.first?.axis ?? "", style: RunovaTextStyle(size: 10, lineHeight: 12, weight: 500),
                    color: palette.mutedForeground)
                Spacer(minLength: 0)
                RunovaText(
                    bars.last?.axis ?? "", style: RunovaTextStyle(size: 10, lineHeight: 12, weight: 500),
                    color: palette.mutedForeground)
            }
        }
    }
}

/// This week's tokens split by provider, as one bar and a legend under it.
private struct Shares: View {
    let tokens: DashboardTokensView

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            RunovaText("This week by provider", style: RunovaType.caption, color: palette.mutedForeground)
            GeometryReader { geometry in
                let gaps = CGFloat(max(tokens.providers.count - 1, 0)) * 2
                HStack(spacing: 2) {
                    ForEach(tokens.providers, id: \.providerId) { share in
                        Rectangle()
                            .fill(hexColor(share.color) ?? palette.primary)
                            .frame(width: max((geometry.size.width - gaps) * share.share, 2))
                    }
                }
            }
            .frame(height: 10)
            .clipShape(Capsule())
            ForEach(tokens.providers, id: \.providerId) { share in
                HStack(spacing: 10) {
                    RoundedRectangle(cornerRadius: 3)
                        .fill(hexColor(share.color) ?? palette.primary)
                        .frame(width: 10, height: 10)
                    RunovaText(share.name, style: RunovaType.label, maxLines: 1)
                    Spacer(minLength: 0)
                    RunovaText(share.tokensLabel, style: RunovaType.small, color: palette.mutedForeground)
                    RunovaText(
                        share.percentLabel, style: RunovaTextStyle(size: 12, lineHeight: 16, weight: 600),
                        alignment: .trailing
                    )
                    .frame(width: 40, alignment: .trailing)
                }
            }
        }
    }
}

/// Over the CLIs' cards: the reset times under it are on this phone's clock.
private struct LimitsHeading: View {
    @Environment(\.palette) private var palette

    var body: some View {
        HStack {
            RunovaSectionTitle(text: "AI limits")
            Spacer(minLength: 0)
            RunovaText("Times on this phone", style: RunovaType.caption, color: palette.mutedForeground)
        }
        .padding(.horizontal, 4)
        .padding(.top, 8)
    }
}

private func badgeTone(_ state: LimitState) -> BadgeTone {
    switch state {
    case .ok: return .primary
    case .estimate: return .neutral
    case .stale: return .warning
    case .unavailable: return .danger
    }
}

/// One CLI: its plan, what it spent, and each limit with what is left and when it starts again (E180).
/// Not private, so the tests can draw the cards that sit below the first screen.
struct CliLimitCard: View {
    let limit: CliLimitView

    @Environment(\.palette) private var palette

    var body: some View {
        let accent = hexColor(limit.color) ?? palette.primary
        RunovaCard {
            VStack(alignment: .leading, spacing: 16) {
                HStack(spacing: 12) {
                    RoundedRectangle(cornerRadius: 12)
                        .fill(accent.opacity(0.16))
                        .frame(width: 40, height: 40)
                        .overlay(RunovaIcon(glyph: RunovaIcons.agent, size: 18, color: accent))
                    VStack(alignment: .leading, spacing: 3) {
                        // The badges go under the name when they do not fit beside it, so the name stays whole.
                        ViewThatFits(in: .horizontal) {
                            HStack(spacing: 8) {
                                name
                                badges
                            }
                            VStack(alignment: .leading, spacing: 4) {
                                name
                                HStack(spacing: 8) { badges }
                            }
                        }
                        RunovaText(
                            "\(limit.todayLabel) · \(limit.weekLabel)", style: RunovaType.small,
                            color: palette.mutedForeground, maxLines: 1)
                    }
                    Spacer(minLength: 0)
                }
                ForEach(Array(limit.windows.enumerated()), id: \.offset) { _, window in
                    LimitWindow(window: window)
                }
                if let note = limit.note {
                    HStack(alignment: .top, spacing: 8) {
                        RunovaIcon(glyph: RunovaIcons.info, size: 12, color: palette.mutedForeground)
                            .padding(.top, 2)
                        RunovaText(note, style: RunovaType.small, color: palette.mutedForeground)
                    }
                }
            }
        }
    }
}

extension CliLimitCard {
    fileprivate var name: some View {
        RunovaText(limit.name, style: RunovaType.title, maxLines: 1).fixedSize()
    }

    @ViewBuilder fileprivate var badges: some View {
        if let plan = limit.plan { RunovaBadge(text: plan) }
        if let state = limit.stateLabel { RunovaBadge(text: state, tone: badgeTone(limit.state), dot: true) }
    }
}

private struct LimitWindow: View {
    let window: CliLimitWindowView

    @Environment(\.palette) private var palette

    var body: some View {
        let tint: Color = {
            switch window.tone {
            case .calm: return palette.primary
            case .busy: return palette.warning
            case .hot: return palette.destructive
            }
        }()
        VStack(alignment: .leading, spacing: 7) {
            HStack(alignment: .lastTextBaseline) {
                RunovaText(window.label, style: RunovaType.label, maxLines: 1)
                Spacer(minLength: 0)
                if let left = window.leftLabel {
                    RunovaText(left, style: RunovaType.labelStrong, color: tint)
                }
            }
            if let used = window.used {
                GeometryReader { geometry in
                    ZStack(alignment: .leading) {
                        Capsule().fill(palette.foreground.opacity(0.08))
                        Capsule()
                            .fill(LinearGradient(colors: [tint.opacity(0.65), tint], startPoint: .leading, endPoint: .trailing))
                            .frame(width: geometry.size.width * min(max(used, 0.02), 1))
                    }
                }
                .frame(height: 8)
            }
            HStack {
                RunovaText(window.usedLabel, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                Spacer(minLength: 0)
                if let left = window.resetInLabel {
                    RunovaText(left, style: RunovaType.small, color: palette.mutedForeground)
                }
            }
            if let reset = window.resetLabel {
                HStack(spacing: 6) {
                    RunovaIcon(glyph: RunovaIcons.clock, size: 11, color: tint)
                    RunovaText(reset, style: RunovaType.smallMedium)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(window.description)
    }
}

private struct DisksCard: View {
    let disks: [DiskView]

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard {
            VStack(alignment: .leading, spacing: 12) {
                CardHeading(title: "Storage")
                ForEach(disks, id: \.label) { disk in
                    HStack(spacing: 12) {
                        RunovaIconTile(icon: RunovaIcons.server, tone: .neutral, size: 34)
                        VStack(alignment: .leading, spacing: 2) {
                            RunovaText(disk.label, style: RunovaType.label, maxLines: 1)
                            RunovaText(
                                "Read \(disk.readLabel) · Write \(disk.writeLabel)", style: RunovaType.small,
                                color: palette.mutedForeground, maxLines: 1)
                        }
                        Spacer(minLength: 0)
                        if let temp = disk.tempLabel { RunovaBadge(text: temp) }
                    }
                }
            }
        }
    }
}

private struct DashboardTiles: View {
    let projects: Int
    let agents: DashboardAgentsView?
    let go: (String) -> Void

    var body: some View {
        let working = Int(agents?.working ?? 0)
        let waiting = Int(agents?.waiting ?? 0)
        HStack(spacing: 12) {
            Tile(
                icon: RunovaIcons.folder, value: "\(projects)", label: "Projects", tone: .primary
            ) { go("projects") }
            Tile(
                icon: RunovaIcons.agent, value: "\(working + waiting)",
                label: agents == nil ? "Agents" : "\(working) working, \(waiting) waiting",
                tone: waiting > 0 ? .warning : .primary
            ) { go("clis") }
        }
    }
}

private struct Tile: View {
    let icon: String
    let value: String
    let label: String
    let tone: BadgeTone
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            RunovaCard(padding: 14) {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        RunovaIconTile(icon: icon, tone: tone, size: 32)
                        Spacer(minLength: 0)
                        RunovaIcon(glyph: RunovaIcons.forward, size: 10, color: palette.mutedForeground.opacity(0.6))
                    }
                    VStack(alignment: .leading, spacing: 0) {
                        RunovaText(value, style: RunovaTextStyle(size: 22, lineHeight: 26, weight: 600))
                        RunovaText(label, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .buttonStyle(.plain)
    }
}
