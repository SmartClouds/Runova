import SwiftUI

struct LockState: Equatable {
    var isOn = false
    var isLocked = false
    var problem: String?
}

/// From here the list stands beside the conversation.
private let twoPanes: CGFloat = 600

/// And from here the menu beside both.
private let threePanes: CGFloat = 1000

struct MailRoot: View {
    let view: MailView?
    let lock: LockState
    let core: any MailCoreProtocol
    let phone: any Phone
    let version: String
    var times = Times()

    @Environment(\.palette) private var palette

    private enum Shown { case locked, signIn, mail, nothing }

    private var shown: Shown {
        if lock.isLocked { return .locked }
        if view?.signIn != nil { return .signIn }
        return view?.mailbox == nil ? .nothing : .mail
    }

    var body: some View {
        ZStack {
            palette.card.ignoresSafeArea()
            switch shown {
            // Nothing behind the lock is drawn, so nothing reaches VoiceOver either.
            case .locked: LockScreen()
            case .signIn:
                if let signIn = view?.signIn { SignInScreen(view: signIn).transition(Self.change) }
            case .mail:
                if let view, let box = view.mailbox {
                    Desk(view: view, box: box, lock: lock, version: version).transition(Self.change)
                }
            case .nothing: MailLogo(size: 112)
            }
        }
        .animation(.easeOut(duration: 0.22), value: shown)
        .environment(\.givenCore, core)
        .environment(\.givenPhone, phone)
        .environment(\.times, times)
    }

    private static let change = AnyTransition.opacity.combined(with: .scale(scale: 0.97))
}

/// All of the mail: one page on a phone, and side by side where there is room.
private struct Desk: View {
    let view: MailView
    let box: MailboxView
    let lock: LockState
    let version: String

    @State private var showsMenu = false
    @State private var page: String?
    @Environment(\.core) private var core

    private var isCovered: Bool { page != nil || showsMenu || view.composer != nil }

    private var menu: some View {
        MailMenu(
            view: view, box: box, onGo: { showsMenu = false }, onSettings: { page = Settings.home },
            onAccounts: { page = Settings.accounts })
    }

    var body: some View {
        GeometryReader { space in
            let width = space.size.width
            ZStack {
                Group {
                    if width < twoPanes { narrow } else { wide(hasMenu: width >= threePanes) }
                }
                .accessibilityHidden(isCovered)
                if width < threePanes { Drawer(isOpen: $showsMenu) { menu } }
                settings
                Writing(view: view, isWide: width >= twoPanes)
                // Above the buttons that answer a letter, which stay within reach.
                Notice(notice: view.notice)
                    .padding(.bottom, width < twoPanes && !isCovered && view.reader?.answers != nil ? 64 : 0)
            }
        }
        .animation(.easeOut(duration: 0.26), value: page)
        .onChange(of: view.reader?.thread) { thread in
            // What was typed to find it is not typed into any more.
            guard thread != nil else { return }
            UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        }
    }

    /// Everything lies on the list, which stays where it was.
    private var narrow: some View {
        ZStack {
            MailboxScreen(view: view, box: box, onMenu: { showsMenu = true }, onAccounts: { page = Settings.accounts })
                .accessibilityHidden(view.search != nil || view.reader != nil)
            if let search = view.search {
                Pushed(onBack: { core.closeSearch() }) { SearchScreen(search: search, openThread: nil) }
                    .accessibilityHidden(view.reader != nil)
                    .zIndex(1)
            }
            if let reader = view.reader {
                Pushed(onBack: { core.closeThread() }) { ReaderScreen(reader: reader, box: box, isBeside: false) }
                    .zIndex(2)
            }
        }
        .animation(.easeOut(duration: 0.26), value: view.search != nil)
        .animation(.easeOut(duration: 0.26), value: view.reader != nil)
    }

    private func wide(hasMenu: Bool) -> some View {
        HStack(spacing: 0) {
            if hasMenu { menu.frame(width: 260) }
            ZStack {
                if let search = view.search {
                    SearchScreen(search: search, openThread: view.reader?.thread).transition(.opacity)
                } else {
                    MailboxScreen(
                        view: view, box: box, onMenu: hasMenu ? nil : { showsMenu = true },
                        onAccounts: { page = Settings.accounts }
                    )
                    .transition(.opacity)
                }
            }
            .frame(width: hasMenu ? 380 : 320)
            ZStack {
                if let reader = view.reader {
                    ReaderScreen(reader: reader, box: box, isBeside: true).transition(.opacity)
                } else {
                    RunovaEmptyState(
                        icon: RunovaIcons.envelopeOpen, title: "Nothing open",
                        detail: "Choose a conversation to read it here."
                    )
                    .transition(.opacity)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .animation(.easeOut(duration: 0.18), value: view.search != nil)
        .animation(.easeOut(duration: 0.18), value: view.reader != nil)
    }

    private var settings: some View {
        ZStack {
            let open = pages(to: page)
            ForEach(open, id: \.self) { name in
                Pushed(onBack: { page = above(name) }) {
                    SettingsPage(name: name, view: view, box: box, lock: lock, version: version) { page = $0 }
                }
                .accessibilityHidden(name != open.last || view.composer != nil)
                .zIndex(Double(name.count))
            }
        }
    }
}

/// The letter somebody writes comes up over everything else. On a wide screen it is a sheet in the middle.
private struct Writing: View {
    let view: MailView
    let isWide: Bool

    @Environment(\.palette) private var palette

    var body: some View {
        ZStack {
            if let composer = view.composer {
                if isWide {
                    Color.black.opacity(0.5).ignoresSafeArea().transition(.opacity).accessibilityHidden(true)
                    ComposerScreen(view: composer)
                        .background(palette.card)
                        .clipShape(RoundedRectangle(cornerRadius: 22))
                        .frame(maxWidth: 760)
                        .padding(24)
                        .accessibilityAddTraits(.isModal)
                        .transition(.offset(y: 120).combined(with: .opacity))
                } else {
                    ComposerScreen(view: composer)
                        .background(palette.card.ignoresSafeArea())
                        .accessibilityAddTraits(.isModal)
                        .transition(.move(edge: .bottom))
                }
            }
        }
        .animation(.easeOut(duration: 0.28), value: view.composer != nil)
    }
}

/// What was done, for a moment, with the way to take it back.
private struct Notice: View {
    let notice: NoticeView?

    var body: some View {
        ZStack(alignment: .bottom) {
            Color.clear.allowsHitTesting(false)
            if let notice {
                NoticeBar(notice: notice)
                    .id(notice.id)
                    .transition(
                        .asymmetric(
                            insertion: .move(edge: .bottom).combined(with: .opacity),
                            removal: .scale(scale: 0.96).combined(with: .opacity)))
            }
        }
        .animation(.easeOut(duration: 0.24), value: notice?.id)
    }
}

private struct NoticeBar: View {
    let notice: NoticeView

    @State private var isRunning = false
    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    private func button(_ text: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            RunovaText(text, style: RunovaType.label.weight(700), color: palette.background, maxLines: 1)
                .fixedSize()
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    var body: some View {
        HStack(spacing: 10) {
            if notice.isProblem { RunovaIcon(glyph: RunovaIcons.warning, size: 14, color: palette.background) }
            RunovaText(notice.text, style: RunovaType.label, color: palette.background, maxLines: 3)
                .padding(.vertical, 10)
            Spacer(minLength: 0)
            HStack(spacing: 0) {
                if notice.canUndo { button("Undo") { core.undo() } }
                button(notice.canUndo ? "Hide" : "Close") { core.dismissNotice(id: notice.id) }
            }
        }
        .padding(.leading, 16)
        .padding(.trailing, 4)
        .frame(minHeight: 52)
        .background(palette.foreground)
        .overlay(alignment: .top) {
            if notice.canUndo {
                Rectangle().fill(palette.primary).frame(height: 3)
                    .scaleEffect(x: isRunning ? 0 : 1, anchor: .leading)
                    .animation(.linear(duration: Double(notice.seconds)), value: isRunning)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .shadow(color: .black.opacity(0.25), radius: 12, y: 4)
        .frame(maxWidth: 520)
        .padding(14)
        .onAppear {
            isRunning = true
            UIAccessibility.post(notification: .announcement, argument: notice.text)
        }
        .task {
            // Longer for somebody who has to find the button first.
            let isSlow = UIAccessibility.isVoiceOverRunning || UIAccessibility.isSwitchControlRunning
            let seconds = isSlow ? max(Double(notice.seconds) * 2, 20) : Double(notice.seconds)
            try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            if !Task.isCancelled { core.dismissNotice(id: notice.id) }
        }
    }
}

struct MailLogo: View {
    let size: CGFloat

    @Environment(\.colorScheme) private var scheme

    private var image: UIImage? {
        Bundle.main.url(
            forResource: scheme == .dark ? "mail_logo" : "mail_logo_light", withExtension: "png", subdirectory: "mail"
        )
        .flatMap { UIImage(contentsOfFile: $0.path) }
    }

    var body: some View {
        Group {
            if let image { Image(uiImage: image).resizable().scaledToFit() }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

private struct LockScreen: View {
    @Environment(\.phone) private var phone

    var body: some View {
        VStack(spacing: 0) {
            MailLogo(size: 112)
            RunovaText("Runova Mail is locked", style: RunovaType.heading, alignment: .center).padding(.top, 8)
            RunovaButton(text: "Unlock", icon: RunovaIcons.fingerprint, wide: true) { phone.unlock() }
                .frame(maxWidth: 280)
                .padding(.top, 24)
        }
        .padding(32)
        // The phone's own prompt opens by itself. The button is for after it was sent away.
        .onAppear { phone.unlock() }
    }
}
