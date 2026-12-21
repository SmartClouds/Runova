import SwiftUI

/// A heading in the side menu and the sections under it.
struct MenuGroup: Identifiable {
    let title: String
    let items: [TabItem]

    var id: String { title }
}

/// The sections the bar at the foot has no room for.
let menuGroups = [
    MenuGroup(
        title: "Workspace",
        items: [
            TabItem(id: "studio", title: "Studio", icon: RunovaIcons.studio),
            TabItem(id: "prompts", title: "Prompt Builder", icon: RunovaIcons.sparkles),
            TabItem(id: "teams", title: "Teams", icon: RunovaIcons.team),
            TabItem(id: "boards", title: "Boards", icon: RunovaIcons.boards),
        ]),
    MenuGroup(
        title: "Operations",
        items: [
            TabItem(id: "status", title: "Status", icon: RunovaIcons.bolt),
            TabItem(id: "vault", title: "Vault", icon: RunovaIcons.vault),
            TabItem(id: "deploy", title: "Deploy", icon: RunovaIcons.deploy),
            TabItem(id: "cloudflare", title: "Cloudflare", icon: RunovaIcons.cloud),
            TabItem(id: "monitoring", title: "Monitoring", icon: RunovaIcons.monitoring),
            TabItem(id: "remote", title: "Remote", icon: RunovaIcons.remote),
        ]),
]

let menuSections = menuGroups.flatMap(\.items)

private let menuWidth: CGFloat = 300

/// A sideways swipe at least this far towards the middle brings the menu in.
private let swipeFar: CGFloat = 60

extension View {
    /// A menu that fits does not bounce, where iOS can be told so.
    @ViewBuilder fileprivate func bouncesOnlyWhenLong() -> some View {
        if #available(iOS 16.4, *) { scrollBounceBehavior(.basedOnSize) } else { self }
    }

    /// A swipe from the end of the screen towards the middle brings the side menu in. A swipe that is
    /// mostly up or down is a scroll and is left alone.
    func swipesInMenu(_ isOpen: Binding<Bool>) -> some View {
        simultaneousGesture(
            DragGesture(minimumDistance: 20)
                .onEnded { end in
                    let across = end.translation.width
                    guard abs(across) > abs(end.translation.height) * 2 else { return }
                    if across < -swipeFar || end.predictedEndTranslation.width < -menuWidth * 0.5 {
                        isOpen.wrappedValue = true
                    }
                })
    }
}

/// The menu over the screen, coming in from the end, the side its button is on, with the screen dimmed
/// beside it. It follows a finger back out, and a tap beside it closes it.
struct SideMenuPanel<Content: View>: View {
    @Binding var isOpen: Bool
    @ViewBuilder let content: () -> Content

    @State private var pushed: CGFloat = 0
    @Environment(\.palette) private var palette

    private var drag: some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { pushed = max(0, $0.translation.width) }
            .onEnded { end in
                if end.predictedEndTranslation.width > menuWidth * 0.5 { isOpen = false }
                withAnimation(.easeOut(duration: 0.2)) { pushed = 0 }
            }
    }

    var body: some View {
        ZStack(alignment: .trailing) {
            if isOpen {
                Color.black.opacity(0.55 * (1 - pushed / menuWidth))
                    .ignoresSafeArea()
                    .onTapGesture { isOpen = false }
                    .accessibilityLabel("Close the menu")
                    .accessibilityAddTraits(.isButton)
                    .transition(.opacity)
                content()
                    .frame(width: menuWidth)
                    .frame(maxHeight: .infinity)
                    .background(RoundLeft(radius: 22).fill(palette.card).ignoresSafeArea())
                    .offset(x: pushed)
                    .accessibilityElement(children: .contain)
                    .accessibilityLabel("Menu")
                    .accessibilityAddTraits(.isModal)
                    .transition(.move(edge: .trailing))
            }
        }
        .gesture(drag, including: isOpen ? .all : .subviews)
        .animation(.easeOut(duration: 0.24), value: isOpen)
    }
}

/// Round on the left only. iOS 16 has no shape for that.
private struct RoundLeft: Shape {
    let radius: CGFloat

    func path(in rect: CGRect) -> Path {
        let corners = CGSize(width: radius, height: radius)
        return Path(
            UIBezierPath(roundedRect: rect, byRoundingCorners: [.topLeft, .bottomLeft], cornerRadii: corners).cgPath)
    }
}

/// What the side menu holds: whose computer it is, the sections the bar has no room for, and this phone.
struct DeviceMenu: View {
    let connection: ConnectionView
    let section: String
    let onSection: (String) -> Void
    let onForget: () -> Void
    let onAbout: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                RunovaIcon(glyph: RunovaIcons.systems, size: 16, color: palette.primary)
                    .frame(width: 40, height: 40)
                    .background(RoundedRectangle(cornerRadius: 12).fill(palette.primary.opacity(0.13)))
                VStack(alignment: .leading, spacing: 0) {
                    RunovaText(connection.systemName, style: RunovaType.title, maxLines: 1)
                    RunovaText(
                        connection.direct == true ? "Connected directly" : "Connected through the relay",
                        style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8)
            .padding(.top, 18)
            .padding(.bottom, 14)
            line
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(menuGroups) { group in
                        RunovaSectionTitle(text: group.title)
                            .padding(.leading, 14)
                            .padding(.top, 16)
                            .padding(.bottom, 6)
                            .accessibilityAddTraits(.isHeader)
                        ForEach(group.items) { item in
                            MenuRow(text: item.title, icon: item.icon, section: item.id == section) {
                                onSection(item.id)
                            }
                        }
                    }
                }
                .padding(.bottom, 8)
            }
            .bouncesOnlyWhenLong()
            line
            VStack(spacing: 0) {
                MenuRow(text: "Forget this phone", icon: RunovaIcons.shield, ink: palette.destructive, action: onForget)
                MenuRow(text: "About Runova", icon: RunovaIcons.info, action: onAbout)
            }
            .padding(.vertical, 8)
        }
        .padding(.horizontal, 10)
    }

    private var line: some View {
        Rectangle().fill(palette.border).frame(height: 1).padding(.horizontal, 8)
    }
}

private struct MenuRow: View {
    let text: String
    let icon: String
    /// Whether this section is the one open, or `nil` for an action, which has nothing to say.
    var section: Bool?
    var ink: Color?
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let isOn = section == true
        let color = ink ?? (isOn ? palette.primary : palette.foreground.opacity(0.88))
        Button(action: action) {
            HStack(spacing: 14) {
                RunovaIcon(glyph: icon, size: 16, color: isOn || ink != nil ? color : color.opacity(0.7))
                RunovaText(
                    text, style: RunovaTextStyle(size: 14, lineHeight: 20, weight: isOn ? 600 : 500), color: color,
                    maxLines: 1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 46)
            .background(RoundedRectangle(cornerRadius: 12).fill(isOn ? palette.primary.opacity(0.13) : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}
