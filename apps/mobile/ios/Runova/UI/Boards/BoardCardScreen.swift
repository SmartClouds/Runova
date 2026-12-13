import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// What is open over a card. The ones about a part of it say which.
private enum CardSheetKind: Equatable {
    case menu, labels, people, dates, cover, move, copy, link, relation, place, history
    case field(Int64)
    case item(Int64)
    case file(Int64)
}

/// The open card, over its board or over the list it was found in.
struct BoardCardScreen: View {
    let card: CardView
    let screen: BoardsScreen
    let intents: BoardIntents
    @State private var sheet: CardSheetKind?
    @State private var picking = false
    @Environment(\.palette) private var palette

    private var board: BoardView? { screen.board ?? screen.cardBoard }
    private var people: [PersonChip] { board?.people.map(\.person) ?? card.tile?.people ?? [] }
    private func leave() { intents.act(.leaveCard) }

    var body: some View {
        ZStack {
            palette.background.ignoresSafeArea()
            if let tile = card.tile {
                open(tile)
                sheets(tile)
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    BoardIconButton(icon: RunovaIcons.close, label: "Close the card", action: leave).padding(8)
                    if let problem = card.problem {
                        RunovaEmptyState(icon: RunovaIcons.boards, title: "This card can't be shown", detail: problem)
                    } else {
                        LoadingRows()
                    }
                    Spacer(minLength: 0)
                }
            }
        }
        .accessibilityAction(.escape, leave)
        .fileImporter(isPresented: $picking, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            if let urls = try? result.get() { intents.attach(urls) }
        }
    }

    private func open(_ tile: CardTileView) -> some View {
        VStack(spacing: 0) {
            CardTop(card: card, tile: tile, intents: intents, onClose: leave) { sheet = .menu }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 18) {
                    CardTitle(card: card, tile: tile, intents: intents)
                    if card.canWrite {
                        CardActions(card: card, tile: tile, intents: intents, onFile: { picking = true }) { sheet = $0 }
                    }
                    CardFacts(card: card, tile: tile) { if card.canWrite { sheet = $0 } }
                    if let conflict = card.conflict { CardConflict(conflict: conflict, intents: intents) }
                    CardDescription(card: card, intents: intents)
                    if !card.fields.isEmpty {
                        CardFields(card: card, intents: intents) { sheet = .field($0) }
                    }
                    ForEach(card.checklists, id: \.id) { list in
                        CardChecklist(list: list, canWrite: card.canWrite, intents: intents) { sheet = .item($0) }
                    }
                    if !card.attachments.isEmpty || card.uploading != nil {
                        CardFiles(card: card) { sheet = .file($0) }
                    }
                    if !card.relations.isEmpty { CardRelations(card: card, intents: intents) }
                    talk
                }
                .padding(.horizontal, 16)
                .padding(.top, 4)
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.interactively)
            if card.canWrite, !card.archived { CardComposer(people: people, intents: intents) }
        }
    }

    @ViewBuilder private var talk: some View {
        CardSectionTitle(icon: RunovaIcons.comment, title: "Comments") { EmptyView() }
        if card.comments.isEmpty { BoardQuiet("No comments yet.") }
        ForEach(card.comments, id: \.id) { comment in
            CardComment(
                comment: comment, all: screen.reactions, people: people, canWrite: card.canWrite, intents: intents)
        }
        if card.moreComments {
            RunovaButton(text: "Show older comments", kind: .soft) { intents.act(.moreComments) }
        }
    }

    @ViewBuilder private func sheets(_ tile: CardTileView) -> some View {
        let close = { sheet = nil }
        switch sheet {
        case .menu: CardMenuSheet(card: card, tile: tile, intents: intents, show: { sheet = $0 }, close: close)
        case .labels:
            if let board {
                BoardLabelsSheet(board: board, screen: screen, intents: intents, card: tile, onClose: close)
            }
        case .people: CardPeopleSheet(people: people, tile: tile, intents: intents, close: close)
        case .dates: CardDatesSheet(card: card, screen: screen, intents: intents, close: close)
        case .cover: CardCoverSheet(card: card, tile: tile, screen: screen, intents: intents, close: close)
        case .move: CardMoveSheet(card: card, board: board, screen: screen, intents: intents, close: close)
        case .copy: CardCopySheet(card: card, title: tile.title, board: board, intents: intents, close: close)
        case .link: CardLinkSheet(intents: intents, close: close)
        case .relation: CardRelationSheet(screen: screen, intents: intents, close: close)
        case .place: CardPlaceSheet(location: card.location, intents: intents, close: close)
        case .history: CardHistorySheet(history: card.history, intents: intents, close: close)
        case .field, .item, .file: partSheet(close)
        case nil: EmptyView()
        }
    }

    /// The sheet of one field, item or file. It goes away with what it is about.
    @ViewBuilder private func partSheet(_ close: @escaping () -> Void) -> some View {
        if case .field(let id) = sheet, let each = card.fields.first(where: { $0.field.id == id }) {
            CardFieldSheet(each: each, intents: intents, close: close)
        } else if case .item(let id) = sheet,
            let list = card.checklists.first(where: { $0.items.contains { $0.id == id } }),
            let item = list.items.first(where: { $0.id == id })
        {
            CardItemSheet(item: item, list: list, people: people, intents: intents, close: close)
        } else if case .file(let id) = sheet, let file = card.attachments.first(where: { $0.id == id }) {
            CardFileSheet(file: file, canWrite: card.canWrite, intents: intents, close: close)
        }
    }
}

// MARK: - The card

private struct CardTop: View {
    let card: CardView
    let tile: CardTileView
    let intents: BoardIntents
    let onClose: () -> Void
    let onMenu: () -> Void
    @Environment(\.palette) private var palette

    private var covered: Bool { tile.picture != nil || tile.coverColor != nil }
    private var height: CGFloat { tile.picture != nil ? 150 : covered ? 84 : 52 }

    var body: some View {
        HStack(spacing: 6) {
            let fill: Color = covered ? palette.background.opacity(0.85) : .clear
            BoardIconButton(icon: RunovaIcons.close, label: "Close the card", fill: fill, action: onClose)
            Spacer(minLength: 0)
            ForEach(card.buttons.prefix(2), id: \.id) { button in
                BoardPaintedButton(button: button) { intents.act(.pressCardButton(id: button.id)) }
            }
            if card.canWrite || card.watching {
                BoardIconButton(icon: RunovaIcons.more, label: "More about this card", fill: fill, action: onMenu)
            }
        }
        .padding(8)
        .frame(height: height, alignment: .top)
        .background { cover.ignoresSafeArea(edges: .top) }
    }

    @ViewBuilder private var cover: some View {
        if let picture = tile.picture {
            GeometryReader { geometry in
                BoardPictureView(key: picture) { color }
                    .frame(width: geometry.size.width, height: geometry.size.height)
                    .clipped()
            }
            .accessibilityHidden(true)
        } else {
            color
        }
    }

    @ViewBuilder private var color: some View {
        if let color = tile.coverColor { BoardPaint.of(color).solid } else { Color.clear }
    }
}

private struct CardTitle: View {
    let card: CardView
    let tile: CardTileView
    let intents: BoardIntents
    @State private var editing = false
    @State private var text = ""
    @Environment(\.palette) private var palette

    private func save() {
        let title = text.replacingOccurrences(of: "\n", with: " ")
        if boardTrimmed(title) != tile.title { intents.act(.saveTitle(text: title)) }
        editing = false
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if editing {
                RunovaTextArea(value: $text, placeholder: "Title", minHeight: 24)
                BoardSaveRow(enabled: !boardTrimmed(text).isEmpty, onSave: save) { editing = false }
            } else {
                HStack(alignment: .top, spacing: 2) {
                    BoardDoneCircle(done: tile.done, label: "Done: \(tile.title)", enabled: card.canWrite) {
                        intents.act(.completeCard(id: card.id, done: $0))
                    }
                    Button {
                        text = tile.title
                        editing = true
                    } label: {
                        RunovaText(tile.title, style: RunovaType.heading)
                            .strikethrough(tile.done)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.vertical, 8)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(!card.canWrite)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityHint(card.canWrite ? "Change the title" : "")
                }
            }
            RunovaText(card.about, style: RunovaType.small, color: palette.mutedForeground)
            if card.archived { archived }
        }
        .padding(.top, 8)
    }

    private var archived: some View {
        HStack {
            RunovaText("This card is archived.", style: RunovaType.small).padding(.vertical, 12)
            Spacer(minLength: 0)
            if card.canWrite {
                RunovaButton(text: "Bring it back", kind: .ghost) { intents.act(.archiveCard(id: card.id, on: false)) }
            }
        }
        .padding(.leading, 12)
        .padding(.trailing, 4)
        .background(RoundedRectangle(cornerRadius: 12).fill(palette.warning.opacity(0.13)))
    }
}

/// What people do most with a card, one tap away.
private struct CardActions: View {
    let card: CardView
    let tile: CardTileView
    let intents: BoardIntents
    let onFile: () -> Void
    let show: (CardSheetKind) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                RunovaChip(text: "Move", icon: RunovaIcons.right) { show(.move) }
                RunovaChip(text: "Dates", icon: RunovaIcons.calendar) { show(.dates) }
                RunovaChip(text: "Labels", icon: RunovaIcons.tag) { show(.labels) }
                RunovaChip(text: "People", icon: RunovaIcons.team) { show(.people) }
                RunovaChip(text: "Checklist", icon: RunovaIcons.checklist) {
                    intents.act(.addChecklist(name: "Checklist"))
                }
                RunovaChip(text: "File", icon: RunovaIcons.attach, action: onFile)
                RunovaChip(text: "Link", icon: RunovaIcons.link) { show(.link) }
                RunovaChip(
                    text: tile.votes > 0 ? "Vote \(tile.votes)" : "Vote", icon: RunovaIcons.like,
                    tone: card.voted ? .primary : .soft
                ) { intents.act(.voteCard(on: !card.voted)) }
                .accessibilityAddTraits(card.voted ? .isSelected : [])
            }
        }
    }
}

private struct CardFacts: View {
    let card: CardView
    let tile: CardTileView
    let show: (CardSheetKind) -> Void
    @Environment(\.palette) private var palette
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !tile.labels.isEmpty {
                Button {
                    show(.labels)
                } label: {
                    BoardFlow(spacing: 5, lineSpacing: 5) {
                        ForEach(tile.labels, id: \.id) { BoardLabelPill(label: $0) }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            if !tile.people.isEmpty {
                fact(RunovaIcons.team, action: { show(.people) }) {
                    BoardFlow(spacing: 10, lineSpacing: 6) {
                        ForEach(tile.people, id: \.id) { person in
                            HStack(spacing: 6) {
                                BoardPersonDot(person: person).accessibilityHidden(true)
                                RunovaText(person.name, style: RunovaType.label)
                            }
                        }
                    }
                }
            }
            if let due = tile.due { fact(RunovaIcons.calendar, action: { show(.dates) }) { dates(due) } }
            if !card.location.isEmpty {
                fact(RunovaIcons.place, action: openMap) { RunovaText(card.location, style: RunovaType.label) }
                    .accessibilityHint("Show on a map")
            }
        }
    }

    private func dates(_ due: DueChip) -> some View {
        let time = card.dates.dueTime
        let reminder = card.dates.remindLabel.map { "reminder \($0.prefix(1).lowercased())\($0.dropFirst())" }
        let more = [card.dates.repeatLabel, reminder].compactMap { $0 }.joined(separator: ", ")
        return VStack(alignment: .leading, spacing: 2) {
            RunovaText(
                time.isEmpty ? due.text : "\(due.text), \(time)", style: RunovaType.label,
                color: due.tone == .overdue ? palette.severityCritical : palette.foreground)
            if !more.isEmpty {
                RunovaText(
                    more.prefix(1).uppercased() + more.dropFirst(), style: RunovaType.small,
                    color: palette.mutedForeground)
            }
        }
    }

    private func openMap() {
        var place = URLComponents(string: "https://maps.apple.com/")
        place?.queryItems = [URLQueryItem(name: "q", value: card.location)]
        if let url = place?.url { openURL(url) }
    }

    private func fact<Inside: View>(
        _ icon: String, action: @escaping () -> Void, @ViewBuilder content: () -> Inside
    ) -> some View {
        let inside = content()
        return Button(action: action) {
            HStack(spacing: 12) {
                RunovaIcon(glyph: icon, size: 15, color: palette.mutedForeground)
                inside
                Spacer(minLength: 0)
            }
            .padding(.vertical, 2)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

private struct CardConflict: View {
    let conflict: TextConflictView
    let intents: BoardIntents

    var body: some View {
        RunovaCard {
            VStack(alignment: .leading, spacing: 8) {
                RunovaText(
                    "Someone else changed the \(conflict.title ? "title" : "description") while you were writing",
                    style: RunovaType.labelStrong)
                BoardSmallTitle("Yours")
                RunovaText(conflict.mine, style: RunovaType.small)
                BoardSmallTitle("Theirs")
                RunovaText(conflict.theirs.isEmpty ? "Empty" : conflict.theirs, style: RunovaType.small)
                HStack(spacing: 8) {
                    RunovaButton(text: "Keep mine") { intents.act(.resolve(text: conflict.mine)) }
                    RunovaButton(text: "Keep theirs", kind: .soft) { intents.act(.resolve(text: nil)) }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

private struct CardSectionTitle<Trailing: View>: View {
    let icon: String
    let title: String
    @ViewBuilder let trailing: () -> Trailing
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 10) {
            RunovaIcon(glyph: icon, size: 15, color: palette.mutedForeground)
            RunovaText(title, style: RunovaType.labelStrong).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            trailing()
        }
        .frame(minHeight: 32)
    }
}

private struct CardDescription: View {
    let card: CardView
    let intents: BoardIntents
    @State private var editing = false
    @State private var text = ""
    @Environment(\.palette) private var palette

    private func edit() {
        text = card.description
        editing = true
    }

    private func save() {
        if text != card.description { intents.act(.saveDescription(text: text)) }
        editing = false
    }

    var body: some View {
        if editing || !card.blocks.isEmpty || card.canWrite {
            VStack(alignment: .leading, spacing: 8) {
                CardSectionTitle(icon: RunovaIcons.timeline, title: "Description") {
                    if card.canWrite, !editing, !card.blocks.isEmpty {
                        RunovaChip(text: "Edit", action: edit).accessibilityLabel("Edit the description")
                    }
                }
                if editing {
                    RunovaTextArea(
                        value: $text,
                        placeholder: "What has to be done, and how it is good. **Bold**, lists and links work.",
                        minHeight: 140)
                    BoardSaveRow(enabled: true, onSave: save) { editing = false }
                } else if card.blocks.isEmpty {
                    Button(action: edit) {
                        RunovaText("Add a description", color: palette.mutedForeground)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(14)
                            .background(RoundedRectangle(cornerRadius: 12).fill(palette.foreground.opacity(0.05)))
                    }
                    .buttonStyle(.plain)
                } else {
                    BoardRichText(blocks: card.blocks)
                }
            }
        }
    }
}

private struct CardFields: View {
    let card: CardView
    let intents: BoardIntents
    let onEdit: (Int64) -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard(padding: 4) {
            VStack(spacing: 0) {
                ForEach(card.fields, id: \.field.id) { each in
                    if each.field.kind == "checkbox" {
                        BoardToggleRow(title: each.field.name, on: each.value == "true", enabled: card.canWrite) { on in
                            intents.act(.setField(fieldId: each.field.id, value: on ? "true" : nil))
                        }
                    } else {
                        value(each)
                    }
                }
            }
        }
    }

    private func value(_ each: CardFieldView) -> some View {
        let ink = each.shown == nil ? palette.mutedForeground.opacity(0.7) : palette.foreground
        return Button {
            onEdit(each.field.id)
        } label: {
            HStack(spacing: 8) {
                RunovaText(each.field.name, style: RunovaType.label, color: palette.mutedForeground)
                Spacer(minLength: 0)
                RunovaText(each.shown ?? "Not set", style: RunovaType.label, color: ink, maxLines: 1)
            }
            .padding(.horizontal, 10)
            .frame(minHeight: 46)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!card.canWrite)
    }
}

private struct CardChecklist: View {
    let list: ChecklistView
    let canWrite: Bool
    let intents: BoardIntents
    let onItem: (Int64) -> Void
    @State private var adding = ""
    @State private var renaming = false
    @State private var name = ""
    @State private var hide = false
    @Environment(\.palette) private var palette

    private func add() {
        if !boardTrimmed(adding).isEmpty { intents.act(.addItem(checklistId: list.id, text: adding)) }
        adding = ""
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            head
            if renaming {
                RunovaTextField(value: $name, placeholder: "Name", label: "Name of the checklist")
                BoardSaveRow(
                    enabled: !boardTrimmed(name).isEmpty,
                    onSave: {
                        intents.act(.renameChecklist(id: list.id, name: name))
                        renaming = false
                    }
                ) { renaming = false }
            }
            progress
            ForEach(list.items.filter { !hide || !$0.done }, id: \.id) { row($0) }
            if canWrite {
                HStack(spacing: 6) {
                    RunovaTextField(value: $adding, placeholder: "Add an item", label: "New item in \(list.name)")
                        .onSubmit(add)
                    if !boardTrimmed(adding).isEmpty {
                        BoardIconButton(icon: RunovaIcons.add, label: "Add the item", ink: palette.primary, action: add)
                    }
                }
            }
        }
    }

    private var head: some View {
        CardSectionTitle(icon: RunovaIcons.checklist, title: list.name) {
            if list.items.contains(where: \.done) {
                RunovaChip(text: hide ? "Show done" : "Hide done") { hide.toggle() }
            }
            if canWrite {
                BoardIconButton(icon: RunovaIcons.edit, label: "Rename \(list.name)", ink: palette.mutedForeground) {
                    name = list.name
                    renaming = true
                }
                BoardIconButton(icon: RunovaIcons.trash, label: "Delete \(list.name)", ink: palette.mutedForeground) {
                    intents.act(.deleteChecklist(id: list.id))
                }
            }
        }
    }

    private var progress: some View {
        HStack(spacing: 10) {
            GeometryReader { geometry in
                ZStack(alignment: .leading) {
                    Capsule().fill(palette.foreground.opacity(0.08))
                    // Green all the way: a full checklist is good news, unlike a full disk.
                    Capsule().fill(palette.success).frame(width: geometry.size.width * CGFloat(list.percent) / 100)
                }
            }
            .frame(height: 6)
            RunovaText(list.progress, style: RunovaType.caption, color: palette.mutedForeground)
        }
        .accessibilityElement(children: .combine)
    }

    private func row(_ item: CheckItemView) -> some View {
        HStack(spacing: 0) {
            BoardDoneCircle(done: item.done, label: item.text, enabled: canWrite && !item.saving) {
                intents.act(.tickItem(id: item.id, on: $0))
            }
            Button {
                onItem(item.id)
            } label: {
                VStack(alignment: .leading, spacing: 3) {
                    RunovaText(
                        item.text, color: item.done || item.saving ? palette.mutedForeground : palette.foreground
                    )
                    .strikethrough(item.done)
                    if let due = item.due { BoardDuePill(due: due) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, 7)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!canWrite || item.saving)
            .accessibilityHint(canWrite ? "Change" : "")
            if let person = item.person { BoardPersonDot(person: person, size: 22) }
        }
    }
}

private struct CardFiles: View {
    let card: CardView
    let onFile: (Int64) -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            CardSectionTitle(icon: RunovaIcons.attach, title: "Files and links") { EmptyView() }
            if let name = card.uploading { BoardQuiet("Sending \(name)…") }
            ForEach(card.attachments, id: \.id) { file in
                Button {
                    onFile(file.id)
                } label: {
                    row(file)
                }
                .buttonStyle(.plain)
            }
        }
    }

    private func row(_ file: AttachmentView) -> some View {
        HStack(spacing: 12) {
            ZStack {
                palette.foreground.opacity(0.07)
                if let picture = file.picture { BoardPictureView(key: picture) { glyph(file) } } else { glyph(file) }
            }
            .frame(width: 58, height: 44)
            .clipShape(RoundedRectangle(cornerRadius: 9))
            VStack(alignment: .leading, spacing: 0) {
                RunovaText(file.name, style: RunovaType.label, maxLines: 1)
                RunovaText(
                    file.isCover ? "\(file.detail), the cover" : file.detail, style: RunovaType.small,
                    color: palette.mutedForeground, maxLines: 1)
            }
            Spacer(minLength: 0)
        }
        .padding(4)
        .contentShape(Rectangle())
    }

    private func glyph(_ file: AttachmentView) -> some View {
        RunovaIcon(
            glyph: file.url != nil ? RunovaIcons.link : RunovaIcons.file, size: 16, color: palette.mutedForeground)
    }
}

private struct CardRelations: View {
    let card: CardView
    let intents: BoardIntents
    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            CardSectionTitle(icon: RunovaIcons.link, title: "Linked cards") { EmptyView() }
            ForEach(card.relations, id: \.cardId) { relation in
                HStack(spacing: 0) {
                    Button {
                        intents.act(.openCard(id: relation.cardId))
                    } label: {
                        VStack(alignment: .leading, spacing: 0) {
                            RunovaText("\(relation.kind) \(relation.title)", style: RunovaType.label, maxLines: 2)
                                .strikethrough(relation.done)
                            RunovaText(
                                relation.detail, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, 7)
                        .padding(.horizontal, 4)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    if card.canWrite {
                        BoardIconButton(
                            icon: RunovaIcons.close, label: "Unlink \(relation.title)", ink: palette.mutedForeground
                        ) { intents.act(.unrelate(cardId: relation.cardId)) }
                    }
                }
            }
        }
    }
}

// MARK: - Comments

private struct CardComment: View {
    let comment: CommentView
    let all: [ReactionView]
    let people: [PersonChip]
    let canWrite: Bool
    let intents: BoardIntents
    @State private var editing = false
    @State private var text = ""
    @State private var reacting = false
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            BoardPersonDot(person: comment.author, size: 30).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 8) {
                    RunovaText(comment.author.name, style: RunovaType.labelStrong, maxLines: 1)
                    RunovaText(comment.when, style: RunovaType.caption, color: palette.mutedForeground, maxLines: 1)
                }
                if editing {
                    RunovaTextArea(value: $text, placeholder: "Comment", minHeight: 60)
                    CardMentions(text: $text, people: people, intents: intents)
                    BoardSaveRow(
                        enabled: !boardTrimmed(text).isEmpty,
                        onSave: {
                            intents.act(.editComment(id: comment.id, text: text))
                            editing = false
                        }
                    ) { editing = false }
                } else {
                    BoardRichText(blocks: comment.blocks)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                        .background(RoundedRectangle(cornerRadius: 14).fill(palette.foreground.opacity(0.05)))
                    foot
                    if reacting { picker }
                }
            }
        }
    }

    private var foot: some View {
        BoardFlow(spacing: 6, lineSpacing: 4) {
            ForEach(comment.reactions, id: \.name) { reaction in
                CardReaction(
                    text: "\(reaction.emoji) \(reaction.count)", label: "\(reaction.label), \(reaction.count)",
                    mine: reaction.mine
                ) { intents.act(.react(commentId: comment.id, name: reaction.name, on: !reaction.mine)) }
            }
            if canWrite, !comment.saving {
                BoardIconButton(icon: RunovaIcons.face, label: "React", ink: palette.mutedForeground) {
                    reacting.toggle()
                }
                if comment.canEdit {
                    BoardIconButton(icon: RunovaIcons.edit, label: "Change the comment", ink: palette.mutedForeground) {
                        text = comment.text
                        editing = true
                    }
                }
                if comment.canDelete {
                    BoardIconButton(icon: RunovaIcons.trash, label: "Delete the comment", ink: palette.mutedForeground) {
                        intents.act(.deleteComment(id: comment.id))
                    }
                }
            }
        }
    }

    private var picker: some View {
        BoardFlow(spacing: 6, lineSpacing: 6) {
            ForEach(all, id: \.name) { reaction in
                let mine = comment.reactions.contains { $0.name == reaction.name && $0.mine }
                CardReaction(text: reaction.emoji, label: reaction.label, mine: mine) {
                    intents.act(.react(commentId: comment.id, name: reaction.name, on: !mine))
                    reacting = false
                }
            }
        }
    }
}

private struct CardReaction: View {
    let text: String
    let label: String
    let mine: Bool
    let action: () -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            RunovaText(text, style: RunovaType.label)
                .padding(.horizontal, 11)
                .padding(.vertical, 7)
                .background(Capsule().fill(mine ? palette.primary.opacity(0.16) : palette.foreground.opacity(0.06)))
                .overlay(Capsule().strokeBorder(mine ? palette.primary.opacity(0.5) : .clear, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(mine ? .isSelected : [])
    }
}

/// People to name while an `@` is being written.
private struct CardMentions: View {
    @Binding var text: String
    let people: [PersonChip]
    let intents: BoardIntents

    private var found: [PersonChip] { text.contains("@") ? intents.mentions(text, people) : [] }

    var body: some View {
        let people = found
        if !people.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(people, id: \.id) { person in
                        RunovaChip(text: person.name) {
                            if let at = text.lastIndex(of: "@") { text = "\(text[..<at])@\(person.name) " }
                        }
                        .accessibilityLabel("Name \(person.name)")
                    }
                }
            }
        }
    }
}

private struct CardComposer: View {
    let people: [PersonChip]
    let intents: BoardIntents
    @State private var text = ""
    @Environment(\.palette) private var palette

    private var blank: Bool { boardTrimmed(text).isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            CardMentions(text: $text, people: people, intents: intents)
            HStack(alignment: .bottom, spacing: 6) {
                RunovaTextArea(value: $text, placeholder: "Write a comment", minHeight: 18)
                    .frame(maxHeight: 160)
                    .fixedSize(horizontal: false, vertical: true)
                BoardIconButton(
                    icon: RunovaIcons.send, label: "Send the comment",
                    ink: blank ? palette.mutedForeground : palette.primaryForeground,
                    fill: blank ? .clear : palette.primary
                ) {
                    if !blank { intents.act(.addComment(text: text)) }
                    text = ""
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(palette.popover.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { palette.foreground.opacity(0.08).frame(height: 1) }
    }
}

// MARK: - Sheets

private struct CardMenuSheet: View {
    let card: CardView
    let tile: CardTileView
    let intents: BoardIntents
    let show: (CardSheetKind) -> Void
    let close: () -> Void

    private func act(_ intent: BoardIntent) {
        intents.act(intent)
        close()
    }

    var body: some View {
        BoardSheet(title: "This card", onClose: close) {
            BoardToggleRow(title: "Watch", detail: "Be told about comments and changes.", on: card.watching) {
                intents.act(.watchCard(on: $0))
            }
            if card.canWrite { changes }
            BoardMenuRow("Activity", icon: RunovaIcons.history) {
                intents.act(.showCardHistory(on: true))
                show(.history)
            }
            if card.canWrite { endings }
        }
    }

    @ViewBuilder private var changes: some View {
        BoardMenuRow("Cover", icon: RunovaIcons.image) { show(.cover) }
        BoardMenuRow("Place", icon: RunovaIcons.place, detail: card.location.isEmpty ? nil : card.location) {
            show(.place)
        }
        BoardMenuRow("Link another card", icon: RunovaIcons.link) { show(.relation) }
        BoardMenuRow("Copy", icon: RunovaIcons.copy) { show(.copy) }
        BoardToggleRow(
            title: "Template", detail: "Copies of it are plain cards. Nobody is reminded of it.", on: tile.template
        ) { intents.act(.setCardTemplate(on: $0)) }
    }

    @ViewBuilder private var endings: some View {
        if card.archived {
            BoardMenuRow("Bring it back", icon: RunovaIcons.undo) { act(.archiveCard(id: card.id, on: false)) }
            BoardMenuRow("Delete the card", icon: RunovaIcons.trash, danger: true) { act(.deleteCard(id: card.id)) }
        } else {
            BoardMenuRow("Archive the card", icon: RunovaIcons.stash, danger: true) {
                act(.archiveCard(id: card.id, on: true))
            }
        }
    }
}

private struct CardPeopleSheet: View {
    let people: [PersonChip]
    let tile: CardTileView
    let intents: BoardIntents
    let close: () -> Void

    var body: some View {
        BoardSheet(title: "People on it", onClose: close) {
            ForEach(people, id: \.id) { person in
                let on = tile.people.contains { $0.id == person.id }
                BoardMenuRow(person.name, picked: on) {
                    BoardPersonDot(person: person, size: 30).accessibilityHidden(true)
                } action: {
                    intents.act(.assignCard(id: tile.id, userId: person.id, on: !on))
                }
            }
        }
    }
}

private struct CardDatesSheet: View {
    let card: CardView
    let screen: BoardsScreen
    let intents: BoardIntents
    let close: () -> Void
    @State private var due: String
    @State private var time: String
    @State private var start: String
    @State private var remind: Int64?
    @State private var unit: String?
    @State private var every: UInt32
    @State private var picking = "due"
    @Environment(\.palette) private var palette

    init(card: CardView, screen: BoardsScreen, intents: BoardIntents, close: @escaping () -> Void) {
        self.card = card
        self.screen = screen
        self.intents = intents
        self.close = close
        let dates = card.dates
        _due = State(initialValue: dates.dueDate)
        _time = State(initialValue: dates.dueTime.isEmpty ? "17:00" : dates.dueTime)
        _start = State(initialValue: dates.startDate)
        _remind = State(initialValue: dates.remindMinutes)
        _unit = State(initialValue: dates.repeatUnit)
        _every = State(initialValue: max(1, dates.repeatEvery))
    }

    private func save(due: String, start: String) {
        intents.act(
            .setDates(
                startDate: start, dueDate: due, dueTime: time, remindMinutes: remind, repeatUnit: unit,
                repeatEvery: every))
        close()
    }

    var body: some View {
        BoardSheet(title: "Dates", onClose: close) {
            BoardChoiceChips(
                choices: [
                    boardChoice("due", boardTrimmed("Due \(BoardDay.name(due))")),
                    boardChoice("start", boardTrimmed("Start \(BoardDay.name(start))")),
                ], picked: picking
            ) { picking = $0 }
            if picking == "due" {
                BoardDayPicker(value: due) { due = $0 }.id("due")
            } else {
                BoardDayPicker(value: start) { start = $0 }.id("start")
                if !start.isEmpty { RunovaButton(text: "No start date", kind: .ghost) { start = "" } }
            }
            if !due.isEmpty { more }
            HStack(spacing: 8) {
                RunovaButton(text: "Save", enabled: !due.isEmpty || !start.isEmpty) { save(due: due, start: start) }
                if !card.dates.dueDate.isEmpty || !card.dates.startDate.isEmpty {
                    RunovaButton(text: "Remove the dates", kind: .soft) { save(due: "", start: "") }
                }
            }
            .padding(.top, 6)
        }
    }

    @ViewBuilder private var more: some View {
        BoardSmallTitle("Time")
        BoardTimePicker(value: time) { time = $0 }
        BoardSmallTitle("Remind people on the card")
        BoardChoiceChips(
            choices: [boardChoice("", "No reminder")] + screen.reminders, picked: remind.map { "\($0)" } ?? ""
        ) { remind = Int64($0) }
        BoardSmallTitle("Repeat")
        BoardChoiceChips(choices: [boardChoice("", "Does not repeat")] + screen.repeats, picked: unit ?? "") {
            unit = $0.isEmpty ? nil : $0
        }
        if let unit, unit != "weekday" {
            HStack(spacing: 0) {
                RunovaText("Every", style: RunovaType.label, color: palette.mutedForeground)
                BoardIconButton(icon: RunovaIcons.minus, label: "Less often") { every = max(1, every - 1) }
                RunovaText("\(every)", style: RunovaType.title)
                BoardIconButton(icon: RunovaIcons.add, label: "More often") { every = min(99, every + 1) }
                RunovaText(every == 1 ? unit : "\(unit)s", style: RunovaType.label, color: palette.mutedForeground)
            }
        }
    }
}

private struct CardCoverSheet: View {
    let card: CardView
    let tile: CardTileView
    let screen: BoardsScreen
    let intents: BoardIntents
    let close: () -> Void

    var body: some View {
        let pictures = card.attachments.filter { $0.picture != nil }
        BoardSheet(title: "Cover", onClose: close) {
            BoardColorDots(colors: screen.colors, picked: tile.coverColor, none: "No cover") {
                intents.act(.setCover(color: $0))
            }
            if pictures.isEmpty {
                BoardQuiet("A picture among the files of the card can be its cover too.")
            } else {
                BoardSmallTitle("A picture of this card")
            }
            ForEach(pictures, id: \.id) { file in
                BoardMenuRow(file.name, icon: RunovaIcons.image, picked: file.isCover) {
                    intents.act(.setCoverFile(attachmentId: file.id))
                }
            }
        }
    }
}

private struct CardMoveSheet: View {
    let card: CardView
    let board: BoardView?
    let screen: BoardsScreen
    let intents: BoardIntents
    let close: () -> Void
    @State private var elsewhere = false
    @State private var other: Int64?

    private func act(_ intent: BoardIntent) {
        intents.act(intent)
        close()
    }

    var body: some View {
        BoardSheet(title: elsewhere ? "Move to another board" : "Move to", onClose: close) {
            if let other {
                BoardListsOf(boardId: other, screen: screen, intents: intents) {
                    act(.moveCardToBoard(id: card.id, listId: $0))
                }
            } else if elsewhere {
                BoardOtherBoards(board: board, screen: screen) { other = $0 }
            } else {
                ForEach(board?.lists ?? [], id: \.id) { row($0) }
                BoardMenuRow("Another board", icon: RunovaIcons.external) { elsewhere = true }
            }
        }
    }

    private func row(_ list: BoardListView) -> some View {
        let here = list.id == card.listId
        return BoardMenuRow(
            title: list.name, icon: nil, detail: here ? "It is here now" : nil, danger: false, picked: here,
            leading: { EmptyView() },
            trailing: {
                BoardIconButton(icon: RunovaIcons.up, label: "To the top of \(list.name)") {
                    act(.moveCard(id: card.id, listId: list.id, to: .top))
                }
                BoardIconButton(icon: RunovaIcons.down, label: "To the bottom of \(list.name)") {
                    act(.moveCard(id: card.id, listId: list.id, to: .bottom))
                }
            }
        ) { act(.moveCard(id: card.id, listId: list.id, to: .top)) }
    }
}

private struct CardCopySheet: View {
    let card: CardView
    let board: BoardView?
    let intents: BoardIntents
    let close: () -> Void
    @State private var title: String
    @State private var list: Int64

    init(card: CardView, title: String, board: BoardView?, intents: BoardIntents, close: @escaping () -> Void) {
        self.card = card
        self.board = board
        self.intents = intents
        self.close = close
        _title = State(initialValue: title)
        _list = State(initialValue: card.listId)
    }

    var body: some View {
        BoardSheet(title: "Copy the card", onClose: close) {
            RunovaTextField(value: $title, placeholder: "Title", label: "Title of the copy")
            BoardSmallTitle("In the list")
            BoardChoiceChips(choices: (board?.lists ?? []).map { boardChoice("\($0.id)", $0.name) }, picked: "\(list)") {
                list = Int64($0) ?? list
            }
            BoardQuiet("Labels, people, checklists and files come along. Comments stay here.")
            RunovaButton(text: "Make the copy", enabled: !boardTrimmed(title).isEmpty) {
                intents.act(.copyCard(id: card.id, title: title, listId: list))
                close()
            }
        }
    }
}

private struct CardLinkSheet: View {
    let intents: BoardIntents
    let close: () -> Void
    @State private var url = ""
    @State private var name = ""

    var body: some View {
        BoardSheet(title: "Add a link", onClose: close) {
            RunovaTextField(value: $url, placeholder: "https://example.com/brief", label: "Address")
                .keyboardType(.URL)
            RunovaTextField(value: $name, placeholder: "What it is (optional)")
            RunovaButton(text: "Add the link", enabled: !boardTrimmed(url).isEmpty) {
                intents.act(.addLink(url: url, name: name))
                close()
            }
        }
    }
}

private struct CardRelationSheet: View {
    let screen: BoardsScreen
    let intents: BoardIntents
    let close: () -> Void
    @State private var kind = "relates"
    @State private var query = ""

    var body: some View {
        BoardSheet(title: "Link another card", onClose: close) {
            BoardSmallTitle("This card")
            BoardChoiceChips(
                choices: [
                    boardChoice("relates", "Goes with"), boardChoice("blocks", "Blocks"),
                    boardChoice("blocked-by", "Is blocked by"),
                ], picked: kind
            ) { kind = $0 }
            RunovaTextField(value: $query, placeholder: "Find a card", icon: RunovaIcons.search)
            ForEach(screen.found, id: \.cardId) { row in
                BoardMenuRow(row.title, detail: row.detail) {
                    intents.act(.relate(cardId: row.cardId, kind: kind))
                    close()
                }
            }
            if !boardTrimmed(query).isEmpty, screen.found.isEmpty { BoardQuiet("No cards found.") }
        }
        .onChange(of: query) { intents.act(.findCards(query: $0)) }
    }
}

private struct CardPlaceSheet: View {
    let intents: BoardIntents
    let close: () -> Void
    @State private var text: String

    init(location: String, intents: BoardIntents, close: @escaping () -> Void) {
        self.intents = intents
        self.close = close
        _text = State(initialValue: location)
    }

    var body: some View {
        BoardSheet(title: "Place", onClose: close) {
            RunovaTextField(value: $text, placeholder: "Address or name of a place")
            RunovaButton(text: "Save") {
                intents.act(.setLocation(text: text))
                close()
            }
        }
    }
}

private struct CardFieldSheet: View {
    let each: CardFieldView
    let intents: BoardIntents
    let close: () -> Void
    @State private var text: String

    init(each: CardFieldView, intents: BoardIntents, close: @escaping () -> Void) {
        self.each = each
        self.intents = intents
        self.close = close
        _text = State(initialValue: each.value)
    }

    private var number: Bool { each.field.kind == "number" }

    private func save(_ value: String?) {
        intents.act(.setField(fieldId: each.field.id, value: value))
        close()
    }

    var body: some View {
        BoardSheet(title: each.field.name, onClose: close) {
            switch each.field.kind {
            case "select":
                ForEach(each.field.options, id: \.value) { option in
                    BoardMenuRow(option.label, picked: option.value == each.value) {
                        Circle().fill(BoardPaint.of(option.color).solid).frame(width: 12, height: 12)
                    } action: {
                        save(option.value)
                    }
                }
            case "date": BoardDayPicker(value: text) { save($0) }
            default:
                RunovaTextField(value: $text, placeholder: number ? "0" : "Text", label: each.field.name)
                    .keyboardType(number ? .numbersAndPunctuation : .default)
                RunovaButton(text: "Save") { save(boardTrimmed(text)) }
            }
            if !each.value.isEmpty { RunovaButton(text: "Clear", kind: .ghost) { save(nil) } }
        }
    }
}

private struct CardItemSheet: View {
    let item: CheckItemView
    let list: ChecklistView
    let people: [PersonChip]
    let intents: BoardIntents
    let close: () -> Void
    @State private var text: String
    @State private var dating = false

    init(
        item: CheckItemView, list: ChecklistView, people: [PersonChip], intents: BoardIntents,
        close: @escaping () -> Void
    ) {
        self.item = item
        self.list = list
        self.people = people
        self.intents = intents
        self.close = close
        _text = State(initialValue: item.text)
    }

    private func act(_ intent: BoardIntent) {
        intents.act(intent)
        close()
    }

    var body: some View {
        BoardSheet(title: "Checklist item", onClose: close) {
            RunovaTextField(value: $text, placeholder: "What has to be done")
            if boardTrimmed(text) != item.text {
                RunovaButton(text: "Save", enabled: !boardTrimmed(text).isEmpty) {
                    act(.editItem(id: item.id, text: text))
                }
            }
            BoardMenuRow(
                "Due", icon: RunovaIcons.calendar, detail: item.due.map { "\($0.text), \(item.dueTime)" } ?? "No date"
            ) { dating.toggle() }
            if dating {
                BoardDayPicker(value: item.dueDate) { day in
                    act(.dateItem(id: item.id, date: day, time: item.dueTime.isEmpty ? "17:00" : item.dueTime))
                }
                if !item.dueDate.isEmpty {
                    RunovaButton(text: "No date", kind: .ghost) { act(.dateItem(id: item.id, date: "", time: "")) }
                }
            }
            who
            BoardSmallTitle("The item")
            places
            BoardMenuRow("Make it a card", icon: RunovaIcons.boards) { act(.itemToCard(id: item.id)) }
            BoardMenuRow("Delete", icon: RunovaIcons.trash, danger: true) { act(.deleteItem(id: item.id)) }
        }
    }

    @ViewBuilder private var who: some View {
        BoardSmallTitle("Who does it")
        BoardMenuRow("Nobody in particular", picked: item.person == nil) { act(.assignItem(id: item.id, userId: nil)) }
        ForEach(people, id: \.id) { person in
            BoardMenuRow(person.name, picked: item.person?.id == person.id) {
                BoardPersonDot(person: person, size: 26).accessibilityHidden(true)
            } action: {
                act(.assignItem(id: item.id, userId: person.id))
            }
        }
    }

    @ViewBuilder private var places: some View {
        if let at = list.items.firstIndex(where: { $0.id == item.id }) {
            if at > 0 {
                BoardMenuRow("Move up", icon: RunovaIcons.up) {
                    intents.act(.moveItem(id: item.id, to: at > 1 ? .after(id: list.items[at - 2].id) : .top))
                }
            }
            if at + 1 < list.items.count {
                BoardMenuRow("Move down", icon: RunovaIcons.down) {
                    intents.act(.moveItem(id: item.id, to: .after(id: list.items[at + 1].id)))
                }
            }
        }
    }
}

private struct CardFileSheet: View {
    let file: AttachmentView
    let canWrite: Bool
    let intents: BoardIntents
    let close: () -> Void
    @State private var name: String
    @Environment(\.palette) private var palette
    @Environment(\.openURL) private var openURL

    init(file: AttachmentView, canWrite: Bool, intents: BoardIntents, close: @escaping () -> Void) {
        self.file = file
        self.canWrite = canWrite
        self.intents = intents
        self.close = close
        _name = State(initialValue: file.name)
    }

    private func act(_ intent: BoardIntent) {
        intents.act(intent)
        close()
    }

    var body: some View {
        BoardSheet(title: file.name, onClose: close) {
            if let url = file.url {
                RunovaButton(text: "Open the link", icon: RunovaIcons.external) {
                    if let url = URL(string: url) { openURL(url) }
                    close()
                }
            } else {
                RunovaButton(text: "Open or save", icon: RunovaIcons.download) { act(.fetchAttachment(id: file.id)) }
            }
            RunovaText(file.url ?? file.detail, style: RunovaType.small, color: palette.mutedForeground)
            if canWrite { changes }
        }
    }

    @ViewBuilder private var changes: some View {
        RunovaTextField(value: $name, placeholder: "Name", label: "Name of the file")
        if boardTrimmed(name) != file.name {
            RunovaButton(text: "Save the name", enabled: !boardTrimmed(name).isEmpty) {
                act(.renameAttachment(id: file.id, name: name))
            }
        }
        if file.picture != nil {
            BoardMenuRow(file.isCover ? "Not the cover any more" : "Make it the cover", icon: RunovaIcons.image) {
                act(file.isCover ? .setCover(color: nil) : .setCoverFile(attachmentId: file.id))
            }
        }
        BoardMenuRow("Remove from the card", icon: RunovaIcons.trash, danger: true) {
            act(.deleteAttachment(id: file.id))
        }
    }
}

private struct CardHistorySheet: View {
    let history: HistoryView?
    let intents: BoardIntents
    let close: () -> Void

    private func done() {
        intents.act(.showCardHistory(on: false))
        close()
    }

    var body: some View {
        BoardSheet(title: "Activity", onClose: done) {
            if let history, !history.entries.isEmpty {
                ForEach(history.entries, id: \.id) { BoardHistoryRow(entry: $0) }
                if history.more {
                    RunovaButton(text: "Show more", kind: .soft, enabled: !history.loading) {
                        intents.act(.showCardHistory(on: true))
                    }
                }
            } else {
                BoardQuiet(history?.loading == false ? "Nothing yet." : "Reading…")
            }
        }
    }
}
