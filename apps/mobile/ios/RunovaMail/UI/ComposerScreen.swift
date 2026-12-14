import SwiftUI

/// The three fields for people of one letter, as they are filled in.
@MainActor
private final class Recipients: ObservableObject {
    let to: PeopleState
    let cc: PeopleState
    let bcc: PeopleState

    init(_ view: ComposerView, _ core: any MailCoreProtocol) {
        to = PeopleState(view.to) { core.setPeople(field: .to, people: $0) }
        cc = PeopleState(view.cc) { core.setPeople(field: .cc, people: $0) }
        bcc = PeopleState(view.bcc) { core.setPeople(field: .bcc, people: $0) }
    }

    func commit() {
        for field in [to, cc, bcc] { field.commit() }
    }
}

/// A letter somebody writes. Every change goes to the core, which keeps it.
struct ComposerScreen: View {
    let view: ComposerView

    @Environment(\.core) private var core

    var body: some View {
        // Filled in again only when the core says that the fields start over.
        Composer(view: view, recipients: Recipients(view, core)).id("\(view.account) \(view.id) \(view.revision)")
    }
}

private struct Composer: View {
    let view: ComposerView

    @StateObject private var recipients: Recipients
    @StateObject private var handle = EditorHandle()
    @State private var sheet: ComposerSheet?
    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    init(view: ComposerView, recipients: @autoclosure @escaping () -> Recipients) {
        self.view = view
        _recipients = StateObject(wrappedValue: recipients())
    }

    private func close() {
        recipients.commit()
        core.closeComposer()
    }

    private func send(at moment: Int64?) {
        recipients.commit()
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        core.send(at: moment)
    }

    var body: some View {
        VStack(spacing: 0) {
            Bar(view: view, onClose: close, onSheet: { sheet = $0 }, onSend: { send(at: nil) })
            RunovaIsland {
                if view.isLoading {
                    VStack(alignment: .leading, spacing: 18) {
                        ForEach([0.5, 0.4, 0.7, 0.95, 0.85], id: \.self) { SkeletonLine(part: CGFloat($0)) }
                    }
                    .shimmer()
                    .padding(18)
                    Spacer(minLength: 0)
                } else {
                    Letter(view: view, recipients: recipients, handle: handle) { sheet = .from }
                    EditorBar(handle: handle).padding(.vertical, 2).background(palette.card.opacity(0.6))
                }
            }
            .padding(.bottom, 6)
        }
        .composerSheets($sheet, view: view, onSend: { send(at: $0) })
        .modifier(Doubts(doubt: view.doubt))
    }
}

private struct Bar: View {
    let view: ComposerView
    let onClose: () -> Void
    let onSheet: (ComposerSheet) -> Void
    let onSend: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 0) {
            RoundButton(icon: RunovaIcons.close, label: "Close and keep as a draft", action: onClose)
            RunovaText(view.state.words, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                .padding(.horizontal, 8)
                .id(view.state.words)
                .transition(.opacity)
                .animation(.easeOut(duration: 0.2), value: view.state)
            Spacer(minLength: 0)
            RoundButton(icon: RunovaIcons.attach, label: "Attach", isPlain: true, isEnabled: !view.isLoading) {
                onSheet(.attach)
            }
            RoundButton(icon: RunovaIcons.more, label: "More", isPlain: true, isEnabled: !view.isLoading) {
                onSheet(.more)
            }
            Button(action: onSend) {
                HStack(spacing: 8) {
                    RunovaIcon(glyph: RunovaIcons.send, size: 13, color: palette.primaryForeground)
                    RunovaText("Send", style: RunovaType.label.weight(600), color: palette.primaryForeground).fixedSize()
                }
                .padding(.horizontal, 16)
                .frame(height: 40)
                .background(Capsule().fill(palette.primary.opacity(view.isLoading ? 0.4 : 1)))
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .disabled(view.isLoading)
            .padding(.leading, 4)
            .keyboardShortcut(.return, modifiers: .command)
        }
        .padding(.leading, 6)
        .padding(.trailing, 10)
        .frame(height: 56)
    }
}

private struct Hairline: View {
    @Environment(\.palette) private var palette

    var body: some View {
        Rectangle().fill(palette.border.opacity(0.7)).frame(height: 1).padding(.horizontal, 16)
    }
}

private struct Letter: View {
    private enum Place { case to, cc, bcc, subject }

    let view: ComposerView
    @ObservedObject var recipients: Recipients
    let handle: EditorHandle
    let onFrom: () -> Void

    @State private var showsAll: Bool
    @State private var subject: String
    @State private var place: Place?
    @FocusState private var isInSubject: Bool
    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    init(view: ComposerView, recipients: Recipients, handle: EditorHandle, onFrom: @escaping () -> Void) {
        self.view = view
        self.recipients = recipients
        self.handle = handle
        self.onFrom = onFrom
        _showsAll = State(initialValue: !view.cc.isEmpty || !view.bcc.isEmpty)
        _subject = State(initialValue: view.subject)
    }

    private func focus(_ at: Place) -> (Bool) -> Void {
        { isIn in if isIn { place = at } else if place == at { place = nil } }
    }

    private func goToSubject() {
        place = .subject
        isInSubject = true
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Troubles(view: view)
                if view.identities.count > 1 { from }
                PeopleField(
                    title: "To", state: recipients.to, isFocused: place == .to, onFocus: focus(.to),
                    onNext: { if showsAll { place = .cc } else { goToSubject() } }
                ) {
                    if !showsAll {
                        RoundButton(icon: RunovaIcons.down, label: "Show Cc and Bcc", isPlain: true) {
                            withAnimation(.easeOut(duration: 0.2)) { showsAll = true }
                        }
                    }
                }
                Hairline()
                if showsAll {
                    PeopleField(
                        title: "Cc", state: recipients.cc, isFocused: place == .cc, onFocus: focus(.cc),
                        onNext: { place = .bcc })
                    Hairline()
                    PeopleField(
                        title: "Bcc", state: recipients.bcc, isFocused: place == .bcc, onFocus: focus(.bcc),
                        onNext: goToSubject)
                    Hairline()
                }
                subjectField
                Hairline()
                RichEditor(text: view.text, revision: view.revision, handle: handle, placeholder: "Write something…") {
                    core.setText(text: $0)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 14)
                AttachedFiles(view: view)
                BelowText(view: view)
                // Pressing the empty rest of the page is pressing the text.
                Color.clear.frame(height: 160).contentShape(Rectangle()).onTapGesture { handle.focus() }
                    .accessibilityHidden(true)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .onAppear {
            // An answer knows who it is for, so the cursor goes where the words go.
            if view.to.isEmpty { place = .to } else { DispatchQueue.main.async { handle.focus() } }
        }
        .onChange(of: isInSubject) { focus(.subject)($0) }
    }

    private var from: some View {
        VStack(spacing: 0) {
            Button(action: onFrom) {
                HStack(spacing: 0) {
                    RunovaText("From", color: palette.mutedForeground, maxLines: 1).frame(width: 44, alignment: .leading)
                    RunovaText(view.from ?? "", maxLines: 1)
                    Spacer(minLength: 8)
                    RunovaIcon(glyph: RunovaIcons.down, size: 11, color: palette.mutedForeground)
                }
                .padding(.horizontal, 16)
                .frame(minHeight: 48)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Hairline()
        }
    }

    private var subjectField: some View {
        ZStack(alignment: .leading) {
            if subject.isEmpty { RunovaText("Subject", style: RunovaType.title, color: palette.mutedForeground) }
            TextField("", text: $subject)
                .focused($isInSubject)
                .font(RunovaType.title.font)
                .foregroundColor(palette.foreground)
                .tint(palette.primary)
                .submitLabel(.next)
                .onSubmit { handle.focus() }
                .accessibilityLabel("Subject")
        }
        .padding(.horizontal, 16)
        .frame(minHeight: 48)
        .onChange(of: subject) { core.setSubject(subject: $0) }
    }
}

/// What stands in the way, with what there is to do about it.
private struct Troubles: View {
    let view: ComposerView

    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    var body: some View {
        VStack(spacing: 0) {
            if view.state == .conflict {
                Trouble(text: "This draft was changed on another device too.", color: palette.warning) {
                    RunovaChip(text: "Keep this one", tone: .primary) { core.keepMine() }
                    RunovaChip(text: "Take the other") { core.takeTheirs() }
                }
            } else if view.state == .gone {
                Trouble(text: "This draft was sent or thrown away on another device.", color: palette.warning) {
                    RunovaChip(text: "Go on as a new one", tone: .primary) { core.startAnew() }
                }
            }
            if let problem = view.problem {
                Trouble(text: problem, color: palette.destructive) { EmptyView() }.id(problem)
            }
        }
        .animation(.easeOut(duration: 0.2), value: view.problem)
    }
}

private struct Trouble<Actions: View>: View {
    let text: String
    let color: Color
    @ViewBuilder let actions: () -> Actions

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 10) {
                RunovaIcon(glyph: RunovaIcons.warning, size: 13, color: color).padding(.top, 2)
                RunovaText(text, style: RunovaType.label)
                Spacer(minLength: 0)
            }
            if Actions.self != EmptyView.self { HStack(spacing: 8) { actions() } }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
        .background(color.opacity(0.12))
        .transition(.opacity)
        .onAppear { UIAccessibility.post(notification: .announcement, argument: text) }
    }
}

private struct AttachedFiles: View {
    let view: ComposerView

    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    var body: some View {
        if !view.files.isEmpty || view.takesFilesAlong {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(view.files, id: \.key, content: row)
                if view.takesFilesAlong {
                    HStack(spacing: 10) {
                        Spinner(size: 14)
                        RunovaText("The files come along…", style: RunovaType.small, color: palette.mutedForeground)
                    }
                    .padding(8)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
        }
    }

    private func row(_ file: ComposerFileView) -> some View {
        HStack(spacing: 10) {
            if file.isWaiting {
                Spinner().frame(width: 34, height: 34)
            } else {
                RunovaIconTile(icon: file.kind.icon, size: 34)
            }
            VStack(alignment: .leading, spacing: 0) {
                RunovaText(file.name, style: RunovaType.label, maxLines: 1)
                RunovaText(
                    file.isWaiting ? "\(sizeText(file.size)), on its way" : sizeText(file.size), style: RunovaType.caption,
                    color: palette.mutedForeground)
            }
            Spacer(minLength: 0)
            RoundButton(icon: RunovaIcons.close, label: "Take \(file.name) off", isPlain: true) {
                core.detach(key: file.key)
            }
        }
        .padding(.leading, 8)
        .padding(.trailing, 2)
        .frame(minHeight: 52)
        .background(RoundedRectangle(cornerRadius: 14).fill(palette.foreground.opacity(0.05)))
    }
}

/// The signature and the letter it answers, as they go out.
private struct BelowText: View {
    private struct Asked: Hashable {
        let from: String?
        let hasKept: Bool
        let hasQuote: Bool
        let paper: Paper
    }

    let view: ComposerView

    @State private var below: Below?
    @Environment(\.core) private var core
    @Environment(\.phone) private var phone
    @Environment(\.palette) private var palette
    @Environment(\.letterPage) private var letterPage

    var body: some View {
        if view.hasKept || view.hasQuote {
            VStack(alignment: .leading, spacing: 0) {
                if let below {
                    letterPage(
                        LetterPage(
                            document: below.document, mayLoad: false, onLink: { phone.openLink($0) }, onHold: { _ in })
                    )
                    .background(below.isWhite ? Color.white : .clear)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    // In line with the text above it.
                    .padding(.horizontal, below.isWhite ? 0 : 8)
                }
                if view.hasQuote {
                    RunovaChip(text: "Leave out the message below", icon: RunovaIcons.close) { core.removeQuote() }
                        .padding(8)
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
            .task(id: Asked(from: view.from, hasKept: view.hasKept, hasQuote: view.hasQuote, paper: palette.paper)) {
                below = try? await core.below(paper: palette.paper)
            }
        }
    }
}

private enum ComposerSheet {
    case attach, more, later, another, from

    var title: String {
        switch self {
        case .attach: return "Attach"
        case .more: return "This message"
        case .later: return "Send later"
        case .another: return "Another time"
        case .from: return "Send from"
        }
    }
}

extension View {
    fileprivate func composerSheets(
        _ open: Binding<ComposerSheet?>, view: ComposerView, onSend: @escaping (Int64) -> Void
    ) -> some View {
        mailSheet(about: open, title: \.title) { sheet in
            ComposerChoices(open: open, sheet: sheet, view: view, onSend: onSend)
        }
    }
}

private struct ComposerChoices: View {
    @Binding var open: ComposerSheet?
    let sheet: ComposerSheet
    let view: ComposerView
    let onSend: (Int64) -> Void

    @Environment(\.core) private var core
    @Environment(\.phone) private var phone
    @Environment(\.times) private var times

    var body: some View {
        switch sheet {
        case .attach:
            SheetRow("Files", RunovaIcons.file) { phone.pickFiles() }
            SheetRow("Photos and videos", RunovaIcons.image) { phone.pickPhotos() }
            SheetRow("Take a photo", RunovaIcons.camera) { phone.takePhoto() }
        case .more:
            SheetRow("Send later", RunovaIcons.clock, leaves: false) { open = .later }
            SheetRow("Throw it away", RunovaIcons.trash, isDanger: true) { core.discardDraft() }
        case .later:
            ForEach(times.later(), id: \.at) { one in
                SheetRow(one.name, RunovaIcons.clock, detail: times.full(one.at)) { onSend(one.at) }
            }
            SheetRow("Another time", RunovaIcons.calendar, leaves: false) { open = .another }
        case .another:
            AnotherTime(now: times.date(times.now()), onSend: onSend)
        case .from:
            ForEach(view.identities, id: \.address) { one in
                SheetRow(one.address, detail: one.name.isEmpty ? nil : one.name, isOn: one.address == view.from) {
                    core.setFrom(address: one.address)
                }
            }
        }
    }
}

/// A day and an hour somebody picks.
private struct AnotherTime: View {
    let now: Date
    let onSend: (Int64) -> Void

    @State private var at: Date
    @Environment(\.palette) private var palette
    @Environment(\.leaveSheet) private var leaveSheet

    init(now: Date, onSend: @escaping (Int64) -> Void) {
        self.now = now
        self.onSend = onSend
        _at = State(initialValue: now.addingTimeInterval(60 * 60))
    }

    var body: some View {
        VStack(spacing: 12) {
            DatePicker("When", selection: $at, in: now...)
                .datePickerStyle(.graphical)
                .labelsHidden()
                .tint(palette.primary)
            RunovaButton(text: "Send it then", icon: RunovaIcons.clock, wide: true) {
                leaveSheet { onSend(Int64(at.timeIntervalSince1970 * 1000)) }
            }
        }
        .padding(.horizontal, 10)
    }
}

/// Asks what the core is not sure about before it sends.
private struct Doubts: ViewModifier {
    let doubt: Doubt?

    @State private var asked: Doubt?
    @Environment(\.core) private var core

    func body(content: Content) -> some View {
        content
            .onAppear { asked = doubt }
            .onChange(of: doubt) { asked = $0 }
            .mailDialog(
                about: $asked,
                title: { $0 == .noSubject ? "Send it without a subject?" : "Did you forget the file?" },
                detail: {
                    $0 == .noSubject
                        ? "People find it more easily with one." : "You write about a file, and none is attached."
                },
                action: "Send it", cancel: "Go back", isDanger: false, onCancel: { core.answerDoubt(sends: false) }
            ) { _ in core.answerDoubt(sends: true) }
    }
}
