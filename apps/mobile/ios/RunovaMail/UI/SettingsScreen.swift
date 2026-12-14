import SwiftUI

/// The pages of the settings. A name says what it lies on: `settings/rules` is on `settings`.
enum Settings {
    static let home = "settings"
    static let accounts = "accounts"
    static let profile = "settings/account"
    static let security = "settings/security"
    static let addresses = "settings/addresses"
    static let sorting = "settings/folders"
    static let senders = "settings/senders"
    static let rules = "settings/rules"
    static let reading = "settings/reading"
    static let notifications = "settings/notifications"
}

/// The page `name` leads to. `onOpen` goes to another one, or with nil back to the mail.
struct SettingsPage: View {
    let name: String
    let view: MailView
    let box: MailboxView
    let lock: LockState
    let version: String
    let onOpen: (String?) -> Void

    var body: some View {
        let back = { onOpen(above(name)) }
        if let account = view.accounts.first(where: \.isActive) {
            switch name {
            case Settings.profile: ProfilePage(account: account, onBack: back).id(account.id)
            case Settings.security: SecurityPage(account: account, onBack: back).id(account.id)
            case Settings.addresses: AddressesPage(account: account, onBack: back).id(account.id)
            case Settings.sorting: SortingPage(account: account, box: box, onBack: back)
            case Settings.senders: SendersPage(account: account, onBack: back).id(account.id)
            case Settings.rules: RulesPage(account: account, box: box, onBack: back).id(account.id)
            case Settings.reading: ReadingPage(set: view.preferences, onBack: back)
            case Settings.notifications: NotificationsPage(push: view.push, lock: lock, onBack: back)
            case Settings.home:
                Overview(
                    account: account, set: view.preferences, push: view.push, lock: lock, version: version, onBack: back
                ) { onOpen($0) }
            default: AccountsPage(accounts: view.accounts, onBack: back)
            }
        }
    }
}

private struct Overview: View {
    let account: AccountView
    let set: PreferencesView
    let push: PushView
    let lock: LockState
    let version: String
    let onBack: () -> Void
    let onOpen: (String) -> Void

    @State private var mayNotify = true
    @Environment(\.phone) private var phone
    @Environment(\.palette) private var palette

    private func row(_ title: String, _ detail: String, _ icon: String, _ page: String) -> some View {
        OpenRow(title, detail, icon: icon) { onOpen(page) }
    }

    var body: some View {
        Page(title: "Settings", onBack: onBack) {
            Panel {
                SettingRow(
                    title: account.name, detail: account.email,
                    lead: { RunovaAvatar(initials: account.initials, tone: Int(account.tone), size: 44, ring: true) },
                    trailing: { EmptyView() }, action: { onOpen("\(Settings.home)/\(Settings.accounts)") })
            }
            Panel(title: "This account") {
                row(
                    "Name and space", "How others see you, and how full your mailbox is", RunovaIcons.account,
                    Settings.profile)
                row(
                    "Password and devices", "Two-factor sign-in, and where you are signed in", RunovaIcons.shield,
                    Settings.security)
                row(
                    "Addresses and signatures", "What is under the letters you write", RunovaIcons.signature,
                    Settings.addresses)
                row("Folders and labels", "Make, rename and delete them", RunovaIcons.folder, Settings.sorting)
                row("Senders", "Who is blocked, and who you trust", RunovaIcons.ban, Settings.senders)
                row("Rules", "Sort new mail when it comes in", RunovaIcons.filter, Settings.rules)
            }
            Panel(title: "This phone") {
                row("Notifications", pushLine(push, mayNotify: mayNotify), RunovaIcons.notifications, Settings.notifications)
                row(
                    "Reading and sending",
                    set.undoSeconds == 0 ? "Letters go out at once" : "\(set.undoSeconds) seconds to take a letter back",
                    RunovaIcons.sliders, Settings.reading)
                ControlRow(
                    "App lock", "Asks for your face, fingerprint or passcode after a minute away",
                    icon: RunovaIcons.fingerprint
                ) { RunovaToggle(isOn: lock.isOn, label: "App lock") { phone.turnLock($0) } }
                if let problem = lock.problem { PanelBody { Problem(text: problem) } }
            }
            RunovaText("Runova Mail \(version)", style: RunovaType.small, color: palette.mutedForeground)
                .frame(maxWidth: .infinity)
        }
        .watchesPermission($mayNotify)
    }
}

private struct ReadingPage: View {
    private static let undo: [(value: UInt32, name: String)] = [
        (0, "None"), (5, "5 seconds"), (10, "10 seconds"), (20, "20 seconds"), (30, "30 seconds"), (60, "1 minute"),
    ]

    let set: PreferencesView
    let onBack: () -> Void

    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    var body: some View {
        Page(title: "Reading and sending", subtitle: "For every account on this phone", onBack: onBack) {
            Panel(title: "Time to undo") {
                PanelBody {
                    RunovaText(
                        "How long a letter waits after you press Send, so you can take it back.", style: RunovaType.small,
                        color: palette.mutedForeground)
                    Choices(items: Self.undo, chosen: set.undoSeconds) { core.setUndoSeconds(seconds: $0) }
                }
            }
            Panel(title: "Pictures from the internet") {
                ControlRow(
                    "Always load them", "It tells the sender that you read the letter, when, and from where.",
                    icon: RunovaIcons.image
                ) {
                    RunovaToggle(isOn: set.loadsPictures, label: "Always load pictures") {
                        core.setLoadsPictures(isOn: $0)
                    }
                }
                if !set.loadsPictures && !set.picturesFrom.isEmpty {
                    PanelLine()
                    PanelBody {
                        RunovaText("Always loaded from", style: RunovaType.small, color: palette.mutedForeground)
                        Flow {
                            ForEach(set.picturesFrom, id: \.self) { sender in
                                RunovaChip(text: sender, icon: RunovaIcons.close) {
                                    core.setPicturesFrom(sender: sender, isOn: false)
                                }
                                .accessibilityLabel("Ask again for \(sender)")
                            }
                        }
                    }
                }
            }
        }
        .animation(.easeOut(duration: 0.2), value: set)
    }
}
