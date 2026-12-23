import SwiftUI

private let boardViews: [(BoardViewKind, String, String)] = [
    (.board, "Board", RunovaIcons.boards), (.table, "Table", RunovaIcons.table),
    (.calendar, "Calendar", RunovaIcons.calendar), (.timeline, "Timeline", RunovaIcons.timeline),
    (.dashboard, "Dashboard", RunovaIcons.chart),
]

/// What is open over a board and belongs to the screen alone.
enum BoardSheetKind { case menu, filter, details, people, labels, fields, copy }

struct BoardScreen: View {
    let screen: BoardsScreen
    let intents: BoardIntents
    @State private var sheet: BoardSheetKind?
    @State private var listOpen: Int64?
    @Environment(\.palette) private var palette

    var body: some View {
        if let board = screen.board {
            ZStack {
                BoardBackground(name: board.background, picture: board.picture).ignoresSafeArea()
                VStack(spacing: 0) {
                    BoardHeader(board: board, intents: intents) { sheet = $0 }
                    if board.closed || board.template { BoardRibbon(board: board, intents: intents) }
                    content(board).frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                BoardPanels(board: board, screen: screen, intents: intents)
                sheets(board)
                if let list = board.lists.first(where: { $0.id == listOpen }) {
                    BoardListSheet(list: list, board: board, screen: screen, intents: intents) { listOpen = nil }
                }
            }
        } else {
            VStack(spacing: 0) {
                RunovaTopBar(title: "Board", onBack: { intents.act(.leaveBoard) })
                if let problem = screen.boardProblem {
                    RunovaEmptyState(icon: RunovaIcons.boards, title: "This board can't be shown", detail: problem)
                    RunovaButton(text: "Try again", kind: .soft) { intents.act(.reload) }
                } else {
                    LoadingRows()
                }
                Spacer(minLength: 0)
            }
            .background(palette.background.ignoresSafeArea())
        }
    }

    @ViewBuilder private func content(_ board: BoardView) -> some View {
        switch board.kind {
        case .board: BoardColumns(board: board, intents: intents) { listOpen = $0 }
        case .table: BoardTableScreen(board: board, intents: intents)
        case .calendar: BoardCalendarScreen(board: board, intents: intents)
        case .timeline: BoardTimelineScreen(board: board, intents: intents)
        case .dashboard: BoardDashboardScreen(board: board)
        }
    }

    @ViewBuilder private func sheets(_ board: BoardView) -> some View {
        let close = { sheet = nil }
        switch sheet {
        case .menu: BoardMenuSheet(board: board, screen: screen, intents: intents) { sheet = $0 }
        case .filter: BoardFilterSheet(board: board, intents: intents, onClose: close)
        case .details: BoardDetailsSheet(board: board, screen: screen, intents: intents, onClose: close)
        case .people: BoardPeopleSheet(board: board, intents: intents, onClose: close)
        case .labels: BoardLabelsSheet(board: board, screen: screen, intents: intents, card: nil, onClose: close)
        case .fields: BoardFieldsSheet(board: board, screen: screen, intents: intents, onClose: close)
        case .copy: BoardCopySheet(board: board, screen: screen, intents: intents, onClose: close)
        case nil: EmptyView()
        }
    }
}

private let boardDark = Color(hex: 0x15181F)

private struct BoardHeader: View {
    let board: BoardView
    let intents: BoardIntents
    let show: (BoardSheetKind) -> Void

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                BoardIconButton(icon: RunovaIcons.back, label: "Back", ink: .white) { intents.act(.leaveBoard) }
                RunovaText(board.name, style: RunovaType.heading, color: .white, maxLines: 1)
                    .padding(.horizontal, 6)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
                if let button = board.buttons.first {
                    BoardPaintedButton(button: button) { intents.act(.pressBoardButton(id: button.id)) }
                        .frame(maxWidth: 110)
                }
                BoardIconButton(
                    icon: RunovaIcons.star, label: board.starred ? "Take the star off" : "Star this board",
                    ink: board.starred ? BoardPaint.of("yellow").solid : .white.opacity(0.6)
                ) { intents.act(.starBoard(id: board.id, on: !board.starred)) }
                BoardIconButton(icon: RunovaIcons.more, label: "Board menu", ink: .white) { show(.menu) }
            }
            .padding(.horizontal, 6)
            .frame(height: 54)
            HStack(spacing: 8) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 4) {
                        ForEach(boardViews, id: \.1) { kind, title, icon in view(kind, title, icon) }
                    }
                }
                filter
            }
            .padding(.horizontal, 12)
        }
        .padding(.bottom, 8)
        .background(Color.black.opacity(0.22).ignoresSafeArea(edges: .top))
    }

    private func view(_ kind: BoardViewKind, _ title: String, _ icon: String) -> some View {
        let on = board.kind == kind
        let ink: Color = on ? boardDark : .white.opacity(0.85)
        return Button {
            intents.act(.showView(kind: kind))
        } label: {
            HStack(spacing: 7) {
                RunovaIcon(glyph: icon, size: 14, color: ink)
                if on { RunovaText(title, style: RunovaType.labelStrong, color: ink, maxLines: 1) }
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 36)
            .background(Capsule().fill(on ? .white : .clear))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private var filter: some View {
        let on = board.filterCount > 0
        let ink: Color = on ? boardDark : .white
        return Button {
            show(.filter)
        } label: {
            HStack(spacing: 7) {
                RunovaIcon(glyph: RunovaIcons.filter, size: 12, color: ink)
                RunovaText(on ? "Filter \(board.filterCount)" : "Filter", style: RunovaType.label, color: ink)
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 36)
            .background(Capsule().fill(Color.white.opacity(on ? 1 : 0.14)))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}

/// A button a rule made, in the color it was given.
struct BoardPaintedButton: View {
    let button: BoardButtonView
    let action: () -> Void

    var body: some View {
        let paint = BoardPaint.of(button.color)
        Button(action: action) {
            RunovaText(button.name, style: RunovaType.caption, color: paint.ink, maxLines: 1)
                .padding(.horizontal, 13)
                .padding(.vertical, 9)
                .background(Capsule().fill(paint.solid))
        }
        .buttonStyle(.plain)
    }
}

/// That a board is closed or a template, which explains what can not be done on it.
private struct BoardRibbon: View {
    let board: BoardView
    let intents: BoardIntents

    var body: some View {
        HStack {
            RunovaText(
                board.closed
                    ? "This board is closed. Nobody can change it."
                    : "This board is a template. Nothing on it reminds anyone.", style: RunovaType.small, color: .white)
            Spacer(minLength: 8)
            if board.closed, board.canManage {
                Button {
                    intents.act(.reopenBoard(id: board.id))
                } label: {
                    RunovaText("Open it again", style: RunovaType.labelStrong, color: .white).padding(8)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 4)
        .background(Color.black.opacity(0.35))
    }
}

// MARK: - Lists

/// What a dragged card carries. Only a card of this app fits, not any text dragged in from another.
private let cardPrefix = "runova-card:"

private func cardId(_ dropped: [String]) -> Int64? {
    guard let text = dropped.first, text.hasPrefix(cardPrefix) else { return nil }
    return Int64(text.dropFirst(cardPrefix.count))
}

private struct BoardColumns: View {
    let board: BoardView
    let intents: BoardIntents
    let onList: (Int64) -> Void

    var body: some View {
        GeometryReader { geometry in
            let width = min(geometry.size.width - 56, 320)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 10) {
                    ForEach(board.lists, id: \.id) { list in
                        BoardColumn(list: list, board: board, intents: intents, onList: onList)
                            .frame(width: width)
                            .frame(maxHeight: geometry.size.height - 20, alignment: .top)
                    }
                    if board.canWrite { BoardAddList(intents: intents).frame(width: width) }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .frame(minHeight: geometry.size.height, alignment: .top)
            }
        }
    }
}

private struct BoardColumn: View {
    let list: BoardListView
    let board: BoardView
    let intents: BoardIntents
    let onList: (Int64) -> Void
    @State private var adding = false
    /// A card is held over the end of the list.
    @State private var aimed = false
    @State private var cardsHeight: CGFloat = 0
    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 16)
        VStack(spacing: 0) {
            if let color = list.color { BoardPaint.of(color).solid.frame(height: 4) }
            header
            ScrollView {
                VStack(spacing: 8) {
                    if list.cards.isEmpty, !adding {
                        RunovaText(
                            board.filterCount > 0 ? "Nothing here with this filter." : "No cards yet.",
                            style: RunovaType.small, color: .white.opacity(0.55)
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 8)
                    }
                    ForEach(list.cards, id: \.id) { card in
                        BoardColumnCard(card: card, list: list, board: board, intents: intents)
                    }
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 2)
                .background(
                    GeometryReader { geometry in
                        Color.clear
                            .onAppear { cardsHeight = geometry.size.height }
                            .onChange(of: geometry.size.height) { cardsHeight = $0 }
                    })
            }
            .frame(maxHeight: cardsHeight)
            footer
        }
        .background(shape.fill(Color(hex: 0x101319).opacity(0.66)))
        .overlay(shape.strokeBorder(Color.white.opacity(aimed ? 0.5 : 0.07), lineWidth: aimed ? 2 : 1))
        .clipShape(shape)
        .opacity(list.saving ? 0.6 : 1)
        .dropDestination(for: String.self) { dropped, _ in
            guard board.canWrite, let id = cardId(dropped) else { return false }
            if let move = boardDrop(id, in: list, before: nil) { intents.act(move) }
            return true
        } isTargeted: {
            aimed = $0
        }
    }

    private var header: some View {
        HStack(spacing: 4) {
            RunovaText(list.name, style: RunovaType.labelStrong, color: .white, maxLines: 1)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            RunovaText(list.count, style: RunovaType.caption, color: .white)
                .padding(.horizontal, 8)
                .padding(.vertical, 2)
                .background(
                    Capsule().fill(list.overLimit ? palette.severityCritical.opacity(0.28) : .white.opacity(0.12)))
                .accessibilityLabel(list.overLimit ? "\(list.count) cards, over the limit" : "\(list.count) cards")
            BoardIconButton(
                icon: RunovaIcons.more, label: "Actions for the list \(list.name)", ink: .white.opacity(0.7)
            ) { onList(list.id) }
        }
        .padding(.leading, 14)
        .padding(.trailing, 4)
        .padding(.top, 2)
    }

    @ViewBuilder private var footer: some View {
        if !board.canWrite {
            Spacer().frame(height: 8)
        } else if adding {
            BoardAddCard(list: list, intents: intents) { adding = false }
        } else {
            Button {
                adding = true
            } label: {
                HStack(spacing: 9) {
                    RunovaIcon(glyph: RunovaIcons.add, size: 13, color: .white.opacity(0.75))
                    RunovaText("Add a card", style: RunovaType.label, color: .white.opacity(0.85))
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 10)
                .frame(minHeight: 42)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .padding(6)
        }
    }
}

/// A card in its list: a tap opens it, a hold picks it up, and another held over it lands before it.
private struct BoardColumnCard: View {
    let card: CardTileView
    let list: BoardListView
    let board: BoardView
    let intents: BoardIntents
    @State private var aimed = false

    var body: some View {
        VStack(spacing: 8) {
            if aimed {
                RoundedRectangle(cornerRadius: 11)
                    .fill(Color.white.opacity(0.1))
                    .overlay(RoundedRectangle(cornerRadius: 11).strokeBorder(Color.white.opacity(0.25), lineWidth: 1))
                    .frame(height: 44)
            }
            if board.canWrite, !card.saving {
                tile.draggable(cardPrefix + "\(card.id)") { BoardCardTile(card: card).frame(width: 280) }
            } else {
                tile
            }
        }
        .dropDestination(for: String.self) { dropped, _ in
            guard board.canWrite, let id = cardId(dropped) else { return false }
            if let move = boardDrop(id, in: list, before: card.id) { intents.act(move) }
            return true
        } isTargeted: {
            aimed = $0
        }
    }

    private var tile: some View {
        Button {
            intents.act(.openCard(id: card.id))
        } label: {
            BoardCardTile(card: card)
        }
        .buttonStyle(.plain)
        .disabled(card.saving)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(card.spoken)
        .accessibilityAddTraits(.isButton)
        .modifier(BoardCardMoves(moves: boardCardMoves(card, in: list, of: board), intents: intents))
    }
}

/// Moving a card or a board without dragging it, for VoiceOver.
struct BoardCardMoves: ViewModifier {
    let moves: [BoardCardMove]
    let intents: BoardIntents

    func body(content: Content) -> some View {
        content.accessibilityActions {
            ForEach(moves, id: \.name) { move in
                Button(move.name) { intents.act(move.intent) }
            }
        }
    }
}

struct BoardCardMove: Equatable {
    let name: String
    let intent: BoardIntent
}

/// What can be done with a card where it lies, in the order it is offered.
func boardCardMoves(_ card: CardTileView, in list: BoardListView, of board: BoardView) -> [BoardCardMove] {
    guard board.canWrite, !card.saving, let index = list.cards.firstIndex(where: { $0.id == card.id }) else { return [] }
    var moves: [BoardCardMove] = []
    if index > 0 {
        let to: PutAt = index > 1 ? .after(id: list.cards[index - 2].id) : .top
        moves.append(BoardCardMove(name: "Move up", intent: .moveCard(id: card.id, listId: list.id, to: to)))
    }
    if index + 1 < list.cards.count {
        let to = PutAt.after(id: list.cards[index + 1].id)
        moves.append(BoardCardMove(name: "Move down", intent: .moveCard(id: card.id, listId: list.id, to: to)))
    }
    if let at = board.lists.firstIndex(where: { $0.id == list.id }) {
        for beside in [at - 1, at + 1] where board.lists.indices.contains(beside) {
            let to = board.lists[beside]
            moves.append(
                BoardCardMove(name: "Move to \(to.name)", intent: .moveCard(id: card.id, listId: to.id, to: .top)))
        }
    }
    moves.append(
        BoardCardMove(
            name: card.done ? "Open it again" : "Mark as done", intent: .completeCard(id: card.id, done: !card.done)))
    return moves
}

/// Where a held card lands in a list: before the card it is over, or at the end. None when it is let go
/// over itself, which moves nothing.
func boardDrop(_ held: Int64, in list: BoardListView, before over: Int64?) -> BoardIntent? {
    if held == over { return nil }
    let end = over.flatMap { id in list.cards.firstIndex { $0.id == id } } ?? list.cards.count
    let last = list.cards[..<end].last { $0.id != held }
    return .moveCard(id: held, listId: list.id, to: last.map { PutAt.after(id: $0.id) } ?? PutAt.top)
}

private struct BoardAddCard: View {
    let list: BoardListView
    let intents: BoardIntents
    let onClose: () -> Void
    @State private var title = ""

    private func add() {
        if !boardTrimmed(title).isEmpty { intents.act(.addCard(listId: list.id, title: title, top: false)) }
        title = ""
    }

    var body: some View {
        // Stays open, since cards are often written several at a time.
        VStack(alignment: .leading, spacing: 8) {
            RunovaTextField(value: $title, placeholder: "What has to be done", label: "New card in \(list.name)")
                .onSubmit(add)
            HStack(spacing: 8) {
                RunovaButton(text: "Add card", enabled: !boardTrimmed(title).isEmpty, action: add)
                RunovaButton(text: "Close", kind: .soft, action: onClose)
            }
        }
        .padding(8)
    }
}

private struct BoardAddList: View {
    let intents: BoardIntents
    @State private var open = false
    @State private var name = ""

    private func add() {
        if !boardTrimmed(name).isEmpty { intents.act(.addList(name: name)) }
        name = ""
        open = false
    }

    var body: some View {
        Group {
            if open {
                VStack(alignment: .leading, spacing: 8) {
                    RunovaTextField(value: $name, placeholder: "In review", label: "Name of the list").onSubmit(add)
                    HStack(spacing: 8) {
                        RunovaButton(text: "Add list", enabled: !boardTrimmed(name).isEmpty, action: add)
                        RunovaButton(text: "Close", kind: .soft) { open = false }
                    }
                }
                .padding(10)
                .background(Color(hex: 0x101319).opacity(0.6))
            } else {
                Button {
                    open = true
                } label: {
                    HStack(spacing: 10) {
                        RunovaIcon(glyph: RunovaIcons.add, size: 14, color: .white)
                        RunovaText("Add a list", style: RunovaType.labelStrong, color: .white)
                        Spacer(minLength: 0)
                    }
                    .padding(16)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .background(Color.white.opacity(0.1))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }
}

/// A card as it lies on a board: its cover, labels, title and what is on it.
struct BoardCardTile: View {
    let card: CardTileView
    @Environment(\.palette) private var palette

    private var marks: Bool {
        card.due != nil || card.described || card.comments > 0 || card.files > 0 || card.checklist != nil
            || card.votes > 0 || card.template
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 11)
        VStack(alignment: .leading, spacing: 0) {
            cover
            VStack(alignment: .leading, spacing: 6) {
                if !card.labels.isEmpty {
                    BoardFlow(spacing: 4, lineSpacing: 4) {
                        ForEach(card.labels, id: \.id) { BoardLabelPill(label: $0) }
                    }
                }
                HStack(alignment: .top, spacing: 6) {
                    if card.done {
                        RunovaIcon(glyph: RunovaIcons.success, size: 14, color: palette.success).padding(.top, 2)
                    }
                    RunovaText(
                        card.title, style: RunovaTextStyle(size: 14, lineHeight: 20, weight: 500),
                        color: card.done ? palette.mutedForeground : palette.foreground
                    )
                    .strikethrough(card.done)
                    .fixedSize(horizontal: false, vertical: true)
                }
                ForEach(card.fields, id: \.self) { field in
                    RunovaText(field, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                }
                if marks || !card.people.isEmpty { foot }
            }
            .padding(.horizontal, 11)
            .padding(.vertical, 10)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.card)
        .clipShape(shape)
        .overlay(shape.strokeBorder(palette.foreground.opacity(0.08), lineWidth: 1))
        .opacity(card.saving ? 0.55 : 1)
        .contentShape(shape)
    }

    @ViewBuilder private var cover: some View {
        if let picture = card.picture {
            BoardPictureView(key: picture) { color }
                .frame(maxWidth: .infinity)
                .frame(height: 120)
                .clipped()
        } else {
            color
        }
    }

    @ViewBuilder private var color: some View {
        if let color = card.coverColor { BoardPaint.of(color).solid.frame(height: 28) }
    }

    private var foot: some View {
        HStack(alignment: .bottom, spacing: 8) {
            BoardFlow(spacing: 10, lineSpacing: 5) {
                if card.template { mark(RunovaIcons.copy, "Template") }
                if let due = card.due { BoardDuePill(due: due) }
                if card.described { mark(RunovaIcons.timeline, nil) }
                if card.comments > 0 { mark(RunovaIcons.comment, "\(card.comments)") }
                if card.files > 0 { mark(RunovaIcons.attach, "\(card.files)") }
                if let checklist = card.checklist {
                    mark(RunovaIcons.checklist, checklist, card.checklistDone ? palette.success : nil)
                }
                if card.votes > 0 { mark(RunovaIcons.like, "\(card.votes)") }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !card.people.isEmpty { BoardPeople(people: card.people) }
        }
    }

    private func mark(_ icon: String, _ text: String?, _ ink: Color? = nil) -> some View {
        HStack(spacing: 4) {
            RunovaIcon(glyph: icon, size: 11, color: ink ?? palette.mutedForeground)
            if let text { RunovaText(text, style: RunovaType.caption, color: ink ?? palette.mutedForeground) }
        }
        .padding(.vertical, 2)
    }
}
