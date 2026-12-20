import SwiftUI
import UIKit

/// One file's diff, full screen: numbered lines in hunks, each hunk with its own actions, lines
/// picked by tapping them, and the next or previous file of the same group a tap away.
struct DiffScreen: View {
    let git: GitScreen
    let diff: GitDiffView
    let intents: GitIntents

    /// Where the file sits, and the commit it is read from when it is history.
    private var subtitle: String? {
        let parts = [
            diff.origPath.map { "Renamed from \($0)" } ?? diff.folder,
            diff.commit.map { "commit \($0.prefix(7))" },
        ].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    var body: some View {
        RunovaScreen(
            title: diff.name.isEmpty ? diff.path : diff.name,
            subtitle: subtitle,
            onBack: intents.closeDiff,
            trailing: {
                if diff.additions + diff.deletions > 0 {
                    RunovaDiffStat(additions: Int(diff.additions), deletions: Int(diff.deletions))
                        .padding(.trailing, 8)
                }
            },
            content: {
                ZStack(alignment: .bottom) {
                    VStack(spacing: 0) {
                        DiffToolbar(diff: diff, intents: intents)
                        if let note = diff.note {
                            DiffNote(text: note, warning: diff.group == .conflict)
                        }
                        DiffBody(diff: diff, intents: intents)
                            .frame(maxHeight: .infinity)
                        DiffBottomBar(diff: diff, intents: intents)
                    }
                    if let undo = git.undo {
                        RunovaSnackbar(
                            text: undo.label, action: "Undo", onAction: intents.undoDiscard,
                            onDismiss: intents.dismissUndo
                        )
                        .padding(.horizontal, 12)
                        .padding(.bottom, 76)
                    }
                }
            })
    }
}

private struct DiffToolbar: View {
    let diff: GitDiffView
    let intents: GitIntents

    @Environment(\.palette) private var palette

    var body: some View {
        let text = diff.image == nil && !diff.binary && !diff.tooLarge
        HStack(spacing: 4) {
            RunovaIconButton(icon: RunovaIcons.left, label: "Previous file", enabled: diff.hasPrevious) {
                intents.diffStep(false)
            }
            RunovaText(diff.position, style: RunovaType.small, color: palette.mutedForeground)
            RunovaIconButton(icon: RunovaIcons.right, label: "Next file", enabled: diff.hasNext) {
                intents.diffStep(true)
            }
            Spacer(minLength: 0)
            if text {
                ToggleChip(text: "Wrap", on: diff.wrap, action: intents.diffToggleWrap)
                // History is read as it was, so there is no whitespace to hide and nothing to pick.
                if diff.group != .conflict && diff.commit == nil {
                    ToggleChip(text: "Hide whitespace", on: diff.hideWhitespace, action: intents.diffToggleWhitespace)
                }
            }
        }
        .padding(.leading, 8)
        .padding(.trailing, 12)
        .padding(.vertical, 6)
    }
}

private struct ToggleChip: View {
    let text: String
    let on: Bool
    let action: () -> Void

    var body: some View {
        RunovaChip(text: text, icon: on ? RunovaIcons.check : nil, tone: on ? .primary : .soft, action: action)
            .accessibilityAddTraits(on ? .isSelected : [])
    }
}

private struct DiffNote: View {
    let text: String
    let warning: Bool

    @Environment(\.palette) private var palette

    var body: some View {
        let ink = warning ? palette.warning : palette.mutedForeground
        HStack(spacing: 8) {
            RunovaIcon(glyph: warning ? RunovaIcons.warning : RunovaIcons.info, size: 14, color: ink)
            RunovaText(text, style: RunovaType.small, color: ink)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(ink.opacity(0.1), in: RoundedRectangle(cornerRadius: 12))
        .padding(.horizontal, 12)
        .padding(.vertical, 4)
    }
}

private struct DiffBody: View {
    let diff: GitDiffView
    let intents: GitIntents

    var body: some View {
        if diff.loading {
            LoadingRows()
            Spacer(minLength: 0)
        } else if let image = diff.image, image.tooLarge {
            RunovaEmptyState(
                icon: RunovaIcons.image, title: "Too large to show on a phone",
                detail: "Open it in Runova on the computer.")
            Spacer(minLength: 0)
        } else if let image = diff.image {
            ImageDiff(name: diff.name, before: image.before, after: image.after)
        } else if diff.tooLarge {
            RunovaEmptyState(
                icon: RunovaIcons.warning, title: "Too large to show on a phone",
                detail: "Open it in Runova on the computer.")
            Spacer(minLength: 0)
        } else if diff.binary {
            RunovaEmptyState(icon: RunovaIcons.warning, title: "Binary file", detail: "There's no text to compare.")
            Spacer(minLength: 0)
        } else if diff.lines.isEmpty {
            VStack(spacing: 0) {
                RunovaEmptyState(
                    icon: RunovaIcons.check, title: "Nothing left to review here",
                    detail: "This file has no changes in this group now.")
                if diff.hasNext {
                    RunovaButton(text: "Next file", kind: .soft, icon: RunovaIcons.right) { intents.diffStep(true) }
                }
                Spacer(minLength: 0)
            }
        } else {
            DiffLines(diff: diff, intents: intents)
        }
    }
}

extension DiffHunkView {
    /// "lines 12 to 15", from the title, for what a hunk's buttons say to VoiceOver.
    fileprivate var spoken: String { title.prefix(1).lowercased() + title.dropFirst() }
}

private struct DiffLines: View {
    let diff: GitDiffView
    let intents: GitIntents

    var body: some View {
        let hunks = Dictionary(uniqueKeysWithValues: diff.hunks.map { (Int($0.line), $0) })
        let digits = String(diff.lines.map { max($0.oldLine ?? 0, $0.newLine ?? 0) }.max() ?? 0).count
        let numberWidth = CGFloat(digits * 8 + 6)
        let picking = diff.selectionLabel != nil
        ScrollViewReader { reader in
            ZStack(alignment: .bottomTrailing) {
                ScrollView(diff.wrap ? .vertical : [.vertical, .horizontal]) {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(diff.lines.enumerated()), id: \.offset) { index, line in
                            if line.kind == .hunk, let hunk = hunks[index] {
                                HunkBand(hunk: hunk, diff: diff, picking: picking, intents: intents)
                                    .id(index)
                            } else {
                                CodeLine(
                                    line: line, numberWidth: numberWidth, wrap: diff.wrap,
                                    pickable: diff.canPick && (line.kind == .added || line.kind == .removed)
                                ) { intents.diffToggleLine(UInt32(index)) }
                            }
                        }
                    }
                    .padding(.bottom, 72)
                }
                .background(RunovaTokens.terminal.background)
                if diff.hunks.count > 1 {
                    HunkStepper(hunks: diff.hunks, reader: reader)
                        .padding(12)
                }
            }
        }
    }
}

/// Up and down between hunks. Without a scroll position to read, each tap moves one hunk on from
/// the last one it went to.
private struct HunkStepper: View {
    let hunks: [DiffHunkView]
    let reader: ScrollViewProxy

    @State private var at = 0

    var body: some View {
        VStack(spacing: 0) {
            RunovaIconButton(icon: RunovaIcons.up, label: "Previous change") { go(-1) }
            RunovaIconButton(icon: RunovaIcons.down, label: "Next change") { go(1) }
        }
        .runovaGlass(radius: 22)
    }

    private func go(_ step: Int) {
        at = min(max(at + step, 0), hunks.count - 1)
        withAnimation { reader.scrollTo(Int(hunks[at].line), anchor: .top) }
    }
}

private struct HunkBand: View {
    let hunk: DiffHunkView
    let diff: GitDiffView
    let picking: Bool
    let intents: GitIntents

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 6) {
            if diff.canPick {
                Button { intents.diffToggleHunk(hunk.index) } label: {
                    PickMark(on: hunk.selected).frame(width: 40, height: 40)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Pick \(hunk.spoken)")
                .accessibilityAddTraits(hunk.selected ? .isSelected : [])
            }
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 8) {
                    RunovaText(hunk.title, style: RunovaType.labelStrong, maxLines: 1)
                    RunovaDiffStat(additions: Int(hunk.additions), deletions: Int(hunk.deletions), blocks: false)
                }
                if let context = hunk.context {
                    RunovaText(context, style: RunovaType.mono, color: RunovaTokens.terminal.brightBlack, maxLines: 1)
                }
            }
            .padding(.leading, diff.canPick ? 0 : 8)
            Spacer(minLength: 0)
            if diff.canPick && !picking {
                ForEach(Array(diff.actions.enumerated()), id: \.offset) { _, action in
                    switch action {
                    case .stage:
                        RunovaChip(text: "Stage", icon: RunovaIcons.add, tone: .primary) {
                            intents.diffAct(action, hunk.index)
                        }
                        .accessibilityLabel("Stage \(hunk.spoken)")
                    case .unstage:
                        RunovaChip(text: "Unstage", icon: RunovaIcons.minus) { intents.diffAct(action, hunk.index) }
                            .accessibilityLabel("Unstage \(hunk.spoken)")
                    case .discard:
                        RunovaIconButton(
                            icon: RunovaIcons.eraser, label: "Discard \(hunk.spoken)", tint: palette.destructive
                        ) { intents.diffAct(action, hunk.index) }
                    }
                }
            }
        }
        .padding(6)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.primary.opacity(0.07))
        .overlay(alignment: .top) { Rectangle().fill(palette.primary.opacity(0.25)).frame(height: 1) }
        .padding(.top, hunk.index == 0 ? 0 : 10)
    }
}

private struct PickMark: View {
    let on: Bool

    @Environment(\.palette) private var palette

    var body: some View {
        ZStack {
            Circle()
                .fill(on ? palette.primary : .clear)
                .overlay(Circle().stroke(on ? palette.primary : palette.mutedForeground.opacity(0.6), lineWidth: 1.5))
            if on { RunovaIcon(glyph: RunovaIcons.check, size: 11, color: palette.primaryForeground) }
        }
        .frame(width: 20, height: 20)
    }
}

/// Conflict markers stand out in the same face as the code around them.
private let boldMono = RunovaTextStyle(
    size: 13, lineHeight: 17.5, weight: 700, tracking: 0, fontName: "JetBrainsMono-Regular")

private struct CodeLine: View {
    let line: DiffLineView
    let numberWidth: CGFloat
    let wrap: Bool
    let pickable: Bool
    let onPick: () -> Void

    @Environment(\.palette) private var palette

    private var look: (fill: Color, ink: Color, sign: String) {
        let theme = RunovaTokens.terminal
        switch line.kind {
        case .added: return (theme.green.opacity(line.selected ? 0.34 : 0.14), theme.foreground, "+")
        case .removed: return (theme.red.opacity(line.selected ? 0.34 : 0.14), theme.foreground, "-")
        case .marker: return (palette.warning.opacity(0.16), palette.warning, " ")
        case .hunk, .context: return (.clear, theme.foreground.opacity(0.82), " ")
        }
    }

    var body: some View {
        let number = RunovaTokens.terminal.brightBlack
        let row = HStack(alignment: .top, spacing: 0) {
            RunovaText(line.oldLine.map(String.init) ?? "", style: RunovaType.mono, color: number, alignment: .trailing)
                .frame(width: numberWidth, alignment: .trailing)
            RunovaText(line.newLine.map(String.init) ?? "", style: RunovaType.mono, color: number, alignment: .trailing)
                .frame(width: numberWidth, alignment: .trailing)
            RunovaText(look.sign, style: RunovaType.mono, color: look.ink.opacity(0.7), alignment: .center)
                .frame(width: 18)
            RunovaText(
                line.text,
                style: line.kind == .marker ? boldMono : RunovaType.mono,
                color: look.ink, maxLines: wrap ? nil : 1
            )
            .fixedSize(horizontal: !wrap, vertical: false)
            .padding(.trailing, 8)
            if wrap { Spacer(minLength: 0) }
        }
        .padding(.vertical, 1)
        .frame(maxWidth: wrap ? .infinity : nil, alignment: .leading)
        .frame(minWidth: wrap ? nil : UIScreen.main.bounds.width, alignment: .leading)
        .background(look.fill)
        .overlay(alignment: .leading) {
            if line.selected { Rectangle().fill(palette.primary).frame(width: 3) }
        }
        if pickable {
            row.contentShape(Rectangle())
                .onTapGesture(perform: onPick)
                .accessibilityAddTraits(line.selected ? [.isButton, .isSelected] : .isButton)
        } else {
            row
        }
    }
}

private struct DiffBottomBar: View {
    let diff: GitDiffView
    let intents: GitIntents

    var body: some View {
        if diff.commit != nil {
            EmptyView()
        } else if let label = diff.selectionLabel {
            HStack(spacing: 6) {
                RunovaIconButton(icon: RunovaIcons.close, label: "Let go of the picked lines", action: intents.diffClearSelection)
                RunovaText(label, style: RunovaType.labelStrong)
                Spacer(minLength: 0)
                ForEach(Array(diff.actions.enumerated()), id: \.offset) { _, action in
                    switch action {
                    case .stage:
                        RunovaChip(text: "Stage", icon: RunovaIcons.add, tone: .primary) { intents.diffAct(action, nil) }
                    case .unstage:
                        RunovaChip(text: "Unstage", icon: RunovaIcons.minus) { intents.diffAct(action, nil) }
                    case .discard:
                        RunovaChip(text: "Discard", icon: RunovaIcons.eraser, tone: .danger) {
                            intents.diffAct(action, nil)
                        }
                    }
                }
            }
            .padding(.leading, 4)
            .padding(.trailing, 10)
            .padding(.vertical, 6)
            .runovaGlass(radius: 18)
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
        } else if diff.group == .conflict {
            HStack(spacing: 8) {
                RunovaButton(text: "Keep mine", kind: .soft, wide: true) { intents.resolve(diff.path, "ours") }
                RunovaButton(text: "Keep theirs", kind: .soft, wide: true) { intents.resolve(diff.path, "theirs") }
                FixConflictChip(path: diff.path, intents: intents)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
        } else if !diff.loading {
            HStack(spacing: 8) {
                if diff.group == .staged {
                    RunovaButton(text: "Unstage file", kind: .soft, icon: RunovaIcons.minus, wide: true) {
                        intents.unstage([diff.path])
                    }
                } else {
                    RunovaButton(text: "Discard file", kind: .danger, icon: RunovaIcons.eraser, wide: true) {
                        intents.discard(diff.path, diff.group)
                    }
                    RunovaButton(text: "Stage file", icon: RunovaIcons.add, wide: true) { intents.stage([diff.path]) }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
        }
    }
}

private struct ImageDiff: View {
    let name: String
    let before: GitImageSideView?
    let after: GitImageSideView?

    var body: some View {
        ScrollView {
            VStack(spacing: 12) {
                PictureCard(title: "Before", description: "\(name) before", side: before, missing: "New picture")
                PictureCard(title: "After", description: "\(name) after", side: after, missing: "Deleted")
            }
            .padding(16)
        }
    }
}

private struct PictureCard: View {
    let title: String
    let description: String
    let side: GitImageSideView?
    let missing: String

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                RunovaText(title, style: RunovaType.labelStrong)
                Spacer(minLength: 0)
                if let side { RunovaText(side.label, style: RunovaType.small, color: palette.mutedForeground) }
            }
            ZStack {
                Checkerboard(color: palette.foreground.opacity(0.06))
                if let side {
                    if let picture = UIImage(data: side.bytes) {
                        Image(uiImage: picture)
                            .interpolation(.none)
                            .resizable()
                            .aspectRatio(contentMode: .fit)
                            .padding(8)
                            .accessibilityLabel(description)
                    } else {
                        RunovaText("This picture can't be shown.", style: RunovaType.small, color: palette.mutedForeground)
                    }
                } else {
                    RunovaText(missing, style: RunovaType.small, color: palette.mutedForeground)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 120, maxHeight: 280)
            .clipShape(RoundedRectangle(cornerRadius: 10))
        }
        .padding(12)
        .runovaGlass(radius: 16)
    }
}

/// A checkerboard behind a picture, so see-through parts read as see-through.
private struct Checkerboard: View {
    let color: Color

    var body: some View {
        Canvas { context, size in
            let cell: CGFloat = 10
            var y: CGFloat = 0
            var row = 0
            while y < size.height {
                var x: CGFloat = row % 2 == 0 ? 0 : cell
                while x < size.width {
                    context.fill(Path(CGRect(x: x, y: y, width: cell, height: cell)), with: .color(color))
                    x += cell * 2
                }
                y += cell
                row += 1
            }
        }
    }
}
