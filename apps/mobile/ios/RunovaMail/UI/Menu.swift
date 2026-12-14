import SwiftUI

private let menuWidth: CGFloat = 304

/// The menu over a narrow screen. It follows a finger, and a tap beside it closes it.
struct Drawer<Content: View>: View {
    @Binding var isOpen: Bool
    @ViewBuilder let content: () -> Content

    @State private var pulled: CGFloat = 0
    @Environment(\.palette) private var palette

    private var drag: some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { pulled = min(0, $0.translation.width) }
            .onEnded { end in
                if end.predictedEndTranslation.width < -menuWidth * 0.5 { isOpen = false }
                withAnimation(.easeOut(duration: 0.2)) { pulled = 0 }
            }
    }

    var body: some View {
        ZStack(alignment: .leading) {
            if isOpen {
                Color.black.opacity(0.55 * (1 + pulled / menuWidth))
                    .ignoresSafeArea()
                    .onTapGesture { isOpen = false }
                    .accessibilityLabel("Close the menu")
                    .accessibilityAddTraits(.isButton)
                    .transition(.opacity)
                content()
                    .frame(width: menuWidth)
                    .background(RoundRight(radius: 22).fill(palette.card).ignoresSafeArea())
                    .offset(x: pulled)
                    .accessibilityElement(children: .contain)
                    .accessibilityAddTraits(.isModal)
                    .transition(.move(edge: .leading))
            }
        }
        .gesture(drag, including: isOpen ? .all : .subviews)
        .animation(.easeOut(duration: 0.24), value: isOpen)
    }
}

/// Round on the right only. iOS 16 has no shape for that.
private struct RoundRight: Shape {
    let radius: CGFloat

    func path(in rect: CGRect) -> Path {
        let corners = CGSize(width: radius, height: radius)
        return Path(
            UIBezierPath(roundedRect: rect, byRoundingCorners: [.topRight, .bottomRight], cornerRadii: corners).cgPath)
    }
}

/// Whose mail it is, the places it is in, and the way to the settings. `onGo` follows every tap.
struct MailMenu: View {
    let view: MailView
    let box: MailboxView
    let onGo: () -> Void
    let onSettings: () -> Void
    let onAccounts: () -> Void

    @State private var showsAccounts = false
    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    private func go(_ run: () -> Void) {
        run()
        onGo()
    }

    private func row(_ place: PlaceView) -> some View {
        MenuRow(
            text: place.title, icon: place.kind.icon, isOn: place.isActive, count: place.count, depth: Int(place.depth)
        ) { go { core.openPlace(place: place.id) } }
    }

    private func title(_ text: String) -> some View {
        RunovaSectionTitle(text: text)
            .padding(.leading, 14)
            .padding(.top, 16)
            .padding(.bottom, 6)
            .accessibilityAddTraits(.isHeader)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let active = view.accounts.first(where: \.isActive) {
                Whose(account: active, isOpen: showsAccounts) {
                    withAnimation(.easeOut(duration: 0.2)) { showsAccounts.toggle() }
                }
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if showsAccounts { accounts.transition(.opacity) }
                    ForEach(box.places.filter { $0.kind != .folder }, id: \.id) { row($0) }
                    folders
                    labels
                }
                .padding(.bottom, 12)
            }
            .scrollBounceWhenNeeded()
            MenuRow(text: "Settings", icon: RunovaIcons.settings) { go(onSettings) }.padding(.vertical, 8)
        }
        .padding(.horizontal, 10)
    }

    @ViewBuilder private var folders: some View {
        let own = box.places.filter { $0.kind == .folder }
        if !own.isEmpty {
            title("Folders")
            ForEach(own, id: \.id) { row($0) }
        }
    }

    @ViewBuilder private var labels: some View {
        if !box.labels.isEmpty {
            title("Labels")
            ForEach(box.labels, id: \.id) { label in
                MenuRow(
                    text: label.name, icon: RunovaIcons.tag, isOn: label.isActive, color: LabelColors.named(label.color)
                ) { go { core.openPlace(place: label.place) } }
            }
        }
    }

    private func use(_ account: AccountView) {
        showsAccounts = false
        if account.isSignedOut {
            core.signInAgain(account: account.id)
        } else {
            core.switchAccount(account: account.id)
        }
    }

    private var accounts: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(view.accounts.filter { !$0.isActive }, id: \.id) { account in
                Other(account: account) { go { use(account) } }
            }
            MenuRow(text: "Add an account", icon: RunovaIcons.add) { go { core.startSignIn() } }
            MenuRow(text: "Manage accounts", icon: RunovaIcons.account) { go(onAccounts) }
            Rectangle().fill(palette.border).frame(height: 1).padding(.horizontal, 12).padding(.vertical, 6)
        }
        .padding(.bottom, 10)
    }
}

private struct Whose: View {
    let account: AccountView
    let isOpen: Bool
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                RunovaAvatar(initials: account.initials, tone: Int(account.tone), size: 44, ring: true)
                VStack(alignment: .leading, spacing: 0) {
                    RunovaText(account.name, style: RunovaType.title, maxLines: 1)
                    RunovaText(account.email, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                }
                Spacer(minLength: 0)
                RunovaIcon(glyph: RunovaIcons.down, size: 12, color: palette.mutedForeground)
                    .rotationEffect(.degrees(isOpen ? 180 : 0))
            }
            .padding(10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Shows the other accounts")
        .padding(.vertical, 8)
    }
}

private struct Other: View {
    let account: AccountView
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                RunovaAvatar(initials: account.initials, tone: Int(account.tone), size: 32)
                VStack(alignment: .leading, spacing: 0) {
                    RunovaText(account.name, style: RunovaType.labelStrong, maxLines: 1)
                    RunovaText(
                        account.isSignedOut ? "Sign in again" : account.email, style: RunovaType.small,
                        color: account.isSignedOut ? palette.warning : palette.mutedForeground, maxLines: 1)
                }
                Spacer(minLength: 0)
                if account.unread > 0 { Count(count: account.unread, isOn: true) }
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 52)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

private struct MenuRow: View {
    let text: String
    let icon: String
    var isOn = false
    var count: UInt32 = 0
    var depth = 0
    var color: Color?
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let ink = isOn ? palette.primary : palette.foreground.opacity(0.88)
        Button(action: action) {
            HStack(spacing: 14) {
                RunovaIcon(glyph: icon, size: 16, color: color ?? ink.opacity(isOn ? 1 : 0.7))
                RunovaText(text, style: RunovaType.body.weight(isOn ? 600 : 500), color: ink, maxLines: 1)
                Spacer(minLength: 0)
                if count > 0 { Count(count: count, isOn: isOn) }
            }
            .padding(.leading, 14 + 16 * CGFloat(depth))
            .padding(.trailing, 12)
            .frame(minHeight: 44)
            .background(RoundedRectangle(cornerRadius: 12).fill(isOn ? palette.primary.opacity(0.13) : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}

private struct Count: View {
    let count: UInt32
    let isOn: Bool

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaText(
            count > 999 ? "999+" : String(count), style: RunovaType.small.weight(600),
            color: isOn ? palette.primary : palette.mutedForeground
        )
        .fixedSize()
    }
}
