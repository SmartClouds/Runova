import SwiftUI
import UniformTypeIdentifiers

/// Whether a board or a card takes the whole screen over the tabs. The cards a notice, My work or a
/// search leads to are opened over whatever was on show.
func boardsTakeTheScreen(_ view: AppView) -> Bool {
    let screen = view.boards
    return screen.board != nil || screen.boardLoading || screen.boardProblem != nil || screen.card != nil
}

struct BoardsOverlay: View {
    let view: AppView
    let intents: BoardIntents
    @State private var draft = BoardCardDraft()
    @Environment(\.palette) private var palette

    /// The editor of a new card says what went wrong itself, where nothing is covered by it.
    private var writing: Bool {
        guard view.boards.card == nil, let board = view.boards.board else { return false }
        return draft.wideOn(board) != nil
    }

    private var boardOpen: Bool {
        view.boards.board != nil || view.boards.boardLoading || view.boards.boardProblem != nil
    }

    var body: some View {
        ZStack(alignment: .bottom) {
            palette.background.ignoresSafeArea()
            if boardOpen { BoardScreen(screen: view.boards, draft: $draft, error: view.error, intents: intents) }
            if let card = view.boards.card { BoardCardScreen(card: card, screen: view.boards, intents: intents) }
            if let error = view.error, !writing { BoardProblemBar(text: error).padding(16) }
        }
        // Only when a board goes: as one comes, a card it did not take may just have been put back.
        .onChange(of: view.boards.board?.id) { [before = view.boards.board?.id] _ in
            if before != nil { draft = BoardCardDraft() }
        }
        .environment(\.boardPicture, intents.picture)
        .environment(\.boardPicturesReady, view.boards.pictures)
    }
}

/// The boards of every team, what is yours on them, and a search through all cards.
struct BoardsTab: View {
    let view: AppView
    let intents: BoardIntents
    var withTitle = true
    @State private var creating = false
    @State private var more = false

    private var screen: BoardsScreen { view.boards }

    private var actions: some View {
        HStack(spacing: 0) {
            BoardIconButton(icon: RunovaIcons.more, label: "More about boards") { more = true }
            if !screen.teams.isEmpty {
                BoardIconButton(icon: RunovaIcons.add, label: "New board") { creating = true }
            }
        }
    }

    var body: some View {
        ZStack {
            if withTitle {
                RunovaScreen(title: "Boards", trailing: { actions }) {
                    BoardsHomeBody(view: view, intents: intents, onCreate: { creating = true }) { EmptyView() }
                }
            } else {
                BoardsHomeBody(view: view, intents: intents, onCreate: { creating = true }) { actions }
            }
            if creating { NewBoardSheet(screen: screen, intents: intents) { creating = false } }
            if more { MoreBoardsSheet(screen: screen, intents: intents) { more = false } }
            if let notes = screen.importNotes {
                BoardSheet(title: "Your board is here", onClose: { intents.act(.dismissImportNotes) }) {
                    ForEach(notes.indices, id: \.self) { at in RunovaText(notes[at]) }
                    RunovaButton(text: "Good") { intents.act(.dismissImportNotes) }
                }
            }
        }
        .environment(\.boardPicture, intents.picture)
        .environment(\.boardPicturesReady, screen.pictures)
    }
}

private let boardPlaces: [(BoardsPlace, String, String)] = [
    (.home, "Boards", RunovaIcons.boards), (.work, "My work", RunovaIcons.success),
    (.search, "Search", RunovaIcons.search),
]

private struct BoardsHomeBody<Actions: View>: View {
    let view: AppView
    let intents: BoardIntents
    let onCreate: () -> Void
    @ViewBuilder let actions: () -> Actions

    private var screen: BoardsScreen { view.boards }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 0) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(boardPlaces, id: \.1) { place, title, icon in
                            RunovaChip(text: title, icon: icon, tone: screen.place == place ? .primary : .soft) {
                                intents.act(.open(place: place))
                            }
                            .accessibilityAddTraits(screen.place == place ? .isSelected : [])
                        }
                    }
                    .padding(.leading, 16)
                }
                actions()
            }
            .padding(.trailing, 8)
            .padding(.top, 12)
            .padding(.bottom, 4)
            ZStack(alignment: .bottom) {
                Group {
                    switch screen.place {
                    case .home: BoardsHome(screen: screen, intents: intents, onCreate: onCreate)
                    case .work: BoardsWork(screen: screen, intents: intents)
                    case .search: BoardsSearch(screen: screen, intents: intents)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                if let error = view.error { BoardProblemBar(text: error).padding(16) }
            }
        }
    }
}

private struct BoardsHome: View {
    let screen: BoardsScreen
    let intents: BoardIntents
    let onCreate: () -> Void

    var body: some View {
        if screen.loading {
            LoadingRows()
        } else if let problem = screen.problem {
            VStack(spacing: 0) {
                RunovaEmptyState(icon: RunovaIcons.warning, title: "The boards could not be read", detail: problem)
                RunovaButton(text: "Try again", icon: RunovaIcons.refresh) { intents.act(.reload) }
            }
        } else if screen.sections.isEmpty {
            empty
        } else {
            BoardSections(screen: screen, intents: intents)
        }
    }

    @ViewBuilder private var empty: some View {
        if screen.hasTeams {
            VStack(spacing: 0) {
                RunovaEmptyState(
                    icon: RunovaIcons.boards, title: "Plan work with your team",
                    detail:
                        "A board holds lists of cards with dates, checklists, files and comments, live for everyone on the team."
                )
                if !screen.teams.isEmpty {
                    RunovaButton(text: "Make the first board", icon: RunovaIcons.add, action: onCreate)
                }
            }
        } else {
            RunovaEmptyState(
                icon: RunovaIcons.team, title: "Boards belong to a team",
                detail:
                    "Make a team on runovahq.com or in the desktop app, even one with only you in it, and its boards show up here."
            )
        }
    }
}

struct BoardTile: View {
    let board: BoardTileView
    let intents: BoardIntents
    /// What VoiceOver offers besides opening it.
    var moves: [BoardCardMove] = []

    var body: some View {
        let light = Color.white.opacity(0.82)
        ZStack(alignment: .bottomTrailing) {
            Button {
                intents.act(board.onlyName ? .claimBoard(id: board.id) : .openBoard(id: board.id))
            } label: {
                VStack(alignment: .leading, spacing: 0) {
                    RunovaText(board.name, style: RunovaType.title, color: .white, maxLines: 2)
                    Spacer(minLength: 0)
                    HStack(spacing: 5) {
                        if board.private {
                            RunovaIcon(glyph: RunovaIcons.lock, size: 10, color: light, label: "Private")
                        }
                        RunovaText(
                            board.onlyName ? "Take over" : board.detail, style: RunovaType.small, color: light, maxLines: 1)
                    }
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .frame(height: 104)
                .background(BoardBackground(name: board.background, picture: board.picture))
                .clipShape(RoundedRectangle(cornerRadius: 14))
            }
            .buttonStyle(.plain)
            .modifier(BoardCardMoves(moves: moves, intents: intents))
            if !board.onlyName {
                BoardIconButton(
                    icon: RunovaIcons.star, label: board.starred ? "Take the star off \(board.name)" : "Star \(board.name)",
                    ink: board.starred ? BoardPaint.of("yellow").solid : .white.opacity(0.45)
                ) { intents.act(.starBoard(id: board.id, on: !board.starred)) }
            }
        }
    }
}

/// One card or checklist item in a list of them, from any board.
struct BoardCardRow: View {
    let row: CardRowView
    let intents: BoardIntents
    var canFinish = true
    let onOpen: () -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 0) {
            if canFinish {
                BoardDoneCircle(done: row.done, label: "Done: \(row.title)") { done in
                    if let item = row.itemId {
                        intents.act(.tickItem(id: item, on: done))
                    } else {
                        intents.act(.completeCard(id: row.cardId, done: done))
                    }
                }
            } else {
                Spacer().frame(width: 12)
            }
            Button(action: onOpen) {
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 0) {
                        RunovaText(
                            row.title, style: RunovaType.label,
                            color: row.done ? palette.mutedForeground : palette.foreground, maxLines: 2
                        )
                        .strikethrough(row.done)
                        HStack(spacing: 6) {
                            BoardBackground(name: row.background).frame(width: 8, height: 8).clipShape(Circle())
                            RunovaText(row.detail, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                        }
                    }
                    Spacer(minLength: 0)
                    if let due = row.due { BoardDuePill(due: due) }
                }
                .padding(.vertical, 8)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .padding(.trailing, 10)
    }
}

private struct BoardsWork: View {
    let screen: BoardsScreen
    let intents: BoardIntents
    @Environment(\.palette) private var palette

    var body: some View {
        if let groups = screen.work {
            if groups.isEmpty {
                RunovaEmptyState(
                    icon: RunovaIcons.success, title: "Nothing is waiting for you",
                    detail: "Cards you are on and checklist items with your name show up here, from every board.")
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        ForEach(groups, id: \.label) { group($0) }
                    }
                    .padding(16)
                }
                .refreshable { intents.act(.reload) }
            }
        } else {
            LoadingRows()
        }
    }

    private func group(_ group: WorkGroupView) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                RunovaText(
                    group.label, style: RunovaType.labelStrong,
                    color: group.late ? palette.severityCritical : palette.foreground
                )
                .accessibilityAddTraits(.isHeader)
                RunovaText("\(group.rows.count)", style: RunovaType.label, color: palette.mutedForeground)
            }
            RunovaCard(padding: 4) {
                VStack(spacing: 0) {
                    ForEach(group.rows.indices, id: \.self) { at in
                        let row = group.rows[at]
                        BoardCardRow(row: row, intents: intents) { intents.act(.openCard(id: row.cardId)) }
                    }
                }
            }
        }
    }
}

private struct BoardsSearch: View {
    let screen: BoardsScreen
    let intents: BoardIntents
    /// The field has its own text, so typing never waits for the core. A hint puts words in it.
    @State private var text = ""
    @Environment(\.palette) private var palette

    var body: some View {
        let search = screen.search
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                RunovaTextField(
                    value: $text, placeholder: "Words, or label:design", icon: RunovaIcons.search, label: "Search cards")
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(search.hints, id: \.insert) { hint in
                            RunovaChip(text: hint.label, tone: hint.on ? .primary : .soft) {
                                intents.act(.searchHint(insert: hint.insert))
                            }
                            .accessibilityAddTraits(hint.on ? .isSelected : [])
                        }
                    }
                }
                results(search)
            }
            .padding(16)
        }
        .onAppear { text = search.query }
        .onChange(of: text) { typed in
            if boardTrimmed(typed) != boardTrimmed(screen.search.query) { intents.act(.search(query: typed)) }
        }
        .onChange(of: search.query) { query in
            if boardTrimmed(query) != boardTrimmed(text) { text = query }
        }
    }

    @ViewBuilder private func results(_ search: CardSearchView) -> some View {
        if let total = search.totalLabel {
            RunovaText(total, style: RunovaType.small, color: palette.mutedForeground)
            if !search.rows.isEmpty {
                RunovaCard(padding: 4) {
                    VStack(spacing: 0) {
                        ForEach(search.rows, id: \.cardId) { row in
                            BoardCardRow(row: row, intents: intents, canFinish: false) {
                                intents.act(.openCard(id: row.cardId))
                            }
                        }
                    }
                }
            }
            if search.more {
                RunovaButton(text: "Show more", kind: .soft, enabled: !search.busy) { intents.act(.searchMore) }
            }
        } else {
            BoardQuiet(
                search.busy
                    ? "Searching…"
                    : "Finds cards on every board you can open, in their titles, descriptions, checklists and comments.")
        }
    }
}

// MARK: - Sheets

struct BoardTeamChips: View {
    let teams: [BoardTeamView]
    @Binding var picked: Int64

    var body: some View {
        if teams.count > 1 {
            BoardSmallTitle("Team")
            BoardChoiceChips(choices: teams.map { boardChoice("\($0.id)", $0.name) }, picked: "\(picked)") {
                picked = Int64($0) ?? picked
            }
        }
    }
}

struct BoardPrivateRow: View {
    let on: Bool
    let onChange: (Bool) -> Void

    var body: some View {
        BoardToggleRow(
            title: "Private", detail: on ? "Only people you add can open it." : "Everyone in the team can open it.",
            on: on, onChange: onChange)
    }
}

private struct NewBoardSheet: View {
    let screen: BoardsScreen
    let intents: BoardIntents
    let onClose: () -> Void
    @State private var name = ""
    @State private var team: Int64 = 0
    @State private var isPrivate = false
    @State private var background = "runova"
    @State private var template: String?
    @Environment(\.palette) private var palette

    var body: some View {
        BoardSheet(title: "New board", onClose: onClose) {
            RunovaTextField(value: $name, placeholder: "Website launch", label: "Name of the board")
            BoardTeamChips(teams: screen.teams, picked: $team)
            BoardPrivateRow(on: isPrivate) { isPrivate = $0 }
            BoardSmallTitle("Background")
            BoardBackgroundTiles(backgrounds: screen.backgrounds, picked: background) { background = $0 }
            BoardSmallTitle("Start from")
            BoardMenuRow("Blank board", detail: "To do, Doing and Done, ready to change.", picked: template == nil) {
                template = nil
            }
            ForEach(screen.templates, id: \.key) { each in
                BoardMenuRow(each.name, detail: each.about, picked: template == each.key) {
                    BoardBackground(name: each.background).frame(width: 34, height: 24)
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                } action: {
                    template = each.key
                    background = each.background
                    if boardTrimmed(name).isEmpty { name = each.name }
                }
            }
            RunovaButton(text: "Create board", enabled: !boardTrimmed(name).isEmpty, icon: RunovaIcons.add) {
                intents.act(
                    .createBoard(
                        teamId: team, name: name, private: isPrivate, background: background, template: template))
                onClose()
            }
            .padding(.top, 6)
            RunovaText("Free on every plan.", style: RunovaType.small, color: palette.mutedForeground)
        }
        .onAppear {
            team = screen.teams.first?.id ?? 0
            intents.act(.loadTemplates)
        }
    }
}

/// Closed boards, bringing one in from a file, and emails.
private struct MoreBoardsSheet: View {
    let screen: BoardsScreen
    let intents: BoardIntents
    let onClose: () -> Void
    @State private var team: Int64 = 0
    @State private var isPrivate = false
    @State private var picking = false
    @Environment(\.palette) private var palette

    var body: some View {
        BoardSheet(title: "Boards", onClose: onClose) {
            if !screen.teams.isEmpty {
                BoardSmallTitle("Bring one in")
                RunovaText(
                    "Export a board in Trello or Runova as JSON, and pick that file here.", style: RunovaType.small,
                    color: palette.mutedForeground)
                BoardTeamChips(teams: screen.teams, picked: $team)
                BoardPrivateRow(on: isPrivate) { isPrivate = $0 }
                RunovaButton(
                    text: screen.busy ? "Reading the board…" : "Pick a file", kind: .soft, enabled: !screen.busy,
                    icon: RunovaIcons.download
                ) { picking = true }
            }
            if let emails = screen.emails {
                BoardSmallTitle("Emails about boards")
                BoardChoiceChips(
                    choices: [
                        boardChoice("off", "Off"), boardChoice("hourly", "Every hour"),
                        boardChoice("instant", "Right away"),
                    ], picked: emails
                ) { intents.act(.setEmails(choice: $0)) }
            }
            BoardSmallTitle("Closed boards")
            closed
        }
        .onAppear {
            team = screen.teams.first?.id ?? 0
            intents.act(.loadClosed)
            intents.act(.loadEmails)
        }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.json, .plainText, .data]) { result in
            if let url = try? result.get() {
                intents.importBoard(team, isPrivate, url)
                onClose()
            }
        }
    }

    @ViewBuilder private var closed: some View {
        if let boards = screen.closed {
            if boards.isEmpty { BoardQuiet("None.") }
            ForEach(boards, id: \.id) { board in
                HStack(spacing: 10) {
                    BoardBackground(name: board.background).frame(width: 34, height: 24)
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                    VStack(alignment: .leading, spacing: 0) {
                        RunovaText(board.name, style: RunovaType.label, maxLines: 1)
                        RunovaText(board.team, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                    }
                    Spacer(minLength: 0)
                    if board.canManage {
                        BoardIconButton(
                            icon: RunovaIcons.trash, label: "Delete \(board.name)", ink: palette.severityCritical
                        ) { intents.act(.deleteBoard(id: board.id)) }
                        RunovaChip(text: "Open again") {
                            intents.act(.reopenBoard(id: board.id))
                            onClose()
                        }
                        .accessibilityLabel("Open \(board.name) again")
                    }
                }
            }
        } else {
            BoardQuiet("Looking…")
        }
    }
}
