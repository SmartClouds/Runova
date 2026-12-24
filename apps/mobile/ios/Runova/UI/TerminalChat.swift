import SwiftUI
import UIKit

/// How close to the end still counts as being at the end.
private let nearTheEnd: CGFloat = 60
private let endOfChat = "end"
/// From the edge of a copy button to its icon, so the icon lines up with the text it copies.
private let copyInset: CGFloat = 13

/// The conversation, newest at the bottom. Every message can be copied, or opened to select a part.
struct TerminalChat: View {
    let chat: ChatView

    @State private var picking: PickedText?

    private var nothing: Bool { chat.entries.isEmpty && chat.sent.isEmpty }

    var body: some View {
        Group {
            if nothing && chat.phase == .loading && chat.problem == nil {
                LoadingChat()
            } else if nothing {
                RunovaEmptyState(
                    icon: RunovaIcons.comment, title: "What should we build?",
                    detail: "Write your first message to \(chat.cliName) below. The conversation shows up here."
                )
                .frame(maxHeight: .infinity)
            } else {
                Conversation(chat: chat) { picking = PickedText(text: $0) }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .sheet(item: $picking) { picked in SelectTextSheet(text: picked.text) }
    }
}

private struct PickedText: Identifiable {
    let id = UUID()
    let text: String
}

/// How far the end of the conversation is below what is in view.
private struct EndDistance: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}

private struct Conversation: View {
    let chat: ChatView
    let onSelect: (String) -> Void

    /// Keeps the newest in view, until someone scrolls up to read.
    @State private var follows = true
    @Environment(\.palette) private var palette

    var body: some View {
        GeometryReader { geometry in
            ScrollViewReader { reader in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        if chat.earlier {
                            RunovaText(
                                "Earlier messages are in the CLI on your computer.", style: RunovaType.caption,
                                color: palette.mutedForeground, alignment: .center
                            )
                            .frame(maxWidth: .infinity)
                        }
                        ForEach(chat.entries, id: \.key) { entry in
                            Entry(entry: entry, cliName: chat.cliName, onSelect: onSelect)
                        }
                        ForEach(chat.sent, id: \.key) { OnItsWay(sent: $0, queued: chat.status == .working) }
                    }
                    .padding(16)
                    .frame(minHeight: geometry.size.height, alignment: .bottom)
                    .background(
                        GeometryReader { content in
                            Color.clear.preference(
                                key: EndDistance.self,
                                value: content.frame(in: .named("chat")).maxY - geometry.size.height)
                        })
                    Color.clear.frame(height: 1).id(endOfChat)
                }
                .coordinateSpace(name: "chat")
                .scrollDismissesKeyboard(.interactively)
                .accessibilityLabel("Conversation")
                .simultaneousGesture(DragGesture(minimumDistance: 8).onChanged { _ in follows = false })
                .onPreferenceChange(EndDistance.self) { distance in
                    if distance < nearTheEnd { follows = true }
                }
                .onAppear { reader.scrollTo(endOfChat, anchor: .bottom) }
                .onChange(of: chat.entries) { _ in
                    if follows { reader.scrollTo(endOfChat, anchor: .bottom) }
                }
                // What someone sends is always worth seeing.
                .onChange(of: chat.sent.last?.key) { key in
                    if key != nil { reader.scrollTo(endOfChat, anchor: .bottom) }
                }
                .onChange(of: geometry.size.height) { _ in
                    if follows { reader.scrollTo(endOfChat, anchor: .bottom) }
                }
                .overlay(alignment: .bottom) {
                    if !follows {
                        RunovaChip(text: "Jump to latest", icon: RunovaIcons.pull, tone: .primary) {
                            follows = true
                            reader.scrollTo(endOfChat, anchor: .bottom)
                        }
                        .background(Capsule().fill(palette.popover))
                        .padding(12)
                    }
                }
            }
        }
    }
}

private struct LoadingChat: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Spacer()
                RunovaSkeleton(width: 210)
            }
            ForEach([300, 250, 280, 140], id: \.self) { RunovaSkeleton(width: CGFloat($0)) }
            Spacer()
        }
        .padding(16)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading the conversation")
    }
}

// MARK: - What was said

private struct Entry: View {
    let entry: ChatEntryView
    let cliName: String
    let onSelect: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if entry.startsReply {
                HStack(spacing: 8) {
                    RunovaIconTile(icon: RunovaIcons.agent, tone: .primary, size: 24)
                    RunovaText(cliName, style: RunovaType.labelStrong, maxLines: 1)
                }
                .padding(.top, 4)
                .padding(.bottom, 10)
            }
            switch entry.body {
            case .you(let text, let images): You(text: text, images: images, copy: entry.copy, onSelect: onSelect)
            case .reply(let blocks): Reply(blocks: blocks, entry: entry, onSelect: onSelect)
            case .thinking(let text): Thinking(text: text).copies(text, onSelect: onSelect)
            case .tool(let tool): Tool(tool: tool, copy: entry.copy, onSelect: onSelect)
            case .notice(let text, let tone): Notice(text: text, tone: tone).copies(text, onSelect: onSelect)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension View {
    /// Held, it offers to copy its text or to open it for selecting a part.
    fileprivate func copies(_ text: String, onSelect: @escaping (String) -> Void) -> some View {
        contextMenu {
            Button("Copy") { UIPasteboard.general.string = text }
            Button("Select text") { onSelect(text) }
        }
    }
}

private struct Bubble<Content: View>: View {
    @ViewBuilder var content: () -> Content

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 6, content: content)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(RoundedRectangle(cornerRadius: 18).fill(palette.primary.opacity(0.14)))
            .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(palette.primary.opacity(0.18), lineWidth: 1))
            .contentShape(RoundedRectangle(cornerRadius: 18))
            .padding(.leading, 48)
    }
}

private struct Attachments: View {
    let count: UInt32
    let one: String

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 6) {
            RunovaIcon(glyph: RunovaIcons.attach, size: 11, color: palette.mutedForeground)
            RunovaText(
                count == 1 ? "1 \(one)" : "\(count) \(one)s", style: RunovaType.caption, color: palette.mutedForeground,
                maxLines: 1)
        }
    }
}

private struct You: View {
    let text: String
    let images: UInt32
    let copy: String
    let onSelect: (String) -> Void

    var body: some View {
        VStack(alignment: .trailing, spacing: 0) {
            Bubble {
                if !text.isEmpty { RunovaText(text) }
                if images > 0 { Attachments(count: images, one: "picture") }
            }
            .copies(copy, onSelect: onSelect)
            if !copy.isEmpty { CopyButton(name: "Copy your message", text: copy).offset(x: copyInset) }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

private struct OnItsWay: View {
    let sent: ChatWaitingView
    let queued: Bool

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            Bubble {
                if !sent.text.isEmpty { RunovaText(sent.text) }
                if sent.files > 0 { Attachments(count: sent.files, one: "file") }
            }
            .opacity(0.7)
            HStack(spacing: 5) {
                RunovaIcon(glyph: RunovaIcons.clock, size: 10, color: palette.mutedForeground)
                RunovaText(queued ? "Queued" : "Sending", style: RunovaType.caption, color: palette.mutedForeground)
            }
            .padding(.trailing, 4)
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

/// Code stands alone, and what is between two pieces of it stays together.
private func parts(_ blocks: [TextBlock]) -> [[TextBlock]] {
    var parts: [[TextBlock]] = []
    for block in blocks {
        if block.kind != .code, let last = parts.last?.last, last.kind != .code {
            parts[parts.count - 1].append(block)
        } else {
            parts.append([block])
        }
    }
    return parts
}

private struct Reply: View {
    let blocks: [TextBlock]
    let entry: ChatEntryView
    let onSelect: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(parts(blocks).enumerated()), id: \.offset) { _, part in
                    if part.count == 1, part[0].kind == .code {
                        Code(code: part[0].spans.map(\.text).joined())
                    } else {
                        BoardRichText(blocks: part)
                    }
                }
            }
            .contentShape(Rectangle())
            .copies(entry.copy, onSelect: onSelect)
            if entry.endsReply {
                HStack(spacing: 0) {
                    CopyButton(name: "Copy reply", text: entry.copy)
                    SelectButton { onSelect(entry.copy) }
                }
                .offset(x: -copyInset)
            }
        }
    }
}

private struct SelectButton: View {
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            RunovaText("Select text", style: RunovaType.caption, color: palette.mutedForeground, maxLines: 1)
                .padding(.horizontal, 10)
                .frame(minHeight: 40)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// Text that keeps its lines and scrolls sideways.
private struct Mono: View {
    let text: String
    var color: Color?

    @Environment(\.palette) private var palette

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            Text(text)
                .font(.custom("JetBrainsMono-Regular", fixedSize: 12))
                .foregroundColor(color ?? palette.foreground)
                .fixedSize()
        }
    }
}

private struct Code: View {
    let code: String

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            Mono(text: code).padding(.leading, 12).padding(.vertical, 11)
            Spacer(minLength: 0)
            CopyButton(name: "Copy code", text: code, wide: false)
        }
        .background(RoundedRectangle(cornerRadius: 12).fill(palette.foreground.opacity(0.05)))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(palette.foreground.opacity(0.07), lineWidth: 1))
    }
}

private struct Thinking: View {
    let text: String

    @State private var open = false
    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Button {
                open.toggle()
            } label: {
                HStack(spacing: 8) {
                    RunovaIcon(glyph: RunovaIcons.sparkles, size: 12, color: palette.mutedForeground)
                    RunovaText("Thinking", style: RunovaType.label, color: palette.mutedForeground)
                    RunovaIcon(
                        glyph: open ? RunovaIcons.up : RunovaIcons.down, size: 9, color: palette.mutedForeground)
                }
                .padding(.horizontal, 4)
                .frame(minHeight: 36)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Thinking")
            .accessibilityValue(open ? "Open" : "Closed")
            if open {
                RunovaText(text, style: RunovaType.small, color: palette.mutedForeground)
                    .padding(.leading, 14)
                    .overlay(alignment: .leading) { Rectangle().fill(palette.foreground.opacity(0.14)).frame(width: 2) }
                    .padding(.leading, 9)
            }
        }
    }
}

private func icon(of kind: ChatToolKind) -> String {
    switch kind {
    case .shell: return RunovaIcons.terminal
    case .read: return RunovaIcons.file
    case .edit: return RunovaIcons.edit
    case .search: return RunovaIcons.search
    case .web: return RunovaIcons.globe
    case .task: return RunovaIcons.agent
    case .plan: return RunovaIcons.checklist
    case .other: return RunovaIcons.bolt
    }
}

/// One thing the CLI did, on a line, which opens to show the whole of it.
private struct Tool: View {
    let tool: ChatToolView
    let copy: String
    let onSelect: (String) -> Void

    @State private var open = false
    @Environment(\.palette) private var palette

    private var opens: Bool { tool.detail != nil || tool.output != nil || !tool.diff.isEmpty }

    private var state: String {
        switch tool.state {
        case .running: return "Running"
        case .done: return "Done"
        case .failed: return "Failed"
        }
    }

    private var edge: Color {
        tool.state == .failed ? palette.destructive.opacity(0.3) : palette.foreground.opacity(0.07)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                open.toggle()
            } label: {
                line
            }
            .buttonStyle(.plain)
            .disabled(!opens)
            .accessibilityLabel("\(tool.verb) \(tool.title)")
            .accessibilityValue(state)
            if open && opens { details }
        }
        .background(RoundedRectangle(cornerRadius: 12).fill(palette.foreground.opacity(0.03)))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(edge, lineWidth: 1))
    }

    private var line: some View {
        HStack(spacing: 10) {
            RunovaIcon(glyph: icon(of: tool.kind), size: 12, color: palette.mutedForeground)
            RunovaText(tool.verb, style: RunovaType.label, color: palette.mutedForeground, maxLines: 1)
            Text(tool.title)
                .font(.custom("JetBrainsMono-Regular", fixedSize: 12))
                .foregroundColor(palette.foreground)
                .lineLimit(1)
            Spacer(minLength: 0)
            switch tool.state {
            case .running: Dots()
            case .done: RunovaIcon(glyph: RunovaIcons.check, size: 11, color: palette.success)
            case .failed: RunovaIcon(glyph: RunovaIcons.close, size: 12, color: palette.destructive)
            }
            if opens {
                RunovaIcon(glyph: open ? RunovaIcons.up : RunovaIcons.down, size: 9, color: palette.mutedForeground)
            }
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 8) {
            Rectangle().fill(palette.foreground.opacity(0.07)).frame(height: 1)
            VStack(alignment: .leading, spacing: 8) {
                if let detail = tool.detail { Mono(text: detail) }
                if !tool.diff.isEmpty { Diff(lines: tool.diff) }
                if let output = tool.output {
                    Mono(text: output, color: tool.state == .failed ? palette.destructive : palette.mutedForeground)
                }
            }
            .padding(.horizontal, 12)
            HStack(spacing: 0) {
                CopyButton(name: tool.diff.isEmpty ? "Copy output" : "Copy new text", text: copy)
                SelectButton { onSelect(copy) }
            }
            .padding(.leading, 12)
            .offset(x: -copyInset)
        }
    }
}

private struct Diff: View {
    let lines: [ChatDiffLine]

    @Environment(\.palette) private var palette

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                    let ink = line.added ? palette.success : palette.destructive
                    HStack(spacing: 0) {
                        Text(line.added ? "+ " : "- ").foregroundColor(ink)
                        Text(line.text).foregroundColor(palette.foreground)
                    }
                    .font(.custom("JetBrainsMono-Regular", fixedSize: 12))
                    .fixedSize()
                    .padding(.horizontal, 8)
                    .padding(.vertical, 2)
                    .frame(minWidth: 400, alignment: .leading)
                    .background(ink.opacity(0.1))
                }
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }
}

private struct Notice: View {
    let text: String
    let tone: ChatTone

    @Environment(\.palette) private var palette

    private var ink: Color {
        switch tone {
        case .info: return palette.mutedForeground
        case .warning: return palette.warning
        case .error: return palette.destructive
        }
    }

    var body: some View {
        HStack(spacing: 9) {
            RunovaIcon(glyph: tone == .info ? RunovaIcons.info : RunovaIcons.warning, size: 12, color: ink)
            RunovaText(text, style: RunovaType.small)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(RoundedRectangle(cornerRadius: 10).fill(ink.opacity(0.08)))
    }
}

/// Copies on a tap, and says so for a moment.
struct CopyButton: View {
    let name: String
    let text: String
    var wide = true

    @State private var copies = 0
    @State private var copied = false
    @Environment(\.palette) private var palette

    var body: some View {
        Button {
            UIPasteboard.general.string = text
            copied = true
            copies += 1
        } label: {
            HStack(spacing: 6) {
                RunovaIcon(
                    glyph: copied ? RunovaIcons.check : RunovaIcons.copy, size: 13,
                    color: copied ? palette.primary : palette.mutedForeground)
                if copied && wide {
                    RunovaText("Copied", style: RunovaType.caption, color: palette.primary, maxLines: 1)
                }
            }
            .frame(width: copied && wide ? 84 : 40, height: 40)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(copied ? "Copied" : name)
        .task(id: copies) {
            guard copied else { return }
            try? await Task.sleep(nanoseconds: 1_600_000_000)
            if !Task.isCancelled { copied = false }
        }
    }
}

// MARK: - What is going on, over the box to write in

/// Three dots that take turns.
private struct Dots: View {
    @State private var lit = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.runovaMotion) private var motion
    @Environment(\.palette) private var palette

    private var reduced: Bool { reduceMotion || !motion }

    var body: some View {
        HStack(spacing: 3) {
            ForEach(0..<3, id: \.self) { at in
                Circle().fill(palette.primary).frame(width: 5, height: 5)
                    .opacity(lit || reduced ? 1 : 0.3)
                    .animation(
                        reduced ? nil : .linear(duration: 0.45).repeatForever().delay(Double(at) * 0.15), value: lit)
            }
        }
        .onAppear { lit = true }
        .accessibilityHidden(true)
    }
}

struct ChatStatus: View {
    let chat: ChatView
    let intents: AppIntents

    @Environment(\.palette) private var palette

    var body: some View {
        if let problem = chat.problem {
            HStack(spacing: 10) {
                RunovaIcon(glyph: RunovaIcons.warning, size: 13, color: palette.warning)
                RunovaText(problem, style: RunovaType.small, maxLines: 3)
                Spacer(minLength: 0)
                RunovaChip(text: "Show the CLI", icon: RunovaIcons.terminal) { intents.showChat(false) }
            }
            .padding(.leading, 16)
            .padding(.trailing, 10)
        } else if chat.status == .needsInput {
            Question(cliName: chat.cliName, intents: intents)
        } else if chat.status == .working {
            HStack(spacing: 10) {
                Dots()
                RunovaText(
                    "\(chat.cliName) is working", style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                Spacer(minLength: 0)
                RunovaChip(text: "Stop", icon: RunovaIcons.stop) { intents.terminalInput("\u{1b}") }
            }
            .padding(.leading, 16)
            .padding(.trailing, 10)
        }
    }
}

/// The CLI waits for a yes or a no. What it asks is on its own screen, a tap away.
private struct Question: View {
    let cliName: String
    let intents: AppIntents

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                RunovaIconTile(icon: RunovaIcons.shield, tone: .warning, size: 34)
                VStack(alignment: .leading, spacing: 2) {
                    RunovaText("\(cliName) is asking you something", style: RunovaType.labelStrong)
                    RunovaText(
                        "Allow takes its first answer. You can also write one.", style: RunovaType.small,
                        color: palette.mutedForeground)
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 8) {
                RunovaButton(text: "Allow", icon: RunovaIcons.check, wide: true) { intents.terminalInput("\r") }
                RunovaButton(text: "Deny", kind: .soft, icon: RunovaIcons.close, wide: true) {
                    intents.terminalInput("\u{1b}")
                }
            }
            RunovaChip(text: "See it in the CLI", icon: RunovaIcons.terminal) { intents.showChat(false) }
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 16).fill(palette.warning.opacity(0.08)))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(palette.warning.opacity(0.3), lineWidth: 1))
        .padding(.horizontal, 10)
    }
}
