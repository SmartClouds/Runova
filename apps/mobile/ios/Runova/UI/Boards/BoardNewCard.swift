import SwiftUI

/// The card being written, the same in its list and on the whole screen. A board has one, so it moves
/// along when another list is picked for it, and closing the box keeps it.
struct BoardCardDraft: Equatable {
    /// The list whose box is open.
    var list: Int64?
    var title = ""
    var about = ""
    var wide = false

    var blank: Bool { boardTrimmed(title).isEmpty && boardTrimmed(about).isEmpty }

    /// The list the full-screen editor writes for, when it is open.
    func wideOn(_ board: BoardView) -> BoardListView? {
        wide && board.canWrite ? board.lists.first { $0.id == list } : nil
    }

    mutating func takeBack(_ card: ReturnedCardView) {
        list = card.listId
        title = card.title
        about = card.description
    }

    /// What adds the card. The box stays open, since cards are often written several at a time.
    mutating func add(to list: BoardListView) -> BoardIntent? {
        if blank { return nil }
        let intent = BoardIntent.addCard(listId: list.id, title: title, description: about, top: false)
        title = ""
        about = ""
        wide = false
        return intent
    }
}

private struct BroughtBack: Equatable {
    let card: ReturnedCardView?
    let free: Bool
}

extension View {
    /// Puts a card the website did not take back where it was written, once nothing else is being
    /// written.
    func bringsBackCard(_ board: BoardView, draft: Binding<BoardCardDraft>, intents: BoardIntents) -> some View {
        let free = draft.wrappedValue.blank && board.newCardFiles.isEmpty
        return task(id: BroughtBack(card: board.returnedCard, free: free)) {
            guard let card = board.returnedCard, free else { return }
            draft.wrappedValue.takeBack(card)
            intents.act(.takeReturnedCard)
        }
    }
}

/// Where the next card of a list is written: a line for most, and the whole screen for more.
struct BoardAddCard: View {
    let list: BoardListView
    let board: BoardView
    @Binding var draft: BoardCardDraft
    let intents: BoardIntents

    @State private var attaching = false
    @Environment(\.palette) private var palette

    private func add() {
        if let intent = draft.add(to: list) { intents.act(intent) }
    }

    var body: some View {
        // As a card, so that everything on it can be read over any background.
        let shape = RoundedRectangle(cornerRadius: 16)
        VStack(alignment: .leading, spacing: 8) {
            GrowingField(
                text: $draft.title, wide: $draft.wide, placeholder: "What has to be done",
                label: "New card in \(list.name)", submit: .done, onReturn: { _ in add() }
            )
            .padding(.horizontal, 10)
            if !boardTrimmed(draft.about).isEmpty {
                Button {
                    draft.wide = true
                } label: {
                    RunovaText(
                        boardTrimmed(draft.about), style: RunovaType.small, color: palette.mutedForeground, maxLines: 2
                    )
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 26)
                    .padding(.vertical, 4)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint("Edits the description")
            }
            Attached(files: board.newCardFiles, intents: intents.newCard)
            if attaching {
                PickChips(to: "\(board.id)", intents: intents.newCard) { attaching = false }
                    .padding(.horizontal, 10)
            }
            HStack(spacing: 8) {
                RunovaButton(text: "Add card", enabled: !draft.blank, action: add)
                RunovaButton(text: "Close", kind: .soft) { draft.list = nil }
                Spacer(minLength: 0)
                Button {
                    attaching.toggle()
                } label: {
                    RunovaIcon(
                        glyph: attaching ? RunovaIcons.close : RunovaIcons.attach, size: 15,
                        color: attaching ? palette.primary : palette.foreground.opacity(0.85)
                    )
                    .frame(width: 44, height: 44)
                    .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(attaching ? "Close attach" : "Attach")
            }
            .padding(.leading, 10)
            .padding(.trailing, 4)
        }
        .padding(.vertical, 10)
        .background(shape.fill(palette.card))
        .overlay(shape.strokeBorder(palette.foreground.opacity(0.08), lineWidth: 1))
        .padding(8)
    }
}

/// The whole screen for a new card: its title, room for a description, and what goes with it.
struct BoardCardEditor: View {
    private enum Part { case title, about }

    let list: BoardListView
    let board: BoardView
    @Binding var draft: BoardCardDraft
    let error: String?
    let intents: BoardIntents

    @FocusState private var focused: Part?
    @Environment(\.palette) private var palette

    private func close() { draft.wide = false }

    private func add() {
        if let intent = draft.add(to: list) { intents.act(intent) }
    }

    var body: some View {
        ZStack {
            palette.card.ignoresSafeArea()
            RunovaScreen(
                title: "New card", subtitle: "In \(list.name)", onBack: close,
                trailing: {
                    Button(action: close) {
                        RunovaIcon(glyph: RunovaIcons.down, size: 15, color: palette.mutedForeground)
                            .frame(width: 40, height: 40)
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Make the editor small again")
                    .padding(.trailing, 4)
                }
            ) {
                title
                palette.foreground.opacity(0.08).frame(height: 1).padding(.horizontal, 18)
                about
                if let error { BoardProblemBar(text: error).padding(12) }
                VStack(alignment: .leading, spacing: 10) {
                    Attached(files: board.newCardFiles, intents: intents.newCard)
                    HStack(spacing: 8) {
                        PickChips(to: "\(board.id)", intents: intents.newCard)
                        Spacer(minLength: 0)
                        RunovaButton(text: "Add card", enabled: !draft.blank, action: add)
                    }
                    .padding(.horizontal, 12)
                }
                .padding(.vertical, 10)
                .background(palette.foreground.opacity(0.03))
            }
        }
        .accessibilityAction(.escape, close)
        // Whoever has a title comes here to say more.
        .onAppear { focused = boardTrimmed(draft.title).isEmpty ? .title : .about }
    }

    private var title: some View {
        ZStack(alignment: .topLeading) {
            if draft.title.isEmpty {
                RunovaText(
                    "What has to be done", style: RunovaType.heading, color: palette.mutedForeground.opacity(0.75),
                    maxLines: 1)
            }
            TextField("", text: $draft.title, axis: .vertical)
                .lineLimit(1...4)
                .font(RunovaType.heading.font)
                .foregroundColor(palette.foreground)
                .tint(palette.primary)
                .submitLabel(.next)
                .focused($focused, equals: .title)
                .accessibilityLabel("Title")
                .onReturnKey(in: $draft.title) { _ in focused = .about }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 14)
    }

    private var about: some View {
        ZStack(alignment: .topLeading) {
            if draft.about.isEmpty {
                RunovaText("Describe it. Take all the room you need.", color: palette.mutedForeground.opacity(0.75))
            }
            TextEditor(text: $draft.about)
                .font(RunovaType.body.font)
                .foregroundColor(palette.foreground)
                .tint(palette.primary)
                .scrollContentBackground(.hidden)
                .focused($focused, equals: .about)
                .padding(.horizontal, -4)
                .padding(.vertical, -8)
                .accessibilityLabel("Description")
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 14)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
