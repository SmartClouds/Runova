import SwiftUI

/// A glyph of the icon font as a picture, for the places where iOS only draws pictures.
@MainActor
enum GlyphImage {
    private static var made: [String: UIImage] = [:]

    static func of(_ glyph: String, size: CGFloat = 20) -> UIImage {
        let key = "\(glyph)/\(size)"
        if let image = made[key] { return image }
        let font = UIFont(name: "FontAwesome7Free-Solid", size: size) ?? .systemFont(ofSize: size)
        let text = NSAttributedString(string: glyph, attributes: [.font: font, .foregroundColor: UIColor.black])
        let image = UIGraphicsImageRenderer(size: text.size()).image { _ in text.draw(at: .zero) }
            .withRenderingMode(.alwaysTemplate)
        made[key] = image
        return image
    }
}

extension Pull {
    var icon: String {
        switch self {
        case .archive: return RunovaIcons.archive
        case .notSpam, .restore: return RunovaIcons.inbox
        case .read: return RunovaIcons.envelopeOpen
        case .unread: return RunovaIcons.envelope
        case .trash, .delete: return RunovaIcons.trash
        }
    }

    func color(_ palette: RunovaPalette) -> Color {
        switch self {
        case .archive, .notSpam, .restore: return palette.success
        case .read, .unread: return palette.severityInfo
        case .trash, .delete: return palette.destructive
        }
    }
}

struct GoingText: View {
    let going: Going

    @Environment(\.palette) private var palette

    private var ink: Color {
        switch going {
        case .failed: return palette.destructive
        case .draft: return palette.warning
        default: return palette.severityInfo
        }
    }

    var body: some View {
        RunovaText(going.words, style: RunovaType.label, color: ink, maxLines: 1).fixedSize()
    }
}

/// One conversation. `onSelect` and `onStar` are left out where they make no sense.
struct MailRow: View {
    let row: RowView
    var isSelected = false
    var isOpen = false
    var toRight: Pull?
    var toLeft: Pull?
    var onPull: (Pull) -> Void = { _ in }
    var onSelect: (() -> Void)?
    var onStar: (() -> Void)?
    let onOpen: () -> Void

    @Environment(\.palette) private var palette

    private var weight: CGFloat { row.isUnread ? 600 : 400 }

    private var fill: Color {
        if isSelected { return palette.primary.opacity(0.13) }
        return isOpen ? palette.foreground.opacity(0.07) : .clear
    }

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            HStack(spacing: 0) {
                Circle().fill(row.isUnread ? palette.primary : .clear).frame(width: 7, height: 7).frame(width: 12)
                Face(row: row, isSelected: isSelected, onSelect: onSelect)
            }
            .padding(.top, 2)
            VStack(alignment: .leading, spacing: 2) {
                who.padding(.trailing, 8)
                HStack(spacing: 6) {
                    if let going = row.going { GoingText(going: going) }
                    RunovaText(
                        row.subject, style: RunovaType.label.weight(weight),
                        color: palette.foreground.opacity(row.isUnread ? 1 : 0.85), maxLines: 1)
                    Spacer(minLength: 0)
                }
                .padding(.trailing, 8)
                RunovaText(
                    row.snippet, style: RunovaType.label.weight(400), color: palette.mutedForeground, maxLines: 1
                )
                .padding(.trailing, onStar == nil ? 8 : 36)
                if !row.labels.isEmpty || row.of != nil { marks }
            }
        }
        .padding(.leading, 4)
        .padding(.trailing, 6)
        .padding(.vertical, 10)
        .background(fill)
        .contentShape(Rectangle())
        // The tap first: a long press alone would hold up a finger that scrolls.
        .onTapGesture(perform: onOpen)
        .onLongPressGesture(minimumDuration: 0.4) {
            guard let onSelect else { return }
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            onSelect()
        }
        .overlay(alignment: .bottomTrailing) {
            if let onStar { Star(isOn: row.isStarred, action: onStar).padding(2) }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
        .accessibilityValue(row.isUnread ? "Unread" : "")
        .accessibilityAction(.default, onOpen)
        .modifier(SelectAction(isSelected: isSelected, onSelect: onSelect))
        .swipeActions(edge: .leading, allowsFullSwipe: true) { button(toRight) }
        .swipeActions(edge: .trailing, allowsFullSwipe: true) { button(toLeft) }
        .listRowInsets(EdgeInsets())
        .listRowSeparator(.hidden)
        .listRowBackground(Color.clear)
    }

    @ViewBuilder private func button(_ pull: Pull?) -> some View {
        if let pull {
            Button {
                onPull(pull)
            } label: {
                Label {
                    Text(pull.label)
                } icon: {
                    Image(uiImage: GlyphImage.of(pull.icon))
                }
            }
            .tint(pull.color(palette))
        }
    }

    private var who: some View {
        HStack(spacing: 6) {
            RunovaText(row.who, style: RunovaType.body.weight(weight), maxLines: 1)
            if row.count > 1 {
                RunovaText(String(row.count), style: RunovaType.small, color: palette.mutedForeground).fixedSize()
            }
            Spacer(minLength: 0)
            if row.hasFiles {
                RunovaIcon(glyph: RunovaIcons.attach, size: 12, color: palette.mutedForeground, label: "Has files")
            }
            RowTime(row: row, weight: weight)
        }
    }

    /// Its labels, and whose it is where several accounts are in one list.
    private var marks: some View {
        HStack(spacing: 5) {
            if let of = row.of { RunovaText(of, style: RunovaType.caption, color: palette.primary, maxLines: 1) }
            ForEach(row.labels.prefix(3), id: \.id) { LabelChip(label: $0) }
            if row.labels.count > 3 {
                RunovaText("+\(row.labels.count - 3)", style: RunovaType.caption, color: palette.mutedForeground)
            }
        }
        .padding(.top, 4)
        .padding(.trailing, 36)
    }
}

private struct RowTime: View {
    let row: RowView
    let weight: CGFloat

    @Environment(\.palette) private var palette
    @Environment(\.times) private var times

    var body: some View {
        RunovaText(
            times.short(row.at), style: RunovaType.small.weight(weight),
            color: row.isUnread ? palette.primary : palette.mutedForeground, maxLines: 1
        )
        .fixedSize()
    }
}

/// Select or Deselect among the actions of a row, where it can be selected at all.
private struct SelectAction: ViewModifier {
    let isSelected: Bool
    let onSelect: (() -> Void)?

    func body(content: Content) -> some View {
        if let onSelect {
            content.accessibilityAction(named: Text(isSelected ? "Deselect" : "Select"), onSelect)
        } else {
            content
        }
    }
}

/// Somebody's initials, which turn into a tick when the conversation is selected.
private struct Face: View {
    let row: RowView
    let isSelected: Bool
    let onSelect: (() -> Void)?

    @Environment(\.palette) private var palette

    var body: some View {
        if let onSelect {
            // The row is read as one, and a button merged into it is no action VoiceOver offers. The row has
            // Select and Deselect of its own (SelectAction), as on Android, so this one is left out.
            Button(action: onSelect) { face }
                .buttonStyle(.plain)
                .accessibilityHidden(true)
        } else {
            face.accessibilityHidden(true)
        }
    }

    private var face: some View {
        ZStack {
            if isSelected {
                RunovaIcon(glyph: RunovaIcons.check, size: 16, color: palette.primaryForeground)
                    .frame(width: 40, height: 40)
                    .background(Circle().fill(palette.primary))
                    .transition(.scale(scale: 0.5).combined(with: .opacity))
            } else {
                RunovaAvatar(initials: row.initials, tone: Int(row.tone))
                    .transition(.scale(scale: 0.5).combined(with: .opacity))
            }
        }
        .frame(width: 40, height: 40)
        .contentShape(Circle())
        .animation(.easeOut(duration: 0.16), value: isSelected)
    }
}

struct Star: View {
    let isOn: Bool
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            RunovaIcon(glyph: RunovaIcons.star, size: 15, color: isOn ? palette.warning : palette.foreground.opacity(0.18))
                .scaleEffect(isOn ? 1 : 0.86)
                .animation(.spring(response: 0.3, dampingFraction: 0.35), value: isOn)
                .frame(width: 40, height: 40)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(isOn ? "Remove the star" : "Star")
    }
}

/// Where the rows will be.
struct RowSkeletons: View {
    var count = 9

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(spacing: 0) {
            ForEach(0..<count, id: \.self) { index in
                HStack(alignment: .top, spacing: 10) {
                    Circle().fill(palette.foreground.opacity(0.07)).frame(width: 40, height: 40)
                    VStack(alignment: .leading, spacing: 8) {
                        SkeletonLine(part: 0.35 + CGFloat(index % 3) * 0.08)
                        SkeletonLine(part: 0.9 - CGFloat(index % 4) * 0.1)
                    }
                    .padding(.top, 3)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
        }
        .shimmer()
        .accessibilityElement()
        .accessibilityLabel("Loading")
    }
}
