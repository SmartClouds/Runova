import SwiftUI

/// A page that lies on another one, and goes away to the right. A finger at its edge can pull it there.
struct Pushed<Content: View>: View {
    let onBack: () -> Void
    @ViewBuilder let content: () -> Content

    @State private var pulled: CGFloat = 0
    @Environment(\.palette) private var palette

    private func drag(_ width: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 8, coordinateSpace: .global)
            .onChanged { pulled = max(0, $0.translation.width) }
            .onEnded { end in
                let goes = end.predictedEndTranslation.width > width * 0.5
                withAnimation(.easeOut(duration: 0.22)) { pulled = goes ? width : 0 }
                if goes { onBack() }
            }
    }

    var body: some View {
        GeometryReader { space in
            content()
                .frame(width: space.size.width, height: space.size.height)
                .background(palette.card.ignoresSafeArea())
                .overlay(alignment: .leading) {
                    Color.clear.frame(width: 18).contentShape(Rectangle()).gesture(drag(space.size.width))
                        .accessibilityHidden(true)
                }
                .offset(x: pulled)
        }
        .accessibilityAction(.escape, onBack)
        .transition(.move(edge: .trailing))
    }
}

/// A page of the settings. Its lines stay short on a tablet.
struct Page<Trailing: View, Content: View>: View {
    let title: String
    var subtitle: String?
    let onBack: () -> Void
    @ViewBuilder var trailing: () -> Trailing
    @ViewBuilder let content: () -> Content

    var body: some View {
        RunovaScreen(title: title, subtitle: subtitle, onBack: onBack, trailing: trailing) {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) { content() }
                    .frame(maxWidth: 600)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 16)
                    .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
        }
    }
}

extension Page where Trailing == EmptyView {
    init(
        title: String, subtitle: String? = nil, onBack: @escaping () -> Void, @ViewBuilder content: @escaping () -> Content
    ) {
        self.init(title: title, subtitle: subtitle, onBack: onBack, trailing: { EmptyView() }, content: content)
    }
}

/// Rows that belong together, on one piece of glass.
struct Panel<Content: View>: View {
    var title: String?
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let title {
                RunovaSectionTitle(text: title).padding(.leading, 8).accessibilityAddTraits(.isHeader)
            }
            VStack(alignment: .leading, spacing: 0) { content() }
                .padding(.vertical, 4)
                .frame(maxWidth: .infinity, alignment: .leading)
                .runovaGlass(radius: 16)
        }
    }
}

/// Something to fill in on a `Panel`, rather than a row.
struct PanelBody<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 10) { content() }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct PanelLine: View {
    @Environment(\.palette) private var palette

    var body: some View {
        Rectangle().fill(palette.foreground.opacity(0.07)).frame(height: 1).padding(.horizontal, 14)
    }
}

/// One row of a `Panel`.
struct SettingRow<Lead: View, Trailing: View>: View {
    let title: String
    var detail: String?
    @ViewBuilder let lead: () -> Lead
    @ViewBuilder let trailing: () -> Trailing
    var action: (() -> Void)?

    @Environment(\.palette) private var palette

    private var hasTrailing: Bool { Trailing.self != EmptyView.self }

    private var words: some View {
        HStack(spacing: 12) {
            lead()
            VStack(alignment: .leading, spacing: 2) {
                RunovaText(title, style: RunovaType.labelStrong, maxLines: 2)
                if let detail, !detail.isEmpty {
                    RunovaText(detail, style: RunovaType.small, color: palette.mutedForeground)
                }
            }
            Spacer(minLength: 0)
            if action != nil && !hasTrailing {
                RunovaIcon(glyph: RunovaIcons.forward, size: 11, color: palette.mutedForeground.opacity(0.7))
            }
        }
        .frame(minHeight: 40)
        .contentShape(Rectangle())
    }

    var body: some View {
        HStack(spacing: 12) {
            if let action { Button(action: action) { words }.buttonStyle(.plain) } else { words }
            trailing()
        }
        .padding(.leading, 14)
        .padding(.trailing, hasTrailing ? 8 : 14)
        .padding(.vertical, 9)
    }
}

/// The sign a `SettingRow` begins with, when it has one.
struct RowSign: View {
    let icon: String?
    let tone: BadgeTone

    var body: some View { if let icon { RunovaIconTile(icon: icon, tone: tone) } }
}

/// A row that leads somewhere.
struct OpenRow: View {
    let title: String
    let detail: String?
    let icon: String
    let tone: BadgeTone
    let action: () -> Void

    init(_ title: String, _ detail: String?, icon: String, tone: BadgeTone = .primary, action: @escaping () -> Void) {
        self.title = title
        self.detail = detail
        self.icon = icon
        self.tone = tone
        self.action = action
    }

    var body: some View {
        SettingRow(
            title: title, detail: detail, lead: { RowSign(icon: icon, tone: tone) }, trailing: { EmptyView() },
            action: action)
    }
}

/// A row with something to press at its end. With `onOpen` the rest of it leads somewhere too.
struct ControlRow<Control: View>: View {
    let title: String
    let detail: String?
    let icon: String?
    let tone: BadgeTone
    let onOpen: (() -> Void)?
    let control: () -> Control

    init(
        _ title: String, _ detail: String? = nil, icon: String? = nil, tone: BadgeTone = .primary,
        onOpen: (() -> Void)? = nil, @ViewBuilder control: @escaping () -> Control
    ) {
        self.title = title
        self.detail = detail
        self.icon = icon
        self.tone = tone
        self.onOpen = onOpen
        self.control = control
    }

    var body: some View {
        SettingRow(
            title: title, detail: detail, lead: { RowSign(icon: icon, tone: tone) }, trailing: control, action: onOpen)
    }
}

struct Hint: View {
    let text: String

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaText(text, style: RunovaType.small, color: palette.mutedForeground).padding(.horizontal, 8)
    }
}

/// One of a few, as chips.
struct Choices<Value: Hashable>: View {
    let items: [(value: Value, name: String)]
    let chosen: Value
    let onChoose: (Value) -> Void

    var body: some View {
        Flow {
            ForEach(items, id: \.value) { item in
                let isOn = item.value == chosen
                RunovaChip(text: item.name, icon: isOn ? RunovaIcons.check : nil, tone: isOn ? .primary : .soft) {
                    onChoose(item.value)
                }
                .accessibilityAddTraits(isOn ? .isSelected : [])
            }
        }
    }
}

/// A field with its name above it.
struct Named: View {
    let name: String
    @Binding var value: String
    let example: String
    var isSecret = false
    var keyboard = UIKeyboardType.default
    var content: UITextContentType?
    var onDone: (() -> Void)?

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            RunovaText(name, style: RunovaType.small, color: palette.mutedForeground)
                .padding(.leading, 4)
                .accessibilityHidden(true)
            RunovaTextField(
                value: $value, placeholder: example, secure: isSecret, label: name, keyboard: keyboard, content: content,
                onDone: onDone)
        }
    }
}

struct SaveButton: View {
    @ObservedObject var asking: Asking
    let isReady: Bool
    var text = "Save"
    let onSave: () -> Void

    var body: some View {
        RunovaButton(text: asking.isBusy ? "Saving…" : text, enabled: isReady && !asking.isBusy, action: onSave)
            .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

/// Something that only the server knows, and is read when its page opens.
@MainActor
final class Remote<Value>: ObservableObject {
    @Published var value: Value?
    @Published private(set) var problem: String?
    @Published private(set) var round = 0

    /// Reads it again, for what changed. What is there stays until the answer comes.
    func again() {
        problem = nil
        round += 1
    }

    func read(_ run: () async throws -> Value) async {
        do {
            value = try await run()
            problem = nil
        } catch let MailError.Refused(text, _, _) {
            problem = text
        } catch {
            // The page was left before the answer came.
        }
    }
}

/// Draws it once it is there, and before that where it will be, or why it is not.
struct Loaded<Value, Content: View>: View {
    @ObservedObject var remote: Remote<Value>
    var rows = 3
    let read: () async throws -> Value
    @ViewBuilder let content: (Value) -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let value = remote.value {
                content(value)
            } else if let problem = remote.problem {
                Panel {
                    PanelBody {
                        Problem(text: problem)
                        RunovaChip(text: "Try again", icon: RunovaIcons.refresh) { remote.again() }
                    }
                }
            } else {
                Panel {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(0..<rows, id: \.self) { _ in
                            VStack(alignment: .leading, spacing: 8) {
                                SkeletonLine(part: 0.45)
                                SkeletonLine(part: 0.75)
                            }
                            .padding(16)
                        }
                    }
                    .shimmer()
                }
                .accessibilityElement()
                .accessibilityLabel("Loading")
            }
        }
        .task(id: remote.round) { await remote.read(read) }
    }
}
