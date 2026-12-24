import SwiftUI

/// Secure access: the server behind one name, with its ports closed. The computer does the work, so
/// this shows what it will come to, the steps as they happen, and how it stands, as on Android.
struct SecureAccessCard: View {
    let secure: CloudflareSecureAccessView
    let intents: CloudflareIntents

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard {
            VStack(alignment: .leading, spacing: 12) {
                OriginStateLine(label: secure.headline, tone: secure.tone, working: secure.stage == .running)
                if let form = secure.form { SecureForm(form: form, busy: secure.busy, intents: intents) }
                if !secure.doors.isEmpty { SecureWaysIn(secure: secure) }
                if !secure.risks.isEmpty { risks }
                if !secure.steps.isEmpty { OriginStepList(steps: secure.steps, numbered: false) }
                if let problem = secure.problem { ErrorText(message: problem) }
                ForEach(secure.notes, id: \.self) {
                    RunovaText($0, style: RunovaType.small, color: palette.mutedForeground)
                }
                if let text = secure.text {
                    RunovaText(text, style: RunovaType.small, color: palette.mutedForeground)
                }
                if let proof = secure.proof {
                    SecureProof(words: proof, busy: secure.busy, intents: intents)
                } else {
                    actions
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var risks: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(secure.risks.enumerated()), id: \.offset) { _, risk in
                VStack(alignment: .leading, spacing: 0) {
                    RunovaText(risk.label, style: RunovaType.mono, maxLines: 1)
                    RunovaText(risk.text, style: RunovaType.small, color: palette.warning)
                }
            }
            SwitchRow(
                title: "Close the ports anyway", detail: secure.risksText ?? "", icon: RunovaIcons.warning,
                isOn: secure.accepted, enabled: !secure.busy, onChange: intents.secureAccept)
        }
    }

    @ViewBuilder private var actions: some View {
        if secure.primaryLabel != nil || secure.canUndo || secure.canCheck || secure.canTurnOff {
            Wrap {
                if let label = secure.primaryLabel {
                    RunovaButton(
                        text: secure.busy ? "Working" : label, enabled: secure.canPrimary && !secure.busy,
                        icon: secure.stage == .failed ? RunovaIcons.refresh : RunovaIcons.shield,
                        action: intents.secureGo)
                }
                if secure.canUndo {
                    RunovaButton(
                        text: "Undo", kind: .soft, enabled: !secure.busy, icon: RunovaIcons.undo,
                        action: intents.secureUndo)
                }
                if secure.canCheck {
                    RunovaButton(
                        text: "Check now", kind: .soft, enabled: !secure.busy, icon: RunovaIcons.refresh,
                        action: intents.secureCheck)
                }
                if secure.canTurnOff {
                    RunovaButton(
                        text: "Turn off secure access", kind: .danger, enabled: !secure.busy,
                        action: intents.secureTurnOff)
                }
            }
        }
    }
}

private struct SecureForm: View {
    let form: CloudflareSecureFormView
    let busy: Bool
    let intents: CloudflareIntents

    @State private var label: String

    @Environment(\.palette) private var palette

    init(form: CloudflareSecureFormView, busy: Bool, intents: CloudflareIntents) {
        self.form = form
        self.busy = busy
        self.intents = intents
        _label = State(initialValue: form.label)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            RunovaText("Name for this server", style: RunovaType.label)
            RunovaTextField(
                value: $label, placeholder: "runova", label: "Name for this server", keyboard: .URL, asIs: true
            )
            .onChange(of: label) { intents.secureName($0) }
            if form.zones.count > 1 {
                ChoiceChips(
                    options: form.zones.map { ($0, ".\($0)") }, selected: form.zone, enabled: !busy,
                    onSelect: intents.secureZone)
            }
            RunovaText(
                form.nameText, style: RunovaType.small,
                color: form.nameBad ? palette.destructive : palette.mutedForeground)
        }
        SwitchRow(
            title: "Close SSH as well", detail: form.sshText, icon: RunovaIcons.lock, isOn: form.closeSsh,
            enabled: form.canCloseSsh && !busy, onChange: intents.secureCloseSsh)
    }
}

/// The name on one line, the server's own ports on the next: which way is open.
private struct SecureWaysIn: View {
    let secure: CloudflareSecureAccessView

    @Environment(\.palette) private var palette

    var body: some View {
        let open = secure.doors.contains { $0.open }
        VStack(alignment: .leading, spacing: 8) {
            if secure.stage == .form {
                RunovaText("Once it is on", style: RunovaType.caption, color: palette.mutedForeground)
            }
            HStack(spacing: 8) {
                RunovaIcon(
                    glyph: RunovaIcons.globe, size: 14, color: secure.works ? palette.primary : palette.destructive)
                RunovaText(secure.domain, style: RunovaType.labelStrong)
                Spacer(minLength: 0)
                RunovaBadge(
                    text: secure.works ? "Your way in" : "No answer", tone: secure.works ? .success : .danger, dot: true)
            }
            HStack(spacing: 8) {
                RunovaIcon(
                    glyph: open ? RunovaIcons.unlock : RunovaIcons.lock, size: 14,
                    color: open ? palette.warning : palette.primary)
                Wrap {
                    ForEach(secure.doors, id: \.label) { door in
                        RunovaBadge(text: door.label, tone: door.open ? .warning : .primary)
                    }
                }
            }
        }
    }
}

private struct SecureProof: View {
    let words: String
    let busy: Bool
    let intents: CloudflareIntents

    @State private var password = ""
    @State private var code = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            RunovaText(words, style: RunovaType.label)
            RunovaTextField(
                value: $password, placeholder: "Password", secure: true, icon: RunovaIcons.key,
                label: "Password on the server core")
            RunovaTextField(
                value: $code, placeholder: "Or a code from your authenticator app", label: "Authenticator code",
                keyboard: .numberPad)
            Wrap {
                RunovaButton(
                    text: "Confirm",
                    enabled: !busy && (!password.isEmpty || !code.trimmingCharacters(in: .whitespaces).isEmpty),
                    icon: RunovaIcons.check
                ) { intents.secureProve(password, code) }
                RunovaButton(text: "Cancel", kind: .soft, enabled: !busy, action: intents.secureCancelProof)
            }
        }
    }
}
