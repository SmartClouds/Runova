import Charts
import SwiftUI

// Monitoring as the desktop draws it: how the day went, a tile per state that narrows the list,
// cards with each monitor's recent checks, and a monitor's own screen with its services,
// incidents and a day of response times. The core says what; this only draws it.

/// How many checks a strip holds, as the desktop's cards do. Fewer checks leave empty slots.
private let stripSlots = 30

func monitorTone(_ state: MonitorState) -> BadgeTone {
    switch state {
    case .up: return .success
    case .degraded: return .warning
    case .down: return .danger
    case .paused, .unknown: return .neutral
    }
}

private func stateIcon(_ state: MonitorState) -> String {
    switch state {
    case .up: return RunovaIcons.success
    case .degraded: return RunovaIcons.warning
    case .down: return RunovaIcons.error
    case .paused: return RunovaIcons.stop
    case .unknown: return RunovaIcons.clock
    }
}

private extension RunovaPalette {
    func state(_ state: MonitorState) -> Color {
        switch state {
        case .up: return success
        case .degraded: return warning
        case .down: return destructive
        case .paused, .unknown: return mutedForeground
        }
    }
}

/// The worst state on show sets the summary's colour.
private func summaryState(_ summary: MonitorSummaryView) -> MonitorState {
    if summary.down > 0 { return .down }
    if summary.degraded > 0 { return .degraded }
    if summary.up > 0 { return .up }
    return .unknown
}

struct MonitoringTab: View {
    let view: AppView
    let intents: MonitoringIntents

    var body: some View {
        let screen = view.monitoring
        if screen.local.isEmpty && screen.cloud.isEmpty && screen.loading {
            LoadingRows()
        } else {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    PulseCard(summary: screen.summary, filter: screen.filter, onFilter: intents.filter)
                    // Errors come through the computer, so the row is there only while one is open.
                    if view.connection != nil {
                        Button(action: intents.openErrors) {
                            RunovaListRow(
                                title: "Errors", detail: "Issues Sentry reports to this computer",
                                icon: RunovaIcons.warning, iconTone: .danger
                            )
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                    if let note = screen.emptyNote { QuietNote(text: note, icon: RunovaIcons.filter) }
                    ForEach(screen.groups, id: \.title) { group in
                        GroupHeader(title: group.title, count: group.monitors.count)
                        if let note = group.note {
                            QuietNote(
                                text: note,
                                icon: group.title == "Runova Cloud" ? RunovaIcons.cloud : RunovaIcons.server)
                        }
                        ForEach(group.monitors, id: \.id) { monitor in
                            Button { intents.open(monitor.id) } label: { MonitorCard(monitor: monitor) }
                                .buttonStyle(.plain)
                        }
                    }
                }
                .padding(16)
            }
        }
    }
}

private struct GroupHeader: View {
    let title: String
    let count: Int

    @Environment(\.palette) private var palette

    var body: some View {
        HStack {
            RunovaSectionTitle(text: title)
            Spacer()
            if count > 0 { RunovaText("\(count)", style: RunovaType.caption, color: palette.mutedForeground) }
        }
        .padding(.top, 6)
    }
}

private struct QuietNote: View {
    let text: String
    let icon: String

    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14)
        HStack(spacing: 10) {
            RunovaIcon(glyph: icon, size: 13, color: palette.mutedForeground)
            RunovaText(text, style: RunovaType.small, color: palette.mutedForeground)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .background(shape.fill(palette.foreground.opacity(0.03)))
        .overlay(shape.strokeBorder(palette.foreground.opacity(0.06), lineWidth: 1))
    }
}

/// How the day went across every monitor, and a tile per state that narrows the list to it.
private struct PulseCard: View {
    let summary: MonitorSummaryView
    let filter: MonitorFilter
    let onFilter: (MonitorFilter) -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let worst = summaryState(summary)
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 14) {
                RunovaHeroIcon(icon: RunovaIcons.monitoring, tone: worst == .unknown ? .primary : monitorTone(worst))
                VStack(alignment: .leading, spacing: 3) {
                    if let uptime = summary.uptimeLabel {
                        RunovaText(uptime, style: RunovaTextStyle(size: 30, lineHeight: 34, weight: 700), maxLines: 1)
                    } else {
                        RunovaText("No checks yet", style: RunovaTextStyle(size: 20, lineHeight: 26, weight: 700))
                    }
                    RunovaText(summary.caption, style: RunovaType.small, color: palette.mutedForeground)
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 8) {
                Circle().fill(palette.state(worst)).frame(width: 8, height: 8)
                RunovaText(
                    summary.headline, style: RunovaType.labelStrong,
                    color: worst == .unknown ? palette.foreground : palette.state(worst))
            }
            VStack(spacing: 8) {
                HStack(spacing: 8) {
                    tile("Up", .up, summary.up, .up)
                    tile("Degraded", .degraded, summary.degraded, .degraded)
                }
                HStack(spacing: 8) {
                    tile("Down", .down, summary.down, .down)
                    tile("Paused", .paused, summary.paused, .paused)
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .runovaGlass()
    }

    private func tile(_ label: String, _ state: MonitorState, _ count: UInt32, _ narrows: MonitorFilter) -> some View {
        StateTile(label: label, state: state, count: count, chosen: filter == narrows) {
            onFilter(narrows)
        }
    }
}

private struct StateTile: View {
    let label: String
    let state: MonitorState
    let count: UInt32
    let chosen: Bool
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14)
        let lit = count > 0 && state != .paused
        Button(action: action) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    RunovaIcon(
                        glyph: stateIcon(state), size: 12,
                        color: count > 0 ? palette.state(state) : palette.mutedForeground.opacity(0.6))
                    RunovaText(label, style: RunovaType.caption, color: palette.mutedForeground, maxLines: 1)
                }
                RunovaText(
                    "\(count)", style: RunovaTextStyle(size: 22, lineHeight: 24, weight: 700),
                    color: lit ? palette.state(state) : palette.foreground)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(shape.fill(chosen ? palette.primary.opacity(0.10) : palette.foreground.opacity(0.03)))
            .overlay(
                shape.strokeBorder(
                    chosen ? palette.primary.opacity(0.35) : palette.foreground.opacity(0.07), lineWidth: 1))
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(label), \(count)")
        .accessibilityAddTraits(chosen ? [.isButton, .isSelected] : .isButton)
    }
}

/// One monitor: what and where it is, how it is doing, and its last checks as a strip.
private struct MonitorCard: View {
    let monitor: MonitorView

    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 18)
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                RunovaIconTile(
                    icon: monitor.source == .cloud ? RunovaIcons.cloud : RunovaIcons.monitoring,
                    tone: monitorTone(monitor.state))
                VStack(alignment: .leading, spacing: 2) {
                    RunovaText(monitor.name, style: RunovaType.title, maxLines: 1)
                    RunovaText(metaLine(monitor), style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                }
                Spacer(minLength: 0)
                RunovaBadge(text: monitor.stateLabel, tone: monitorTone(monitor.state), dot: true)
            }
            HStack(spacing: 8) {
                CardFact(label: "Response", value: monitor.latencyLabel ?? "None")
                CardFact(label: "Uptime, 24 h", value: monitor.uptimeLabel ?? "None")
                CardFact(label: "Every", value: monitor.intervalLabel ?? "Not set")
            }
            VStack(alignment: .leading, spacing: 6) {
                CheckStrip(checks: monitor.checks, description: monitor.checksLabel).frame(height: 22)
                HStack {
                    RunovaText(monitor.checksLabel, style: RunovaType.caption, color: palette.mutedForeground, maxLines: 1)
                    Spacer(minLength: 8)
                    let when = [monitor.checkedLabel, monitor.nextLabel].compactMap { $0 }
                    if !when.isEmpty {
                        RunovaText(
                            when.joined(separator: " · "), style: RunovaType.caption,
                            color: palette.mutedForeground, maxLines: 1)
                    }
                }
            }
            if let detail = monitor.detail { Callout(text: detail, state: monitor.state) }
            if let services = monitor.servicesLabel {
                HStack(spacing: 8) {
                    RunovaIcon(glyph: RunovaIcons.checklist, size: 12, color: palette.mutedForeground)
                    RunovaText(services, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                }
            }
        }
        .padding(14)
        .runovaGlass(radius: 18)
        .overlay(edge(shape))
        .contentShape(shape)
    }

    @ViewBuilder private func edge(_ shape: RoundedRectangle) -> some View {
        switch monitor.state {
        case .degraded: shape.strokeBorder(palette.warning.opacity(0.35), lineWidth: 1)
        case .down: shape.strokeBorder(palette.destructive.opacity(0.4), lineWidth: 1)
        default: EmptyView()
        }
    }
}

private func metaLine(_ monitor: MonitorView) -> String {
    let parts = [monitor.place, monitor.address, monitor.version].compactMap { $0 }
    if parts.isEmpty { return monitor.source == .cloud ? "Runova Cloud" : "This computer" }
    return parts.joined(separator: " · ")
}

private struct CardFact: View {
    let label: String
    let value: String

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            RunovaText(label, style: RunovaType.caption, color: palette.mutedForeground, maxLines: 1)
            RunovaText(value, style: RunovaType.labelStrong, maxLines: 1)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 12).fill(palette.foreground.opacity(0.035)))
    }
}

/// The problem in a line, tinted by how bad it is. A healthy monitor's line stays quiet.
private struct Callout: View {
    let text: String
    let state: MonitorState

    @Environment(\.palette) private var palette

    var body: some View {
        let bad = state == .down || state == .degraded
        let ink = bad ? palette.state(state) : palette.mutedForeground
        let shape = RoundedRectangle(cornerRadius: 12)
        HStack(alignment: .top, spacing: 8) {
            RunovaIcon(glyph: bad ? RunovaIcons.warning : RunovaIcons.info, size: 12, color: ink).padding(.top, 2)
            RunovaText(text, style: RunovaType.small, color: bad ? palette.foreground : palette.mutedForeground)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(shape.fill(bad ? ink.opacity(0.10) : palette.foreground.opacity(0.035)))
        .overlay(shape.strokeBorder(bad ? ink.opacity(0.25) : .clear, lineWidth: 1))
    }
}

/// The last checks as bars, oldest on the left, the way status pages draw them.
private struct CheckStrip: View {
    let checks: [MonitorCheckView]
    let description: String

    @Environment(\.palette) private var palette

    var body: some View {
        let shown = Array(checks.suffix(stripSlots))
        HStack(spacing: 2) {
            ForEach(0..<(stripSlots - shown.count), id: \.self) { _ in
                RoundedRectangle(cornerRadius: 2).fill(palette.foreground.opacity(0.07))
            }
            ForEach(Array(shown.enumerated()), id: \.offset) { _, check in
                RoundedRectangle(cornerRadius: 2).fill(ink(check.state))
            }
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(description)
    }

    private func ink(_ state: MonitorState) -> Color {
        switch state {
        case .up: return palette.success.opacity(0.8)
        case .degraded: return palette.warning.opacity(0.9)
        case .down: return palette.destructive.opacity(0.9)
        case .paused, .unknown: return palette.mutedForeground.opacity(0.4)
        }
    }
}

// MARK: - One monitor

struct MonitorScreen: View {
    let detail: MonitorDetailView
    let intents: MonitoringIntents

    @Environment(\.palette) private var palette

    var body: some View {
        let monitor = detail.monitor
        RunovaScreen(title: monitor.name, subtitle: monitor.address, onBack: intents.close) {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    Hero(detail: detail)
                    if let problem = monitor.detail { Callout(text: problem, state: monitor.state) }
                    if let note = detail.confirmingNote { QuietNote(text: note, icon: RunovaIcons.clock) }
                    StatGrid(stats: detail.stats)
                    Panel(title: "Recent checks", caption: monitor.checksLabel) {
                        CheckStrip(checks: monitor.checks, description: monitor.checksLabel).frame(height: 34)
                        HStack(spacing: 14) {
                            LegendMark(label: "Up", color: palette.success)
                            LegendMark(label: "Degraded", color: palette.warning)
                            LegendMark(label: "Down", color: palette.destructive)
                        }
                    }
                    Panel(title: "Response time", caption: "Each hour of the last day") {
                        if let chart = detail.chart {
                            LatencyChart(chart: chart)
                        } else if detail.loading {
                            RunovaSkeleton(width: 300)
                        } else {
                            RunovaText("No answers to chart yet.", style: RunovaType.small, color: palette.mutedForeground)
                        }
                    }
                    ServicesPanel(detail: detail)
                    if !detail.incidents.isEmpty || !detail.loading { IncidentsPanel(incidents: detail.incidents) }
                    if !detail.facts.isEmpty { FactsPanel(facts: detail.facts) }
                    Actions(monitor: monitor, intents: intents)
                }
                .padding(16)
            }
        }
    }
}

private struct Hero: View {
    let detail: MonitorDetailView

    @Environment(\.palette) private var palette

    var body: some View {
        let monitor = detail.monitor
        HStack(spacing: 14) {
            RunovaHeroIcon(
                icon: stateIcon(monitor.state), tone: monitor.state == .unknown ? .primary : monitorTone(monitor.state))
            VStack(alignment: .leading, spacing: 4) {
                RunovaText(
                    monitor.stateLabel, style: RunovaTextStyle(size: 24, lineHeight: 28, weight: 700),
                    color: monitor.state == .unknown ? palette.foreground : palette.state(monitor.state))
                let when = [monitor.checkedLabel, monitor.nextLabel].compactMap { $0 }
                if !when.isEmpty {
                    RunovaText(when.joined(separator: " · "), style: RunovaType.small, color: palette.mutedForeground)
                }
                HStack(spacing: 6) {
                    RunovaBadge(text: monitor.source == .cloud ? "Runova Cloud" : "This computer", tone: .primary)
                    if let version = monitor.version { RunovaBadge(text: version) }
                }
                .padding(.top, 4)
            }
            Spacer(minLength: 0)
        }
        .padding(16)
        .runovaGlass()
    }
}

private struct StatGrid: View {
    let stats: [MonitorFactView]

    @Environment(\.palette) private var palette

    var body: some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
            ForEach(stats, id: \.label) { stat in
                VStack(alignment: .leading, spacing: 4) {
                    RunovaText(stat.label, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                    RunovaText(stat.value, style: RunovaTextStyle(size: 22, lineHeight: 26, weight: 700), maxLines: 1)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .runovaGlass()
            }
        }
    }
}

/// A titled glass card with a quiet line under its title.
private struct Panel<Content: View>: View {
    let title: String
    let caption: String?
    @ViewBuilder let content: () -> Content

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                RunovaText(title, style: RunovaType.title)
                if let caption { RunovaText(caption, style: RunovaType.small, color: palette.mutedForeground) }
            }
            content()
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .runovaGlass()
    }
}

private struct LegendMark: View {
    let label: String
    let color: Color
    var dashed = false

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 6) {
            RoundedRectangle(cornerRadius: 2).fill(color).frame(width: dashed ? 14 : 8, height: dashed ? 2 : 8)
            RunovaText(label, style: RunovaType.caption, color: palette.mutedForeground)
        }
    }
}

private struct LatencyChart: View {
    let chart: MonitorChartView

    @Environment(\.palette) private var palette
    @State private var grown = false

    private var top: Double { max(chart.max, 1) }

    private func grow(_ value: Double) -> Double { grown ? value : 0 }

    private func scaleLabel(_ index: Int) -> String {
        let labels = Array(chart.yLabels.reversed())
        return index < labels.count ? labels[index] : ""
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            plot
            HStack(spacing: 14) {
                LegendMark(label: chart.lineLabel, color: palette.primary)
                LegendMark(label: chart.peakLabel, color: palette.warning, dashed: true)
            }
        }
        .onAppear { withAnimation(.easeOut(duration: 0.65)) { grown = true } }
    }

    private var plot: some View {
        let last = max(chart.points.count - 1, 0)
        return Chart {
            if chart.points.compactMap({ $0 }).count > 1 {
                ForEach(Array(chart.points.enumerated()), id: \.offset) { index, value in
                    if let value {
                        AreaMark(x: .value("Hour", index), y: .value("Time", grow(value)), series: .value("Series", "Wash"))
                            .foregroundStyle(
                                LinearGradient(
                                    colors: [palette.primary.opacity(0.28), palette.primary.opacity(0)],
                                    startPoint: .top, endPoint: .bottom))
                    }
                }
            }
            ForEach(Array(chart.peaks.enumerated()), id: \.offset) { index, value in
                if let value {
                    LineMark(x: .value("Hour", index), y: .value("Time", grow(value)), series: .value("Series", chart.peakLabel))
                        .foregroundStyle(palette.warning.opacity(0.75))
                        .lineStyle(StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round, dash: [5, 4]))
                }
            }
            ForEach(Array(chart.points.enumerated()), id: \.offset) { index, value in
                if let value {
                    LineMark(x: .value("Hour", index), y: .value("Time", grow(value)), series: .value("Series", chart.lineLabel))
                        .foregroundStyle(palette.primary)
                        .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                    if chart.points.count == 1 {
                        PointMark(x: .value("Hour", index), y: .value("Time", grow(value))).foregroundStyle(palette.primary)
                    }
                }
            }
        }
        .chartYScale(domain: 0...top)
        .chartXScale(domain: 0...max(last, 1))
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
            AxisMarks(values: [0, max(last, 1)]) { value in
                AxisValueLabel(anchor: value.index == 0 ? .topLeading : .topTrailing) {
                    Text(value.index == 0 ? chart.startLabel : chart.endLabel)
                        .font(RunovaType.caption.font).foregroundColor(palette.mutedForeground)
                }
            }
        }
        .frame(height: 160)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Response time over the last day: \(chart.lineLabel) and \(chart.peakLabel).")
    }
}

private struct ServicesPanel: View {
    let detail: MonitorDetailView

    @Environment(\.palette) private var palette

    var body: some View {
        Panel(title: "Services", caption: detail.monitor.servicesLabel) {
            if !detail.services.isEmpty {
                VStack(spacing: 0) {
                    ForEach(Array(detail.services.enumerated()), id: \.offset) { index, service in
                        if index > 0 { Rectangle().fill(palette.foreground.opacity(0.06)).frame(height: 1) }
                        ServiceRow(service: service)
                    }
                }
            } else if detail.loading {
                RunovaSkeleton(width: 300)
            } else {
                RunovaText(
                    detail.servicesNote ?? "The endpoint lists no checks of its own.",
                    style: RunovaType.small, color: palette.mutedForeground)
            }
        }
    }
}

/// A service's key, in the mono face a little smaller than the log's.
private let serviceName = RunovaTextStyle(
    size: 12, lineHeight: 16, weight: 400, tracking: 0, fontName: "JetBrainsMono-Regular")

private struct ServiceRow: View {
    let service: MonitorServiceView

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 10) {
                Circle().fill(palette.state(service.state)).frame(width: 8, height: 8)
                RunovaText(service.name, style: serviceName, maxLines: 1)
                Spacer(minLength: 4)
                if let reading = service.reading {
                    RunovaText(reading, style: RunovaType.caption, color: palette.mutedForeground, maxLines: 1)
                }
                RunovaBadge(text: service.stateLabel, tone: monitorTone(service.state))
            }
            if let message = service.message {
                RunovaText(
                    message, style: RunovaType.small,
                    color: service.state == .up ? palette.mutedForeground : palette.state(service.state)
                )
                .padding(.leading, 18)
            }
        }
        .padding(.vertical, 9)
    }
}

private struct IncidentsPanel: View {
    let incidents: [MonitorIncidentView]

    @Environment(\.palette) private var palette

    var body: some View {
        Panel(title: "Incidents", caption: incidents.isEmpty ? nil : "Newest first") {
            if incidents.isEmpty {
                HStack(spacing: 8) {
                    RunovaIcon(glyph: RunovaIcons.success, size: 13, color: palette.success)
                    RunovaText("No incidents. It has stayed up.", style: RunovaType.small, color: palette.mutedForeground)
                }
            } else {
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(Array(incidents.enumerated()), id: \.offset) { _, incident in
                        HStack(spacing: 12) {
                            RunovaIconTile(icon: stateIcon(incident.state), tone: monitorTone(incident.state), size: 32)
                            VStack(alignment: .leading, spacing: 0) {
                                RunovaText(incident.title, style: RunovaType.label, maxLines: 2)
                                RunovaText(
                                    "\(incident.whenLabel) · \(incident.lastedLabel)", style: RunovaType.caption,
                                    color: palette.mutedForeground)
                            }
                            Spacer(minLength: 0)
                            if incident.open { RunovaBadge(text: "Open", tone: .danger, dot: true) }
                        }
                    }
                }
            }
        }
    }
}

private struct FactsPanel: View {
    let facts: [MonitorFactView]

    @Environment(\.palette) private var palette

    var body: some View {
        Panel(title: "Details", caption: nil) {
            VStack(spacing: 0) {
                ForEach(Array(facts.enumerated()), id: \.offset) { index, fact in
                    if index > 0 { Rectangle().fill(palette.foreground.opacity(0.06)).frame(height: 1) }
                    HStack(alignment: .top, spacing: 12) {
                        RunovaText(fact.label, style: RunovaType.small, color: palette.mutedForeground)
                        Spacer(minLength: 8)
                        RunovaText(fact.value, style: RunovaType.smallMedium, alignment: .trailing)
                    }
                    .padding(.vertical, 9)
                }
            }
        }
    }
}

private struct Actions: View {
    let monitor: MonitorView
    let intents: MonitoringIntents

    var body: some View {
        if monitor.canCheck || monitor.canPause {
            HStack(spacing: 8) {
                if monitor.canCheck {
                    RunovaButton(text: "Check now", icon: RunovaIcons.refresh, wide: true) { intents.check(monitor.id) }
                }
                if monitor.canPause {
                    RunovaButton(
                        text: monitor.paused ? "Resume" : "Pause", kind: .soft,
                        icon: monitor.paused ? RunovaIcons.play : RunovaIcons.stop, wide: true
                    ) {
                        intents.setPaused(monitor.id, monitor.source, !monitor.paused)
                    }
                }
            }
            .padding(.top, 4)
        }
    }
}
