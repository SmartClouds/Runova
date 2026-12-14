import SwiftUI

@main
struct RunovaMailApp: App {
    @StateObject private var model = MailModel()
    @StateObject private var lock = AppLock()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            Root(model: model, lock: lock)
                .onAppear {
                    model.start()
                    Task.detached(priority: .background) {
                        Copies().tidy()
                        SharedInbox.ofTheGroup()?.tidy()
                    }
                }
                .onChange(of: phase) { phase in
                    switch phase {
                    case .active:
                        lock.returned()
                        model.resume()
                    case .background:
                        lock.left()
                        model.pause()
                    default: break
                    }
                }
                .overlay {
                    // What the app switcher shows of a locked app.
                    if phase != .active && lock.isOn { Cover() }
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
        .onChange(of: model.core != nil) { _ in
            if let core = model.core { phone = MailPhone(core: core, lock: lock) }
        }
        .onChange(of: model.view) { view in
            guard let view, view.mailbox != nil else { return }
            if isBack {
                kept = letterToKeep(view.composer).map { "\($0.account)/\($0.thread)" } ?? ""
            } else {
                isBack = true
                goOn(view)
            }
        }
        .onChange(of: phase) { if $0 == .active { writeShared() } }
        .onOpenURL { url in
            if url.scheme?.lowercased() == "mailto" {
                model.core?.writeToLink(link: url.absoluteString)
            } else {
                writeShared()
            }
        }
    }

    /// Opens the letter again that somebody was writing, or the one they shared something into.
    private func goOn(_ view: MailView) {
        let at = kept.split(separator: "/").map(String.init)
        if at.count == 2, view.composer == nil { model.core?.editDraft(account: at[0], draft: at[1]) }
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
