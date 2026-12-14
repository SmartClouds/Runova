import SwiftUI

/// What one step of the sign-in says and asks for.
private struct StepText {
    let title: String
    var detail = ""
    let field: String
    let example: String
    let action: String
    let busy: String
    let icon: String
    var keyboard: UIKeyboardType = .default
    var content: UITextContentType?
    var secure = false
    let send: (String) -> Void

    init(_ view: SignInView, _ core: any MailCoreProtocol) {
        switch view.step {
        case .email:
            title = "Sign in to your mail"
            detail = "Your mail stays on your own server. This app talks to it directly."
            field = "Email address"
            example = "you@example.com"
            action = "Continue"
            busy = "Looking for your server…"
            icon = RunovaIcons.envelope
            keyboard = .emailAddress
            content = .username
            send = { core.submitEmail(email: $0) }
        case .server:
            title = "Where is your mail server?"
            detail =
                "There is none at the usual address for \(view.email). Enter the address you open your mail at in a browser."
            field = "Server address"
            example = "mail.example.com"
            action = "Continue"
            busy = "Looking for your server…"
            icon = RunovaIcons.server
            keyboard = .URL
            content = .URL
            send = { core.submitServer(address: $0) }
        case .password:
            title = "Enter your password"
            field = "Password"
            example = "Password"
            action = "Sign in"
            busy = "Signing in…"
            icon = RunovaIcons.lock
            content = .password
            secure = true
            send = { core.submitPassword(password: $0) }
        case .code:
            title = "Enter your code"
            detail = "From your authenticator app. One of your recovery codes works too."
            field = "Code"
            example = "123 456"
            action = "Sign in"
            busy = "Checking the code…"
            icon = RunovaIcons.shield
            content = .oneTimeCode
            send = { core.submitCode(code: $0) }
        case .newPassword:
            title = "Choose your own password"
            detail = "Somebody else picked the one you signed in with. Yours needs at least 12 characters."
            field = "New password"
            example = "New password"
            action = "Save and go on"
            busy = "Saving…"
            icon = RunovaIcons.key
            content = .newPassword
            secure = true
            send = { core.submitNewPassword(password: $0) }
        }
    }
}

struct SignInScreen: View {
    let view: SignInView

    @State private var goesBack = false
    @Environment(\.core) private var core

    private var isFirst: Bool { view.step == .email }

    private var leave: (() -> Void)? {
        if !isFirst {
            return {
                goesBack = true
                core.back()
            }
        }
        return view.canCancel ? { core.cancelSignIn() } : nil
    }

    private var slide: AnyTransition {
        let way: CGFloat = goesBack ? -1 : 1
        return .asymmetric(
            insertion: .offset(x: 70 * way).combined(with: .opacity),
            removal: .offset(x: -70 * way).combined(with: .opacity))
    }

    var body: some View {
        VStack(spacing: 0) {
            // The bar keeps its place on the first step, so nothing jumps when the arrow comes.
            Group {
                if let leave { RunovaTopBar(title: "", onBack: leave) } else { Color.clear }
            }
            .frame(height: 56)
            GeometryReader { space in
                ScrollView {
                    VStack(spacing: 12) {
                        MailLogo(size: 104)
                        ZStack {
                            StepView(view: view, text: StepText(view, core)) { goesBack = false }
                                .id(view.step)
                                .transition(slide)
                        }
                        .frame(maxWidth: 420)
                    }
                    .padding(.horizontal, 28)
                    .padding(.bottom, 48)
                    .frame(maxWidth: .infinity, minHeight: space.size.height)
                }
                .scrollBounceWhenNeeded()
            }
        }
        .animation(.easeOut(duration: 0.28), value: view.step)
    }
}

private struct StepView: View {
    let view: SignInView
    let text: StepText
    let onSend: () -> Void

    @State private var value: String
    @Environment(\.palette) private var palette

    init(view: SignInView, text: StepText, onSend: @escaping () -> Void) {
        self.view = view
        self.text = text
        self.onSend = onSend
        _value = State(initialValue: view.step == .email ? view.email : "")
    }

    private var isReady: Bool { !view.busy && !value.trimmingCharacters(in: .whitespaces).isEmpty }

    private func send() {
        guard isReady else { return }
        onSend()
        text.send(value)
    }

    var body: some View {
        VStack(spacing: 0) {
            RunovaText(text.title, style: RunovaType.heading, alignment: .center)
                .accessibilityAddTraits(.isHeader)
                .padding(.bottom, 8)
            if view.step == .password {
                whoAndWhere
            } else {
                RunovaText(text.detail, color: palette.mutedForeground, alignment: .center)
            }
            RunovaTextField(
                value: $value, placeholder: text.example, secure: text.secure, icon: text.icon, label: text.field,
                keyboard: text.keyboard, content: text.content, startsFocused: true, onDone: send
            )
            .padding(.top, 24)
            if let problem = view.problem {
                HStack(alignment: .top, spacing: 8) {
                    RunovaIcon(glyph: RunovaIcons.warning, size: 13, color: palette.destructive).padding(.top, 2)
                    RunovaText(problem, style: RunovaType.label, color: palette.destructive)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 6)
                .padding(.top, 12)
                .accessibilityElement(children: .combine)
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
            RunovaButton(text: view.busy ? text.busy : text.action, enabled: isReady, wide: true, action: send)
                .padding(.top, 16)
        }
        .animation(.easeOut(duration: 0.2), value: view.problem)
        .onChange(of: view.problem) { problem in
            if let problem { UIAccessibility.post(notification: .announcement, argument: problem) }
        }
    }

    /// Whose password it is and which server gets it.
    private var whoAndWhere: some View {
        VStack(spacing: 6) {
            RunovaText(view.email, color: palette.mutedForeground, alignment: .center)
            HStack(spacing: 6) {
                RunovaIcon(glyph: RunovaIcons.lock, size: 10, color: palette.primary)
                RunovaText(view.server, style: RunovaType.small, color: palette.primary, maxLines: 1)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 5)
            .background(Capsule().fill(palette.primary.opacity(0.12)))
        }
    }
}
