import SwiftUI

/// The pages that open over a board: what happened, the archive, its rules and its link.
struct BoardPanels: View {
    let board: BoardView
    let screen: BoardsScreen
    let intents: BoardIntents

    private func close() { intents.act(.showPanel(panel: nil)) }

    var body: some View {
        switch board.panel {
        case .activity:
            BoardPage(title: "Activity", onBack: close) {
                BoardHistory(history: board.history, onMore: { intents.act(.moreHistory) }) {
                    intents.act(.openCard(id: $0))
                }
            }
        case .archive:
            BoardPage(title: "Archive", onBack: close) { BoardArchive(board: board, intents: intents) }
        case .share:
            BoardPage(title: "Share with a link", onBack: close) {
                BoardShare(share: board.share, busy: screen.busy, intents: intents)
            }
        case .rules:
            if let editor = board.rules.editor {
                BoardPage(
                    title: editor.id == nil ? "New rule" : "Change the rule", onBack: { intents.act(.cancelRule) }
                ) { BoardRuleEditor(editor: editor, intents: intents) }
            } else {
                BoardPage(title: "Automation", onBack: close) { BoardRules(board: board, intents: intents) }
            }
        case nil: EmptyView()
        }
    }
}

struct BoardHistoryRow: View {
    let entry: BoardActivityView
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(alignment: .top, spacing: 11) {
            BoardPersonDot(person: entry.actor, size: 28).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                RunovaText("\(entry.actor.name) \(entry.text)", style: RunovaType.small)
                RunovaText(entry.when, style: RunovaType.caption, color: palette.mutedForeground)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 4)
        .padding(.vertical, 8)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

private struct BoardHistory: View {
    let history: HistoryView
    let onMore: () -> Void
    let onCard: (Int64) -> Void

    var body: some View {
        if history.entries.isEmpty {
            if history.loading { LoadingRows() } else { BoardQuiet("Nothing has happened here yet.").padding(16) }
        } else {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(history.entries, id: \.id) { entry in
                        if let card = entry.cardId {
                            Button {
                                onCard(card)
                            } label: {
                                BoardHistoryRow(entry: entry)
                            }
                            .buttonStyle(.plain)
                        } else {
                            BoardHistoryRow(entry: entry)
                        }
                    }
                    if history.more {
                        RunovaButton(
                            text: history.loading ? "Reading…" : "Show more", kind: .soft, enabled: !history.loading,
                            action: onMore)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
            }
        }
    }
}

private struct BoardArchive: View {
    let board: BoardView
    let intents: BoardIntents
    @Environment(\.palette) private var palette

    var body: some View {
        let archive = board.archive
        if archive.cards.isEmpty, archive.lists.isEmpty {
            if archive.loading {
                LoadingRows()
            } else {
                RunovaEmptyState(
                    icon: RunovaIcons.stash, title: "The archive is empty",
                    detail: "Cards and lists you archive are kept here until you delete them.")
            }
        } else {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 8) {
                    if !archive.lists.isEmpty { BoardSmallTitle("Lists") }
                    ForEach(archive.lists, id: \.value) { list in
                        HStack(spacing: 0) {
                            RunovaText(list.label, style: RunovaType.label, maxLines: 1)
                            Spacer(minLength: 0)
                            if let id = Int64(list.value) {
                                tools(list.label, back: .archiveList(id: id, on: false), delete: .deleteList(id: id))
                            }
                        }
                    }
                    if !archive.cards.isEmpty { BoardSmallTitle("Cards") }
                    ForEach(archive.cards, id: \.id) { card in
                        HStack(spacing: 0) {
                            Button {
                                intents.act(.openCard(id: card.id))
                            } label: {
                                BoardCardTile(card: card)
                            }
                            .buttonStyle(.plain)
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel(card.spoken)
                            .accessibilityAddTraits(.isButton)
                            tools(card.title, back: .archiveCard(id: card.id, on: false), delete: .deleteCard(id: card.id))
                        }
                    }
                }
                .padding(14)
            }
        }
    }

    @ViewBuilder private func tools(_ name: String, back: BoardIntent, delete: BoardIntent) -> some View {
        if board.canWrite {
            BoardIconButton(icon: RunovaIcons.undo, label: "Bring back \(name)") { intents.act(back) }
            BoardIconButton(icon: RunovaIcons.trash, label: "Delete \(name)", ink: palette.severityCritical) {
                intents.act(delete)
            }
        }
    }
}

private struct BoardShare: View {
    let share: BoardShareView
    let busy: Bool
    let intents: BoardIntents
    @Environment(\.palette) private var palette

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                RunovaText(
                    "Anyone with the link can read this board without an account. They see lists, cards and pictures, and no people, comments or files. Search engines are told to leave it alone.",
                    color: palette.mutedForeground)
                RunovaCard(padding: 6) {
                    BoardToggleRow(
                        title: "The link works", detail: share.detail.isEmpty ? nil : share.detail, on: share.on,
                        enabled: !busy
                    ) { intents.act(.shareBoard(on: $0)) }
                }
                if let url = share.url {
                    RunovaText(url, style: RunovaType.small, color: palette.primary).textSelection(.enabled)
                    RunovaButton(text: "Send the link", icon: RunovaIcons.share) { intents.shareLink(url) }
                } else if share.loading {
                    BoardQuiet("Looking…")
                } else if share.on {
                    BoardQuiet("The address is only shown when the link is made. Turn it off and on for a new one.")
                }
            }
            .padding(16)
        }
    }
}

// MARK: - Rules

private struct BoardRules: View {
    let board: BoardView
    let intents: BoardIntents
    @Environment(\.palette) private var palette

    var body: some View {
        let rules = board.rules
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 10) {
                RunovaText(
                    "A rule does a step for you: when something happens, if the card is of a kind, then do this.",
                    style: RunovaType.small, color: palette.mutedForeground)
                if board.canManage {
                    RunovaButton(text: "New rule", icon: RunovaIcons.add) { intents.act(.startRule(ready: nil)) }
                }
                if rules.loading, rules.rules.isEmpty { LoadingRows() }
                ForEach(rules.rules, id: \.id) { rule($0, rules) }
                if !rules.ready.isEmpty { BoardSmallTitle("Ready to use") }
                ForEach(rules.ready.indices, id: \.self) { at in
                    let ready = rules.ready[at]
                    BoardMenuRow(ready.name, icon: RunovaIcons.bolt, detail: ready.sentence) {
                        intents.act(.startRule(ready: UInt32(at)))
                    }
                }
            }
            .padding(14)
        }
    }

    private func rule(_ rule: BoardRuleView, _ rules: BoardRulesView) -> some View {
        let open = rules.runsOf == rule.id
        return RunovaCard(padding: 12) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    RunovaText(rule.name, style: RunovaType.labelStrong, maxLines: 2)
                    Spacer(minLength: 0)
                    if rule.broken { RunovaBadge(text: "Needs a fix", tone: .warning) }
                    RunovaToggle(isOn: rule.enabled, label: "\(rule.name) is on", enabled: board.canManage) {
                        intents.act(.enableRule(id: rule.id, on: $0))
                    }
                }
                RunovaText(rule.sentence, style: RunovaType.small)
                RunovaText(
                    rule.detail, style: RunovaType.small, color: rule.broken ? palette.warning : palette.mutedForeground)
                HStack(spacing: 0) {
                    RunovaButton(text: open ? "Hide the log" : "Log", kind: .ghost) {
                        intents.act(.showRuns(id: open ? nil : rule.id))
                    }
                    if board.canManage {
                        RunovaButton(text: "Change", kind: .ghost) { intents.act(.editRule(id: rule.id)) }
                        BoardIconButton(
                            icon: RunovaIcons.trash, label: "Delete \(rule.name)", ink: palette.severityCritical
                        ) { intents.act(.deleteRule(id: rule.id)) }
                    }
                }
                if open { log(rules.runs) }
            }
        }
    }

    @ViewBuilder private func log(_ runs: [RuleRunView]) -> some View {
        if runs.isEmpty { BoardQuiet("It has not run in the last 30 days.") }
        ForEach(runs.indices, id: \.self) { at in
            let run = runs[at]
            HStack(alignment: .top, spacing: 8) {
                RunovaText(
                    run.text, style: RunovaType.small, color: run.failed ? palette.severityCritical : palette.foreground)
                Spacer(minLength: 0)
                RunovaText(run.when, style: RunovaType.small, color: palette.mutedForeground)
            }
        }
    }
}

private struct BoardRuleEditor: View {
    let editor: RuleEditorView
    let intents: BoardIntents
    @State private var name: String
    @State private var picker: BoardPick?
    @Environment(\.palette) private var palette

    init(editor: RuleEditorView, intents: BoardIntents) {
        self.editor = editor
        self.intents = intents
        _name = State(initialValue: editor.name)
    }

    var body: some View {
        ZStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    RunovaTextField(value: $name, placeholder: "What it is for", label: "Name of the rule")
                        .onChange(of: name) { intents.act(.nameRule(name: $0)) }
                    RunovaText(editor.sentence, style: RunovaType.small)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(12)
                        .background(RoundedRectangle(cornerRadius: 12).fill(palette.primary.opacity(0.1)))
                    step("When")
                    part(editor.trigger, editor.triggers, removable: false)
                    conditions
                    actions
                    if let problem = editor.problem {
                        RunovaText(problem, style: RunovaType.small, color: palette.severityCritical)
                    }
                    RunovaButton(text: editor.saving ? "Saving…" : "Save the rule", enabled: !editor.saving) {
                        intents.act(.saveRule)
                    }
                }
                .padding(16)
            }
            if let picker { BoardPickSheet(pick: picker) { self.picker = nil } }
        }
    }

    @ViewBuilder private var conditions: some View {
        step("If")
        if editor.conditions.isEmpty { BoardQuiet("Every card. Add a condition to pick some.") }
        ForEach(editor.conditions, id: \.index) { part($0, editor.conditionKinds, removable: true) }
        RunovaButton(text: "Add a condition", kind: .soft, icon: RunovaIcons.add) {
            intents.act(.addRulePart(role: .condition))
        }
    }

    @ViewBuilder private var actions: some View {
        step("Then")
        ForEach(editor.actions, id: \.index) { part($0, editor.actionKinds, removable: editor.actions.count > 1) }
        RunovaButton(text: "Add an action", kind: .soft, icon: RunovaIcons.add) {
            intents.act(.addRulePart(role: .action))
        }
    }

    private func step(_ name: String) -> some View {
        RunovaText(name, style: RunovaType.title, color: palette.primary)
            .padding(.top, 6)
            .accessibilityAddTraits(.isHeader)
    }

    private func part(_ part: RulePartView, _ kinds: [ChoiceView], removable: Bool) -> some View {
        BoardRulePart(part: part, kinds: kinds, removable: removable, intents: intents) { picker = $0 }
    }
}

private struct BoardRulePart: View {
    let part: RulePartView
    let kinds: [ChoiceView]
    let removable: Bool
    let intents: BoardIntents
    let pick: (BoardPick) -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard(padding: 12) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 4) {
                    BoardPicker(label: "", shown: part.label, options: kinds, value: part.kind, open: pick) {
                        intents.act(.pickRuleKind(role: part.role, index: part.index, kind: $0))
                    }
                    if removable {
                        BoardIconButton(
                            icon: RunovaIcons.close, label: "Remove: \(part.label)", ink: palette.mutedForeground
                        ) { intents.act(.removeRulePart(role: part.role, index: part.index)) }
                    }
                }
                if let not = part.not {
                    BoardChoiceChips(
                        choices: [boardChoice("is", "Is so"), boardChoice("not", "Is not so")], picked: not ? "not" : "is"
                    ) { intents.act(.turnCondition(index: part.index, not: $0 == "not")) }
                }
                ForEach(part.fields, id: \.key) { field in
                    BoardRuleField(field: field, pick: pick) {
                        intents.act(.setRuleField(role: part.role, index: part.index, key: field.key, value: $0))
                    }
                    // Another kind is another field, even when it has the same key.
                    .id("\(part.kind) \(field.key)")
                }
                if let problem = part.problem {
                    RunovaText(problem, style: RunovaType.small, color: palette.severityCritical)
                }
            }
        }
    }
}

private struct BoardRuleField: View {
    let field: RuleFieldView
    let pick: (BoardPick) -> Void
    let onChange: (String) -> Void
    /// Typed here and sent along, so a letter is never lost to an answer that is behind.
    @State private var text: String
    @Environment(\.palette) private var palette

    init(field: RuleFieldView, pick: @escaping (BoardPick) -> Void, onChange: @escaping (String) -> Void) {
        self.field = field
        self.pick = pick
        self.onChange = onChange
        _text = State(initialValue: field.value)
    }

    var body: some View {
        if field.kind == .choice {
            let shown = field.options.first { $0.value == field.value }?.label ?? "Pick one"
            BoardPicker(
                label: field.label, shown: shown, options: field.options, value: field.value, open: pick,
                onPick: onChange)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                RunovaText(field.label, style: RunovaType.small, color: palette.mutedForeground)
                input
            }
            .onChange(of: text) { typed in
                if field.kind != .time { onChange(typed) }
            }
        }
    }

    @ViewBuilder private var input: some View {
        switch field.kind {
        case .longText:
            RunovaTextArea(value: $text, placeholder: field.label, minHeight: 60)
            BoardQuiet("{card}, {list}, {board}, {person} and {date} are filled in when it runs.")
        case .lines:
            RunovaTextArea(value: $text, placeholder: field.label, minHeight: 80)
        case .number:
            RunovaTextField(value: $text, placeholder: "0", label: field.label).keyboardType(.numbersAndPunctuation)
        case .time:
            BoardTimePicker(value: field.value, onPick: onChange)
        case .text, .choice:
            RunovaTextField(value: $text, placeholder: field.label, label: field.label)
        }
    }
}

/// Choices that are to be shown in a sheet over the whole page.
struct BoardPick {
    let title: String
    let options: [ChoiceView]
    let value: String
    let onPick: (String) -> Void
}

/// A value that opens its choices in a sheet.
struct BoardPicker: View {
    let label: String
    let shown: String
    let options: [ChoiceView]
    let value: String
    let open: (BoardPick) -> Void
    let onPick: (String) -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if !label.isEmpty { RunovaText(label, style: RunovaType.small, color: palette.mutedForeground) }
            Button {
                open(BoardPick(title: label.isEmpty ? "Pick one" : label, options: options, value: value, onPick: onPick))
            } label: {
                HStack(spacing: 8) {
                    RunovaText(shown, maxLines: 1)
                    Spacer(minLength: 0)
                    RunovaIcon(glyph: RunovaIcons.down, size: 11, color: palette.mutedForeground)
                }
                .padding(.horizontal, 16)
                .frame(minHeight: 44)
                .background(Capsule().fill(palette.foreground.opacity(0.06)))
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(label.isEmpty ? shown : label)
            .accessibilityValue(label.isEmpty ? "" : shown)
        }
    }
}

struct BoardPickSheet: View {
    let pick: BoardPick
    let onClose: () -> Void

    /// The heading over an option, when it is the first under it.
    private func heading(_ at: Int) -> String? {
        let group = pick.options[at].group
        let before = at > 0 ? pick.options[at - 1].group : ""
        return group != before && !group.isEmpty ? group : nil
    }

    var body: some View {
        BoardSheet(title: pick.title, onClose: onClose) {
            ForEach(pick.options.indices, id: \.self) { at in
                let option = pick.options[at]
                if let heading = heading(at) { BoardSmallTitle(heading) }
                BoardMenuRow(option.label, picked: option.value == pick.value) {
                    if let color = option.color {
                        Circle().fill(BoardPaint.of(color).solid).frame(width: 14, height: 14)
                    }
                } action: {
                    pick.onPick(option.value)
                    onClose()
                }
            }
        }
    }
}
