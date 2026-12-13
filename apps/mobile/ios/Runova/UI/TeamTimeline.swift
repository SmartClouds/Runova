import SwiftUI

// A run as the desktop's score (E150): a line for everyone on the team, time from left to right, a
// bar for every stretch of work. The names stay in place and the time scrolls. VoiceOver hears each
// line as the list of what that agent did.

/// Places go from 0 to this over the width.
private let fullWidth: CGFloat = 10_000
private let rowHeight: CGFloat = 50
private let barHeight: CGFloat = 22
private let markSize: CGFloat = 9
private let namesWidth: CGFloat = 112
private let timesHeight: CGFloat = 18

/// The same on every theme, as on the desktop.
func teamStageColor(_ stage: TeamStage) -> Color {
    switch stage {
    case .tests: return hsl(199, 0.85, 0.46)
    case .build: return hsl(152, 0.62, 0.40)
    case .review: return hsl(268, 0.65, 0.60)
    }
}

private func hsl(_ hue: Double, _ saturation: Double, _ lightness: Double) -> Color {
    let value = lightness + saturation * min(lightness, 1 - lightness)
    return Color(hue: hue / 360, saturation: value == 0 ? 0 : 2 * (1 - lightness / value), brightness: value)
}

/// As wide as there is room, or as the times under it need, and then it scrolls.
func teamTimelineWidth(times: Int, room: CGFloat) -> CGFloat { max(room, 62 * CGFloat(times)) }

struct TeamTimeline: View {
    let timeline: TeamTimelineView
    let onTerminal: (String) -> Void
    let onTask: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 0) {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(timeline.rows, id: \.id) { TeamRowName(row: $0, onTerminal: onTerminal) }
                }
                .frame(width: namesWidth)
                GeometryReader { geometry in
                    tracks(width: teamTimelineWidth(times: timeline.times.count, room: geometry.size.width))
                }
                .frame(height: rowHeight * CGFloat(timeline.rows.count) + timesHeight)
                // The names say all of it in words already.
                .accessibilityHidden(true)
            }
            TeamLegend().accessibilityHidden(true)
        }
    }

    private func tracks(width: CGFloat) -> some View {
        ScrollViewReader { reader in
            ScrollView(.horizontal, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 0) {
                    ZStack(alignment: .topLeading) {
                        TeamTimelineBehind(timeline: timeline)
                        VStack(spacing: 0) {
                            ForEach(timeline.rows, id: \.id) { TeamTimelineLine(row: $0, width: width, onTask: onTask) }
                        }
                    }
                    .frame(width: width, height: rowHeight * CGFloat(timeline.rows.count), alignment: .topLeading)
                    times(width: width)
                }
                .id("all")
            }
            .onAppear {
                // What goes on now is at the right edge, so that is where it opens.
                if timeline.live { reader.scrollTo("all", anchor: .trailing) }
            }
        }
    }

    private func times(width: CGFloat) -> some View {
        ZStack(alignment: .topLeading) {
            ForEach(Array(timeline.times.enumerated()), id: \.offset) { _, time in
                TeamTimeLabel(text: time.label).offset(x: place(time.at, width))
            }
        }
        .frame(width: width, height: timesHeight, alignment: .topLeading)
    }
}

private func place(_ at: UInt32, _ width: CGFloat) -> CGFloat { width * CGFloat(at) / fullWidth }

private struct TeamTimeLabel: View {
    let text: String
    @Environment(\.palette) private var palette

    var body: some View {
        RunovaText(text, style: RunovaType.caption, color: palette.mutedForeground, maxLines: 1).fixedSize()
    }
}

private struct TeamRowName: View {
    let row: TeamTimelineRow
    let onTerminal: (String) -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                RunovaText(row.name, style: RunovaType.labelStrong, maxLines: 1)
                RunovaText(
                    row.status.label, style: RunovaType.caption,
                    color: row.status.live ? palette.primary : palette.ink(teamBadge(row.status.tone)), maxLines: 2)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(row.spoken)
            Spacer(minLength: 0)
            if let terminal = row.terminal {
                BoardIconButton(
                    icon: RunovaIcons.terminal, label: "Open the terminal of \(row.name)", ink: palette.mutedForeground
                ) { onTerminal(terminal) }
            }
        }
        .frame(height: rowHeight)
    }
}

/// Folded waits, the lines themselves, and one through everybody's part where a task was merged.
private struct TeamTimelineBehind: View {
    let timeline: TeamTimelineView
    @Environment(\.palette) private var palette

    var body: some View {
        Canvas { context, size in
            let ink = palette.foreground
            func line(_ from: CGPoint, _ to: CGPoint) -> Path {
                Path { path in
                    path.move(to: from)
                    path.addLine(to: to)
                }
            }
            for rest in timeline.rests {
                let from = place(rest.from, size.width)
                let to = place(rest.to, size.width)
                var folded = context
                folded.clip(to: Path(CGRect(x: from, y: 0, width: to - from, height: size.height)))
                for y in stride(from: 0, through: size.height + to - from, by: 7) {
                    folded.stroke(
                        line(CGPoint(x: from, y: y), CGPoint(x: to, y: y - (to - from))),
                        with: .color(ink.opacity(0.08)), lineWidth: 1.5)
                }
            }
            for index in timeline.rows.indices {
                let y = rowHeight * (CGFloat(index) + 0.5)
                context.stroke(
                    line(CGPoint(x: 0, y: y), CGPoint(x: size.width, y: y)), with: .color(ink.opacity(0.1)),
                    lineWidth: 1)
            }
            for mark in timeline.rows.flatMap(\.marks) where mark.kind == .merged {
                let x = place(mark.at, size.width)
                context.stroke(
                    line(CGPoint(x: x, y: 0), CGPoint(x: x, y: size.height)), with: .color(ink.opacity(0.22)),
                    lineWidth: 1)
            }
            if timeline.live {
                let x = size.width - 1
                context.stroke(
                    line(CGPoint(x: x, y: 0), CGPoint(x: x, y: size.height)), with: .color(palette.primary),
                    lineWidth: 2)
            }
        }
    }
}

private struct TeamTimelineLine: View {
    let row: TeamTimelineRow
    let width: CGFloat
    let onTask: (String) -> Void

    var body: some View {
        ZStack(alignment: .leading) {
            ForEach(Array(row.bars.enumerated()), id: \.offset) { _, bar in
                TeamTimelineBar(bar: bar, length: max(3, place(bar.to, width) - place(bar.from, width))) {
                    onTask(bar.task)
                }
                .offset(x: place(bar.from, width))
            }
            ForEach(Array(row.marks.enumerated()), id: \.offset) { _, mark in
                TeamMarkSign(kind: mark.kind).offset(x: max(0, place(mark.at, width) - markSize / 2))
            }
        }
        .frame(width: width, height: rowHeight, alignment: .leading)
    }
}

private struct TeamTimelineBar: View {
    let bar: TeamBar
    let length: CGFloat
    let onTap: () -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        let color = teamStageColor(bar.stage)
        let shape = RoundedRectangle(cornerRadius: 5)
        Button(action: onTap) {
            ZStack(alignment: .leading) {
                // So the line behind does not show through.
                shape.fill(palette.background)
                shape.fill(color.opacity(0.28))
                if length >= 40 {
                    RunovaText(
                        bar.task,
                        style: RunovaTextStyle(
                            size: 9.5, lineHeight: 12, weight: 400, tracking: 0, fontName: "JetBrainsMono-Regular"),
                        maxLines: 1
                    )
                    .padding(.horizontal, 6)
                }
                shape.strokeBorder(color, lineWidth: 1.5)
            }
            .frame(width: length, height: barHeight)
            .clipShape(shape)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// The shape says what it is, so that nobody has to tell the colors apart.
private struct TeamMarkSign: View {
    let kind: TeamMark
    @Environment(\.palette) private var palette

    private func ring(_ ink: Color) -> some View {
        Circle().fill(palette.background).overlay(Circle().strokeBorder(ink, lineWidth: 2))
    }

    private func diamond(_ ink: Color) -> some View {
        RoundedRectangle(cornerRadius: 1.5).fill(ink).padding(1).rotationEffect(.degrees(45))
    }

    var body: some View {
        Group {
            switch kind {
            case .red: ring(palette.destructive)
            case .green: Circle().fill(palette.success)
            case .setback: diamond(palette.warning)
            case .question: ring(palette.warning)
            case .answer: Circle().fill(palette.foreground.opacity(0.7))
            case .merged: RoundedRectangle(cornerRadius: 2).fill(palette.foreground.opacity(0.75))
            case .plan: diamond(palette.foreground.opacity(0.5))
            case .problem: diamond(palette.destructive)
            case .message, .other: Circle().fill(palette.foreground.opacity(0.4))
            }
        }
        .frame(width: markSize, height: markSize)
        .allowsHitTesting(false)
    }
}

private struct TeamLegend: View {
    private let stages: [(TeamStage, String)] = [(.tests, "Tests"), (.build, "Build"), (.review, "Review")]
    private let marks: [(TeamMark, String)] = [
        (.red, "New tests fail, as they should"), (.green, "Tests pass"), (.question, "Asked something"),
        (.setback, "Sent back"),
    ]
    @Environment(\.palette) private var palette

    private func key<Sign: View>(_ name: String, @ViewBuilder sign: () -> Sign) -> some View {
        HStack(spacing: 5) {
            sign()
            RunovaText(name, style: RunovaType.caption, color: palette.mutedForeground)
        }
    }

    var body: some View {
        BoardFlow(spacing: 12, lineSpacing: 5) {
            ForEach(stages, id: \.1) { stage, name in
                key(name) {
                    RoundedRectangle(cornerRadius: 3).fill(teamStageColor(stage)).frame(width: 14, height: 8)
                }
            }
            ForEach(marks, id: \.1) { mark, name in key(name) { TeamMarkSign(kind: mark) } }
        }
    }
}
