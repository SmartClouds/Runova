import SwiftUI
import XCTest

@testable import Runova

/// The same cards and file names as `BoardsTest.kt`, for the comparison with Android (E145). What a tap
/// leads to is the core's, and tested there; here are the pictures and the little the phone decides.
@MainActor
final class BoardsTests: XCTestCase {
    private func draw(_ boards: BoardsScreen, _ name: String, dark: Bool = true, error: String? = nil) throws {
        try renderSnapshot(fixtureView(error: error, boards: boards), name, tab: "boards", dark: dark)
    }

    /// A board or a card with one of its sheets over it.
    private func draw<Sheet: View>(_ boards: BoardsScreen, _ name: String, @ViewBuilder sheet: () -> Sheet) throws {
        let over = sheet()
        try renderSnapshot(
            RunovaTheme(dark: true) {
                ZStack {
                    BoardsOverlay(view: fixtureView(boards: boards), intents: BoardIntents())
                    over
                }
            }, name)
    }

    func testThePlaces() throws {
        try draw(sampleBoards(), "boards-home")
        try draw(sampleBoards(place: .work), "boards-work")
        try draw(sampleBoards(place: .search), "boards-search")
        var alone = noBoards
        alone.hasTeams = false
        try draw(alone, "boards-no-team")
    }

    func testEveryViewOfABoard() throws {
        try draw(sampleBoards(board: .board), "board-lists")
        try draw(sampleBoards(board: .board), "board-lists-light", dark: false)
        try draw(sampleBoards(board: .table), "board-table")
        try draw(sampleBoards(board: .calendar), "board-calendar")
        try draw(sampleBoards(board: .timeline), "board-timeline")
        try draw(sampleBoards(board: .dashboard), "board-dashboard")
        var gone = noBoards
        gone.boardProblem = "There is no board here for you."
        try draw(gone, "board-gone")
    }

    func testThePagesOverABoard() throws {
        try draw(sampleBoards(board: .board, panel: .rules), "board-rules")
        try draw(sampleBoards(board: .board, panel: .rules, editor: true), "board-rule")
        try draw(
            sampleBoards(board: .board, panel: .activity), "board-activity",
            error: "Only people who can change the board may do that.")
    }

    func testTheSheetsOfABoard() throws {
        let boards = sampleBoards(board: .board)
        let board = try XCTUnwrap(boards.board)
        let intents = BoardIntents()
        try draw(boards, "board-menu") { BoardMenuSheet(board: board, screen: boards, intents: intents) { _ in } }
        try draw(boards, "board-filter") { BoardFilterSheet(board: board, intents: intents) {} }
        try draw(boards, "board-people") { BoardPeopleSheet(board: board, intents: intents) {} }
        try draw(boards, "board-list-menu") {
            BoardListSheet(list: board.lists[0], board: board, screen: boards, intents: intents) {}
        }
    }

    func testACard() throws {
        let boards = sampleBoards(board: .board, card: true)
        try draw(boards, "card")
        let board = try XCTUnwrap(boards.board)
        try draw(boards, "card-labels") {
            BoardLabelsSheet(
                board: board, screen: boards, intents: BoardIntents(), card: boards.card?.tile, onClose: {})
        }
    }

    func testABoardAndACardTakeTheScreen() {
        XCTAssertFalse(boardsTakeTheScreen(fixtureView(boards: sampleBoards())))
        XCTAssertTrue(boardsTakeTheScreen(fixtureView(boards: sampleBoards(board: .board))))
        XCTAssertTrue(boardsTakeTheScreen(fixtureView(boards: sampleBoards(place: .work, card: true))))
    }

    private let photo = MessageFileView(
        id: "1", name: "shop-front.jpg", sizeLabel: "2.4 MB", handle: "h1", state: .ready)

    func testANewCard() throws {
        let boards = sampleBoards(board: .board)
        var board = try XCTUnwrap(boards.board)
        board.newCardFiles = [photo]
        let list = board.lists[0]
        let draft = BoardCardDraft(
            list: list.id, title: "Paint the shop", about: "Green.\n\nTwo coats, the second on Friday.", wide: true)
        try draw(boards, "board-new-card-editor") {
            BoardCardEditor(
                list: list, board: board, draft: .constant(draft), error: nil, intents: BoardIntents())
        }
        try renderSnapshot(
            RunovaTheme(dark: true) {
                BoardAddCard(list: list, board: board, draft: .constant(draft), intents: BoardIntents())
            }, "board-new-card")
    }

    func testADraftAddsItsCardAndIsEmptyForTheNextOne() throws {
        let board = try XCTUnwrap(sampleBoards(board: .board).board)
        let list = board.lists[0]
        var draft = BoardCardDraft(list: list.id, wide: true)
        XCTAssertEqual(draft.wideOn(board)?.id, list.id)
        XCTAssertNil(draft.add(to: list))

        draft.title = "Paint the shop"
        draft.about = "Green."
        XCTAssertEqual(
            draft.add(to: list),
            .addCard(listId: list.id, title: "Paint the shop", description: "Green.", top: false))
        // The box in the list stays open.
        XCTAssertEqual(draft, BoardCardDraft(list: list.id))

        draft.takeBack(ReturnedCardView(listId: list.id, title: "Paint the shop", description: "Green."))
        XCTAssertEqual(draft, BoardCardDraft(list: list.id, title: "Paint the shop", about: "Green."))
    }

    func testVoiceOverMovesACardWithoutDragging() throws {
        let board = try XCTUnwrap(sampleBoards(board: .board).board)
        let ideas = board.lists[0]
        let moves = boardCardMoves(ideas.cards[0], in: ideas, of: board)

        XCTAssertEqual(moves.map(\.name), ["Move down", "Move to To do", "Mark as done"])
        XCTAssertEqual(moves[1].intent, .moveCard(id: ideas.cards[0].id, listId: board.lists[1].id, to: .top))

        var readOnly = board
        readOnly.canWrite = false
        XCTAssertEqual(boardCardMoves(ideas.cards[0], in: ideas, of: readOnly), [])
    }

    func testAHeldCardLandsWhereItIsLetGo() throws {
        let board = try XCTUnwrap(sampleBoards(board: .board).board)
        let ideas = board.lists[0]
        let first = ideas.cards[0].id
        let second = ideas.cards[1].id

        XCTAssertEqual(boardDrop(first, in: ideas, before: nil), .moveCard(id: first, listId: ideas.id, to: .after(id: second)))
        XCTAssertEqual(boardDrop(second, in: ideas, before: first), .moveCard(id: second, listId: ideas.id, to: .top))
        XCTAssertNil(boardDrop(first, in: ideas, before: first))
        // From another list, between the two, and into an empty one.
        XCTAssertEqual(boardDrop(99, in: ideas, before: second), .moveCard(id: 99, listId: ideas.id, to: .after(id: first)))
        var empty = ideas
        empty.cards = []
        XCTAssertEqual(boardDrop(99, in: empty, before: nil), .moveCard(id: 99, listId: ideas.id, to: .top))
    }

    private func section(_ names: [String], movable: Bool = true) throws -> BoardSectionView {
        var section = try XCTUnwrap(sampleBoards().sections.last)
        let tile = try XCTUnwrap(section.boards.first)
        section.movable = movable
        section.boards = names.enumerated().map { at, name in
            var board = tile
            board.id = Int64(at + 1)
            board.name = name
            return board
        }
        return section
    }

    func testAHeldBoardTakesThePlaceItIsOver() throws {
        let boards = try section(["Hiring", "Launch", "Roadmap", "Website"]).boards

        XCTAssertEqual(boardsMoved(boards, held: 1, over: 3).map(\.id), [2, 3, 1, 4])
        XCTAssertEqual(boardsMoved(boards, held: 4, over: 1).map(\.id), [4, 1, 2, 3])
        XCTAssertEqual(boardsMoved(boards, held: 2, over: 2).map(\.id), [1, 2, 3, 4])
        // One that is gone, or from another section.
        XCTAssertEqual(boardsMoved(boards, held: 9, over: 2).map(\.id), [1, 2, 3, 4])
    }

    func testVoiceOverMovesABoardWithoutDragging() throws {
        let boards = try section(["Hiring", "Launch", "Roadmap"])

        let first = boardTileMoves(boards.boards[0], in: boards)
        XCTAssertEqual(first, [BoardCardMove(name: "Move later", intent: .arrangeBoards(ids: [2, 1, 3]))])
        XCTAssertEqual(boardTileMoves(boards.boards[1], in: boards).map(\.name), ["Move earlier", "Move later"])
        XCTAssertEqual(boardTileMoves(boards.boards[1], in: boards)[0].intent, .arrangeBoards(ids: [2, 1, 3]))

        let recent = try section(["Hiring", "Launch"], movable: false)
        XCTAssertEqual(boardTileMoves(recent.boards[0], in: recent), [])
    }

    func testDaysAreWrittenAsTheCoreWantsThem() throws {
        let day = try XCTUnwrap(BoardDay.parse("2026-12-24"))
        XCTAssertEqual(BoardDay.text(day), "2026-12-24")
        XCTAssertEqual(BoardDay.name("2026-12-24"), "Dec 24")
        XCTAssertEqual(BoardDay.name(""), "")
        XCTAssertEqual(BoardDay.monthName(day), "December 2026")
    }

    func testAFileNameLeadsNowhereElse() {
        XCTAssertEqual(safeFileName("brief.pdf"), "brief.pdf")
        XCTAssertEqual(safeFileName("../../Library/x.plist"), "_.._Library_x.plist")
        XCTAssertEqual(safeFileName("..\\..\\x"), "_.._x")
        XCTAssertEqual(safeFileName("a\u{0}b\nc"), "a_b_c")
        XCTAssertEqual(safeFileName(".."), "file")
        XCTAssertEqual(safeFileName(String(repeating: "a", count: 200) + ".pdf").count, 120)
    }
}
