import SwiftUI

/// The width of a JetBrains Mono cell, in ems.
private let cellWidthEm: CGFloat = 0.6
private let lineHeightEm: CGFloat = 1.3
private let smallestCell: CGFloat = 7
private let largestCell: CGFloat = 13
private let largestZoomed: CGFloat = 20

/// Fit to the width first, then two larger sizes for reading on a small screen, as a scale on the
/// fitted size and a smallest size each. A wide terminal fits at the smallest size, so a scale
/// alone would leave it as it was; then the line scrolls sideways.
private let textSizes: [(scale: CGFloat, smallest: CGFloat)] = [(1, 0), (1.25, 10), (1.5, 13)]

/// Far enough to reach the live screen from anywhere in the history.
private let backToLive: Int32 = -1_000_000

private struct TerminalKey {
    let label: String
    let data: String
    var icon: String?
    var name: String?
}

/// Grouped as a keyboard has them: the escapes, the arrows, then Enter.
private let terminalKeyGroups: [[TerminalKey]] = [
    [
        TerminalKey(label: "Esc", data: "\u{1b}"),
        TerminalKey(label: "Tab", data: "\t"),
        TerminalKey(label: "Ctrl C", data: "\u{03}"),
        TerminalKey(label: "Ctrl D", data: "\u{04}"),
    ],
    [
        TerminalKey(label: "", data: "\u{1b}[D", icon: RunovaIcons.left, name: "Left"),
        TerminalKey(label: "", data: "\u{1b}[A", icon: RunovaIcons.push, name: "Up"),
        TerminalKey(label: "", data: "\u{1b}[B", icon: RunovaIcons.pull, name: "Down"),
        TerminalKey(label: "", data: "\u{1b}[C", icon: RunovaIcons.right, name: "Right"),
    ],
    [TerminalKey(label: "Enter", data: "\r")],
]

/// The error on show under a page, as a card the user can put away.
struct ErrorLine: View {
    let message: String
    let onDismiss: () -> Void

    var body: some View {
        FailureCard(message: message, onDismiss: onDismiss).padding(12)
    }
}

struct TerminalScreen: View {
    let terminal: TerminalView
    let processes: [TerminalProcessView]
    let error: String?
    let intents: AppIntents

    @State private var showProcesses = false
    @State private var textSize = 0
    /// What is being written, the same in the small box and on the whole screen.
    @State private var text = ""
    @State private var wide = false
    @Environment(\.palette) private var palette

    var body: some View {
        if let copying = terminal.copying {
            TerminalCopyPage(copy: copying, onDone: intents.copyTerminalDone)
        } else if wide && !terminal.ended {
            TerminalEditor(
                terminal: terminal, text: $text, wide: $wide, error: error, intents: intents.composer,
                dismissError: intents.dismissError)
        } else {
            page
        }
    }

    private var page: some View {
        RunovaScreen(
            title: terminal.title, subtitle: terminal.detail, onBack: intents.closeTerminal,
            trailing: {
                HStack(spacing: 6) {
                    if !showProcesses && terminal.chat == nil {
                        BarButton(name: "Copy text", on: false, action: intents.copyTerminal) {
                            RunovaIcon(glyph: RunovaIcons.copy, size: 14, color: palette.foreground)
                        }
                        BarButton(name: "Text size", on: textSize > 0) {
                            textSize = (textSize + 1) % textSizes.count
                        } label: {
                            RunovaText(
                                "Aa", style: RunovaType.labelStrong,
                                color: textSize > 0 ? palette.primary : palette.foreground)
                        }
                    }
                    BarButton(name: showProcesses ? "Screen" : "Processes", on: showProcesses) {
                        if !showProcesses { intents.loadProcesses(terminal.sessionId) }
                        showProcesses.toggle()
                    } label: {
                        RunovaIcon(
                            glyph: showProcesses ? RunovaIcons.terminal : RunovaIcons.processes, size: 14,
                            color: showProcesses ? palette.primary : palette.foreground)
                    }
                }
                .padding(.trailing, 4)
            }
        ) {
            if terminal.canChat && !showProcesses {
                RunovaSegmented(items: ["Chat", "CLI"], selected: terminal.chat == nil ? 1 : 0) {
                    intents.showChat($0 == 0)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
            }
            ZStack(alignment: .bottomTrailing) {
                if showProcesses {
                    ProcessList(processes: processes)
                } else if let chat = terminal.chat {
                    TerminalChat(chat: chat)
                } else {
                    TerminalBody(
                        frame: terminal.frame, zoom: textSizes[textSize], onScroll: intents.terminalScroll,
                        onCopy: intents.copyTerminal)
                    if terminal.scrolled {
                        RunovaChip(text: "Back to live", icon: RunovaIcons.pull, tone: .primary) {
                            intents.terminalScroll(backToLive)
                        }
                        .padding(12)
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            if let error { ErrorLine(message: error, onDismiss: intents.dismissError) }
            if terminal.ended {
                EndedBar(reason: terminal.endReason ?? "This terminal has ended.", onLeave: intents.closeTerminal)
            } else {
                TerminalComposer(
                    terminal: terminal, text: $text, wide: $wide, intents: intents.composer,
                    placeholder: terminal.chat.map { "Message \($0.cliName)" } ?? "Type a message",
                    keys: {
                        if let chat = terminal.chat {
                            ChatStatus(chat: chat, intents: intents)
                        } else {
                            KeyBar(onInput: intents.terminalInput)
                        }
                    })
            }
        }
    }
}

/// A round button on the top bar, with its name for VoiceOver.
private struct BarButton<Label: View>: View {
    let name: String
    let on: Bool
    let action: () -> Void
    @ViewBuilder var label: () -> Label

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            label()
                .frame(width: 40, height: 40)
                .background(Circle().fill(on ? palette.primary.opacity(0.14) : palette.foreground.opacity(0.05)))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(name)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

private struct EndedBar: View {
    let reason: String
    let onLeave: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 12) {
            RunovaIconTile(icon: RunovaIcons.stop, tone: .neutral, size: 34)
            RunovaText(reason, style: RunovaType.small, color: palette.mutedForeground, maxLines: 3)
            Spacer(minLength: 0)
            RunovaButton(text: "Back to CLIs", kind: .soft, action: onLeave)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .background(palette.foreground.opacity(0.03))
    }
}

private struct ProcessList: View {
    let processes: [TerminalProcessView]

    var body: some View {
        if processes.isEmpty {
            RunovaEmptyState(
                icon: RunovaIcons.processes, title: "No processes",
                detail: "Nothing is running in this terminal right now.")
        } else {
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(Array(processes.enumerated()), id: \.offset) { _, process in
                        RunovaListRow(
                            title: process.name,
                            detail: "\(process.cpuLabel) CPU, \(process.memoryLabel)",
                            icon: RunovaIcons.cpu)
                    }
                }
                .padding(16)
            }
        }
    }
}

/// Keys a phone keyboard lacks, as key caps that scroll sideways.
private struct KeyBar: View {
    let onInput: (String) -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(Array(terminalKeyGroups.enumerated()), id: \.offset) { index, group in
                    if index > 0 {
                        Rectangle().fill(palette.foreground.opacity(0.1)).frame(width: 1, height: 20)
                            .padding(.horizontal, 2)
                    }
                    ForEach(Array(group.enumerated()), id: \.offset) { _, key in
                        KeyCap(key: key) { onInput(key.data) }
                    }
                }
            }
            .padding(.horizontal, 10)
        }
    }
}

private struct KeyCap: View {
    let key: TerminalKey
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            Group {
                if let icon = key.icon {
                    RunovaIcon(glyph: icon, size: 12, color: palette.foreground.opacity(0.85))
                } else {
                    Text(key.label)
                        .font(.custom("JetBrainsMono-Regular", fixedSize: 12).weight(.medium))
                        .foregroundColor(palette.foreground.opacity(0.9))
                        .lineLimit(1)
                }
            }
            .padding(.horizontal, 11)
            .frame(minWidth: 40, minHeight: 36)
            .background(RoundedRectangle(cornerRadius: 9).fill(palette.foreground.opacity(0.07)))
            .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(palette.foreground.opacity(0.09), lineWidth: 1))
            .contentShape(RoundedRectangle(cornerRadius: 9))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(key.name ?? key.label)
    }
}

private func color(_ value: UInt32?, fallback: Color) -> Color {
    value.map { Color(hex: $0) } ?? fallback
}

private func attributed(_ line: LineView, size: CGFloat) -> AttributedString {
    let theme = RunovaTokens.terminal
    var result = AttributedString()
    for run in line.runs {
        var part = AttributedString(run.text)
        var ink = color(run.fg, fallback: theme.foreground)
        var fill: Color? = run.bg.map { Color(hex: $0) }
        if run.inverse {
            let swapped = fill ?? theme.background
            fill = ink
            ink = swapped
        }
        if run.cursor {
            fill = theme.cursor
            ink = theme.background
        }
        part.foregroundColor = ink
        if let fill { part.backgroundColor = fill }
        let font = Font.custom("JetBrainsMono-Regular", fixedSize: size).weight(run.bold ? .bold : .regular)
        part.font = run.italic ? font.italic() : font
        // Named in full because UIKit's underline attribute has a `.single` too, and Text only reads this one.
        if run.underline { part.underlineStyle = Text.LineStyle.single }
        result += part
    }
    return result
}

/// Fits the computer's screen to the phone. The computer's own size is never changed. It sits at
/// the top while it fits and keeps its bottom in view once it is taller, so the prompt and the
/// cursor are on screen however many rows the computer's terminal has.
private struct TerminalBody: View {
    let frame: FrameView
    let zoom: (scale: CGFloat, smallest: CGFloat)
    let onScroll: (Int32) -> Void
    let onCopy: () -> Void

    @State private var dragged: CGFloat = 0

    var body: some View {
        GeometryReader { geometry in
            if frame.rows > 0 {
                let fit = (geometry.size.width - 20) / (CGFloat(frame.cols) * cellWidthEm)
                let fitted = min(max(fit, smallestCell), largestCell)
                let cell = min(max(fitted * zoom.scale, zoom.smallest), largestZoomed)
                let lineHeight = cell * lineHeightEm
                let height = CGFloat(frame.lines.count) * lineHeight
                let room = geometry.size.height - 16
                ScrollView(.horizontal, showsIndicators: false) {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(frame.lines.enumerated()), id: \.offset) { _, line in
                            Text(attributed(line, size: cell))
                                .lineLimit(1)
                                .fixedSize()
                                .frame(height: lineHeight, alignment: .leading)
                        }
                    }
                    .offset(y: min(0, room - height))
                    .frame(height: room, alignment: .top)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
                }
                .simultaneousGesture(
                    DragGesture(minimumDistance: 4).onChanged { change in
                        let lines = Int32((change.translation.height - dragged) / lineHeight)
                        if lines != 0 {
                            dragged += CGFloat(lines) * lineHeight
                            onScroll(lines)
                        }
                    }
                    .onEnded { _ in dragged = 0 }
                )
                .onLongPressGesture {
                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                    onCopy()
                }
                .accessibilityAction(named: "Copy text", onCopy)
            } else {
                RunovaText(
                    "Connecting to the terminal\u{2026}", style: RunovaType.small,
                    color: RunovaTokens.terminal.foreground.opacity(0.55)
                )
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(RunovaTokens.terminal.background)
        .clipped()
    }
}
