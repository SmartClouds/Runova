import SwiftUI

/// What the suspicious processes screen asks the core for (T038), as on Android. It only reads.
struct ProcessEvidenceIntents {
    var open: (String) -> Void = { _ in }
    var close: () -> Void = {}
}

/// A command line: monospace, a size down, wrapped and never cut.
private let commandStyle = RunovaTextStyle(
    size: 11, lineHeight: 15, weight: 400, tracking: 0, fontName: "JetBrainsMono-Regular")
private let step: CGFloat = 12

private struct Muted: View {
    let text: String

    @Environment(\.palette) private var palette

    init(_ text: String) { self.text = text }

    var body: some View { RunovaText(text, style: RunovaType.small, color: palette.mutedForeground) }
}

/// A server's open evidence of suspicious processes and the process tree the core kept with each.
/// Every text is drawn as plain text, never read as markdown or markup.
struct ProcessEvidenceOverlay: View {
    let screen: ProcessEvidenceScreen
    let error: String?
    let intents: ProcessEvidenceIntents

    var body: some View {
        RunovaScreen(title: "Suspicious processes", subtitle: screen.serverName, onBack: intents.close) {
            if screen.loading {
                LoadingRows()
            } else if let problem = screen.problem {
                ErrorText(message: problem).padding(16)
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        if let error { ErrorText(message: error) }
                        if let notice = screen.notice { Notice(text: notice) }
                        if let summary = screen.summary { Muted(summary) }
                        if let empty = screen.empty { Muted(empty) }
                        ForEach(screen.items, id: \.id) { EvidenceCard(item: $0) }
                        Muted(screen.readOnly)
                    }
                    .padding(16)
                }
            }
        }
    }
}

private struct Notice: View {
    let text: String

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard {
            HStack(alignment: .top, spacing: 10) {
                RunovaIcon(glyph: RunovaIcons.warning, size: 14, color: palette.warning)
                RunovaText(text, style: RunovaType.small)
                Spacer(minLength: 0)
            }
        }
    }
}

private struct Reasons: View {
    let reasons: [String]

    var body: some View {
        if !reasons.isEmpty {
            Wrap(spacing: 6) {
                ForEach(Array(reasons.enumerated()), id: \.offset) { RunovaBadge(text: $0.element, tone: .danger) }
            }
        }
    }
}

/// One piece of open evidence and its tree.
private struct EvidenceCard: View {
    let item: ProcessEvidenceItemView

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    RunovaIcon(glyph: RunovaIcons.warning, size: 14, color: palette.destructive)
                    RunovaText(item.title, style: RunovaType.labelStrong)
                    Spacer(minLength: 0)
                    if let running = item.running { RunovaBadge(text: running, tone: .danger, dot: true) }
                }
                Muted(item.whereWhen)
                Reasons(reasons: item.reasons)
                if !item.lines.isEmpty {
                    RunovaSectionTitle(text: "Process tree").padding(.top, 4)
                    ForEach(Array(item.lines.enumerated()), id: \.offset) { TreeLine(line: $0.element) }
                }
                if let note = item.treeNote { Muted(note) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// One process, indented under its parent.
private struct TreeLine: View {
    let line: ProcessLineView

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            RunovaText(
                line.name, style: RunovaType.labelStrong, color: line.flagged ? palette.destructive : palette.foreground)
            RunovaText(line.detail, style: RunovaType.caption, color: palette.mutedForeground)
            if !line.command.isEmpty {
                RunovaText(line.command, style: commandStyle, color: palette.foreground.opacity(0.85))
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let note = line.note { RunovaText(note, style: RunovaType.caption, color: palette.mutedForeground) }
            Reasons(reasons: line.reasons)
            ForEach(Array(line.connections.enumerated()), id: \.offset) {
                RunovaText($0.element, style: commandStyle, color: palette.mutedForeground)
            }
        }
        .padding(.leading, step * CGFloat(line.depth))
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
