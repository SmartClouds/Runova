import SwiftUI

/// What the screens can ask for. Everything about mail is decided in the Rust core.
struct MailIntents {
    var startSignIn: () -> Void = {}
    var signInAgain: (String) -> Void = { _ in }
    var cancelSignIn: () -> Void = {}
    var back: () -> Void = {}
    var submitEmail: (String) -> Void = { _ in }
    var submitServer: (String) -> Void = { _ in }
    var submitPassword: (String) -> Void = { _ in }
    var submitCode: (String) -> Void = { _ in }
    var submitNewPassword: (String) -> Void = { _ in }
    var switchAccount: (String) -> Void = { _ in }
    var signOut: (String) -> Void = { _ in }
    var lock = LockIntents()
}

struct LockIntents {
    var unlock: () -> Void = {}
    var turn: (Bool) -> Void = { _ in }
}

struct LockState: Equatable {
    var isOn = false
    var isLocked = false
    var problem: String?
}

struct MailRoot: View {
    let view: MailView?
    let lock: LockState
    let intents: MailIntents
    let version: String

    @Environment(\.palette) private var palette

    var body: some View {
        ZStack {
            palette.card.ignoresSafeArea()
            if lock.isLocked {
                // Nothing behind the lock is drawn, so nothing reaches VoiceOver either.
                LockView(intents: intents.lock)
            } else if let view {
                if let signIn = view.signIn {
                    SignInScreen(view: signIn, intents: intents)
                        .transition(.opacity.combined(with: .scale(scale: 0.97)))
                } else {
                    AccountsView(accounts: view.accounts, lock: lock, intents: intents, version: version)
                        .transition(.opacity.combined(with: .scale(scale: 0.97)))
                }
            } else {
                MailLogo(size: 112)
            }
        }
        .animation(.easeOut(duration: 0.22), value: view?.signIn != nil)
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

private struct LockView: View {
    let intents: LockIntents

    var body: some View {
        VStack(spacing: 0) {
            MailLogo(size: 112)
            RunovaText("Runova Mail is locked", style: RunovaType.heading, alignment: .center).padding(.top, 8)
            RunovaButton(text: "Unlock", icon: RunovaIcons.fingerprint, wide: true, action: intents.unlock)
                .frame(maxWidth: 280)
                .padding(.top, 24)
        }
        .padding(32)
        // The phone's own prompt opens by itself. The button is for after it was sent away.
        .onAppear(perform: intents.unlock)
    }
}
