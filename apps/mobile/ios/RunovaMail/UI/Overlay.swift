import SwiftUI

private struct LeaveKey: EnvironmentKey {
    static let defaultValue: (@escaping () -> Void) -> Void = { $0() }
}

extension EnvironmentValues {
    /// Closes the sheet this is in, and then runs something. iOS shows nothing new while one thing is
    /// still on its way out, so what comes after a sheet waits for it.
    var leaveSheet: (@escaping () -> Void) -> Void {
        get { self[LeaveKey.self] }
        set { self[LeaveKey.self] = newValue }
    }
}

extension View {
    /// Asks before something that can not be taken back. `about` is what it is about, or nil when closed.
    func mailDialog<Item>(
        about: Binding<Item?>, title: @escaping (Item) -> String, detail: @escaping (Item) -> String, action: String,
        cancel: String = "Cancel", isDanger: Bool = true, onCancel: @escaping () -> Void = {},
        onConfirm: @escaping (Item) -> Void
    ) -> some View {
        modifier(
            MailDialog(
                about: about, title: title, detail: detail, action: action, cancel: cancel, isDanger: isDanger,
                onCancel: onCancel, onConfirm: onConfirm))
    }

    /// Choices that come up from the bottom.
    func mailSheet<Item, Sheet: View>(
        about: Binding<Item?>, title: @escaping (Item) -> String, @ViewBuilder content: @escaping (Item) -> Sheet
    ) -> some View {
        modifier(
            MailSheet(about: about) { item in
                SheetPage(title: title(item), inset: 10) {
                    VStack(alignment: .leading, spacing: 0) { content(item) }
                }
            })
    }

    /// Something to fill in.
    func mailForm<Item, Sheet: View>(
        about: Binding<Item?>, title: @escaping (Item) -> String, @ViewBuilder content: @escaping (Item) -> Sheet
    ) -> some View {
        modifier(
            MailSheet(about: about) { item in
                SheetPage(title: title(item), inset: 20) {
                    VStack(alignment: .leading, spacing: 10) { content(item) }.padding(.top, 4)
                }
            })
    }
}

/// What a sheet or a dialog was about last, so it keeps its words while it goes.
private final class Kept<Item> {
    private var last: Item?

    func latest(_ item: Item?) -> Item? {
        if let item { last = item }
        return last
    }
}

private struct MailDialog<Item>: ViewModifier {
    @Binding var about: Item?
    let title: (Item) -> String
    let detail: (Item) -> String
    let action: String
    let cancel: String
    let isDanger: Bool
    let onCancel: () -> Void
    let onConfirm: (Item) -> Void

    @State private var kept = Kept<Item>()

    func body(content: Content) -> some View {
        let item = kept.latest(about)
        content
            .alert(
                item.map(title) ?? "", isPresented: Binding(get: { about != nil }, set: { if !$0 { about = nil } }),
                presenting: item
            ) { item in
                Button(cancel, role: .cancel, action: onCancel)
                Button(action, role: isDanger ? .destructive : nil) { onConfirm(item) }
            } message: { item in
                Text(detail(item))
            }
    }
}

private struct MailSheet<Item, Sheet: View>: ViewModifier {
    @Binding var about: Item?
    @ViewBuilder let sheet: (Item) -> Sheet

    @State private var kept = Kept<Item>()
    @State private var next: (() -> Void)?

    func body(content: Content) -> some View {
        let item = kept.latest(about)
        content
            .sheet(
                isPresented: Binding(get: { about != nil }, set: { if !$0 { about = nil } }),
                onDismiss: {
                    let run = next
                    next = nil
                    run?()
                }
            ) {
                if let item {
                    sheet(item)
                        .environment(\.leaveSheet) { run in
                            next = run
                            about = nil
                        }
                }
            }
    }
}

private struct HeightKey: PreferenceKey {
    static let defaultValue: CGFloat = 0

    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

/// A sheet as high as what is in it. A long one scrolls.
private struct SheetPage<Content: View>: View {
    let title: String
    let inset: CGFloat
    @ViewBuilder let content: () -> Content

    @State private var height: CGFloat = 260
    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            RunovaText(title, style: RunovaType.title, maxLines: 2)
                .accessibilityAddTraits(.isHeader)
                .padding(.horizontal, 20)
                .padding(.top, 26)
                .padding(.bottom, 6)
            ScrollView {
                content()
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, inset)
                    .padding(.bottom, 16)
                    .background { GeometryReader { Color.clear.preference(key: HeightKey.self, value: $0.size.height) } }
            }
            .scrollBounceWhenNeeded()
        }
        .onPreferenceChange(HeightKey.self) { height = $0 + 60 }
        .background(palette.popover.ignoresSafeArea())
        .presentationDetents([.height(height)])
        .presentationDragIndicator(.visible)
    }
}

/// One choice in a sheet. With `leaves` the sheet closes first.
struct SheetRow<Lead: View>: View {
    let text: String
    var icon: String?
    var detail: String?
    var isOn: Bool?
    var isDanger = false
    var indent = 0
    var leaves = true
    @ViewBuilder var lead: () -> Lead
    let action: () -> Void

    @Environment(\.palette) private var palette
    @Environment(\.leaveSheet) private var leaveSheet

    var body: some View {
        Button {
            if leaves { leaveSheet(action) } else { action() }
        } label: {
            HStack(spacing: 14) {
                if Lead.self != EmptyView.self {
                    lead().frame(width: 22, height: 22)
                } else if let icon {
                    RunovaIcon(glyph: icon, size: 16, color: isDanger ? palette.destructive : palette.foreground.opacity(0.75))
                        .frame(width: 22, height: 22)
                }
                VStack(alignment: .leading, spacing: 0) {
                    RunovaText(text, color: isDanger ? palette.destructive : nil, maxLines: 1)
                    if let detail {
                        RunovaText(detail, style: RunovaType.small, color: palette.mutedForeground, maxLines: 2)
                    }
                }
                Spacer(minLength: 0)
                if isOn == true { RunovaIcon(glyph: RunovaIcons.check, size: 14, color: palette.primary) }
            }
            .padding(.leading, 10 + 18 * CGFloat(indent))
            .padding(.trailing, 10)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, minHeight: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn == true ? .isSelected : [])
    }
}

extension SheetRow where Lead == EmptyView {
    init(
        _ text: String, _ icon: String? = nil, detail: String? = nil, isOn: Bool? = nil, isDanger: Bool = false,
        indent: Int = 0, leaves: Bool = true, action: @escaping () -> Void
    ) {
        self.init(
            text: text, icon: icon, detail: detail, isOn: isOn, isDanger: isDanger, indent: indent, leaves: leaves,
            lead: { EmptyView() }, action: action)
    }
}
