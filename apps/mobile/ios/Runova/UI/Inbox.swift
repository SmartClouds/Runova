import SwiftUI

struct NotificationIntents {
    /// Marks one read and goes where it is about, if anywhere.
    var open: (Int64) -> Void = { _ in }
    var dismissBanner: () -> Void = {}
    var markAllRead: () -> Void = {}
    var openSettings: () -> Void = {}
    var closeSettings: () -> Void = {}
    var setEnabled: (String, Bool) -> Void = { _, _ in }
}

/// Which tab a notification opens, which depends on whether a computer is open.
func tabFor(_ destination: NotificationDestination, connected: Bool) -> String {
    switch destination {
    case .monitors: return connected ? "monitoring" : "monitors"
    case .account: return connected ? "notifications" : "account"
    case .inbox: return connected ? "notifications" : "inbox"
    case .deploy: return connected ? "deploy" : "inbox"
    case .boards: return "boards"
    case .teams: return connected ? "teams" : "inbox"
    case .clis: return connected ? projectTab(.clis) : "inbox"
    case .pipelines: return connected ? projectTab(.pipelines) : "inbox"
    case .tasks: return connected ? projectTab(.tasks) : "inbox"
    }
}

/// What it is about, at a glance.
private func iconOf(_ destination: NotificationDestination) -> String {
    switch destination {
    case .clis: return RunovaIcons.terminal
    case .pipelines: return RunovaIcons.pipelines
    case .tasks: return RunovaIcons.doneAll
    case .deploy: return RunovaIcons.deploy
    case .monitors: return RunovaIcons.monitoring
    case .boards: return RunovaIcons.boards
    case .teams: return RunovaIcons.team
    case .account: return RunovaIcons.account
    case .inbox: return RunovaIcons.notifications
    }
}

/// Where a tap on a row goes, said under its title. Nil when it goes nowhere from here, and the
/// tap only marks it read.
func inboxLink(_ item: NotificationItemView, connected: Bool) -> String? {
    notificationAction(destination: item.destination, connected: connected)
}

struct InboxTab: View {
    let view: AppView
    let intents: NotificationIntents
    @Binding var tab: String
    var showTitle = true

    var body: some View {
        if view.notifications.settingsOpen {
            NotificationSettings(screen: view.notifications, intents: intents)
        } else if showTitle {
            RunovaScreen(title: "Inbox") { list }
        } else {
            list
        }
    }

    /// Mark all read at the start and Settings at the end, on one row over the list.
    private var toolbar: some View {
        HStack {
            if view.notifications.unread > 0 {
                RunovaChip(text: "Mark all read", icon: RunovaIcons.doneAll, action: intents.markAllRead)
            }
            Spacer(minLength: 0)
            RunovaChip(text: "Settings", icon: RunovaIcons.settings, action: intents.openSettings)
        }
        .padding(.horizontal, 16)
        .padding(.top, 14)
        .padding(.bottom, 6)
    }

    @ViewBuilder private var list: some View {
        let screen = view.notifications
        let connected = view.connection != nil
        VStack(alignment: .leading, spacing: 0) {
            toolbar
            if screen.items.isEmpty && screen.loading {
                LoadingRows()
                Spacer(minLength: 0)
            } else if screen.items.isEmpty {
                RunovaEmptyState(
                    icon: RunovaIcons.notifications, title: "Nothing new", detail: "What needs you shows up here.")
                Spacer(minLength: 0)
            } else {
                List {
                    ForEach(screen.items, id: \.id) { item in
                        NotificationRow(
                            item: item, connected: connected,
                            onOpen: {
                                intents.open(item.id)
                                tab = tabFor(item.destination, connected: connected)
                            })
                    }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
                .environment(\.defaultMinListRowHeight, 1)
            }
        }
    }
}

/// One message. A tap marks it read and goes where it is about.
private struct NotificationRow: View {
    let item: NotificationItemView
    let connected: Bool
    let onOpen: () -> Void

    @Environment(\.palette) private var palette

    private var weight: CGFloat { item.read ? 400 : 600 }

    var body: some View {
        let link = inboxLink(item, connected: connected)
        HStack(alignment: .top, spacing: 10) {
            HStack(spacing: 0) {
                Circle().fill(item.read ? .clear : palette.primary).frame(width: 7, height: 7).frame(width: 12)
                RunovaIconTile(icon: iconOf(item.destination), tone: item.read ? .neutral : .primary)
            }
            .padding(.top, 2)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .top, spacing: 8) {
                    RunovaText(
                        item.title, style: RunovaType.label.weight(weight),
                        color: palette.foreground.opacity(item.read ? 0.8 : 1), maxLines: 2)
                    Spacer(minLength: 0)
                    if !item.whenLabel.isEmpty {
                        RunovaText(
                            item.whenLabel, style: RunovaType.small.weight(weight),
                            color: item.read ? palette.mutedForeground : palette.primary, maxLines: 1
                        )
                        .fixedSize()
                        .padding(.top, 1)
                    }
                }
                if !item.body.isEmpty {
                    RunovaText(item.body, style: RunovaType.small, color: palette.mutedForeground, maxLines: 2)
                }
                if let link {
                    HStack(spacing: 5) {
                        RunovaText(link, style: RunovaType.caption, color: palette.primary.opacity(0.9), maxLines: 1)
                        RunovaIcon(glyph: RunovaIcons.forward, size: 8, color: palette.primary.opacity(0.9))
                    }
                }
            }
        }
        .padding(.leading, 6)
        .padding(.trailing, 16)
        .padding(.vertical, 12)
        .contentShape(Rectangle())
        .onTapGesture(perform: onOpen)
        .overlay(alignment: .bottom) {
            Rectangle().fill(palette.border.opacity(0.5)).frame(height: 1).padding(.leading, 76)
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityValue(item.read ? "" : "Unread")
        .accessibilityAction(.default, onOpen)
        .listRowInsets(EdgeInsets())
        .listRowSeparator(.hidden)
        .listRowBackground(Color.clear)
    }
}

private struct NotificationSettings: View {
    let screen: NotificationsScreen
    let intents: NotificationIntents

    var body: some View {
        RunovaScreen(title: "Notifications", onBack: intents.closeSettings) {
            ScrollView {
                VStack(spacing: 4) {
                    ForEach(screen.preferences, id: \.category) { preference in
                        HStack {
                            RunovaText(preference.label)
                            Spacer(minLength: 0)
                            RunovaToggle(isOn: preference.enabled, label: preference.label) {
                                intents.setEnabled(preference.category, $0)
                            }
                        }
                        .padding(.vertical, 10)
                    }
                }
                .padding(16)
            }
        }
    }
}

/// One that just arrived, over whatever is on screen.
struct NotificationBanner: View {
    let item: NotificationItemView
    let connected: Bool
    let intents: NotificationIntents
    @Binding var tab: String

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 10) {
            Button {
                intents.open(item.id)
                tab = tabFor(item.destination, connected: connected)
            } label: {
                HStack(spacing: 10) {
                    RunovaIcon(glyph: RunovaIcons.notifications, color: palette.primary)
                    RunovaText(item.title, maxLines: 2)
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Button(action: intents.dismissBanner) {
                RunovaIcon(glyph: RunovaIcons.close, color: palette.mutedForeground).frame(width: 44, height: 44)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Dismiss")
        }
        .padding(.leading, 14)
        .padding(.vertical, 6)
        .background(
            RoundedRectangle(cornerRadius: RunovaShape.lg)
                .fill(palette.popover)
                .overlay(
                    RoundedRectangle(cornerRadius: RunovaShape.lg).strokeBorder(palette.primary.opacity(0.35), lineWidth: 1))
        )
        .padding(12)
    }
}
