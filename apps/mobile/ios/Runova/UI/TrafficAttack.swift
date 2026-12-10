import SwiftUI

/// One attack in full (E126), as a sheet over the attacks list, drawn as on Android: who and where,
/// a probe the server answered called out first, the numbers, a strip with each kept request along
/// its own time coloured by the answer, how the server answered, the request log, the tools behind
/// it and the other attacks from the address. The core writes every word; this only draws.
struct AttackSheet: View {
    let attack: TrafficAttackDetailView
    let intents: TrafficIntents

    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 24)
        GeometryReader { screen in
            ZStack(alignment: .bottom) {
                Color.black.opacity(0.55)
                    .ignoresSafeArea()
                    .onTapGesture(perform: intents.closeAttack)
                    .accessibilityHidden(true)
                VStack(spacing: 0) {
                    Capsule()
                        .fill(palette.mutedForeground.opacity(0.35))
                        .frame(width: 36, height: 4)
                        .padding(.top, 10)
                    ScrollView {
                        VStack(alignment: .leading, spacing: 18) {
                            AttackHeader(attack: attack)
                            if let warning = attack.warning {
                                AttackWarning(text: warning, paths: attack.warningPaths)
                            }
                            AttackTiles(tiles: attack.tiles)
                            if let problem = attack.problem { ErrorText(message: problem) }
                            if attack.loading {
                                VStack(alignment: .leading, spacing: 10) {
                                    RunovaSkeleton(width: 280)
                                    RunovaSkeleton(width: 200)
                                    RunovaSkeleton(width: 240)
                                }
                            } else if let note = attack.note {
                                AttackNote(text: note)
                                AttackTried(paths: attack.tried)
                            } else {
                                if !attack.strikes.isEmpty { AttackStrip(attack: attack) }
                                if !attack.answers.isEmpty { AttackAnswers(answers: attack.answers) }
                                if !attack.requests.isEmpty { AttackRequests(requests: attack.requests) }
                                if !attack.agents.isEmpty { AttackAgents(agents: attack.agents) }
                            }
                            if !attack.related.isEmpty { AttackOthers(related: attack.related, intents: intents) }
                        }
                        .padding(.horizontal, 18)
                        .padding(.top, 12)
                        .padding(.bottom, 8)
                    }
                    Rectangle().fill(palette.foreground.opacity(0.07)).frame(height: 1)
                    HStack(spacing: 10) {
                        RunovaButton(text: "Close", kind: .soft, action: intents.closeAttack)
                            .frame(maxWidth: .infinity)
                            .accessibilityLabel("Close attack")
                        if attack.canBlock {
                            RunovaButton(text: "Block", kind: .danger, icon: RunovaIcons.ban) { intents.block(attack.id) }
                                .frame(maxWidth: .infinity)
                                .accessibilityLabel("Block \(attack.address)")
                        }
                    }
                    .padding(.horizontal, 18)
                    .padding(.vertical, 12)
                }
                .frame(maxWidth: .infinity)
                .frame(maxHeight: screen.size.height * 0.9)
                .background(shape.fill(palette.card))
                .clipShape(shape)
                .overlay(shape.strokeBorder(palette.border.opacity(0.7), lineWidth: 1))
                .padding(12)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            .frame(width: screen.size.width, height: screen.size.height, alignment: .bottom)
        }
    }
}

/// The kinds keep their own colours, as the desktop's chart does; every kind is also named.
func attackKindColor(_ kind: String, _ palette: RunovaPalette) -> Color {
    switch kind {
    case "scan": return palette.severityInfo
    case "bruteForce": return palette.warning
    case "flood": return palette.severityHigh
    case "injection": return palette.destructive
    case "shell": return palette.severityLow
    case "trap": return palette.severityMedium
    case "firewall": return palette.primary
    default: return palette.mutedForeground
    }
}

private extension TrafficAnswerBand {
    func color(_ palette: RunovaPalette) -> Color {
        switch self {
        case .answered: return palette.warning
        case .redirected: return palette.primary
        case .refused: return palette.mutedForeground.opacity(0.55)
        case .failed: return palette.destructive
        case .other: return palette.foreground.opacity(0.25)
        }
    }
}

private let sheetMono = RunovaTextStyle(
    size: 12, lineHeight: 16, weight: 400, tracking: 0, fontName: "JetBrainsMono-Regular")
private let sheetMonoSmall = RunovaTextStyle(
    size: 11, lineHeight: 14, weight: 400, tracking: 0, fontName: "JetBrainsMono-Regular")
private let sheetSection = RunovaTextStyle(size: 11, lineHeight: 14, weight: 600, tracking: 0.9)

private struct AttackSection<Content: View>: View {
    let title: String
    @ViewBuilder let content: Content

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            RunovaText(title.uppercased(), style: sheetSection, color: palette.mutedForeground)
                .accessibilityAddTraits(.isHeader)
            content
        }
    }
}

private struct AttackHeader: View {
    let attack: TrafficAttackDetailView

    @Environment(\.palette) private var palette

    var body: some View {
        let tint = attackKindColor(attack.kind, palette)
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                RoundedRectangle(cornerRadius: 14)
                    .fill(tint.opacity(0.16))
                    .frame(width: 44, height: 44)
                    .overlay(RunovaIcon(glyph: RunovaIcons.shield, size: 20, color: tint))
                VStack(alignment: .leading, spacing: 2) {
                    RunovaText(
                        attack.address,
                        style: RunovaTextStyle(
                            size: 17, lineHeight: 22, weight: 600, tracking: 0, fontName: "JetBrainsMono-Regular"),
                        maxLines: 1
                    )
                    .accessibilityAddTraits(.isHeader)
                    HStack(spacing: 6) {
                        if let flag = attack.flag { RunovaText(flag, style: RunovaType.small) }
                        if let country = attack.country {
                            RunovaText(country, style: RunovaType.small, color: palette.mutedForeground)
                        }
                    }
                }
                Spacer(minLength: 0)
                AttackStateChip(attack: attack)
            }
            VStack(alignment: .leading, spacing: 3) {
                RunovaText(attack.headline, style: RunovaType.title)
                RunovaText(attack.explain, style: RunovaType.small, color: palette.mutedForeground)
            }
        }
    }
}

private struct AttackStateChip: View {
    let attack: TrafficAttackDetailView

    @Environment(\.palette) private var palette

    var body: some View {
        let ink = attack.state == .active ? palette.destructive : palette.mutedForeground
        let fill = attack.state == .active ? palette.destructive.opacity(0.13) : palette.foreground.opacity(0.07)
        HStack(spacing: 5) {
            switch attack.state {
            case .active: Circle().fill(ink).frame(width: 6, height: 6)
            case .blocked: RunovaIcon(glyph: RunovaIcons.ban, size: 11, color: ink)
            case .quiet: EmptyView()
            }
            RunovaText(attack.stateLabel, style: RunovaType.caption, color: ink, maxLines: 1)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 4)
        .background(Capsule().fill(fill))
    }
}

private struct AttackWarning: View {
    let text: String
    let paths: [String]

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 8) {
                RunovaIcon(glyph: RunovaIcons.warning, size: 15, color: palette.warning)
                RunovaText(text, style: RunovaType.small)
            }
            FlowLayout(spacing: 6) {
                ForEach(paths, id: \.self) { path in
                    RunovaText(path, style: sheetMonoSmall)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 3)
                        .background(RoundedRectangle(cornerRadius: 6).fill(palette.warning.opacity(0.12)))
                }
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 14).fill(palette.warning.opacity(0.10)))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.warning.opacity(0.28), lineWidth: 1))
    }
}

private struct AttackTiles: View {
    let tiles: [TrafficAttackTileView]

    @Environment(\.palette) private var palette

    var body: some View {
        let rows = stride(from: 0, to: tiles.count, by: 2).map { Array(tiles[$0..<min($0 + 2, tiles.count)]) }
        VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { index, pair in
                if index > 0 { Rectangle().fill(palette.foreground.opacity(0.06)).frame(height: 1) }
                HStack(spacing: 0) {
                    ForEach(Array(pair.enumerated()), id: \.offset) { column, tile in
                        if column > 0 { Rectangle().fill(palette.foreground.opacity(0.06)).frame(width: 1) }
                        VStack(alignment: .leading, spacing: 0) {
                            RunovaText(tile.label, style: RunovaType.caption, color: palette.mutedForeground)
                            RunovaText(tile.value, style: RunovaType.labelStrong, maxLines: 1)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .background(RoundedRectangle(cornerRadius: 14).fill(palette.foreground.opacity(0.035)))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.foreground.opacity(0.06), lineWidth: 1))
    }
}

/// The signature: each kept request as a strike along its own time, the answered ones taller.
private struct AttackStrip: View {
    let attack: TrafficAttackDetailView

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(spacing: 6) {
            Canvas { context, size in
                let inset: CGFloat = 12
                let base = size.height - 9
                let bar: CGFloat = 3
                context.fill(
                    Path(roundedRect: CGRect(origin: .zero, size: size), cornerRadius: 10),
                    with: .color(palette.foreground.opacity(0.04)))
                context.fill(
                    Path(CGRect(x: inset, y: base, width: size.width - inset * 2, height: 1)),
                    with: .color(palette.foreground.opacity(0.10)))
                for strike in attack.strikes {
                    let tall: CGFloat = strike.band == .answered ? 32 : 20
                    let x = inset + (size.width - inset * 2) * CGFloat(min(max(strike.at, 0), 1))
                    context.fill(
                        Path(roundedRect: CGRect(x: x - bar / 2, y: base - tall, width: bar, height: tall), cornerRadius: bar / 2),
                        with: .color(strike.band.color(palette)))
                }
            }
            .frame(height: 52)
            .accessibilityElement()
            .accessibilityLabel("\(attack.strikes.count) requests from \(attack.stripFrom) to \(attack.stripTo)")
            HStack {
                RunovaText(attack.stripFrom, style: sheetMonoSmall, color: palette.mutedForeground)
                RunovaText(attack.stripCaption, style: RunovaType.caption, color: palette.mutedForeground, alignment: .center)
                    .frame(maxWidth: .infinity)
                RunovaText(attack.stripTo, style: sheetMonoSmall, color: palette.mutedForeground)
            }
        }
    }
}

private struct AttackAnswers: View {
    let answers: [TrafficAnswerView]

    @Environment(\.palette) private var palette

    var body: some View {
        let total = max(1, answers.reduce(0) { $0 + Int($1.count) })
        AttackSection(title: "How the server answered") {
            GeometryReader { geometry in
                let gaps = CGFloat(max(0, answers.count - 1)) * 2
                HStack(spacing: 2) {
                    ForEach(answers, id: \.label) { answer in
                        Rectangle()
                            .fill(answer.band.color(palette))
                            .frame(width: (geometry.size.width - gaps) * CGFloat(answer.count) / CGFloat(total))
                    }
                }
            }
            .frame(height: 8)
            .clipShape(Capsule())
            FlowLayout(spacing: 14) {
                ForEach(answers, id: \.label) { answer in
                    HStack(spacing: 6) {
                        RoundedRectangle(cornerRadius: 2).fill(answer.band.color(palette)).frame(width: 8, height: 8)
                        RunovaText(answer.label, style: RunovaType.small, color: palette.mutedForeground)
                        RunovaText("\(answer.count)", style: RunovaTextStyle(size: 12, lineHeight: 16, weight: 600))
                    }
                }
            }
        }
    }
}

private struct AttackPill: View {
    let text: String
    let ink: Color
    let fill: Color

    var body: some View {
        RunovaText(
            text,
            style: RunovaTextStyle(size: 10.5, lineHeight: 14, weight: 600, tracking: 0, fontName: "JetBrainsMono-Regular"),
            color: ink, maxLines: 1
        )
        .padding(.horizontal, 6)
        .padding(.vertical, 1)
        .background(RoundedRectangle(cornerRadius: 5).fill(fill))
    }
}

private struct AttackRequests: View {
    let requests: [TrafficRequestView]

    @Environment(\.palette) private var palette

    var body: some View {
        AttackSection(title: "Newest requests") {
            VStack(spacing: 0) {
                ForEach(Array(requests.enumerated()), id: \.offset) { index, request in
                    if index > 0 { Rectangle().fill(palette.foreground.opacity(0.05)).frame(height: 1) }
                    let refused = request.band == .refused
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            RunovaText(request.time, style: sheetMonoSmall, color: palette.mutedForeground)
                            Spacer()
                            AttackPill(
                                text: request.method, ink: palette.foreground.opacity(0.8),
                                fill: palette.foreground.opacity(0.07))
                            AttackPill(
                                text: request.status,
                                ink: refused ? palette.mutedForeground : request.band.color(palette),
                                fill: refused ? palette.foreground.opacity(0.07) : request.band.color(palette).opacity(0.15))
                        }
                        RunovaText(request.path, style: sheetMono, maxLines: 3)
                        if let host = request.host {
                            RunovaText(host, style: RunovaType.caption, color: palette.mutedForeground, maxLines: 1)
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.foreground.opacity(0.06), lineWidth: 1))
        }
    }
}

private struct AttackAgents: View {
    let agents: [TrafficAgentView]

    @Environment(\.palette) private var palette

    var body: some View {
        AttackSection(title: "User agents") {
            ForEach(agents, id: \.agent) { agent in
                VStack(spacing: 4) {
                    HStack {
                        RunovaText(agent.agent, style: sheetMono, maxLines: 1)
                        Spacer()
                        RunovaText(agent.countLabel, style: RunovaType.small, color: palette.mutedForeground)
                    }
                    GeometryReader { geometry in
                        ZStack(alignment: .leading) {
                            Capsule().fill(palette.foreground.opacity(0.06))
                            Capsule()
                                .fill(palette.foreground.opacity(0.35))
                                .frame(width: geometry.size.width * CGFloat(min(max(agent.share, 0), 1)))
                        }
                    }
                    .frame(height: 3)
                }
            }
        }
    }
}

private struct AttackNote: View {
    let text: String

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            RunovaIcon(glyph: RunovaIcons.info, size: 15, color: palette.mutedForeground)
            RunovaText(text, style: RunovaType.small, color: palette.mutedForeground)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 12).fill(palette.foreground.opacity(0.05)))
    }
}

private struct AttackTried: View {
    let paths: [String]

    @Environment(\.palette) private var palette

    var body: some View {
        AttackSection(title: "Paths it tried") {
            ForEach(paths, id: \.self) { path in
                RunovaText(path, style: sheetMono)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 8).fill(palette.foreground.opacity(0.04)))
            }
        }
    }
}

private struct AttackOthers: View {
    let related: [TrafficRelatedView]
    let intents: TrafficIntents

    @Environment(\.palette) private var palette

    var body: some View {
        AttackSection(title: "Other attacks from this address") {
            ForEach(related, id: \.id) { other in
                Button {
                    intents.openAttack(other.id)
                } label: {
                    HStack(spacing: 10) {
                        RoundedRectangle(cornerRadius: 2)
                            .fill(attackKindColor(other.kind, palette))
                            .frame(width: 8, height: 8)
                        VStack(alignment: .leading, spacing: 0) {
                            RunovaText(other.kindLabel, style: RunovaType.labelStrong, maxLines: 1)
                            RunovaText(
                                "on \(other.site) \u{00B7} \(other.countLabel)", style: RunovaType.small,
                                color: palette.mutedForeground, maxLines: 1)
                        }
                        Spacer()
                        RunovaText(other.whenLabel, style: RunovaType.small, color: palette.mutedForeground)
                        RunovaIcon(glyph: RunovaIcons.right, size: 12, color: palette.mutedForeground)
                    }
                    .padding(.vertical, 8)
                    .padding(.horizontal, 4)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(other.kindLabel) on \(other.site), \(other.countLabel), \(other.whenLabel)")
            }
        }
    }
}

/// Lays chips out in rows, wrapping when a row is full.
private struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0
        var y: CGFloat = 0
        var line: CGFloat = 0
        var widest: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > 0 && x + size.width > width {
                x = 0
                y += line + spacing
                line = 0
            }
            x += size.width + spacing
            widest = max(widest, x - spacing)
            line = max(line, size.height)
        }
        return CGSize(width: proposal.width ?? widest, height: y + line)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        var y = bounds.minY
        var line: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > bounds.minX && x + size.width > bounds.maxX {
                x = bounds.minX
                y += line + spacing
                line = 0
            }
            subview.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            line = max(line, size.height)
        }
    }
}
