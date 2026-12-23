import SwiftUI
import UniformTypeIdentifiers

/// The boards section by section, two to a row. A hold picks one up, and the others make room for it
/// under the finger.
struct BoardSections: View {
    let screen: BoardsScreen
    let intents: BoardIntents
    /// As the core has them, but for a move it has not drawn yet.
    @State private var sections: [BoardSectionView]
    @State private var held: HeldBoard?
    /// Whether the held board's own place is drawn faint.
    @State private var lifted = false
    @State private var pause: Task<Void, Never>?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(screen: BoardsScreen, intents: BoardIntents) {
        self.screen = screen
        self.intents = intents
        _sections = State(initialValue: screen.sections)
    }

    private var glide: Animation? { reduceMotion ? nil : .spring(response: 0.32, dampingFraction: 0.84) }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 10) {
                ForEach(sections, id: \.title) { section in
                    RunovaText(section.title, style: RunovaType.labelStrong)
                        .padding(.top, 6)
                        .accessibilityAddTraits(.isHeader)
                    LazyVGrid(
                        columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10
                    ) {
                        ForEach(section.boards, id: \.id) { board in
                            if section.movable {
                                movable(board, in: section)
                            } else {
                                BoardTile(board: board, intents: intents)
                            }
                        }
                    }
                }
            }
            .padding(16)
            // Let go between two boards, it stays in the place that was made for it.
            .onDrop(of: [.text], delegate: BoardDrop(over: {}, drop: letGo))
        }
        .refreshable { intents.act(.reload) }
        .onChange(of: screen.sections) { latest in
            // News from someone else must not pull a board out of the hand. It is drawn after the drop.
            if lifted { return }
            withAnimation(glide) { sections = latest }
        }
    }

    private func movable(_ board: BoardTileView, in section: BoardSectionView) -> some View {
        BoardTile(board: board, intents: intents, moves: boardTileMoves(board, in: section))
            .opacity(lifted && held?.id == board.id && held?.section == section.title ? 0.35 : 1)
            .contentShape(.dragPreview, RoundedRectangle(cornerRadius: 14))
            .onDrag {
                held = HeldBoard(section: section.title, id: board.id, asked: section.boards.map(\.id))
                return NSItemProvider(object: "runova-board:\(board.id)" as NSString)
            }
            .onDrop(
                of: [.text],
                delegate: BoardDrop(over: { hold(over: board.id, in: section.title) }, drop: letGo))
    }

    private func hold(over board: Int64, in section: String) {
        guard let held, held.section == section, let at = sections.firstIndex(where: { $0.title == section }) else {
            return
        }
        lifted = true
        let moved = boardsMoved(sections[at].boards, held: held.id, over: board)
        if moved != sections[at].boards {
            UISelectionFeedbackGenerator().selectionChanged()
            withAnimation(glide) { sections[at].boards = moved }
        }
        // A drag that ends outside the page is never told here. So a board that rests is saved where it
        // is, and what is on show is what is kept.
        pause?.cancel()
        pause = Task { @MainActor in
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            if !Task.isCancelled { save() }
        }
    }

    private func letGo() {
        pause?.cancel()
        save()
        held = nil
    }

    private func save() {
        guard let held, let section = sections.first(where: { $0.title == held.section }) else { return }
        let ids = section.boards.map(\.id)
        let unmoved = ids == held.asked
        withAnimation(glide) {
            lifted = false
            if unmoved { sections = screen.sections }
        }
        if unmoved { return }
        self.held?.asked = ids
        intents.act(.arrangeBoards(ids: ids))
    }
}

private struct HeldBoard {
    /// A starred board is under its team too, so its id alone does not say which one is held.
    let section: String
    let id: Int64
    /// The order the core has or was asked for.
    var asked: [Int64]
}

private struct BoardDrop: DropDelegate {
    let over: () -> Void
    let drop: () -> Void

    func dropEntered(info: DropInfo) { over() }

    func dropUpdated(info: DropInfo) -> DropProposal? { DropProposal(operation: .move) }

    func performDrop(info: DropInfo) -> Bool {
        drop()
        return true
    }
}

/// The boards with the held one in the place of the one it is over.
func boardsMoved(_ boards: [BoardTileView], held: Int64, over: Int64) -> [BoardTileView] {
    guard let from = boards.firstIndex(where: { $0.id == held }), let to = boards.firstIndex(where: { $0.id == over })
    else { return boards }
    var moved = boards
    moved.insert(moved.remove(at: from), at: to)
    return moved
}

/// Where a board can go from its place, for VoiceOver.
func boardTileMoves(_ board: BoardTileView, in section: BoardSectionView) -> [BoardCardMove] {
    guard section.movable, let index = section.boards.firstIndex(where: { $0.id == board.id }) else { return [] }
    return [("Move earlier", index - 1), ("Move later", index + 1)]
        .filter { section.boards.indices.contains($0.1) }
        .map { name, to in
            let ids = boardsMoved(section.boards, held: board.id, over: section.boards[to].id).map(\.id)
            return BoardCardMove(name: name, intent: .arrangeBoards(ids: ids))
        }
}
