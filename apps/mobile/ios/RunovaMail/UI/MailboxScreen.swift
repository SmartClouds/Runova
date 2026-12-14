import SwiftUI

/// Knows whether the core still looks for new mail, for the spinner that iOS draws while somebody pulls.
@MainActor
private final class Refreshing {
    var isBusy = false

    func wait() async {
        // Even an answer that is there at once is seen to have been asked for.
        try? await Task.sleep(nanoseconds: 500_000_000)
        for _ in 0..<150 where isBusy { try? await Task.sleep(nanoseconds: 200_000_000) }
    }
}

/// The list of a place. `onMenu` is left out where the menu is always there.
struct MailboxScreen: View {
    let view: MailView
    let box: MailboxView
    let onMenu: (() -> Void)?
    let onAccounts: () -> Void

    @State private var chosen: Set<ThreadRef> = []
    @State private var sheet: SortSheet?
    @State private var isAtTop = true
    @Environment(\.core) private var core

    private var account: AccountView? { view.accounts.first { $0.isActive } }

    private func toggle(_ row: RowView) {
        if chosen.remove(row.ref) == nil { chosen.insert(row.ref) }
    }

    var body: some View {
        let selected = box.rows.filter { chosen.contains($0.ref) }
        VStack(spacing: 0) {
            ZStack {
                if selected.isEmpty {
                    TitleBar(box: box, account: account, onMenu: onMenu, onAccounts: onAccounts).transition(.opacity)
                } else {
                    SelectionBar(selected: selected, can: box.can, onClear: { chosen = [] }, onMore: { sheet = .more })
                        .transition(.opacity)
                }
            }
            .frame(height: 56)
            .animation(.easeOut(duration: 0.16), value: selected.isEmpty)
            RunovaIsland {
                Strips(box: box, account: account)
                ZStack(alignment: .bottomTrailing) {
                    if box.isLoading {
                        ScrollView { RowSkeletons() }.scrollBounceWhenNeeded()
                    } else {
                        MailList(
                            box: box, open: view.reader?.thread, chosen: selected.isEmpty ? nil : chosen,
                            isAtTop: $isAtTop, onToggle: toggle
                        )
                        // Each place is seen from its top.
                        .id("\(box.place) \(box.isUnreadOnly)")
                    }
                    // Out of the way of what is said at the bottom.
                    WriteButton(isWide: isAtTop)
                        .padding(16)
                        .padding(.bottom, view.notice == nil ? 0 : 72)
                        .animation(.easeOut(duration: 0.2), value: view.notice == nil)
                }
            }
            .padding(.bottom, 6)
        }
        .onChange(of: box.place) { _ in
            chosen = []
            isAtTop = true
        }
        .sortSheets($sheet, meant: Meant(selected), box: box, can: box.can) { chosen = [] }
    }
}

private struct TitleBar: View {
    let box: MailboxView
    let account: AccountView?
    let onMenu: (() -> Void)?
    let onAccounts: () -> Void

    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 0) {
            if let onMenu {
                RoundButton(icon: RunovaIcons.menu, label: "Menu", action: onMenu)
            } else {
                Color.clear.frame(width: 10, height: 10)
            }
            VStack(alignment: .leading, spacing: 0) {
                RunovaText(box.title, style: RunovaType.heading, maxLines: 1).accessibilityAddTraits(.isHeader)
                if let account, box.kind != .inboxes {
                    RunovaText(account.email, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                }
            }
            .padding(.horizontal, 8)
            Spacer(minLength: 0)
            RoundButton(icon: RunovaIcons.search, label: "Search") { core.search(text: "") }
            if let account {
                Button(action: onAccounts) {
                    RunovaAvatar(initials: account.initials, tone: Int(account.tone), size: 34)
                        .frame(width: 48, height: 48)
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Accounts")
            }
        }
        .padding(.horizontal, 6)
    }
}

private struct SelectionBar: View {
    let selected: [RowView]
    let can: Can
    let onClear: () -> Void
    let onMore: () -> Void

    @Environment(\.core) private var core

    private func button(_ icon: String, _ label: String, _ action: Action) -> some View {
        RoundButton(icon: icon, label: label, isPlain: true) {
            core.act(action: action, threads: selected.map(\.ref), folder: nil, label: nil)
            onClear()
        }
    }

    var body: some View {
        HStack(spacing: 0) {
            RoundButton(icon: RunovaIcons.close, label: "Stop selecting", action: onClear)
            RunovaText("\(selected.count) selected", style: RunovaType.title, maxLines: 1).padding(.horizontal, 8)
            Spacer(minLength: 0)
            if can.notSpam { button(RunovaIcons.inbox, "Not spam", .notSpam) }
            if can.restore { button(RunovaIcons.undo, "Put it back", .restore) }
            if can.archive { button(RunovaIcons.archive, "Archive", .archive) }
            if can.trash { button(RunovaIcons.trash, "Move to the trash", .trash) }
            if can.delete { button(RunovaIcons.trash, "Delete for good", .delete) }
            if can.mark || can.moveAway {
                RoundButton(icon: RunovaIcons.more, label: "More", isPlain: true, action: onMore)
            }
        }
        .padding(.horizontal, 6)
    }
}

/// What the list has to say about itself, above the rows.
private struct Strips: View {
    let box: MailboxView
    let account: AccountView?

    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    private enum Said: Equatable { case signedOut, offline, catchingUp, nothing }

    private var said: Said {
        if account?.isSignedOut == true { return .signedOut }
        if box.isOffline { return .offline }
        return box.isCatchingUp && !box.isLoading ? .catchingUp : .nothing
    }

    var body: some View {
        VStack(spacing: 0) {
            switch said {
            case .signedOut:
                Strip(icon: RunovaIcons.lock, text: "You are signed out of \(account?.server ?? "").", color: palette.warning) {
                    RunovaChip(text: "Sign in", tone: .primary) {
                        if let account { core.signInAgain(account: account.id) }
                    }
                }
            case .offline:
                Strip(
                    icon: RunovaIcons.cloud, text: "No connection to your mail server. This is what is on your phone.",
                    color: palette.mutedForeground
                ) { EmptyView() }
            case .catchingUp:
                Strip(icon: nil, text: "Getting the rest of your mail…", color: palette.mutedForeground) { EmptyView() }
            case .nothing: EmptyView()
            }
        }
        .animation(.easeOut(duration: 0.2), value: said)
    }
}

private struct Strip<Trailing: View>: View {
    let icon: String?
    let text: String
    let color: Color
    @ViewBuilder let trailing: () -> Trailing

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 10) {
            if let icon {
                RunovaIcon(glyph: icon, size: 13, color: color)
            } else {
                Spinner(size: 14, color: color)
            }
            RunovaText(text, style: RunovaType.small, color: palette.foreground.opacity(0.8))
            Spacer(minLength: 0)
            trailing()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 9)
        .background(color.opacity(0.1))
        .transition(.opacity.combined(with: .move(edge: .top)))
        .onAppear { UIAccessibility.post(notification: .announcement, argument: text) }
    }
}

/// A row, or the title of those that follow.
private enum Entry: Identifiable {
    case group(String)
    case row(RowView, Int)

    var id: String {
        switch self {
        case .group(let title): return "group \(title)"
        case .row(let row, _): return "\(row.account)/\(row.thread)"
        }
    }
}

private struct MailList: View {
    let box: MailboxView
    let open: String?
    let chosen: Set<ThreadRef>?
    @Binding var isAtTop: Bool
    let onToggle: (RowView) -> Void

    @State private var refreshing = Refreshing()
    @Environment(\.core) private var core
    @Environment(\.times) private var times

    private var entries: [Entry] {
        var all: [Entry] = []
        var group: String?
        for (index, row) in box.rows.enumerated() {
            let title = times.group(row.at)
            if title != group && box.kind != .drafts {
                group = title
                all.append(.group(title))
            }
            all.append(.row(row, index))
        }
        return all
    }

    var body: some View {
        List {
            Group {
                Color.clear.frame(height: 1)
                    .onAppear { isAtTop = true }
                    .onDisappear { isAtTop = false }
                    .accessibilityHidden(true)
                ListHead(box: box)
                if box.rows.isEmpty {
                    let said = nothing(in: box)
                    RunovaEmptyState(
                        icon: box.isUnreadOnly ? RunovaIcons.doneAll : box.kind.icon, title: said.title, detail: said.detail)
                }
                ForEach(entries, content: entry)
                if box.hasMore {
                    Spinner().frame(maxWidth: .infinity).padding(16).id("more \(box.rows.count)")
                        .onAppear { core.loadMore() }
                }
                // The last row can be pulled up from under the button.
                Color.clear.frame(height: 84).accessibilityHidden(true)
            }
            .listRowInsets(EdgeInsets())
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .environment(\.defaultMinListRowHeight, 1)
        .animation(.easeOut(duration: 0.25), value: box.rows.map(\.ref))
        .refreshable {
            core.refresh()
            await refreshing.wait()
        }
        .onAppear { refreshing.isBusy = box.isRefreshing }
        .onChange(of: box.isRefreshing) { refreshing.isBusy = $0 }
    }

    @ViewBuilder private func entry(_ entry: Entry) -> some View {
        switch entry {
        case .group(let title):
            RunovaSectionTitle(text: title)
                .padding(.leading, 16)
                .padding(.top, 12)
                .padding(.bottom, 4)
                .accessibilityAddTraits(.isHeader)
        case .row(let row, let index):
            mail(row).onAppear {
                // Before somebody gets to the end, what comes after it is there.
                if box.hasMore && index >= box.rows.count - 12 { core.loadMore() }
            }
        }
    }

    private func act(_ action: Action, _ row: RowView) {
        core.act(action: action, threads: [row.ref], folder: nil, label: nil)
    }

    private func mail(_ row: RowView) -> some View {
        MailRow(
            row: row, isSelected: chosen?.contains(row.ref) ?? false, isOpen: row.thread == open,
            // A finger that selects does not mean to throw away.
            toRight: chosen == nil ? Pull.right(box.can, isUnread: row.isUnread) : nil,
            toLeft: chosen == nil ? Pull.left(box.can) : nil,
            onPull: { act($0.action, row) },
            onSelect: { onToggle(row) },
            onStar: box.can.mark ? { act(row.isStarred ? .unstar : .star, row) } : nil
        ) {
            if chosen != nil {
                onToggle(row)
            } else if let draft = row.draft {
                core.editDraft(account: row.account, draft: draft)
            } else {
                core.openThread(at: row.ref)
            }
        }
    }
}

/// What the list can be narrowed to, and how a folder is emptied.
private struct ListHead: View {
    let box: MailboxView

    @State private var emptied: MailboxView?
    @StateObject private var asking = Asking()
    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    var body: some View {
        if box.kind == .spam || box.kind == .trash {
            if !box.rows.isEmpty { away }
        } else if box.can.mark && (!box.rows.isEmpty || box.isUnreadOnly) {
            RunovaChip(
                text: "Unread", icon: box.isUnreadOnly ? RunovaIcons.close : RunovaIcons.filter,
                tone: box.isUnreadOnly ? .primary : .soft
            ) { core.showUnreadOnly(isOn: !box.isUnreadOnly) }
            .accessibilityLabel(box.isUnreadOnly ? "Show all mail" : "Show unread mail only")
            .padding(.leading, 14)
            .padding(.top, 10)
        }
    }

    private var away: some View {
        HStack(spacing: 10) {
            RunovaText(
                asking.problem ?? "Mail is deleted from here after 30 days.", style: RunovaType.small,
                color: asking.problem == nil ? palette.mutedForeground : palette.destructive)
            Spacer(minLength: 0)
            RunovaChip(text: asking.isBusy ? "Emptying…" : "Empty", icon: RunovaIcons.trash, tone: .danger) {
                emptied = box
            }
        }
        .padding(.leading, 16)
        .padding(.trailing, 10)
        .padding(.top, 8)
        .mailDialog(
            about: $emptied, title: { "Empty \($0.kind == .spam ? "Spam" : "the trash")?" },
            detail: { _ in "Everything in it is deleted for good, also what is not on this phone." },
            action: "Delete it all"
        ) { shown in
            guard let account = shown.rows.first?.account else { return }
            asking.ask { try await core.emptyFolder(account: account, kind: shown.kind == .spam ? "spam" : "trash") }
        }
    }
}

/// Starts a letter. It folds to its sign while somebody reads on.
private struct WriteButton: View {
    let isWide: Bool

    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    var body: some View {
        Button {
            core.write(to: [], subject: "", text: "")
        } label: {
            HStack(spacing: 10) {
                RunovaIcon(glyph: RunovaIcons.edit, size: 16, color: palette.primaryForeground)
                if isWide {
                    RunovaText("Write", style: RunovaType.title, color: palette.primaryForeground, maxLines: 1)
                        .fixedSize()
                        .transition(.opacity)
                }
            }
            .padding(.horizontal, 19)
            .frame(height: 54)
            .background(Capsule().fill(palette.primary))
            .shadow(color: palette.primary.opacity(0.35), radius: 10, y: 4)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Write")
        .animation(.easeOut(duration: 0.2), value: isWide)
    }
}
