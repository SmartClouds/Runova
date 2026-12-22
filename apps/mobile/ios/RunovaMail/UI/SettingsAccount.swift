import SwiftUI

/// The shortest password the server takes.
private let minPassword = 12

struct ProfilePage: View {
    let account: AccountView
    let onBack: () -> Void

    @StateObject private var profile = Remote<Profile>()
    @Environment(\.core) private var core

    var body: some View {
        Page(title: "Name and space", subtitle: account.email, onBack: onBack) {
            Loaded(remote: profile, rows: 2, read: { try await core.profile(account: account.id) }) { shown in
                // Another name from the server starts the field over.
                NameForm(account: account.id, name: shown.name) { profile.again() }.id(shown.name)
                Panel(title: "Space") {
                    PanelBody {
                        if shown.quotaBytes > 0 {
                            RunovaText(
                                "\(sizeText(shown.usedBytes)) of \(sizeText(shown.quotaBytes)) used", style: RunovaType.label)
                            RunovaProgress(percent: Double(shown.usedBytes) * 100 / Double(shown.quotaBytes))
                        } else {
                            RunovaText("\(sizeText(shown.usedBytes)) used", style: RunovaType.label)
                        }
                    }
                }
            }
        }
    }
}

private struct NameForm: View {
    let account: String
    let name: String
    let onSaved: () -> Void

    @State private var typed: String
    @StateObject private var asking = Asking()
    @Environment(\.core) private var core

    init(account: String, name: String, onSaved: @escaping () -> Void) {
        self.account = account
        self.name = name
        self.onSaved = onSaved
        _typed = State(initialValue: name)
    }

    private var isNew: Bool { !typed.isBlank && typed.trimmingCharacters(in: .whitespaces) != name }

    private func save() {
        guard isNew else { return }
        asking.ask {
            try await core.setName(account: account, name: typed)
            onSaved()
        }
    }

    var body: some View {
        Panel(title: "Name") {
            PanelBody {
                Named(
                    name: "Others see it next to your address", value: $typed, example: "Sam Reed", content: .name,
                    onDone: save)
                Problem(text: asking.problem)
                SaveButton(asking: asking, isReady: isNew, onSave: save)
            }
        }
    }
}

struct SecurityPage: View {
    let account: AccountView
    let onBack: () -> Void

    @StateObject private var profile = Remote<Profile>()
    @Environment(\.core) private var core

    var body: some View {
        Page(title: "Password and devices", subtitle: account.email, onBack: onBack) {
            Loaded(remote: profile, rows: 2, read: { try await core.profile(account: account.id) }) { shown in
                TwoFactor(account: account.id, isOn: shown.hasTwoFactor) { profile.again() }
                Password(account: account.id)
                Devices(account: account.id)
            }
        }
    }
}

private struct Password: View {
    let account: String

    @State private var isDone = false
    @State private var open: String?

    var body: some View {
        Panel(title: "Password") {
            OpenRow(
                "Change the password",
                isDone
                    ? "It is changed. Your other devices are signed out."
                    : "Your other devices have to sign in again after that.",
                icon: RunovaIcons.key, tone: isDone ? .success : .primary
            ) { open = account }
        }
        .mailForm(about: $open, title: { _ in "Change the password" }) { account in
            PasswordForm(account: account, onCancel: { open = nil }) {
                open = nil
                isDone = true
            }
        }
    }
}

private struct PasswordForm: View {
    let account: String
    let onCancel: () -> Void
    let onDone: () -> Void

    @State private var current = ""
    @State private var new = ""
    @StateObject private var asking = Asking()
    @Environment(\.core) private var core

    private var isReady: Bool { !current.isEmpty && new.count >= minPassword }

    private func save() {
        guard isReady else { return }
        asking.ask {
            try await core.changePassword(account: account, current: current, new: new)
            onDone()
        }
    }

    var body: some View {
        Named(name: "The one you have", value: $current, example: "Password", isSecret: true, content: .password)
        Named(
            name: "The new one, \(minPassword) characters or more", value: $new, example: "New password", isSecret: true,
            content: .newPassword, onDone: save)
        Problem(text: asking.problem)
        FormButtons(action: "Change it", isBusy: asking.isBusy, isReady: isReady, onCancel: onCancel, onSave: save)
    }
}

/// What the one sheet of the two-factor sign-in shows. It changes rather than closing and opening.
private enum TwoFactorStep {
    case proof
    case key(TwoFactorKey)
    case codes([String])

    var title: String {
        switch self {
        case .proof: return "Is it you?"
        case .key: return "Add it to your authenticator app"
        case .codes: return "Two-factor sign-in is on"
        }
    }
}

private struct TwoFactor: View {
    let account: String
    let isOn: Bool
    let onChanged: () -> Void

    @State private var key: TwoFactorKey?
    @State private var codes: [String]?
    @State private var leaving: String?
    @StateObject private var asking = Asking()
    @Environment(\.core) private var core

    private var step: Binding<TwoFactorStep?> {
        Binding(
            get: {
                if let codes { return .codes(codes) }
                if let key { return .key(key) }
                return asking.needsProof ? .proof : nil
            },
            set: { step in
                guard step == nil else { return }
                (key, codes) = (nil, nil)
                asking.forget()
            })
    }

    private func press() {
        if isOn {
            leaving = account
        } else {
            asking.ask { key = try await core.startTwoFactor(account: account) }
        }
    }

    var body: some View {
        Panel(title: "Two-factor sign-in") {
            ControlRow(
                "A code next to your password",
                "From an app on your phone. Somebody who finds out your password still cannot get in.",
                icon: RunovaIcons.shield
            ) { RunovaBadge(text: isOn ? "On" : "Off", tone: isOn ? .success : .neutral, dot: true) }
            PanelBody {
                Problem(text: asking.problem)
                RunovaButton(
                    text: asking.isBusy ? "One moment…" : isOn ? "Turn it off" : "Turn it on", kind: isOn ? .danger : .tint,
                    enabled: !asking.isBusy, wide: true, action: press)
            }
        }
        .mailDialog(
            about: $leaving, title: { _ in "Turn two-factor sign-in off?" },
            detail: { _ in "Only your password protects your mail then." }, action: "Turn it off"
        ) { account in
            asking.ask {
                try await core.stopTwoFactor(account: account)
                onChanged()
            }
        }
        .mailForm(about: step, title: \.title) { shown in
            switch shown {
            case .proof: ProofForm(account: account, hasTwoFactor: isOn, asking: asking)
            case .key(let shown): KeyForm(account: account, key: shown, onCancel: { key = nil }) { codes = $0 }
            case .codes(let shown):
                CodesForm(codes: shown) {
                    (key, codes) = (nil, nil)
                    onChanged()
                }
            }
        }
    }
}

/// Asks for the password again where the server wants it, and then goes on with what was asked of it.
private struct ProofForm: View {
    let account: String
    let hasTwoFactor: Bool
    @ObservedObject var asking: Asking

    @State private var password = ""
    @State private var code = ""
    @StateObject private var proving = Asking()
    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    private func go() {
        guard !password.isEmpty else { return }
        proving.ask {
            try await core.stepUp(account: account, password: password, code: code)
            asking.retry()
        }
    }

    var body: some View {
        RunovaText(
            "This changes how your account is protected, so your password is needed once more.",
            color: palette.mutedForeground)
        RunovaTextField(
            value: $password, placeholder: "Password", secure: true, label: "Password", content: .password,
            startsFocused: true, onDone: go)
        if hasTwoFactor {
            RunovaTextField(
                value: $code, placeholder: "Code from your authenticator app", label: "Code", content: .oneTimeCode,
                onDone: go)
        }
        Problem(text: proving.problem)
        FormButtons(
            action: "Go on", busy: "Checking…", isBusy: proving.isBusy || asking.isBusy, isReady: !password.isEmpty,
            onCancel: asking.forget, onSave: go)
    }
}

private struct KeyForm: View {
    let account: String
    let key: TwoFactorKey
    let onCancel: () -> Void
    let onDone: ([String]) -> Void

    @State private var code = ""
    @StateObject private var asking = Asking()
    @Environment(\.core) private var core
    @Environment(\.phone) private var phone
    @Environment(\.palette) private var palette

    private var isReady: Bool { asciiDigits(code).count >= 6 }

    private func save() {
        guard isReady else { return }
        asking.ask { onDone(try await core.confirmTwoFactor(account: account, code: asciiDigits(code))) }
    }

    var body: some View {
        RunovaText("Then enter the code that it shows.", color: palette.mutedForeground)
        RunovaButton(text: "Open the app", kind: .tint, icon: RunovaIcons.external, wide: true) { phone.openLink(key.uri) }
        Secret(text: key.key, label: "Copy the key")
        RunovaTextField(
            value: $code, placeholder: "123 456", label: "Code", keyboard: .numberPad, content: .oneTimeCode, onDone: save)
        Problem(text: asking.problem)
        FormButtons(action: "Turn on", isBusy: asking.isBusy, isReady: isReady, onCancel: onCancel, onSave: save)
    }
}

/// The recovery codes are not shown again, so this one only closes with its button.
private struct CodesForm: View {
    let codes: [String]
    let onDone: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaText(
            "Keep these recovery codes somewhere safe. Each lets you in once when you do not have your phone.",
            color: palette.mutedForeground)
        Secret(text: codes.joined(separator: "\n"), label: "Copy the recovery codes")
        RunovaButton(text: "I have saved them", wide: true, action: onDone).interactiveDismissDisabled()
    }
}

private struct Secret: View {
    let text: String
    let label: String

    @Environment(\.phone) private var phone
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 0) {
            RunovaText(text, style: RunovaType.mono)
            Spacer(minLength: 0)
            RoundButton(icon: RunovaIcons.copy, label: label, isPlain: true) { phone.copy(text, isSecret: true) }
        }
        .padding(.leading, 14)
        .padding(.trailing, 2)
        .padding(.vertical, 4)
        .background(RoundedRectangle(cornerRadius: 12).fill(palette.foreground.opacity(0.05)))
    }
}

private struct Devices: View {
    let account: String

    @StateObject private var devices = Remote<[SignedIn]>()
    @StateObject private var asking = Asking()
    @Environment(\.core) private var core

    private func end(_ run: @escaping Asking.Run) {
        asking.ask {
            try await run()
            devices.again()
        }
    }

    var body: some View {
        Loaded(remote: devices, rows: 2, read: { try await core.signIns(account: account) }) { all in
            Panel(title: "Where you are signed in") {
                // This phone first.
                ForEach(all.filter(\.current) + all.filter { !$0.current }, id: \.id) { device in
                    Device(device: device) { end { try await core.endSignIn(account: account, id: device.id) } }
                }
                if all.count > 1 {
                    PanelLine()
                    PanelBody {
                        RunovaButton(text: "Sign all others out", kind: .soft, enabled: !asking.isBusy, wide: true) {
                            end { try await core.endOtherSignIns(account: account) }
                        }
                    }
                }
            }
            Problem(text: asking.problem)
        }
    }
}

private struct Device: View {
    let device: SignedIn
    let onEnd: () -> Void

    @Environment(\.times) private var times

    var body: some View {
        ControlRow(
            device.name, device.current ? "This phone" : "Last seen \(times.short(device.lastSeenAt))",
            icon: device.client == "android" || device.client == "ios" ? RunovaIcons.mobile : RunovaIcons.globe,
            tone: device.current ? .success : .neutral
        ) {
            if !device.current {
                RunovaChip(text: "Sign out", action: onEnd).accessibilityLabel("Sign out \(device.name)")
            }
        }
    }
}
