import SwiftUI

struct AccountsView: View {
    let accounts: [AccountView]
    let lock: LockState
    let intents: MailIntents
    let version: String

    @State private var leaving: AccountView?
    @Environment(\.palette) private var palette

    var body: some View {
        RunovaScreen(
            title: "Accounts",
            trailing: { RoundButton(icon: RunovaIcons.add, label: "Add an account", action: intents.startSignIn) }
        ) {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(accounts, id: \.id) { account in
                        AccountCard(account: account, intents: intents) { leaving = account }
                    }
                    RunovaSectionTitle(text: "Privacy").padding(.top, 14)
                    LockCard(lock: lock, intents: intents.lock)
                    RunovaText("Runova Mail \(version)", style: RunovaType.small, color: palette.mutedForeground)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 14)
                }
                .frame(maxWidth: 560)
                .padding(14)
                .frame(maxWidth: .infinity)
            }
        }
        .mailDialog(
            about: $leaving,
            title: { "Sign out of \($0.email)?" },
            detail: { "Its mail is taken off this phone. It stays on \($0.server)." },
            action: "Sign out"
        ) { intents.signOut($0.id) }
    }
}

private struct AccountCard: View {
    let account: AccountView
    let intents: MailIntents
    let onSignOut: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 12) {
            Button {
                if account.isSignedOut {
                    intents.signInAgain(account.id)
                } else {
                    intents.switchAccount(account.id)
                }
            } label: {
                HStack(spacing: 12) {
                    RunovaAvatar(
                        initials: account.initials, tone: Int(account.tone), size: 44, ring: account.isActive
                    )
                    .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        RunovaText(account.name, style: RunovaType.title, maxLines: 1)
                        RunovaText(account.email, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                        if account.isSignedOut {
                            RunovaBadge(text: "Sign in again", tone: .warning).padding(.top, 4)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(account.isActive ? .isSelected : [])
            RoundButton(icon: RunovaIcons.signOut, label: "Sign out of \(account.email)", action: onSignOut)
        }
        .padding(.leading, 14)
        .padding(.trailing, 8)
        .padding(.vertical, 12)
        .runovaGlass()
    }
}

private struct LockCard: View {
    let lock: LockState
    let intents: LockIntents

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                RunovaIconTile(icon: RunovaIcons.fingerprint)
                VStack(alignment: .leading, spacing: 0) {
                    RunovaText("App lock", style: RunovaType.labelStrong)
                    RunovaText(
                        "Asks for your face, fingerprint or passcode after a minute away.", style: RunovaType.small,
                        color: palette.mutedForeground)
                }
                Spacer(minLength: 0)
                RunovaToggle(isOn: lock.isOn, label: "App lock", onChange: intents.turn)
            }
            if let problem = lock.problem {
                RunovaText(problem, style: RunovaType.small, color: palette.destructive)
            }
        }
        .padding(14)
        .runovaGlass()
    }
}
