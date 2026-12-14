import SwiftUI
import UserNotifications

@main
struct RunovaMailApp: App {
    @UIApplicationDelegateAdaptor(MailDelegate.self) private var delegate
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            Root(model: delegate.model, lock: delegate.lock)
                .onAppear {
                    Task.detached(priority: .background) {
                        Copies().tidy()
                        SharedInbox.ofTheGroup()?.tidy()
                    }
                }
                .onChange(of: phase) { phase in
                    switch phase {
                    case .active:
                        delegate.lock.returned()
                        // All of it is in the app.
                        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
                        delegate.model.resume()
                    case .background:
                        delegate.lock.left()
                        delegate.model.pause()
                    default: break
                    }
                }
                .overlay {
                    // What the app switcher shows of a locked app.
                    if phase != .active && delegate.lock.isOn { Cover() }
                }
        }
    }
}

private struct Root: View {
    @ObservedObject var model: MailModel
    @ObservedObject var lock: AppLock

    /// The letter that was open, as `account/id`, for when the phone ends the app in between.
    @SceneStorage("letter") private var kept = ""
    @State private var phone: MailPhone?
    @State private var isBack = false
    @Environment(\.colorScheme) private var scheme
    @Environment(\.scenePhase) private var phase

    var body: some View {
        RunovaTheme(dark: scheme == .dark) {
            if let core = model.core, let phone {
                MailRoot(view: model.view, lock: lock.state, core: core, phone: phone, version: model.version)
            } else {
                Starting(hasFailed: model.hasFailed)
            }
        }
        .onAppear {
            // The core starts with the app, before there is a screen.
            if phone == nil, let core = model.core { phone = MailPhone(core: core, lock: lock) }
            follow(model.view)
        }
        .onChange(of: model.view) { follow($0) }
        .onChange(of: phase) { if $0 == .active { writeShared() } }
        .onOpenURL { url in
            switch Wanted(url) {
            case .letter(let link): model.core?.writeToLink(link: link)
            case .signedIn(let link): model.core?.pushCallback(url: link)
            case .shared: writeShared()
            case nil: break
            }
        }
    }

    private func follow(_ view: MailView?) {
        guard let view, view.mailbox != nil else { return }
        if isBack {
            kept = letterToKeep(view.composer).map { "\($0.account)/\($0.thread)" } ?? ""
        } else {
            isBack = true
            goOn(view)
        }
    }

    /// Opens the letter again that somebody was writing, or the one they shared something into.
    private func goOn(_ view: MailView) {
        let at = kept.split(separator: "/").map(String.init)
        if at.count == 2, view.composer == nil, !model.wasLed { model.core?.editDraft(account: at[0], draft: at[1]) }
        writeShared()
    }

    /// What was shared waits for an account to send it from.
    private func writeShared() {
        guard model.view?.mailbox != nil, let core = model.core, let phone, let inbox = SharedInbox.ofTheGroup() else {
            return
        }
        for letter in inbox.take() {
            core.write(to: [], subject: "", text: letter.text)
            phone.attach(letter.files)
        }
    }
}

private struct Starting: View {
    let hasFailed: Bool

    @Environment(\.palette) private var palette

    var body: some View {
        ZStack {
            palette.card.ignoresSafeArea()
            if hasFailed {
                RunovaEmptyState(
                    icon: RunovaIcons.warning, title: "Your mail could not be opened",
                    detail: "Make some room on this phone, then open Runova Mail again.", tone: .warning)
            } else {
                MailLogo(size: 112)
            }
        }
    }
}

private struct Cover: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        (scheme == .dark ? RunovaTokens.dark : RunovaTokens.light).card.ignoresSafeArea()
    }
}
