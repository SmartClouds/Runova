import Charts
import SwiftUI

struct StatusIntents {
    var openProvider: (String) -> Void = { _ in }
    var closeProvider: () -> Void = {}
}

private func limitBadge(_ state: LimitState) -> RunovaBadge? {
    switch state {
    case .ok: return nil
    case .estimate: return RunovaBadge(text: "Estimate")
    case .stale: return RunovaBadge(text: "Out of date", tone: .warning)
    case .unavailable: return RunovaBadge(text: "Unavailable", tone: .warning)
    }
}

private func providerBadge(_ state: ProviderState) -> RunovaBadge {
    switch state {
    case .ok: return RunovaBadge(text: "Connected", tone: .success, dot: true)
    case .connect: return RunovaBadge(text: "Not connected", dot: true)
    case .error: return RunovaBadge(text: "Problem", tone: .warning, dot: true)
    }
}

private func providerTone(_ state: ProviderState) -> BadgeTone {
    switch state {
    case .ok: return .success
    case .connect: return .neutral
    case .error: return .warning
    }
}

struct StatusTab: View {
    let view: AppView
    let intents: StatusIntents

    @Environment(\.palette) private var palette

    var body: some View {
        if let system = view.status.system {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    ComputerCard(system: system)
                    if !view.status.computer.isEmpty { ComputerList(items: view.status.computer) }
                    ForEach(view.status.limits, id: \.providerId) { LimitCard(limit: $0) }
                    RunovaSectionTitle(text: "All providers")
                    ForEach(view.status.providers, id: \.providerId) { provider in
                        Button {
                            intents.openProvider(provider.providerId)
                        } label: {
                            HStack(spacing: 8) {
                                RunovaListRow(
                                    title: provider.name, detail: provider.todayLabel.map { "\($0) today" },
                                    icon: RunovaIcons.agent, iconTone: providerTone(provider.state), flat: true)
                                providerBadge(provider.state)
                            }
                            .padding(.trailing, 12)
                            .rowCard()
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(16)
            }
        } else {
            LoadingRows()
        }
    }
}

private struct Meter: View {
    let label: String
    let value: String
    let percent: Double
    let detail: String
    var icon: String?

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                if let icon { RunovaIcon(glyph: icon, size: 14, color: palette.primary) }
                RunovaText(label, style: RunovaType.label)
                Spacer(minLength: 0)
                RunovaText(value, style: RunovaType.label)
            }
            RunovaProgress(percent: percent)
            RunovaText(detail, style: RunovaType.small, color: palette.mutedForeground)
        }
    }
}

private struct ComputerCard: View {
    let system: SystemStatsView

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard {
            VStack(alignment: .leading, spacing: 14) {
                Meter(
                    label: "CPU", value: system.cpuLabel, percent: system.cpuPercent, detail: system.cpuDetail,
                    icon: RunovaIcons.cpu)
                Meter(
                    label: "Memory", value: "\(Int(system.memPercent))%", percent: system.memPercent,
                    detail: system.memLabel, icon: RunovaIcons.memory)
                HStack(spacing: 8) {
                    RunovaIcon(glyph: RunovaIcons.network, size: 14, color: palette.primary)
                    RunovaText(
                        "Down \(system.netDownLabel), up \(system.netUpLabel)", style: RunovaType.small,
                        color: palette.mutedForeground)
                }
            }
        }
    }
}

private func computerIcon(_ id: String) -> String {
    if id.hasPrefix("run:") { return RunovaIcons.playCircle }
    if id.hasPrefix("plan:") { return RunovaIcons.sparkles }
    switch id {
    case "agents": return RunovaIcons.agent
    case "window": return RunovaIcons.playCircle
    case "relay": return RunovaIcons.bolt
    case "transfers": return RunovaIcons.file
    case "terminals": return RunovaIcons.terminal
    case "sync": return RunovaIcons.cloud
    case "github", "gitlab": return RunovaIcons.git
    case "docker": return RunovaIcons.deploy
    case "android": return RunovaIcons.mobile
    case "keep-awake": return RunovaIcons.clock
    default: return RunovaIcons.monitoring
    }
}

/// The rest of the desktop's status bar: what this computer can tell with no window open.
private struct ComputerList: View {
    let items: [ComputerItemView]

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard {
            VStack(alignment: .leading, spacing: 10) {
                RunovaSectionTitle(text: "On this computer")
                ForEach(items, id: \.id) { item in
                    HStack(spacing: 10) {
                        RunovaIconTile(icon: computerIcon(item.id), tone: item.attention ? .warning : .primary, size: 30)
                        VStack(alignment: .leading, spacing: 0) {
                            RunovaText(item.title, style: RunovaType.label)
                            if let detail = item.detail {
                                RunovaText(detail, style: RunovaType.small, color: palette.mutedForeground)
                            }
                        }
                        Spacer(minLength: 8)
                        RunovaBadge(text: item.value, tone: item.attention ? .warning : .neutral, dot: item.attention)
                    }
                }
            }
        }
    }
}

private struct LimitCard: View {
    let limit: LimitChipView

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    RunovaIcon(glyph: RunovaIcons.agent, size: 15, color: palette.primary)
                    RunovaText(limit.name, style: RunovaType.title)
                    if let plan = limit.plan { RunovaBadge(text: plan) }
                    Spacer(minLength: 0)
                    limitBadge(limit.state)
                }
                ForEach(limit.windows, id: \.label) { window in
                    Meter(
                        label: window.label, value: window.percentLabel, percent: window.percent,
                        detail: window.resetsLabel ?? "")
                }
                if limit.state != .ok, let problem = limit.problem {
                    RunovaText(problem, style: RunovaType.small, color: palette.mutedForeground)
                }
            }
        }
        .opacity(limit.state == .stale ? 0.7 : 1)
    }
}

struct ProviderScreen: View {
    let provider: ProviderUsageView
    let intents: StatusIntents

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaScreen(title: provider.name, onBack: intents.closeProvider) {
            VStack(alignment: .leading, spacing: 12) {
                if let error = provider.error { RunovaText(error, color: palette.destructive) }
                RunovaCard {
                    HStack(alignment: .top) {
                        Figure(label: "Today", value: provider.todayLabel)
                        Figure(label: "7 days", value: provider.weekLabel)
                        Figure(label: "30 days", value: provider.monthLabel)
                    }
                }
                if let chart = provider.chart { UsageChart(chart: chart) }
            }
            .padding(16)
            Spacer(minLength: 0)
        }
    }
}

private struct Figure: View {
    let label: String
    let value: String?

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            RunovaText(label, style: RunovaType.caption, color: palette.mutedForeground)
            RunovaText(value ?? "None", style: RunovaType.title)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A short dashed stroke, the key for a reference line drawn dashed across a chart.
private struct DashKey: View {
    let color: Color

    var body: some View {
        Path { path in
            path.move(to: CGPoint(x: 0, y: 4))
            path.addLine(to: CGPoint(x: 16, y: 4))
        }
        .stroke(color, style: StrokeStyle(lineWidth: 1.5, dash: [4, 3]))
        .frame(width: 16, height: 8)
    }
}

/// Each day's spend as a bar, the average dashed across, and a finger on a day reads it out.
private struct UsageChart: View {
    let chart: UsageChartView

    @Environment(\.palette) private var palette
    @State private var picked: Int?
    @State private var grown = false

    private var top: Double { max(chart.max, 0.000_1) }

    private var ticks: [String] {
        let count = chart.bars.count
        guard count > 0 else { return [] }
        return Array(Set([0, count / 2, count - 1])).sorted().map { String($0) }
    }

    private var fill: LinearGradient {
        LinearGradient(colors: [palette.primary, palette.primary.opacity(0.55)], startPoint: .top, endPoint: .bottom)
    }

    private func height(_ value: Double) -> Double {
        value > 0 ? (grown ? value : 0) : top * 0.012
    }

    private func opacity(_ index: Int) -> Double {
        picked == nil || picked == index ? 1 : 0.35
    }

    private func scaleLabel(_ index: Int) -> String {
        let labels = Array(chart.yLabels.reversed())
        return index < labels.count ? labels[index] : ""
    }

    private func tickLabel(_ raw: String?) -> String {
        guard let raw, let index = Int(raw), index < chart.bars.count else { return "" }
        return chart.bars[index].axis
    }

    private func tickAnchor(_ raw: String?) -> UnitPoint {
        guard let raw, let index = Int(raw) else { return .top }
        if index == 0 { return .topLeading }
        return index == chart.bars.count - 1 ? .topTrailing : .top
    }

    var body: some View {
        RunovaCard {
            VStack(alignment: .leading, spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    RunovaText(chart.title, style: RunovaType.title)
                    RunovaText(chart.subtitle, style: RunovaType.small, color: palette.mutedForeground)
                }
                readout
                plot
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .onAppear { withAnimation(.easeOut(duration: 0.65)) { grown = true } }
    }

    private var readout: some View {
        HStack(spacing: 8) {
            if let picked, picked < chart.bars.count {
                Circle().fill(palette.primary).frame(width: 8, height: 8)
                RunovaText(chart.bars[picked].readout, style: RunovaType.labelStrong, maxLines: 1)
            } else {
                DashKey(color: palette.foreground.opacity(0.55))
                RunovaText(chart.summary, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
            }
        }
        .frame(height: 18)
    }

    private var plot: some View {
        Chart {
            ForEach(Array(chart.bars.enumerated()), id: \.offset) { index, bar in
                BarMark(
                    x: .value("Day", String(index)),
                    yStart: .value("Spend", 0.0),
                    yEnd: .value("Spend", height(bar.value)),
                    width: .ratio(0.62)
                )
                .cornerRadius(bar.value > 0 ? 4 : 1)
                .foregroundStyle(bar.value > 0 ? AnyShapeStyle(fill) : AnyShapeStyle(palette.mutedForeground.opacity(0.3)))
                .opacity(opacity(index))
            }
            if chart.average > 0 {
                RuleMark(y: .value("Average", grown ? chart.average : 0))
                    .foregroundStyle(palette.foreground.opacity(0.55))
                    .lineStyle(StrokeStyle(lineWidth: 1.5, dash: [4, 3]))
            }
        }
        .chartYScale(domain: 0...top)
        .chartYAxis {
            AxisMarks(position: .leading, values: [0, top / 2, top]) { value in
                AxisGridLine(stroke: StrokeStyle(lineWidth: 1, dash: value.index == 0 ? [] : [3, 4]))
                    .foregroundStyle(palette.border)
                AxisValueLabel {
                    Text(scaleLabel(value.index)).font(RunovaType.caption.font).foregroundColor(palette.mutedForeground)
                }
            }
        }
        .chartXAxis {
            AxisMarks(values: ticks) { value in
                AxisValueLabel(anchor: tickAnchor(value.as(String.self))) {
                    Text(tickLabel(value.as(String.self))).font(RunovaType.caption.font).foregroundColor(palette.mutedForeground)
                }
            }
        }
        .chartOverlay { proxy in
            GeometryReader { geometry in
                Rectangle().fill(.clear).contentShape(Rectangle())
                    .gesture(
                        DragGesture(minimumDistance: 0).onChanged { drag in
                            let origin = geometry[proxy.plotAreaFrame].origin
                            if let raw: String = proxy.value(atX: drag.location.x - origin.x), let index = Int(raw) {
                                picked = min(max(index, 0), chart.bars.count - 1)
                            }
                        })
            }
        }
        .frame(height: 190)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(chart.title), \(chart.subtitle.lowercased()). \(chart.summary). Touch a day to read it.")
    }
}
