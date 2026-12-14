import SwiftUI

/// One line for the overview of the settings.
func pushLine(_ push: PushView, mayNotify: Bool) -> String {
    if !push.isOn { return "Off" }
    if !mayNotify { return "Not allowed on this phone" }
    return push.accounts.contains { $0.state == .failed || $0.state == .notConnected } ? "Not on for every account" : "On"
}

struct NotificationsPage: View {
    let push: PushView
    let lock: LockState
    let onBack: () -> Void

    @State private var mayNotify = true
    @Environment(\.core) private var core
    @Environment(\.phone) private var phone

    var body: some View {
        Page(title: "Notifications", subtitle: "For every account on this phone", onBack: onBack) {
            if push.isOn {
                Panel {
                    ControlRow("New mail", push.email, icon: RunovaIcons.notifications) {
                        RunovaToggle(isOn: true, label: "Notifications") { _ in core.stopPush() }
                    }
                    if !mayNotify { NotAllowed() }
                    if let problem = push.problem { PanelBody { Problem(text: problem) } }
                }
                if !push.accounts.isEmpty {
                    Panel(title: "Accounts") { ForEach(push.accounts, id: \.account) { Told(account: $0) } }
                }
                Panel(title: "This phone") {
                    OpenRow("Sound and looks", "How this app may notify you, in the Settings app", icon: RunovaIcons.sliders) {
                        phone.openNotificationSettings()
                    }
                }
                if !push.hasToken && !push.isBusy {
                    Hint(
                        text: "This phone waits for its address from Apple. Until it has one, it is not told of new mail.")
                }
            } else {
                Start(push: push, mayNotify: $mayNotify)
            }
            Hint(
                text: lock.isOn
                    ? "With app lock on, a notification says only that there is mail, and for whom."
                    : "What a notification says comes from your own mail server. Runova learns only that there is something new, never who wrote or what."
            )
        }
        .watchesPermission($mayNotify)
        .animation(.easeOut(duration: 0.2), value: push)
    }
}

private struct Start: View {
    let push: PushView
    @Binding var mayNotify: Bool

    @State private var isRefused = false
    @StateObject private var asking = Asking()
    @Environment(\.core) private var core
    @Environment(\.phone) private var phone
    @Environment(\.palette) private var palette

    private func turnOn() {
        asking.ask {
            mayNotify = await phone.askToNotify()
            isRefused = !mayNotify
            if mayNotify { phone.signInToRunova(try await core.pushLink()) }
        }
    }

    var body: some View {
        let isBusy = push.isBusy || asking.isBusy
        Panel {
            SettingRow(
                title: "Be told of new mail", detail: "Also while the app is closed",
                lead: { RowSign(icon: RunovaIcons.notifications, tone: .primary) }, trailing: { EmptyView() })
            PanelBody {
                RunovaText(
                    "Runova wakes your phone when mail comes in. For that you sign in once with a Runova account, which is free. Your mail works without it.",
                    style: RunovaType.small, color: palette.mutedForeground)
                Problem(text: push.problem ?? asking.problem)
                RunovaButton(
                    text: isBusy ? "One moment…" : "Turn on", enabled: !isBusy, icon: RunovaIcons.notifications, wide: true,
                    action: turnOn)
            }
            if isRefused && !mayNotify { NotAllowed() }
        }
    }
}

private struct NotAllowed: View {
    @Environment(\.phone) private var phone

    var body: some View {
        PanelBody {
            Problem(text: "This phone does not let Runova Mail notify you.")
            RunovaChip(text: "Phone settings", icon: RunovaIcons.external) { phone.openNotificationSettings() }
        }
    }
}

private struct Told: View {
    let account: PushAccountView

    private var sign: (icon: String, tone: BadgeTone) {
        switch account.state {
        case .on: return (RunovaIcons.success, .success)
        case .waiting: return (RunovaIcons.clock, .neutral)
        case .notConnected: return (RunovaIcons.warning, .warning)
        case .failed: return (RunovaIcons.error, .danger)
        }
    }

    private var words: String {
        switch account.state {
        case .on: return "You are told of new mail"
        case .waiting: return "Setting it up"
        case .notConnected:
            return "Its server is not connected to Runova yet. An admin does that in the server's settings."
        case .failed: return account.problem ?? "It did not work"
        }
    }

    var body: some View {
        SettingRow(
            title: account.email, detail: words, lead: { RowSign(icon: sign.icon, tone: sign.tone) },
            trailing: { EmptyView() })
    }
}

/// Looks again when somebody comes back from the Settings app, where they may have changed it.
private struct WatchesPermission: ViewModifier {
    @Binding var mayNotify: Bool

    @Environment(\.phone) private var phone
    @Environment(\.scenePhase) private var phase

    func body(content: Content) -> some View {
        content.task(id: phase) { mayNotify = await phone.mayNotify() }
    }
}

extension View {
    func watchesPermission(_ mayNotify: Binding<Bool>) -> some View {
        modifier(WatchesPermission(mayNotify: mayNotify))
    }
}
