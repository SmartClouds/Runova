import SwiftUI

/// What the git screens can ask for.
struct GitIntents {
    var showTab: (GitTab) -> Void = { _ in }
    var openDiff: (String, GitGroup) -> Void = { _, _ in }
    var closeDiff: () -> Void = {}
    var stage: ([String]) -> Void = { _ in }
    var unstage: ([String]) -> Void = { _ in }
    var discard: (String, GitGroup) -> Void = { _, _ in }
    var toggleSelect: (String, GitGroup) -> Void = { _, _ in }
    var clearSelection: () -> Void = {}
    var actOnSelection: (GitFileAction) -> Void = { _ in }
    var actOnGroup: (GitGroup, GitFileAction) -> Void = { _, _ in }
    var undoDiscard: () -> Void = {}
    var dismissUndo: () -> Void = {}
    var commit: (String, Bool) -> Void = { _, _ in }
    var sync: () -> Void = {}
    var fetch: () -> Void = {}
    var pull: () -> Void = {}
    var push: () -> Void = {}
    var checkout: (String) -> Void = { _ in }
    var createBranch: (String) -> Void = { _ in }
    var deleteBranch: (String) -> Void = { _ in }
    var stashPush: (String?, Bool, Bool) -> Void = { _, _, _ in }
    var stashPop: (String) -> Void = { _ in }
    var stashApply: (String) -> Void = { _ in }
    var stashDrop: (String) -> Void = { _ in }
    var resolve: (String, String) -> Void = { _, _ in }
    var abort: () -> Void = {}
    var openTags: () -> Void = {}
    var closeTags: () -> Void = {}
    var suggestTag: () -> Void = {}
    var createTag: (String, String, Bool) -> Void = { _, _, _ in }
    var suggestCommit: () -> Void = {}
    var suggestBranch: () -> Void = {}
    var aiTaken: () -> Void = {}
    var cancelAi: () -> Void = {}
    var resolveWithAi: (String) -> Void = { _ in }
    var deleteTag: (String) -> Void = { _ in }
    var suggestPr: () -> Void = {}
    var prSuggestionTaken: () -> Void = {}
    var createPr: (String, String, Bool) -> Void = { _, _, _ in }
    var reviewPr: () -> Void = {}
    var prReviewTaken: () -> Void = {}
    var postReview: (String) -> Void = { _ in }
    var cancelPrAi: () -> Void = {}
    var applyVersion: (String) -> Void = { _ in }
    var cancelVersion: () -> Void = {}
    var versionToggle: (String) -> Void = { _ in }
    var closeVersion: () -> Void = {}
}

/// A panel the Git section can raise over its content.
enum GitSheet { case commit, stash }

/// A sheet to start with, already filled in. Only the snapshot tests set it, to draw a sheet that is
/// open; on a phone the sheets open from their buttons.
struct GitSheetPreset {
    let sheet: GitSheet
    var message = ""
}

private struct GitSheetPresetKey: EnvironmentKey {
    static let defaultValue: GitSheetPreset? = nil
}

extension EnvironmentValues {
    var gitSheetPreset: GitSheetPreset? {
        get { self[GitSheetPresetKey.self] }
        set { self[GitSheetPresetKey.self] = newValue }
    }
}

private let monoStrong = RunovaTextStyle(
    size: 13, lineHeight: 17.5, weight: 700, tracking: 0, fontName: "JetBrainsMono-Regular")

private func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

/// The tabs on show, in order, with what each is called.
private func tabsOf(_ state: GitStateView) -> [(tab: GitTab, title: String)] {
    [(.changes, "Changes"), (.branches, "Branches"), (.pullRequest, state.changeLabel)]
}

/// The Git section: where the branch stands, then its changes, branches or pull request.
struct GitSection: View {
    let view: AppView
    let intents: GitIntents

    @Environment(\.gitSheetPreset) private var preset

    var body: some View {
        if view.selectedProject == nil {
            RunovaEmptyState(
                icon: RunovaIcons.git, title: "Choose a project",
                detail: "Pick one in Projects to see its changes.")
        } else if let state = view.git.state {
            if state.isRepo {
                LoadedGit(view: view, state: state, intents: intents, preset: preset)
            } else {
                RunovaEmptyState(
                    icon: RunovaIcons.git, title: "Not a git repository",
                    detail: "This project's folder isn't tracked by git.")
            }
        } else if view.git.loading {
            LoadingRows()
        } else {
            RunovaEmptyState(icon: RunovaIcons.git, title: "No changes to show", detail: "Nothing has loaded yet.")
        }
    }
}

private struct LoadedGit: View {
    let view: AppView
    let state: GitStateView
    let intents: GitIntents
    let preset: GitSheetPreset?

    @State private var sheet: GitSheet?

    init(view: AppView, state: GitStateView, intents: GitIntents, preset: GitSheetPreset?) {
        self.view = view
        self.state = state
        self.intents = intents
        self.preset = preset
        _sheet = State(initialValue: preset?.sheet)
    }

    private var git: GitScreen { view.git }

    /// What the AI is doing with a commit message, as one key: it changes when the AI starts, answers
    /// or fails, and is nil when it is not at work on one.
    private var commitAi: String? {
        guard let ai = view.gitTools.ai, ai.kind == .commit,
              ai.loading || ai.text != nil || ai.error != nil else { return nil }
        return "\(ai.loading)|\(ai.text ?? "")|\(ai.error ?? "")"
    }

    var body: some View {
        let tabs = tabsOf(state)
        ZStack(alignment: .bottom) {
            VStack(alignment: .leading, spacing: 0) {
                GitHeader(state: state, working: git.working, intents: intents) { sheet = .stash }
                RunovaSegmented(
                    items: tabs.map { $0.title },
                    selected: tabs.firstIndex(where: { $0.tab == git.tab }) ?? 0
                ) { intents.showTab(tabs[$0].tab) }
                .padding(.horizontal, 16)
                .padding(.vertical, 4)
                Group {
                    switch git.tab {
                    case .branches:
                        BranchesTab(git: git, intents: intents)
                    case .pullRequest:
                        if let pr = view.gitMore.pr {
                            PrTab(pr: pr, intents: intents)
                        } else {
                            LoadingRows()
                        }
                    default:
                        ChangesTab(state: state, selection: git.selection, intents: intents) { sheet = .commit }
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            }
            if let undo = git.undo {
                // Above the commit button or the selection bar when one is showing, never over it.
                let barBelow = git.tab == .changes && (git.selection != nil || state.stagedCount > 0)
                RunovaSnackbar(
                    text: undo.label, action: "Undo", onAction: intents.undoDiscard, onDismiss: intents.dismissUndo
                )
                .padding(.horizontal, 12)
                .padding(.bottom, barBelow ? 76 : 12)
                .task(id: undo.token) {
                    try? await Task.sleep(nanoseconds: 10_000_000_000)
                    if !Task.isCancelled { intents.dismissUndo() }
                }
            }
            if sheet == .commit {
                CommitSheet(state: state, intents: intents, message: preset?.message ?? "") { sheet = nil }
            } else if sheet == .stash {
                StashSheet(intents: intents) { sheet = nil }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        // The message the AI is writing belongs in the commit sheet, so it opens to show it, even
        // when it was closed while the AI was still at work.
        .task(id: commitAi) {
            if commitAi != nil { sheet = .commit }
        }
    }
}

private struct GitHeader: View {
    let state: GitStateView
    let working: String?
    let intents: GitIntents
    let onStash: () -> Void

    @Environment(\.palette) private var palette

    private var idle: Bool { working == nil }

    /// Waits while the computer is busy with the last one.
    private func guarded(_ action: @escaping () -> Void) -> () -> Void {
        { if idle { action() } }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                RunovaIconTile(icon: RunovaIcons.git, tone: .primary, size: 40)
                Button {
                    intents.showTab(.branches)
                } label: {
                    VStack(alignment: .leading, spacing: 0) {
                        RunovaText(state.branch ?? "Detached", style: RunovaType.labelStrong, maxLines: 1)
                        RunovaText(
                            working.map { "\($0) on the computer" } ?? state.syncDetail, style: RunovaType.small,
                            color: working != nil ? palette.primary : palette.mutedForeground, maxLines: 1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint("Branches")
                if state.canSync {
                    RunovaButton(
                        text: working ?? state.syncLabel, enabled: idle,
                        icon: state.upstream == nil ? RunovaIcons.push : RunovaIcons.refresh, action: intents.sync)
                }
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    if state.hasRemote {
                        RunovaChip(text: "Fetch", icon: RunovaIcons.fetch, action: guarded(intents.fetch))
                        RunovaChip(text: "Pull", icon: RunovaIcons.pull, action: guarded(intents.pull))
                        RunovaChip(text: "Push", icon: RunovaIcons.push, action: guarded(intents.push))
                    }
                    RunovaChip(text: "Stash", icon: RunovaIcons.stash, action: onStash)
                    RunovaChip(text: "Tags", icon: RunovaIcons.tag, action: intents.openTags)
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .runovaGlass()
        .padding(.horizontal, 16)
        .padding(.top, 14)
        .padding(.bottom, 6)
    }
}

private struct ChangesTab: View {
    let state: GitStateView
    let selection: GitSelectionView?
    let intents: GitIntents
    let onCommit: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if let label = state.operationLabel {
                        OperationBanner(label: label, onAbort: intents.abort)
                    }
                    ForEach(state.groups, id: \.title) { group in
                        GroupHeader(group: group, actions: selection == nil, intents: intents)
                        ForEach(state.files.filter { $0.group == group.group }, id: \.path) { file in
                            FileRow(file: file, selecting: selection != nil, intents: intents)
                        }
                    }
                    if state.truncated {
                        RunovaText(
                            "Only the first new files are listed. Open the project on the computer to see them all.",
                            style: RunovaType.small, color: palette.mutedForeground
                        )
                        .padding(.top, 10)
                    }
                    if state.files.isEmpty {
                        RunovaEmptyState(
                            icon: RunovaIcons.check, title: "Nothing to commit",
                            detail: "The working tree matches the last commit.", tone: .success)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 6)
                .padding(.bottom, 96)
            }
            if let selection {
                SelectionBar(selection: selection, intents: intents)
            } else if state.stagedCount > 0 {
                RunovaButton(text: state.commitLabel, icon: RunovaIcons.commit, wide: true, action: onCommit)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
            }
        }
    }
}

private struct OperationBanner: View {
    let label: String
    let onAbort: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14)
        HStack(spacing: 10) {
            RunovaIcon(glyph: RunovaIcons.warning, size: 15, color: palette.warning)
            VStack(alignment: .leading, spacing: 0) {
                RunovaText(label, style: RunovaType.labelStrong)
                RunovaText(
                    "Fix the conflicts below, or stop it.", style: RunovaType.small, color: palette.mutedForeground)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            RunovaChip(text: "Stop", icon: RunovaIcons.stop, tone: .danger, action: onAbort)
        }
        .padding(12)
        .background(shape.fill(palette.warning.opacity(0.1)))
        .overlay(shape.strokeBorder(palette.warning.opacity(0.25), lineWidth: 1))
        .padding(.vertical, 6)
    }
}

private struct GroupHeader: View {
    let group: GitGroupView
    let actions: Bool
    let intents: GitIntents

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 8) {
            RunovaSectionTitle(text: group.title)
            RunovaBadge(text: "\(group.count)")
            Spacer(minLength: 0)
            if actions {
                if group.canDiscard {
                    RunovaIconButton(
                        icon: RunovaIcons.eraser, label: "Discard all \(group.title.lowercased())",
                        tint: palette.destructive
                    ) { intents.actOnGroup(group.group, .discard) }
                }
                if let action = group.action, let label = group.actionLabel {
                    RunovaChip(text: label, icon: action == .unstage ? RunovaIcons.minus : RunovaIcons.add) {
                        intents.actOnGroup(group.group, action)
                    }
                }
            }
        }
        .frame(minHeight: 40)
        .padding(.top, 16)
        .padding(.bottom, 4)
    }
}

/// The letter of a change on a tile in its colour, or a tick while the file is selected.
private struct StatusTile: View {
    let file: GitFileView

    @Environment(\.palette) private var palette

    private var ink: Color {
        switch file.tone {
        case .primary: return palette.primary
        case .success: return palette.success
        case .warning: return palette.warning
        case .danger: return palette.destructive
        case .neutral: return palette.mutedForeground
        }
    }

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 10).fill(file.selected ? palette.primary : ink.opacity(0.13))
            if file.selected {
                RunovaIcon(glyph: RunovaIcons.check, size: 14, color: palette.primaryForeground)
            } else {
                RunovaText(file.letter, style: monoStrong, color: ink, maxLines: 1)
            }
        }
        .frame(width: 34, height: 34)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(file.statusLabel)
    }
}

private struct FileRow: View {
    let file: GitFileView
    let selecting: Bool
    let intents: GitIntents

    @Environment(\.palette) private var palette

    private var conflict: Bool { file.group == .conflict }

    private func open() {
        if selecting {
            intents.toggleSelect(file.path, file.group)
        } else if !conflict {
            intents.openDiff(file.path, file.group)
        }
    }

    private func select() {
        if !conflict { intents.toggleSelect(file.path, file.group) }
    }

    /// The line under the name: where a renamed file came from, or the folder it sits in.
    private var under: String? { file.origPath != nil ? file.statusLabel : file.folder }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14)
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                HStack(spacing: 10) {
                    StatusTile(file: file)
                    VStack(alignment: .leading, spacing: 0) {
                        RunovaText(file.name, style: RunovaType.labelStrong, maxLines: 1)
                        if let under {
                            RunovaText(under, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if file.binary {
                        RunovaBadge(text: "Binary")
                    } else if file.additions != nil || file.deletions != nil {
                        RunovaDiffStat(
                            additions: Int(file.additions ?? 0), deletions: Int(file.deletions ?? 0), blocks: false)
                    }
                }
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(file.selected ? [.isButton, .isSelected] : [.isButton])
                .accessibilityAction { open() }
                .accessibilityAction(named: "Select") { select() }
                if !selecting {
                    switch file.group {
                    case .staged:
                        RunovaIconButton(icon: RunovaIcons.minus, label: "Unstage \(file.name)") {
                            intents.unstage([file.path])
                        }
                    case .unstaged, .untracked:
                        RunovaIconButton(icon: RunovaIcons.add, label: "Stage \(file.name)", tint: palette.primary) {
                            intents.stage([file.path])
                        }
                    case .conflict:
                        Color.clear.frame(width: 4, height: 4)
                    }
                }
            }
            if conflict {
                HStack(spacing: 6) {
                    RunovaChip(text: "Mine") { intents.resolve(file.path, "ours") }
                    RunovaChip(text: "Theirs") { intents.resolve(file.path, "theirs") }
                    FixConflictChip(path: file.path, intents: intents)
                }
                .padding(.leading, 44)
            }
        }
        .padding(.leading, 10)
        .padding(.trailing, 4)
        .padding(.vertical, 9)
        .frame(maxWidth: .infinity, alignment: .leading)
        .modifier(SelectedOrGlass(selected: file.selected))
        .contentShape(shape)
        .onTapGesture(perform: open)
        .onLongPressGesture(perform: select)
        .padding(.vertical, 3)
    }
}

/// A selected row is tinted instead of glass.
private struct SelectedOrGlass: ViewModifier {
    let selected: Bool

    @Environment(\.palette) private var palette

    @ViewBuilder func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: 14)
        if selected {
            content
                .background(shape.fill(palette.primary.opacity(0.1)))
                .overlay(shape.strokeBorder(palette.primary.opacity(0.35), lineWidth: 1))
        } else {
            content.runovaGlass(radius: 14)
        }
    }
}

private struct SelectionBar: View {
    let selection: GitSelectionView
    let intents: GitIntents

    var body: some View {
        HStack(spacing: 8) {
            RunovaIconButton(icon: RunovaIcons.close, label: "Clear the selection", action: intents.clearSelection)
            RunovaText(selection.label, style: RunovaType.labelStrong, maxLines: 1)
                .frame(maxWidth: .infinity, alignment: .leading)
            ForEach(selection.actions, id: \.self) { action in
                switch action {
                case .stage:
                    RunovaChip(text: "Stage", icon: RunovaIcons.add, tone: .primary) { intents.actOnSelection(action) }
                case .unstage:
                    RunovaChip(text: "Unstage", icon: RunovaIcons.minus, tone: .primary) {
                        intents.actOnSelection(action)
                    }
                case .discard:
                    RunovaChip(text: "Discard", icon: RunovaIcons.eraser, tone: .danger) {
                        intents.actOnSelection(action)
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
    }
}

private struct CommitSheet: View {
    let state: GitStateView
    let intents: GitIntents
    let onClose: () -> Void

    @State private var message: String
    @Environment(\.gitTools) private var tools
    @Environment(\.palette) private var palette

    init(state: GitStateView, intents: GitIntents, message: String = "", onClose: @escaping () -> Void) {
        self.state = state
        self.intents = intents
        self.onClose = onClose
        _message = State(initialValue: message)
    }

    private var blank: Bool { trimmed(message).isEmpty }

    private func send(_ push: Bool) {
        intents.commit(trimmed(message), push)
        onClose()
    }

    var body: some View {
        RunovaSheet(title: state.commitLabel, onClose: onClose) {
            RunovaText(
                "On \(state.branch ?? "a detached commit")", style: RunovaType.small, color: palette.mutedForeground)
            HStack(alignment: .top, spacing: 8) {
                RunovaTextArea(value: $message, placeholder: "What changed and why", minHeight: 110)
                AiButton(
                    loading: tools.ai?.kind == .commit && tools.ai?.loading == true,
                    label: "Suggest a commit message", onAsk: intents.suggestCommit, onStop: intents.cancelAi)
            }
            AiNote(kind: .commit)
            HStack(spacing: 8) {
                RunovaButton(text: "Commit", kind: .soft, enabled: !blank, icon: RunovaIcons.commit, wide: true) {
                    send(false)
                }
                if state.hasRemote {
                    RunovaButton(text: "Commit and push", enabled: !blank, icon: RunovaIcons.push, wide: true) {
                        send(true)
                    }
                    .layoutPriority(1)
                }
            }
        }
        .takingAiAnswer(tools, kind: .commit, into: $message, onTaken: intents.aiTaken)
    }
}

private struct StashSheet: View {
    let intents: GitIntents
    let onClose: () -> Void

    @State private var message = ""
    @State private var untracked = false
    @State private var keepStaged = false
    @Environment(\.palette) private var palette

    var body: some View {
        RunovaSheet(title: "Stash changes", onClose: onClose) {
            RunovaText(
                "Puts your changes aside so the working tree is clean. Bring them back from Branches.",
                style: RunovaType.small, color: palette.mutedForeground)
            RunovaTextField(value: $message, placeholder: "A note for later (optional)", icon: RunovaIcons.edit)
            ToggleRow(label: "Include new files", isOn: untracked) { untracked = $0 }
            ToggleRow(label: "Keep what is staged", isOn: keepStaged) { keepStaged = $0 }
            RunovaButton(text: "Stash", icon: RunovaIcons.stash, wide: true) {
                let note = trimmed(message)
                intents.stashPush(note.isEmpty ? nil : note, untracked, keepStaged)
                onClose()
            }
        }
    }
}

private struct ToggleRow: View {
    let label: String
    let isOn: Bool
    let onChange: (Bool) -> Void

    var body: some View {
        HStack {
            RunovaText(label, style: RunovaType.label)
                .frame(maxWidth: .infinity, alignment: .leading)
            RunovaToggle(isOn: isOn, label: label, onChange: onChange)
        }
        .padding(.vertical, 2)
    }
}

struct DiffScreen: View {
    let diff: GitDiffView
    let intents: GitIntents

    var body: some View {
        RunovaScreen(title: diff.path, onBack: intents.closeDiff) {
            HStack(spacing: 6) {
                switch diff.group {
                case .staged:
                    RunovaChip(text: "Unstage", icon: RunovaIcons.minus) { intents.unstage([diff.path]) }
                case .unstaged, .untracked:
                    RunovaChip(text: "Stage", icon: RunovaIcons.add) { intents.stage([diff.path]) }
                    RunovaChip(text: "Discard", icon: RunovaIcons.eraser, tone: .danger) {
                        intents.discard(diff.path, diff.group)
                    }
                case .conflict:
                    EmptyView()
                }
            }
            .padding(.leading, 16)
            .padding(.top, 12)
            .padding(.bottom, 8)
            if diff.loading {
                LoadingRows()
            } else if diff.tooLarge {
                RunovaEmptyState(
                    icon: RunovaIcons.warning, title: "Too large to show on a phone",
                    detail: "Open it in Runova on the computer.")
            } else if diff.binary {
                RunovaEmptyState(icon: RunovaIcons.warning, title: "Binary file", detail: "There's no text to compare.")
            } else if diff.lines.isEmpty {
                RunovaEmptyState(icon: RunovaIcons.check, title: "No differences", detail: "")
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(diff.lines.enumerated()), id: \.offset) { _, line in
                            DiffLine(line: line)
                        }
                    }
                }
                .background(RunovaTokens.terminal.background)
            }
            Spacer(minLength: 0)
        }
    }
}

private struct DiffLine: View {
    let line: DiffLineView

    private var colors: (fill: Color, ink: Color) {
        let theme = RunovaTokens.terminal
        switch line.kind {
        case .added: return (theme.green.opacity(0.16), theme.foreground)
        case .removed: return (theme.red.opacity(0.16), theme.foreground)
        case .hunk: return (.clear, theme.brightBlack)
        case .context: return (.clear, theme.foreground)
        }
    }

    var body: some View {
        RunovaText(line.text, style: RunovaType.mono, color: colors.ink)
            .padding(.horizontal, 10)
            .padding(.vertical, 1)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(colors.fill)
    }
}

private struct BranchesTab: View {
    let git: GitScreen
    let intents: GitIntents

    @State private var name = ""
    @Environment(\.palette) private var palette
    @Environment(\.gitTools) private var tools

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) {
                    RunovaTextField(value: $name, placeholder: "New branch name", icon: RunovaIcons.git)
                    AiButton(
                        loading: tools.ai?.kind == .branch && tools.ai?.loading == true,
                        label: "Suggest a branch name", onAsk: intents.suggestBranch, onStop: intents.cancelAi)
                    RunovaButton(text: "Create", enabled: !trimmed(name).isEmpty, icon: RunovaIcons.add) {
                        intents.createBranch(name)
                        name = ""
                    }
                }
                AiNote(kind: .branch).padding(.vertical, 4)
                ForEach(git.branches, id: \.name) { BranchRow(branch: $0, intents: intents) }
                RunovaSectionTitle(text: "Stashes")
                    .padding(.top, 16)
                    .padding(.bottom, 4)
                if git.stashes.isEmpty {
                    RunovaText("Nothing is stashed.", style: RunovaType.small, color: palette.mutedForeground)
                }
                ForEach(git.stashes, id: \.reference) { StashRow(stash: $0, intents: intents) }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
        .takingAiAnswer(tools, kind: .branch, into: $name, onTaken: intents.aiTaken)
    }
}

private struct BranchRow: View {
    let branch: GitBranchView
    let intents: GitIntents

    var body: some View {
        HStack(spacing: 8) {
            if branch.current {
                RunovaListRow(title: branch.name, detail: nil, icon: RunovaIcons.git, flat: true)
                RunovaBadge(text: "Current", tone: .primary, dot: true)
            } else {
                Button {
                    intents.checkout(branch.name)
                } label: {
                    RunovaListRow(
                        title: branch.name, detail: branch.local ? nil : "On the remote", icon: RunovaIcons.git,
                        flat: true
                    )
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if branch.local {
                    RunovaChip(text: "Delete", icon: RunovaIcons.trash, tone: .danger) {
                        intents.deleteBranch(branch.name)
                    }
                }
            }
        }
        .padding(.trailing, 12)
        .rowCard()
    }
}

private struct StashRow: View {
    let stash: GitStashView
    let intents: GitIntents

    @Environment(\.palette) private var palette

    // The actions get their own line, so a stash's message is not cut short to make room for them.
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            RunovaListRow(title: stash.message, detail: stash.reference, icon: RunovaIcons.stash, flat: true)
            HStack(spacing: 6) {
                RunovaChip(text: "Apply") { intents.stashApply(stash.reference) }
                RunovaChip(text: "Pop", icon: RunovaIcons.pull) { intents.stashPop(stash.reference) }
                Spacer(minLength: 0)
                RunovaIconButton(icon: RunovaIcons.trash, label: "Drop \(stash.reference)", tint: palette.destructive) {
                    intents.stashDrop(stash.reference)
                }
            }
            .padding(.leading, 12)
            .padding(.trailing, 4)
            .padding(.bottom, 8)
        }
        .rowCard()
    }
}

/// The one question asked before anything hard to undo.
struct ConfirmOverlay: View {
    let confirm: ConfirmView
    let onConfirm: () -> Void
    let onDismiss: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        ZStack {
            Color.black.opacity(0.6).ignoresSafeArea().onTapGesture(perform: onDismiss)
            RunovaCard {
                VStack(alignment: .leading, spacing: 8) {
                    RunovaText(confirm.title, style: RunovaType.title)
                    RunovaText(confirm.detail, color: palette.mutedForeground)
                    HStack(spacing: 8) {
                        RunovaButton(text: "Cancel", kind: .soft, action: onDismiss).frame(maxWidth: .infinity)
                        RunovaButton(text: confirm.action, kind: confirm.danger ? .danger : .primary, action: onConfirm)
                            .frame(maxWidth: .infinity)
                    }
                    .padding(.top, 8)
                }
            }
            .padding(24)
        }
    }
}
