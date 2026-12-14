import SwiftUI

struct AccountsPage: View {
    let accounts: [AccountView]
    let onBack: () -> Void

    @State private var leaving: AccountView?
    @Environment(\.core) private var core

    var body: some View {
        Page(
            title: "Accounts", onBack: onBack,
            trailing: { RoundButton(icon: RunovaIcons.add, label: "Add an account") { core.startSignIn() } }
        ) {
            VStack(spacing: 10) {
                ForEach(accounts, id: \.id) { account in AccountCard(account: account) { leaving = account } }
            }
            .animation(.easeOut(duration: 0.2), value: accounts)
        }
        .mailDialog(
            about: $leaving, title: { "Sign out of \($0.email)?" },
            detail: { "Its mail is taken off this phone. It stays on \($0.server)." }, action: "Sign out"
        ) { core.signOut(account: $0.id) }
    }
}

private struct AccountCard: View {
    let account: AccountView
    let onSignOut: () -> Void

    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    private func use() {
        if account.isSignedOut { core.signInAgain(account: account.id) } else { core.switchAccount(account: account.id) }
    }

    var body: some View {
        HStack(spacing: 12) {
            Button(action: use) {
                HStack(spacing: 12) {
                    RunovaAvatar(initials: account.initials, tone: Int(account.tone), size: 44, ring: account.isActive)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        RunovaText(account.name, style: RunovaType.title, maxLines: 1)
                        RunovaText(account.email, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                        if account.isSignedOut { RunovaBadge(text: "Sign in again", tone: .warning).padding(.top, 4) }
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
