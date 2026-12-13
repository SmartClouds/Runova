import PhotosUI
import SwiftUI

/// Everything about the board itself. What a person may not do is not there.
struct BoardMenuSheet: View {
    let board: BoardView
    let screen: BoardsScreen
    let intents: BoardIntents
    let show: (BoardSheetKind?) -> Void
    @Environment(\.palette) private var palette

    /// Does it and closes the menu.
    private func act(_ intent: BoardIntent) {
        intents.act(intent)
        show(nil)
    }

    var body: some View {
        BoardSheet(title: board.name, onClose: { show(nil) }) {
            if !boardTrimmed(board.description).isEmpty {
                RunovaText(board.description, style: RunovaType.small, color: palette.mutedForeground)
                    .padding(.horizontal, 10)
            }
            ForEach(board.buttons, id: \.id) { button in
                BoardMenuRow(button.name, icon: RunovaIcons.bolt, detail: "A button of this board") {
                    act(.pressBoardButton(id: button.id))
                }
            }
            BoardToggleRow(
                title: "Watch this board", detail: "Be told when cards are made, moved or done.", on: board.watching
            ) { intents.act(.watchBoard(on: $0)) }
            settings
            pages
            copies
            closing
            if screen.busy { BoardQuiet("One moment…") }
        }
    }

    @ViewBuilder private var settings: some View {
        if board.canManage {
            BoardMenuRow("Name, look and who can see it", icon: RunovaIcons.edit) { show(.details) }
        }
        BoardMenuRow(
            "People", icon: RunovaIcons.team, detail: board.private ? "Only those added" : "Everyone in \(board.team)"
        ) { show(.people) }
        if board.canWrite {
            BoardMenuRow("Labels", icon: RunovaIcons.tag) { show(.labels) }
            BoardMenuRow("Fields", icon: RunovaIcons.sliders) { show(.fields) }
        }
    }

    @ViewBuilder private var pages: some View {
        BoardMenuRow("Automation", icon: RunovaIcons.bolt) { act(.showPanel(panel: .rules)) }
        BoardMenuRow("Activity", icon: RunovaIcons.history) { act(.showPanel(panel: .activity)) }
        BoardMenuRow("Archive", icon: RunovaIcons.stash) { act(.showPanel(panel: .archive)) }
        if board.canManage {
            BoardMenuRow("Share with a link", icon: RunovaIcons.share, detail: board.shared ? "On" : "Off") {
                act(.showPanel(panel: .share))
            }
        }
    }

    @ViewBuilder private var copies: some View {
        BoardMenuRow("Copy the board", icon: RunovaIcons.copy) { show(.copy) }
        BoardMenuRow(
            "Export as JSON", icon: RunovaIcons.download, detail: "Everything on it, to bring in elsewhere"
        ) { act(.exportBoard(csv: false)) }
        BoardMenuRow("Export as CSV", icon: RunovaIcons.table, detail: "A row for each card, for a spreadsheet") {
            act(.exportBoard(csv: true))
        }
    }

    @ViewBuilder private var closing: some View {
        if board.canManage {
            if board.closed {
                BoardMenuRow("Delete the board", icon: RunovaIcons.trash, danger: true) {
                    act(.deleteBoard(id: board.id))
                }
            } else {
                BoardMenuRow("Close the board", icon: RunovaIcons.ban, danger: true) { act(.closeBoard) }
            }
        }
    }
}

private let dueFilters: [(DueFilter, String, String)] = [
    (DueFilter.overdue, "overdue", "Overdue"), (DueFilter.day, "day", "By tomorrow"),
    (DueFilter.week, "week", "Within a week"), (DueFilter.month, "month", "Within a month"),
    (DueFilter.none, "none", "No date"),
]

struct BoardFilterSheet: View {
    let board: BoardView
    let intents: BoardIntents
    let onClose: () -> Void
    @State private var text = ""

    private func change(_ edit: (inout BoardFilter) -> Void) {
        var filter = board.filter
        edit(&filter)
        intents.act(.filter(filter: filter))
    }

    private func toggle(_ ids: inout [Int64], _ id: Int64) {
        if ids.contains(id) { ids.removeAll { $0 == id } } else { ids.append(id) }
    }

    private var due: String? {
        guard let picked = board.filter.due else { return nil }
        return dueFilters.first { $0.0 == picked }?.1
    }

    private var done: String? { board.filter.done.map { $0 ? "done" : "open" } }

    var body: some View {
        BoardSheet(title: "Filter", onClose: onClose) {
            RunovaTextField(value: $text, placeholder: "Words in the title", icon: RunovaIcons.search)
            labels
            people
            BoardSmallTitle("Due")
            BoardChoiceChips(choices: dueFilters.map { boardChoice($0.1, $0.2) }, picked: due) { value in
                let next = dueFilters.first { $0.1 == value }?.0
                change { $0.due = due == value ? nil : next }
            }
            BoardSmallTitle("Done")
            BoardChoiceChips(choices: [boardChoice("open", "Not done"), boardChoice("done", "Done")], picked: done) {
                value in
                change { $0.done = done == value ? nil : value == "done" }
            }
            HStack(spacing: 8) {
                RunovaButton(text: "Clear", kind: .soft, enabled: board.filterCount > 0) {
                    text = ""
                    intents.act(
                        .filter(filter: BoardFilter(text: "", labelIds: [], memberIds: [], due: nil, done: nil)))
                }
                RunovaButton(text: board.shownLabel ?? "Show all", action: onClose)
            }
            .padding(.top, 10)
        }
        .onAppear { text = board.filter.text }
        .onChange(of: text) { typed in
            if typed != board.filter.text { change { $0.text = typed } }
        }
    }

    @ViewBuilder private var labels: some View {
        BoardSmallTitle("Labels")
        if board.labels.isEmpty { BoardQuiet("This board has no labels yet.") }
        ForEach(board.labels, id: \.id) { label in
            BoardLabelRow(label: label, picked: board.filter.labelIds.contains(label.id)) {
                change { toggle(&$0.labelIds, label.id) }
            }
        }
    }

    @ViewBuilder private var people: some View {
        BoardSmallTitle("People")
        BoardMenuRow("Nobody", icon: RunovaIcons.account, picked: board.filter.memberIds.contains(0)) {
            change { toggle(&$0.memberIds, 0) }
        }
        ForEach(board.people, id: \.person.id) { each in
            BoardMenuRow(each.person.name, picked: board.filter.memberIds.contains(each.person.id)) {
                BoardPersonDot(person: each.person, size: 26)
            } action: {
                change { toggle(&$0.memberIds, each.person.id) }
            }
        }
    }
}

struct BoardLabelRow: View {
    let label: LabelView
    var picked: Bool?
    var onEdit: (() -> Void)?
    let action: () -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 10) {
            Button(action: action) {
                HStack(spacing: 10) {
                    BoardLabelPill(label: label)
                    Spacer(minLength: 0)
                    if picked == true { RunovaIcon(glyph: RunovaIcons.check, size: 14, color: palette.primary) }
                }
                .frame(minHeight: 40)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(picked == true ? .isSelected : [])
            if let onEdit {
                BoardIconButton(
                    icon: RunovaIcons.edit, label: "Change \(label.name)", ink: palette.mutedForeground, action: onEdit)
            }
        }
        .padding(.horizontal, 8)
    }
}

/// The board's name, background and who can see it.
struct BoardDetailsSheet: View {
    let board: BoardView
    let screen: BoardsScreen
    let intents: BoardIntents
    let onClose: () -> Void
    @State private var name: String
    @State private var about: String
    @State private var picking: PhotosPickerItem?

    init(board: BoardView, screen: BoardsScreen, intents: BoardIntents, onClose: @escaping () -> Void) {
        self.board = board
        self.screen = screen
        self.intents = intents
        self.onClose = onClose
        _name = State(initialValue: board.name)
        _about = State(initialValue: board.description)
    }

    private var changed: Bool { boardTrimmed(name) != board.name || boardTrimmed(about) != board.description }

    var body: some View {
        BoardSheet(title: "This board", onClose: onClose) {
            RunovaTextField(value: $name, placeholder: "Name", label: "Name of the board")
            RunovaTextArea(value: $about, placeholder: "What the board is for", minHeight: 64)
            if changed {
                RunovaButton(text: "Save", enabled: !boardTrimmed(name).isEmpty) {
                    intents.act(.editBoard(name: name, description: about))
                }
            }
            BoardPrivateRow(on: board.private) { intents.act(.setPrivate(on: $0)) }
            BoardToggleRow(
                title: "Template", detail: "For copying: nothing on it reminds anyone or runs by itself.",
                on: board.template
            ) { intents.act(.setTemplate(on: $0)) }
            BoardSmallTitle("Background")
            BoardBackgroundTiles(
                backgrounds: screen.backgrounds, picked: board.picture == nil ? board.background : ""
            ) { intents.act(.setBackground(name: $0)) }
            HStack(spacing: 8) {
                PhotosPicker(selection: $picking, matching: .images) {
                    BoardSoftLabel(text: screen.busy ? "Sending…" : "Use a picture", icon: RunovaIcons.image)
                }
                .disabled(screen.busy)
                if board.picture != nil {
                    RunovaButton(text: "Take it off", kind: .ghost) { intents.act(.removePicture) }
                }
            }
        }
        .onChange(of: picking) { item in
            guard let item else { return }
            Task {
                if let data = try? await item.loadTransferable(type: Data.self) { intents.setPicture(data) }
                picking = nil
            }
        }
    }
}

private let boardRoles: [(role: String, title: String, detail: String)] = [
    ("admin", "Manages the board", "Settings, people and rules too"),
    ("member", "Works on it", "Cards, lists and labels"),
    ("viewer", "Looks", "Reads everything and changes nothing"),
]

struct BoardPeopleSheet: View {
    let board: BoardView
    let intents: BoardIntents
    let onClose: () -> Void
    @State private var changing: BoardPersonView?
    @Environment(\.palette) private var palette

    private var about: String {
        board.private
            ? "Only those with a role here can open it, whatever they are in the team."
            : "Everyone in \(board.team) can open it. A role here gives someone more, or less."
    }

    var body: some View {
        ZStack {
            BoardSheet(title: "People", onClose: onClose) {
                RunovaText(about, style: RunovaType.small, color: palette.mutedForeground)
                ForEach(board.people, id: \.person.id) { each in
                    BoardMenuRow(
                        title: each.person.name, icon: nil, detail: each.role, danger: false, picked: nil,
                        leading: { BoardPersonDot(person: each.person, size: 32) },
                        trailing: {
                            if board.canManage {
                                RunovaIcon(glyph: RunovaIcons.forward, size: 11, color: palette.mutedForeground)
                            }
                        }
                    ) {
                        if board.canManage { changing = each }
                    }
                }
            }
            if let who = changing { role(of: who) }
        }
    }

    private func give(_ who: BoardPersonView, _ role: String?) {
        intents.act(.setMember(userId: who.person.id, role: role))
        changing = nil
    }

    private func role(of who: BoardPersonView) -> some View {
        BoardSheet(title: who.person.name, onClose: { changing = nil }) {
            ForEach(boardRoles, id: \.role) { each in
                BoardMenuRow(each.title, detail: each.detail, picked: who.boardRole == each.role) {
                    give(who, each.role)
                }
            }
            if who.boardRole != nil {
                BoardMenuRow(
                    "Take off the board", icon: RunovaIcons.minus,
                    detail: board.private ? "They can not open it any more" : "Back to what the team gives them",
                    danger: true
                ) { give(who, nil) }
            }
        }
    }
}

/// The labels of a board, and which of them a card has when there is one.
struct BoardLabelsSheet: View {
    let board: BoardView
    let screen: BoardsScreen
    let intents: BoardIntents
    let card: CardTileView?
    let onClose: () -> Void
    @State private var editing: LabelView?
    @State private var making = false

    private func has(_ label: LabelView) -> Bool? { card.map { $0.labels.contains { $0.id == label.id } } }

    var body: some View {
        ZStack {
            BoardSheet(title: "Labels", onClose: onClose) {
                ForEach(board.labels, id: \.id) { label in
                    BoardLabelRow(label: label, picked: has(label), onEdit: { editing = label }) {
                        if let card {
                            intents.act(.labelCard(id: card.id, labelId: label.id, on: has(label) != true))
                        } else {
                            editing = label
                        }
                    }
                }
                if board.labels.isEmpty {
                    BoardQuiet("Labels sort cards by color: what kind of work it is, or how pressing.")
                }
                RunovaButton(text: "New label", kind: .soft, icon: RunovaIcons.add) { making = true }
            }
            if editing != nil || making {
                BoardLabelEditor(label: editing, colors: screen.colors, intents: intents) {
                    editing = nil
                    making = false
                }
            }
        }
    }
}

private struct BoardLabelEditor: View {
    let label: LabelView?
    let colors: [ChoiceView]
    let intents: BoardIntents
    let onClose: () -> Void
    @State private var name: String
    @State private var color: String

    init(label: LabelView?, colors: [ChoiceView], intents: BoardIntents, onClose: @escaping () -> Void) {
        self.label = label
        self.colors = colors
        self.intents = intents
        self.onClose = onClose
        _name = State(initialValue: label?.ownName ?? "")
        _color = State(initialValue: label?.color ?? "green")
    }

    var body: some View {
        BoardSheet(title: label == nil ? "New label" : "Change the label", onClose: onClose) {
            RunovaTextField(value: $name, placeholder: "Design", label: "Name of the label")
            BoardColorDots(colors: colors, picked: color) { color = $0 ?? color }
            RunovaButton(text: "Save") {
                if let label {
                    intents.act(.editLabel(id: label.id, name: name, color: color))
                } else {
                    intents.act(.addLabel(name: name, color: color))
                }
                onClose()
            }
            if let label {
                BoardMenuRow("Delete the label", icon: RunovaIcons.trash, danger: true) {
                    intents.act(.deleteLabel(id: label.id))
                    onClose()
                }
            }
        }
    }
}

struct BoardFieldsSheet: View {
    let board: BoardView
    let screen: BoardsScreen
    let intents: BoardIntents
    let onClose: () -> Void
    @State private var editing: BoardFieldView?
    @State private var making = false
    @Environment(\.palette) private var palette

    var body: some View {
        ZStack {
            BoardSheet(title: "Fields", onClose: onClose) {
                RunovaText(
                    "A field is one more thing a card can say, such as a priority or a number of hours.",
                    style: RunovaType.small, color: palette.mutedForeground)
                ForEach(board.fields, id: \.id) { field in
                    BoardMenuRow(
                        field.name, icon: RunovaIcons.edit,
                        detail: field.onCard ? "\(field.kindLabel), shown on the card" : field.kindLabel
                    ) { editing = field }
                }
                RunovaButton(text: "New field", kind: .soft, icon: RunovaIcons.add) { making = true }
            }
            if editing != nil || making {
                BoardFieldEditor(field: editing, kinds: screen.fieldKinds, intents: intents) {
                    editing = nil
                    making = false
                }
            }
        }
    }
}

private struct BoardFieldEditor: View {
    let field: BoardFieldView?
    let kinds: [ChoiceView]
    let intents: BoardIntents
    let onClose: () -> Void
    @State private var name: String
    @State private var kind: String
    @State private var onCard: Bool
    @State private var options: [ChoiceView]

    init(field: BoardFieldView?, kinds: [ChoiceView], intents: BoardIntents, onClose: @escaping () -> Void) {
        self.field = field
        self.kinds = kinds
        self.intents = intents
        self.onClose = onClose
        _name = State(initialValue: field?.name ?? "")
        _kind = State(initialValue: field?.kind ?? "text")
        _onCard = State(initialValue: field?.onCard ?? true)
        _options = State(initialValue: field?.options ?? [boardChoice("", "")])
    }

    private var ready: Bool {
        if boardTrimmed(name).isEmpty { return false }
        return kind != "select" || options.contains { !boardTrimmed($0.label).isEmpty }
    }

    private func save() {
        if let field {
            let kept = kind == "select" ? options : []
            intents.act(.editField(id: field.id, name: name, options: kept, onCard: onCard))
        } else {
            intents.act(.addField(name: name, kind: kind, options: options.map(\.label), onCard: onCard))
        }
        onClose()
    }

    var body: some View {
        BoardSheet(title: field == nil ? "New field" : "Change the field", onClose: onClose) {
            RunovaTextField(value: $name, placeholder: "Priority", label: "Name of the field")
            if field == nil {
                BoardSmallTitle("What goes in it")
                BoardChoiceChips(choices: kinds, picked: kind) { kind = $0 }
            }
            if kind == "select" { choices }
            BoardToggleRow(
                title: "Show it on the card", detail: "So it can be read without opening the card.", on: onCard
            ) { onCard = $0 }
            RunovaButton(text: "Save", enabled: ready, action: save)
            if let field {
                BoardMenuRow("Delete the field", icon: RunovaIcons.trash, danger: true) {
                    intents.act(.deleteField(id: field.id))
                    onClose()
                }
            }
        }
    }

    /// The text of one choice. It may be gone by the time a field asks for it.
    private func label(_ at: Int) -> Binding<String> {
        Binding(
            get: { options.indices.contains(at) ? options[at].label : "" },
            set: { if options.indices.contains(at) { options[at].label = $0 } })
    }

    @ViewBuilder private var choices: some View {
        BoardSmallTitle("Choices")
        ForEach(options.indices, id: \.self) { at in
            HStack(spacing: 4) {
                RunovaTextField(value: label(at), placeholder: "Choice \(at + 1)")
                BoardIconButton(icon: RunovaIcons.close, label: "Remove choice \(at + 1)") { options.remove(at: at) }
            }
        }
        RunovaButton(text: "Add a choice", kind: .ghost, icon: RunovaIcons.add) { options.append(boardChoice("", "")) }
    }
}

struct BoardCopySheet: View {
    let board: BoardView
    let screen: BoardsScreen
    let intents: BoardIntents
    let onClose: () -> Void
    @State private var name: String
    @State private var team: Int64
    @State private var cards = true

    init(board: BoardView, screen: BoardsScreen, intents: BoardIntents, onClose: @escaping () -> Void) {
        self.board = board
        self.screen = screen
        self.intents = intents
        self.onClose = onClose
        _name = State(initialValue: "\(board.name) (copy)")
        _team = State(initialValue: (screen.teams.first { $0.name == board.team } ?? screen.teams.first)?.id ?? 0)
    }

    var body: some View {
        BoardSheet(title: "Copy the board", onClose: onClose) {
            RunovaTextField(value: $name, placeholder: "Name", label: "Name of the copy")
            BoardTeamChips(teams: screen.teams, picked: $team)
            BoardToggleRow(
                title: "With its cards",
                detail: "Lists, labels, fields and rules always come along. Comments stay here.", on: cards
            ) { cards = $0 }
            RunovaButton(
                text: "Make the copy", enabled: !boardTrimmed(name).isEmpty && !screen.teams.isEmpty,
                icon: RunovaIcons.copy
            ) {
                intents.act(.copyBoard(name: name, teamId: team, cards: cards))
                onClose()
            }
        }
    }
}

/// What can be done with a list.
struct BoardListSheet: View {
    let list: BoardListView
    let board: BoardView
    let screen: BoardsScreen
    let intents: BoardIntents
    let onClose: () -> Void

    private enum Part { case main, edit, moveCards, otherBoard }
    @State private var part = Part.main

    private func act(_ intent: BoardIntent) {
        intents.act(intent)
        onClose()
    }

    var body: some View {
        BoardSheet(title: list.name, onClose: onClose) {
            switch part {
            case .main:
                if board.canWrite { main } else { BoardQuiet("You can look at this board, and not change it.") }
            case .edit: BoardListEditor(list: list, colors: screen.colors, intents: intents, onClose: onClose)
            case .moveCards:
                BoardSmallTitle("All cards go to")
                ForEach(board.lists.filter { $0.id != list.id }, id: \.id) { to in
                    BoardMenuRow(to.name) { act(.moveAllCards(id: list.id, toList: to.id)) }
                }
            case .otherBoard:
                BoardOtherBoards(board: board, screen: screen) { act(.moveListToBoard(id: list.id, boardId: $0)) }
            }
        }
    }

    @ViewBuilder private var main: some View {
        BoardMenuRow("Name, color and limit", icon: RunovaIcons.edit) { part = .edit }
        places
        BoardMenuRow("Move to another board", icon: RunovaIcons.external) { part = .otherBoard }
        BoardMenuRow("Copy the list", icon: RunovaIcons.copy) { act(.copyList(id: list.id)) }
        if !list.cards.isEmpty {
            BoardSmallTitle("Sort its cards")
            BoardChoiceChips(choices: screen.listSorts, picked: nil) { act(.sortList(id: list.id, by: $0)) }
            BoardMenuRow("Move all cards", icon: RunovaIcons.right) { part = .moveCards }
            BoardMenuRow("Archive all cards", icon: RunovaIcons.stash, danger: true) {
                act(.archiveAllCards(id: list.id))
            }
        }
        BoardMenuRow("Archive the list", icon: RunovaIcons.stash, danger: true) {
            act(.archiveList(id: list.id, on: true))
        }
    }

    @ViewBuilder private var places: some View {
        if let at = board.lists.firstIndex(where: { $0.id == list.id }) {
            if at > 0 {
                BoardMenuRow("Move to the left", icon: RunovaIcons.left) {
                    act(.moveList(id: list.id, to: at > 1 ? .after(id: board.lists[at - 2].id) : .top))
                }
            }
            if at + 1 < board.lists.count {
                BoardMenuRow("Move to the right", icon: RunovaIcons.right) {
                    act(.moveList(id: list.id, to: .after(id: board.lists[at + 1].id)))
                }
            }
        }
    }
}

/// The other boards something can go to.
struct BoardOtherBoards: View {
    let board: BoardView?
    let screen: BoardsScreen
    let onPick: (Int64) -> Void

    private var boards: [BoardTileView] {
        var seen: Set<Int64> = []
        return screen.sections.flatMap(\.boards).filter { each in
            !each.onlyName && each.id != board?.id && seen.insert(each.id).inserted
        }
    }

    var body: some View {
        if boards.isEmpty { BoardQuiet("There is no other board yet.") }
        ForEach(boards, id: \.id) { other in
            BoardMenuRow(other.name, detail: other.team) {
                BoardBackground(name: other.background).frame(width: 30, height: 22)
                    .clipShape(RoundedRectangle(cornerRadius: 6))
            } action: {
                onPick(other.id)
            }
        }
    }
}

private struct BoardListEditor: View {
    let list: BoardListView
    let colors: [ChoiceView]
    let intents: BoardIntents
    let onClose: () -> Void
    @State private var name: String
    @State private var color: String?
    @State private var limit: String

    init(list: BoardListView, colors: [ChoiceView], intents: BoardIntents, onClose: @escaping () -> Void) {
        self.list = list
        self.colors = colors
        self.intents = intents
        self.onClose = onClose
        _name = State(initialValue: list.name)
        _color = State(initialValue: list.color)
        _limit = State(initialValue: list.wipLimit.map { "\($0)" } ?? "")
    }

    var body: some View {
        RunovaTextField(value: $name, placeholder: "Name", label: "Name of the list")
        BoardSmallTitle("Color")
        BoardColorDots(colors: colors, picked: color, none: "No color") { color = $0 }
        BoardSmallTitle("How many cards at most")
        RunovaTextField(value: $limit, placeholder: "No limit", label: "How many cards at most")
            .keyboardType(.numberPad)
            .onChange(of: limit) { typed in
                let kept = String(typed.filter(\.isNumber).prefix(3))
                if kept != typed { limit = kept }
            }
        RunovaButton(text: "Save", enabled: !boardTrimmed(name).isEmpty) {
            let most = UInt32(limit).flatMap { $0 > 0 ? $0 : nil }
            intents.act(.editList(id: list.id, name: name, color: color, wipLimit: most))
            onClose()
        }
        .padding(.top, 6)
    }
}

/// Reads the lists of another board, and shows them once they are here.
struct BoardListsOf: View {
    let boardId: Int64
    let screen: BoardsScreen
    let intents: BoardIntents
    let onPick: (Int64) -> Void

    var body: some View {
        Group {
            if let target = screen.moveTarget, target.boardId == boardId {
                ForEach(target.lists, id: \.value) { list in
                    BoardMenuRow(list.label) { if let id = Int64(list.value) { onPick(id) } }
                }
            } else {
                BoardQuiet("Looking…")
            }
        }
        .onAppear { intents.act(.loadTarget(boardId: boardId)) }
    }
}
