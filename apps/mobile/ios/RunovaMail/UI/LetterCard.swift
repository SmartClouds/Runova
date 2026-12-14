import SwiftUI

/// One letter of a conversation: a line, or all of it.
struct LetterCard: View {
    let account: String
    let card: CardView
    let can: Can

    @State private var isOpen: Bool
    @State private var person: PersonView?
    @Environment(\.core) private var core
    @Environment(\.palette) private var palette
    @Environment(\.times) private var times

    init(account: String, card: CardView, can: Can) {
        self.account = account
        self.card = card
        self.can = can
        _isOpen = State(initialValue: card.opens)
    }

    private var isDraft: Bool { card.going == .draft }

    private func toggle() {
        if isDraft {
            core.editDraft(account: account, draft: card.id)
        } else {
            withAnimation(.easeOut(duration: 0.22)) { isOpen.toggle() }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                Button {
                    person = card.from
                } label: {
                    RunovaAvatar(initials: card.from.initials, tone: Int(card.from.tone), size: 38)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("About \(card.from.name)")
                Button(action: toggle) { line }
                    .buttonStyle(.plain)
                    .accessibilityValue(card.isRead ? "" : "Unread")
                    .accessibilityHint(isDraft ? "Goes on writing" : isOpen ? "Folds it" : "Opens it")
                if isOpen { LetterMenu(account: account, card: card, can: can) }
            }
            .padding(.leading, 12)
            .padding(.trailing, isOpen ? 4 : 12)
            .padding(.top, 12)
            .padding(.bottom, isOpen ? 2 : 12)
            if isOpen && !isDraft { OpenLetter(account: account, card: card) { person = $0 } }
        }
        .runovaGlass(radius: 16)
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .onChange(of: card.opens) { opens in if opens { isOpen = true } }
        .personSheet(account: account, person: $person)
    }

    private var line: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
                RunovaText(card.from.isMe ? "Me" : card.from.name, style: RunovaType.body.weight(600), maxLines: 1)
                Spacer(minLength: 0)
                if card.hasFiles && !isOpen {
                    RunovaIcon(glyph: RunovaIcons.attach, size: 12, color: palette.mutedForeground, label: "Has files")
                }
                if card.isStarred {
                    RunovaIcon(glyph: RunovaIcons.star, size: 11, color: palette.warning, label: "Starred")
                }
                RunovaText(times.short(card.at), style: RunovaType.small, color: palette.mutedForeground).fixedSize()
            }
            HStack(spacing: 6) {
                if let going = card.going { GoingText(going: going) }
                RunovaText(
                    isOpen ? "to \(card.to)" : card.snippet, style: RunovaType.small, color: palette.mutedForeground,
                    maxLines: 1)
                Spacer(minLength: 0)
            }
        }
        .contentShape(Rectangle())
    }
}

/// What the server answered about a letter.
private enum Answer {
    case waiting
    case failed(String)
    case done(LetterView)
}

private struct OpenLetter: View {
    /// What another look at the letter depends on.
    private struct Asked: Hashable {
        let going: Going?
        let problem: String?
        let showsPictures: Bool
        let paper: Paper
        let tries: Int
    }

    let account: String
    let card: CardView
    let onPerson: (PersonView) -> Void

    @State private var answer = Answer.waiting
    @State private var showsPictures = false
    @State private var tries = 0
    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    var body: some View {
        Group {
            switch answer {
            case .waiting:
                VStack(alignment: .leading, spacing: 10) {
                    ForEach([0.95, 0.85, 0.9, 0.5], id: \.self) { SkeletonLine(part: CGFloat($0)) }
                }
                .shimmer()
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 20)
            case .failed(let text):
                HStack(spacing: 10) {
                    RunovaText(text, style: RunovaType.label, color: palette.mutedForeground)
                    Spacer(minLength: 0)
                    RunovaChip(text: "Try again", icon: RunovaIcons.refresh) { tries += 1 }
                }
                .padding(.leading, 16)
                .padding(.trailing, 12)
                .padding(.top, 8)
                .padding(.bottom, 14)
            case .done(let letter):
                LetterBody(account: account, card: card, letter: letter, onPerson: onPerson) { always in
                    if always { core.setPicturesFrom(sender: letter.from.address, isOn: true) }
                    showsPictures = true
                }
            }
        }
        .task(
            id: Asked(
                going: card.going, problem: card.problem, showsPictures: showsPictures, paper: palette.paper, tries: tries)
        ) {
            do {
                answer = .done(
                    try await core.letter(
                        account: account, message: card.id, paper: palette.paper, showsPictures: showsPictures))
            } catch let MailError.Refused(text, _, _) {
                answer = .failed(text)
            } catch {
                // It was folded or closed before the answer came.
            }
        }
    }
}

private struct LetterBody: View {
    let account: String
    let card: CardView
    let letter: LetterView
    let onPerson: (PersonView) -> Void
    let onPictures: (_ always: Bool) -> Void

    @State private var held: String?
    @Environment(\.core) private var core
    @Environment(\.phone) private var phone
    @Environment(\.palette) private var palette
    @Environment(\.times) private var times
    @Environment(\.letterPage) private var letterPage

    private func follow(_ address: String) {
        if address.lowercased().hasPrefix("mailto:") {
            core.writeToLink(link: address)
        } else {
            phone.openLink(address)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Details(letter: letter, onPerson: onPerson)
            notes
            if letter.hasHiddenPictures { Pictures(letter: letter, onShow: onPictures) }
            letterPage(
                LetterPage(
                    document: letter.document, mayLoad: !letter.hasHiddenPictures,
                    // One that may be a trick says where a link leads before it goes there.
                    onLink: { if letter.warning == nil { follow($0) } else { held = $0 } }, onHold: { held = $0 })
            )
            .background(letter.isWhite ? Color.white : .clear)
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .padding(.horizontal, letter.isWhite ? 8 : 10)
            if !letter.files.isEmpty {
                Flow {
                    ForEach(letter.files, id: \.index) { FileChip(account: account, message: card.id, file: $0) }
                }
                .padding(.horizontal, 10)
                .padding(.top, 10)
            }
            if letter.isDelivered {
                HStack(spacing: 6) {
                    RunovaIcon(glyph: RunovaIcons.doneAll, size: 12, color: palette.success)
                    RunovaText("Delivered", style: RunovaType.small, color: palette.mutedForeground)
                }
                .padding(.leading, 16)
                .padding(.top, 10)
            }
        }
        .padding(.bottom, 12)
        .mailSheet(about: $held, title: { _ in "This link leads to" }) { address in
            RunovaText(address, style: RunovaType.mono, maxLines: 6)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
            SheetRow("Open it", RunovaIcons.external) { follow(address) }
            SheetRow("Copy the address", RunovaIcons.copy) { phone.copy(address) }
        }
    }

    @ViewBuilder private var notes: some View {
        if let at = card.sendAt {
            Note(icon: RunovaIcons.clock, text: "Goes out \(times.full(at)).", color: palette.severityInfo) {
                RunovaChip(text: "Do not send") { core.cancelSending(account: account, message: card.id) }
            }
        }
        if let problem = card.problem {
            Note(icon: RunovaIcons.error, text: "It was not sent. \(problem)", color: palette.destructive) { EmptyView() }
        }
        if let warning = letter.warning {
            Note(icon: RunovaIcons.warning, text: warning, color: palette.warning) { EmptyView() }
        }
        ForEach(letter.failures, id: \.self) { failure in
            Note(icon: RunovaIcons.error, text: "\(failure.address): \(failure.text)", color: palette.destructive) {
                EmptyView()
            }
        }
    }
}

/// A line that says something about the letter before it is read.
private struct Note<Trailing: View>: View {
    let icon: String
    let text: String
    let color: Color
    @ViewBuilder let trailing: () -> Trailing

    var body: some View {
        HStack(spacing: 10) {
            RunovaIcon(glyph: icon, size: 14, color: color)
            RunovaText(text, style: RunovaType.small)
            Spacer(minLength: 0)
            trailing()
        }
        .padding(.leading, 12)
        .padding(.trailing, 8)
        .padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: 12).fill(color.opacity(0.12)))
        .padding(.horizontal, 10)
        .padding(.bottom, 8)
    }
}

private struct Pictures: View {
    let letter: LetterView
    let onShow: (_ always: Bool) -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            RunovaText(
                "Pictures from the internet are not shown, so the sender does not learn that you read this.",
                style: RunovaType.small, color: palette.mutedForeground)
            Flow(spacing: 8, lineSpacing: 6) {
                RunovaChip(text: "Show them", icon: RunovaIcons.image, tone: .primary) { onShow(false) }
                if letter.warning == nil { RunovaChip(text: "Always from \(letter.from.name)") { onShow(true) } }
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 12).fill(palette.foreground.opacity(0.05)))
        .padding(.horizontal, 10)
        .padding(.bottom, 8)
    }
}

/// Everybody it went to, behind a tap.
private struct Details: View {
    let letter: LetterView
    let onPerson: (PersonView) -> Void

    @State private var isOpen = false
    @Environment(\.palette) private var palette
    @Environment(\.times) private var times

    private var lines: [(title: String, people: [PersonView])] {
        [("From", [letter.from]), ("Reply to", letter.replyTo), ("To", letter.to), ("Cc", letter.cc), ("Bcc", letter.bcc)]
            .filter { !$0.1.isEmpty }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Button {
                withAnimation(.easeOut(duration: 0.2)) { isOpen.toggle() }
            } label: {
                RunovaText(isOpen ? "Less" : "Details", style: RunovaType.smallMedium, color: palette.primary)
                    .padding(.vertical, 4)
                    .padding(.horizontal, 2)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if isOpen {
                ForEach(lines, id: \.title) { line in
                    HStack(alignment: .top, spacing: 8) {
                        RunovaText(line.title, style: RunovaType.small, color: palette.mutedForeground)
                            .frame(width: 54, alignment: .leading)
                            .padding(.top, 6)
                        VStack(alignment: .leading, spacing: 0) {
                            ForEach(line.people, id: \.address) { person in
                                Button {
                                    onPerson(person)
                                } label: {
                                    RunovaText(person.whole, style: RunovaType.small)
                                        .padding(.vertical, 6)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                RunovaText(times.full(letter.sentAt), style: RunovaType.small, color: palette.mutedForeground)
                    .padding(.vertical, 4)
            }
        }
        .padding(.leading, 62)
        .padding(.trailing, 12)
        .padding(.bottom, 8)
    }
}

private struct FileChip: View {
    let account: String
    let message: String
    let file: FileView

    @State private var menu: FileView?
    @StateObject private var asking = Asking()
    @Environment(\.core) private var core
    @Environment(\.phone) private var phone
    @Environment(\.palette) private var palette

    private func fetch(_ then: @escaping @MainActor (FileOnPhone) -> Void) {
        asking.ask { then(try await core.file(account: account, message: message, index: file.index)) }
    }

    var body: some View {
        HStack(spacing: 10) {
            HStack(spacing: 10) {
                if asking.isBusy {
                    Spinner().frame(width: 34, height: 34)
                } else {
                    RunovaIconTile(icon: file.kind.icon, size: 34)
                }
                VStack(alignment: .leading, spacing: 0) {
                    RunovaText(file.name, style: RunovaType.label, maxLines: 1)
                    RunovaText(
                        asking.problem ?? sizeText(file.size), style: RunovaType.caption,
                        color: asking.problem == nil ? palette.mutedForeground : palette.destructive, maxLines: 2)
                }
            }
            .contentShape(Rectangle())
            .onTapGesture { fetch { phone.open($0) } }
            .onLongPressGesture(minimumDuration: 0.4) { menu = file }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { fetch { phone.open($0) } }
            RoundButton(icon: RunovaIcons.more, label: "More for \(file.name)", isPlain: true) { menu = file }
        }
        .padding(.leading, 8)
        .padding(.trailing, 2)
        .frame(minHeight: 52)
        .background(RoundedRectangle(cornerRadius: 14).fill(palette.foreground.opacity(0.05)))
        .frame(maxWidth: 260, alignment: .leading)
        .fixedSize(horizontal: true, vertical: false)
        .mailSheet(about: $menu, title: \.name) { _ in
            SheetRow("Open", RunovaIcons.external) { fetch { phone.open($0) } }
            SheetRow("Save on this phone", RunovaIcons.download) { fetch { phone.save($0) } }
            SheetRow("Share", RunovaIcons.share) { fetch { phone.share($0) } }
        }
    }
}

/// What can be done to one letter alone.
private struct LetterMenu: View {
    let account: String
    let card: CardView
    let can: Can

    @State private var menu: CardView?
    @StateObject private var asking = Asking()
    @Environment(\.core) private var core
    @Environment(\.phone) private var phone

    private func act(_ action: Action) { core.actOnLetter(account: account, message: card.id, action: action) }

    private func answer(_ kind: AnswerKind) { core.answer(account: account, message: card.id, kind: kind) }

    var body: some View {
        Group {
            if asking.isBusy {
                Spinner().frame(width: 44, height: 44)
            } else {
                RoundButton(icon: RunovaIcons.more, label: "More for this message", isPlain: true) { menu = card }
            }
        }
        .mailSheet(about: $menu, title: { _ in "This message" }) { _ in
            SheetRow("Reply", RunovaIcons.reply) { answer(.reply) }
            SheetRow("Reply to all", RunovaIcons.replyAll) { answer(.replyAll) }
            SheetRow("Forward", RunovaIcons.passOn) { answer(.forward) }
            if can.mark {
                SheetRow("Mark as unread", RunovaIcons.envelope) { act(.unread) }
                SheetRow(card.isStarred ? "Remove the star" : "Star", RunovaIcons.star) {
                    act(card.isStarred ? .unstar : .star)
                }
            }
            SheetRow("Save as a file", RunovaIcons.download) {
                asking.ask { phone.save(try await core.original(account: account, message: card.id)) }
            }
            if can.trash { SheetRow("Move to the trash", RunovaIcons.trash, isDanger: true) { act(.trash) } }
            if can.delete { SheetRow("Delete for good", RunovaIcons.trash, isDanger: true) { act(.delete) } }
        }
    }
}

extension View {
    /// Somebody, and what there is to do with their address.
    func personSheet(account: String, person: Binding<PersonView?>) -> some View {
        modifier(PersonSheet(account: account, person: person))
    }
}

private struct PersonSheet: ViewModifier {
    let account: String
    @Binding var person: PersonView?

    @State private var blocking: PersonView?
    @StateObject private var asking = Asking()
    @Environment(\.core) private var core
    @Environment(\.phone) private var phone
    @Environment(\.palette) private var palette

    func body(content: Content) -> some View {
        content
            .mailSheet(about: $person, title: { $0.name.isEmpty ? "Address" : $0.name }) { shown in
                HStack(spacing: 12) {
                    RunovaAvatar(initials: shown.initials, tone: Int(shown.tone), size: 48)
                    RunovaText(shown.address, color: palette.mutedForeground)
                }
                .padding(.horizontal, 10)
                .padding(.top, 4)
                .padding(.bottom, 10)
                SheetRow("Write to them", RunovaIcons.edit) {
                    core.write(to: [PersonInput(name: shown.name, address: shown.address)], subject: "", text: "")
                }
                SheetRow("Show their mail", RunovaIcons.search) { core.search(text: "from:\(shown.address)") }
                SheetRow("Copy the address", RunovaIcons.copy) { phone.copy(shown.address) }
                if !shown.isMe { SheetRow("Block", RunovaIcons.ban, isDanger: true) { blocking = shown } }
            }
            .mailDialog(
                about: $blocking, title: { "Block \($0.address)?" },
                detail: { _ in "What they send from now on goes to spam. You can take that back in the settings." },
                action: "Block"
            ) { shown in
                asking.ask { try await core.saveSender(account: account, sender: shown.address, allow: false) }
            }
    }
}
