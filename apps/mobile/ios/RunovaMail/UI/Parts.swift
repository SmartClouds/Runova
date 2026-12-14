import SwiftUI

struct RoundButton: View {
    let icon: String
    let label: String
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            RunovaIcon(glyph: icon, size: 14, color: palette.foreground.opacity(0.88))
                .frame(width: 36, height: 36)
                .background(Circle().fill(palette.foreground.opacity(0.05)))
                .frame(width: 44, height: 44)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

extension View {
    /// A page that fits does not bounce, where iOS can be told so.
    @ViewBuilder func scrollBounceWhenNeeded() -> some View {
        if #available(iOS 16.4, *) { scrollBounceBehavior(.basedOnSize) } else { self }
    }

    /// Asks before something that can not be taken back. `about` is what it is about, or nil when closed.
    func mailDialog<Item>(
        about: Binding<Item?>, title: @escaping (Item) -> String, detail: @escaping (Item) -> String, action: String,
        onConfirm: @escaping (Item) -> Void
    ) -> some View {
        overlay {
            ZStack {
                if let item = about.wrappedValue {
                    Color.black.opacity(0.6)
                        .ignoresSafeArea()
                        .onTapGesture { about.wrappedValue = nil }
                        .accessibilityHidden(true)
                        .transition(.opacity)
                    DialogCard(
                        title: title(item), detail: detail(item), action: action,
                        onDismiss: { about.wrappedValue = nil },
                        onConfirm: {
                            about.wrappedValue = nil
                            onConfirm(item)
                        }
                    )
                    .transition(.opacity.combined(with: .scale(scale: 0.94)))
                }
            }
            .animation(.easeOut(duration: 0.18), value: about.wrappedValue != nil)
        }
    }
}

private struct DialogCard: View {
    let title: String
    let detail: String
    let action: String
    let onDismiss: () -> Void
    let onConfirm: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let radius = RunovaShape.lg + 8
        VStack(alignment: .leading, spacing: 8) {
            RunovaText(title, style: RunovaType.title)
            RunovaText(detail, color: palette.mutedForeground)
            HStack(spacing: 8) {
                RunovaButton(text: "Cancel", kind: .soft, wide: true, action: onDismiss)
                RunovaButton(text: action, kind: .danger, wide: true, action: onConfirm)
            }
            .padding(.top, 10)
        }
        .padding(20)
        .frame(maxWidth: 420, alignment: .leading)
        .runovaGlass(radius: radius)
        .background(RoundedRectangle(cornerRadius: radius).fill(palette.popover))
        .padding(24)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
    }
}
