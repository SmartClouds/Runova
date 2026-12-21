import SwiftUI

struct NotificationIntents {
    var open: (Int64) -> Void = { _ in }
    /// Marks one read where it is, for a swipe to the right.
    var markRead: (Int64) -> Void = { _ in }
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

/// What pulling a row to one side does.
struct InboxSwipe {
    enum Kind { case read, open }

    let kind: Kind
    let label: String

    var icon: String { kind == .read ? RunovaIcons.envelopeOpen : RunovaIcons.forward }
}

/// A swipe to the right marks one read while it is unread; one to the left goes where it is about,
/// when it goes anywhere from here.
func inboxSwipes(_ item: NotificationItemView, connected: Bool) -> (toRight: InboxSwipe?, toLeft: InboxSwipe?) {
    let toRight = item.read ? nil : InboxSwipe(kind: .read, label: "Mark as read")
    let toLeft = notificationAction(destination: item.destination, connected: connected)
        .map { InboxSwipe(kind: .open, label: $0) }
    return (toRight, toLeft)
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
                            },
                            onRead: { intents.markRead(item.id) })
                    }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
                .environment(\.defaultMinListRowHeight, 1)
            }
        }
    }
}

/// One message. A tap, or a swipe to the left, goes where it is about; a swipe to the right marks
/// it read where it is.
private struct NotificationRow: View {
    let item: NotificationItemView
    let connected: Bool
    let onOpen: () -> Void
    let onRead: () -> Void

    @Environment(\.palette) private var palette

    private var weight: CGFloat { item.read ? 400 : 600 }

    var body: some View {
        let swipes = inboxSwipes(item, connected: connected)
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
                if let open = swipes.toLeft {
                    HStack(spacing: 5) {
                        RunovaText(open.label, style: RunovaType.caption, color: palette.primary.opacity(0.9), maxLines: 1)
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
        .modifier(SwipeAccessibility(swipes: [swipes.toRight, swipes.toLeft].compactMap { $0 }, run: run))
        .swipeActions(edge: .leading, allowsFullSwipe: true) { button(swipes.toRight) }
        .swipeActions(edge: .trailing, allowsFullSwipe: true) { button(swipes.toLeft) }
        .listRowInsets(EdgeInsets())
        .listRowSeparator(.hidden)
        .listRowBackground(Color.clear)
    }

    private func run(_ swipe: InboxSwipe) {
        swipe.kind == .read ? onRead() : onOpen()
    }

    @ViewBuilder private func button(_ swipe: InboxSwipe?) -> some View {
        if let swipe {
            Button {
                run(swipe)
            } label: {
                Label {
                    Text(swipe.label)
                } icon: {
                    Image(uiImage: GlyphImage.of(swipe.icon))
                }
            }
            .tint(swipe.kind == .read ? palette.severityInfo : palette.primary)
        }
    }
}

/// Both swipes as actions, for a screen reader, which cannot swipe a row.
private struct SwipeAccessibility: ViewModifier {
    let swipes: [InboxSwipe]
    let run: (InboxSwipe) -> Void

    func body(content: Content) -> some View {
        swipes.reduce(AnyView(content)) { view, swipe in
            AnyView(view.accessibilityAction(named: Text(swipe.label)) { run(swipe) })
        }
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
