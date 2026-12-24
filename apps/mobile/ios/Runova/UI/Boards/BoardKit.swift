import SwiftUI

/// What the board screens can ask for (E144, E145). Nearly all of it is one intent to the core.
struct BoardIntents {
    var act: (BoardIntent) -> Void = { _ in }
    /// The bytes of a picture whose key the core says is here.
    var picture: (String) -> Data? = { _ in nil }
    /// Puts picked files on the open card.
    var attach: ([URL]) -> Void = { _ in }
    /// Makes a picked picture the background of the open board.
    var setPicture: (Data) -> Void = { _ in }
    /// Makes a board of an export.
    var importBoard: (Int64, Bool, URL) -> Void = { _, _, _ in }
    var mentions: (String, [PersonChip]) -> [PersonChip] = { _, _ in [] }
    var shareLink: (String) -> Void = { _ in }
    /// The files of a new card, picked for the board with this id.
    var newCard = ComposerIntents()
}

private struct BoardPictureKey: EnvironmentKey {
    static let defaultValue: (String) -> Data? = { _ in nil }
}

private struct BoardPicturesReadyKey: EnvironmentKey {
    static let defaultValue: [String] = []
}

extension EnvironmentValues {
    var boardPicture: (String) -> Data? {
        get { self[BoardPictureKey.self] }
        set { self[BoardPictureKey.self] = newValue }
    }

    /// The keys of pictures the core has.
    var boardPicturesReady: [String] {
        get { self[BoardPicturesReadyKey.self] }
        set { self[BoardPicturesReadyKey.self] = newValue }
    }
}

func boardTrimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

// MARK: - Paint: what the color names of a board look like. The same values as the website's.

struct BoardPaint {
    let solid: Color
    let ink: Color

    private static let all: [String: BoardPaint] = [
        "green": BoardPaint(solid: Color(hex: 0x3ECF8E), ink: Color(hex: 0x04261A)),
        "yellow": BoardPaint(solid: Color(hex: 0xF2C94C), ink: Color(hex: 0x2E2300)),
        "orange": BoardPaint(solid: Color(hex: 0xFF9F5A), ink: Color(hex: 0x331600)),
        "red": BoardPaint(solid: Color(hex: 0xFF7B72), ink: Color(hex: 0x2E0502)),
        "purple": BoardPaint(solid: Color(hex: 0xB197FC), ink: Color(hex: 0x150735)),
        "blue": BoardPaint(solid: Color(hex: 0x74A9FF), ink: Color(hex: 0x03152F)),
        "sky": BoardPaint(solid: Color(hex: 0x63D2F0), ink: Color(hex: 0x03262F)),
        "lime": BoardPaint(solid: Color(hex: 0xA9D65C), ink: Color(hex: 0x1A2703)),
        "pink": BoardPaint(solid: Color(hex: 0xF58CCB), ink: Color(hex: 0x380322)),
    ]
    private static let gray = BoardPaint(solid: Color(hex: 0xA3AAB8), ink: Color(hex: 0x12151C))

    static func of(_ name: String?) -> BoardPaint { all[name ?? ""] ?? gray }
}

private struct BoardGlow {
    let x: CGFloat
    let y: CGFloat
    let color: UInt32
    let opacity: Double
}

private struct BoardSurface {
    let from: UInt32
    let to: UInt32
    var glows: [BoardGlow] = []

    static let all: [String: BoardSurface] = [
        "runova": BoardSurface(
            from: 0x0B3D29, to: 0x07130E,
            glows: [BoardGlow(x: 0.85, y: 0, color: 0x00E673, opacity: 0.2)]),
        "slate": BoardSurface(from: 0x262B36, to: 0x15181F),
        "ocean": BoardSurface(from: 0x154A7D, to: 0x0B2745),
        "plum": BoardSurface(from: 0x543073, to: 0x29163D),
        "ember": BoardSurface(from: 0x7D3222, to: 0x3B1510),
        "sand": BoardSurface(from: 0x6B5331, to: 0x342817),
        "dawn": BoardSurface(
            from: 0x4A2F63, to: 0x241A3D,
            glows: [
                BoardGlow(x: 0.85, y: 0, color: 0xE0785A, opacity: 0.6),
                BoardGlow(x: 0.1, y: 1, color: 0x8A3F8A, opacity: 0.8),
            ]),
        "aurora": BoardSurface(
            from: 0x10303A, to: 0x0A1826,
            glows: [
                BoardGlow(x: 0.2, y: 0, color: 0x1FB987, opacity: 0.6),
                BoardGlow(x: 0.9, y: 0.3, color: 0x2F6FD6, opacity: 0.6),
            ]),
        "dusk": BoardSurface(
            from: 0x232A5C, to: 0x15152F,
            glows: [
                BoardGlow(x: 0.5, y: 1.1, color: 0xD1604F, opacity: 0.6),
                BoardGlow(x: 0, y: 0, color: 0x3B4CB8, opacity: 0.7),
            ]),
        "lagoon": BoardSurface(
            from: 0x0F3F55, to: 0x08202F,
            glows: [
                BoardGlow(x: 0.8, y: 0.1, color: 0x22B8C9, opacity: 0.6),
                BoardGlow(x: 0.1, y: 0.9, color: 0x1C6F9E, opacity: 0.8),
            ]),
        "meadow": BoardSurface(
            from: 0x24502F, to: 0x10261A,
            glows: [
                BoardGlow(x: 0.15, y: 0.1, color: 0x8FBF4A, opacity: 0.5),
                BoardGlow(x: 0.9, y: 0.9, color: 0x1F8A62, opacity: 0.6),
            ]),
        "nebula": BoardSurface(
            from: 0x2C1D57, to: 0x130E2B,
            glows: [
                BoardGlow(x: 0.75, y: 0.2, color: 0xC04FB5, opacity: 0.6),
                BoardGlow(x: 0.15, y: 0.8, color: 0x5A4BE0, opacity: 0.7),
            ]),
    ]
}

/// The background of a board. Dark enough for white text in either theme.
struct BoardBackground: View {
    let name: String
    var picture: String?

    var body: some View {
        let surface = BoardSurface.all[name] ?? BoardSurface.all["runova"]!
        GeometryReader { geometry in
            let reach = max(geometry.size.width, geometry.size.height) * 0.65
            ZStack {
                LinearGradient(
                    colors: [Color(hex: surface.from), Color(hex: surface.to)], startPoint: .topLeading,
                    endPoint: UnitPoint(x: 0.5, y: 1))
                ForEach(surface.glows.indices, id: \.self) { at in
                    let glow = surface.glows[at]
                    RadialGradient(
                        colors: [Color(hex: glow.color).opacity(glow.opacity), .clear],
                        center: UnitPoint(x: glow.x, y: glow.y), startRadius: 0, endRadius: reach)
                }
                if let picture {
                    BoardPictureView(key: picture) { EmptyView() }
                        .frame(width: geometry.size.width, height: geometry.size.height)
                        .overlay(Color.black.opacity(0.38))
                }
            }
            .clipped()
        }
        .accessibilityHidden(true)
    }
}

/// A picture the core has, or `empty` until it does.
struct BoardPictureView<Empty: View>: View {
    let key: String
    @ViewBuilder let empty: () -> Empty

    @Environment(\.boardPicture) private var read
    @Environment(\.boardPicturesReady) private var ready
    @State private var image: UIImage?

    private var here: Bool { ready.contains(key) }

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                empty()
            }
        }
        .task(id: "\(key) \(here)") {
            guard here, let data = read(key) else {
                image = nil
                return
            }
            // Decoded off the main thread, or a board full of covers would stutter.
            image = await Task.detached(priority: .userInitiated) {
                UIImage(data: data)?.preparingForDisplay()
            }.value
        }
    }
}

// MARK: - Small pieces

/// Lays its views out in rows and wraps, as words do.
struct BoardFlow: Layout {
    var spacing: CGFloat = 6
    var lineSpacing: CGFloat = 6

    private struct Row {
        let range: Range<Int>
        let height: CGFloat
    }

    private func lines(_ subviews: Subviews, width: CGFloat) -> [Row] {
        var rows: [Row] = []
        var start = 0
        var across: CGFloat = 0
        var height: CGFloat = 0
        for (at, view) in subviews.enumerated() {
            let size = view.sizeThatFits(ProposedViewSize(width: width, height: nil))
            if at > start, across + spacing + size.width > width {
                rows.append(Row(range: start..<at, height: height))
                start = at
                across = 0
                height = 0
            }
            across += (at > start ? spacing : 0) + size.width
            height = max(height, size.height)
        }
        if start < subviews.count { rows.append(Row(range: start..<subviews.count, height: height)) }
        return rows
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        let rows = lines(subviews, width: width)
        let height = rows.reduce(0) { $0 + $1.height } + lineSpacing * CGFloat(max(0, rows.count - 1))
        if width == .infinity {
            let sizes = subviews.map { $0.sizeThatFits(.unspecified).width }
            return CGSize(width: sizes.reduce(0, +) + spacing * CGFloat(max(0, sizes.count - 1)), height: height)
        }
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var top = bounds.minY
        for row in lines(subviews, width: bounds.width) {
            var across = bounds.minX
            for at in row.range {
                let size = subviews[at].sizeThatFits(ProposedViewSize(width: bounds.width, height: nil))
                let place = CGPoint(x: across, y: top + (row.height - size.height) / 2)
                subviews[at].place(at: place, proposal: ProposedViewSize(size))
                across += size.width + spacing
            }
            top += row.height + lineSpacing
        }
    }
}

struct BoardLabelPill: View {
    let label: LabelView

    var body: some View {
        let paint = BoardPaint.of(label.color)
        RunovaText(label.name, style: RunovaType.captionStrong, color: paint.ink, maxLines: 1)
            .padding(.horizontal, 9)
            .padding(.vertical, 2)
            .background(Capsule().fill(paint.solid))
    }
}

extension RunovaType {
    static let captionStrong = RunovaTextStyle(size: 11, lineHeight: 14, weight: 600)
}

/// A person as their initials on the color they have everywhere.
struct BoardPersonDot: View {
    let person: PersonChip
    var size: CGFloat = 24

    var body: some View {
        let paint = BoardPaint.of(person.color)
        let letters = size * 0.38
        Circle()
            .fill(paint.solid)
            .frame(width: size, height: size)
            .overlay(
                RunovaText(
                    person.initials, style: RunovaTextStyle(size: letters, lineHeight: letters * 1.3, weight: 700),
                    color: paint.ink, maxLines: 1)
            )
            .accessibilityLabel(person.name)
    }
}

/// A few people side by side, and how many more there are.
struct BoardPeople: View {
    let people: [PersonChip]
    var most = 3
    var size: CGFloat = 24
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: -5) {
            ForEach(people.prefix(most), id: \.id) { person in
                BoardPersonDot(person: person, size: size)
                    .padding(1.5)
                    .background(Circle().fill(palette.card))
            }
            if people.count > most {
                RunovaText("+\(people.count - most)", style: RunovaType.caption, color: palette.mutedForeground)
                    .padding(.leading, 9)
            }
        }
    }
}

extension RunovaPalette {
    func ink(_ tone: DueTone) -> Color {
        switch tone {
        case .done: return success
        case .overdue: return severityCritical
        case .soon: return warning
        case .plain: return mutedForeground
        }
    }
}

struct BoardDuePill: View {
    let due: DueChip
    @Environment(\.palette) private var palette

    var body: some View {
        let ink = palette.ink(due.tone)
        let filled = due.tone != .plain
        HStack(spacing: 4) {
            RunovaIcon(glyph: due.tone == .done ? RunovaIcons.success : RunovaIcons.clock, size: 10, color: ink)
            RunovaText(due.text, style: RunovaType.caption, color: ink, maxLines: 1)
        }
        .padding(.horizontal, filled ? 7 : 0)
        .padding(.vertical, 2)
        .background(Capsule().fill(filled ? ink.opacity(0.14) : .clear))
    }
}

/// The round box in front of a thing that can be done.
struct BoardDoneCircle: View {
    let done: Bool
    let label: String
    var enabled = true
    let onChange: (Bool) -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        Button {
            onChange(!done)
        } label: {
            ZStack {
                Circle().fill(done ? palette.success : .clear)
                Circle().strokeBorder(done ? palette.success : palette.mutedForeground.opacity(0.6), lineWidth: 1.5)
                if done { RunovaIcon(glyph: RunovaIcons.check, size: 11, color: palette.background) }
            }
            .frame(width: 21, height: 21)
            .frame(width: 40, height: 40)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityLabel(label)
        .accessibilityAddTraits(done ? .isSelected : [])
    }
}

/// A round button with only an icon. `label` is what VoiceOver says.
struct BoardIconButton: View {
    let icon: String
    let label: String
    var ink: Color?
    var fill: Color = .clear
    let action: () -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            RunovaIcon(glyph: icon, size: 15, color: ink ?? palette.foreground)
                .frame(width: 40, height: 40)
                .background(Circle().fill(fill))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// A row of a menu or a sheet.
struct BoardMenuRow<Leading: View, Trailing: View>: View {
    let title: String
    var icon: String?
    var detail: String?
    var danger = false
    var picked: Bool?
    @ViewBuilder var leading: () -> Leading
    @ViewBuilder var trailing: () -> Trailing
    let action: () -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        let ink = danger ? palette.severityCritical : palette.foreground
        HStack(spacing: 12) {
            Button(action: action) {
                HStack(spacing: 12) {
                    leading()
                    if let icon { RunovaIcon(glyph: icon, size: 16, color: danger ? ink : palette.mutedForeground) }
                    VStack(alignment: .leading, spacing: 0) {
                        RunovaText(title, style: RunovaType.label, color: ink, maxLines: 2)
                        if let detail {
                            RunovaText(detail, style: RunovaType.small, color: palette.mutedForeground, maxLines: 2)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(picked == true ? .isSelected : [])
            trailing()
            if picked == true { RunovaIcon(glyph: RunovaIcons.check, size: 14, color: palette.primary) }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 4)
        .frame(minHeight: 46)
    }
}

extension BoardMenuRow where Leading == EmptyView, Trailing == EmptyView {
    init(
        _ title: String, icon: String? = nil, detail: String? = nil, danger: Bool = false, picked: Bool? = nil,
        action: @escaping () -> Void
    ) {
        self.init(
            title: title, icon: icon, detail: detail, danger: danger, picked: picked, leading: { EmptyView() },
            trailing: { EmptyView() }, action: action)
    }
}

extension BoardMenuRow where Trailing == EmptyView {
    init(
        _ title: String, detail: String? = nil, picked: Bool? = nil, @ViewBuilder leading: @escaping () -> Leading,
        action: @escaping () -> Void
    ) {
        self.init(
            title: title, icon: nil, detail: detail, danger: false, picked: picked, leading: leading,
            trailing: { EmptyView() }, action: action)
    }
}

/// A heading inside a sheet.
struct BoardSmallTitle: View {
    let text: String
    @Environment(\.palette) private var palette

    init(_ text: String) { self.text = text }

    var body: some View {
        RunovaText(text, style: RunovaTextStyle(size: 12, lineHeight: 16, weight: 600), color: palette.mutedForeground)
            .padding(.top, 10)
            .padding(.bottom, 2)
            .accessibilityAddTraits(.isHeader)
    }
}

/// One line about a thing that is not there, inside a panel.
struct BoardQuiet: View {
    let text: String
    @Environment(\.palette) private var palette

    init(_ text: String) { self.text = text }

    var body: some View {
        RunovaText(text, style: RunovaType.small, color: palette.mutedForeground)
            .padding(.vertical, 8)
            .padding(.horizontal, 4)
    }
}

/// A panel that rises from the bottom over what is on show.
struct BoardSheet<Content: View>: View {
    let title: String
    let onClose: () -> Void
    @ViewBuilder let content: () -> Content
    @Environment(\.palette) private var palette
    @State private var height: CGFloat = 0

    var body: some View {
        ZStack(alignment: .bottom) {
            Color.black.opacity(0.55)
                .ignoresSafeArea()
                .onTapGesture(perform: onClose)
                .accessibilityHidden(true)
            VStack(spacing: 0) {
                Capsule().fill(palette.foreground.opacity(0.18)).frame(width: 36, height: 4).padding(.top, 9)
                HStack {
                    RunovaText(title, style: RunovaType.heading).accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 0)
                    BoardIconButton(
                        icon: RunovaIcons.close, label: "Close", ink: palette.mutedForeground, action: onClose)
                }
                .padding(.leading, 20)
                .padding(.trailing, 10)
                .padding(.top, 4)
                ScrollView {
                    VStack(alignment: .leading, spacing: 5, content: content)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 16)
                        .padding(.top, 4)
                        .padding(.bottom, 20)
                        .background(
                            GeometryReader { geometry in
                                Color.clear.preference(key: BoardHeight.self, value: geometry.size.height)
                            })
                }
                // As tall as what is in it, up to the screen.
                .frame(maxHeight: height == 0 ? nil : height)
                .onPreferenceChange(BoardHeight.self) { height = $0 }
            }
            .background(
                UnevenTop(radius: 22).fill(palette.popover).ignoresSafeArea(edges: .bottom)
            )
            .overlay(UnevenTop(radius: 22).stroke(palette.foreground.opacity(0.1), lineWidth: 1).allowsHitTesting(false))
            .padding(.top, 28)
        }
        .accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape, onClose)
    }
}

private struct BoardHeight: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

/// Round at the top only.
private struct UnevenTop: Shape {
    let radius: CGFloat

    func path(in rect: CGRect) -> Path {
        Path(
            UIBezierPath(
                roundedRect: rect, byRoundingCorners: [.topLeft, .topRight],
                cornerRadii: CGSize(width: radius, height: radius)
            ).cgPath)
    }
}

/// A whole page over the board, with a way back.
struct BoardPage<Content: View>: View {
    let title: String
    let onBack: () -> Void
    @ViewBuilder let content: () -> Content
    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            RunovaTopBar(title: title, onBack: onBack)
            content().frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
        .background(palette.background.ignoresSafeArea())
        .accessibilityAction(.escape, onBack)
    }
}

/// Values to pick one of, side by side and wrapping.
struct BoardChoiceChips: View {
    let choices: [ChoiceView]
    let picked: String?
    let onPick: (String) -> Void

    var body: some View {
        BoardFlow {
            ForEach(choices, id: \.value) { choice in
                RunovaChip(text: choice.label, tone: choice.value == picked ? .primary : .soft) {
                    onPick(choice.value)
                }
                .accessibilityAddTraits(choice.value == picked ? .isSelected : [])
            }
        }
    }
}

/// The colors a label, a list or a cover can have, with none among them when it may have none.
struct BoardColorDots: View {
    let colors: [ChoiceView]
    let picked: String?
    var none: String?
    let onPick: (String?) -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        BoardFlow(spacing: 8, lineSpacing: 8) {
            if let none {
                dot(none, on: picked == nil, fill: palette.foreground.opacity(0.08), ink: palette.mutedForeground,
                    icon: RunovaIcons.close, always: true) { onPick(nil) }
            }
            ForEach(colors, id: \.value) { choice in
                let paint = BoardPaint.of(choice.value)
                dot(choice.label, on: choice.value == picked, fill: paint.solid, ink: paint.ink,
                    icon: RunovaIcons.check, always: false) { onPick(choice.value) }
            }
        }
    }

    private func dot(
        _ label: String, on: Bool, fill: Color, ink: Color, icon: String, always: Bool, action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            ZStack {
                Circle().fill(fill).padding(4)
                Circle().strokeBorder(on ? palette.foreground : .clear, lineWidth: 2)
                if on || always { RunovaIcon(glyph: icon, size: 13, color: ink) }
            }
            .frame(width: 40, height: 40)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// The backgrounds a board can have, as small boards.
struct BoardBackgroundTiles: View {
    let backgrounds: [ChoiceView]
    let picked: String
    let onPick: (String) -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 4), spacing: 8) {
            ForEach(backgrounds, id: \.value) { each in
                Button {
                    onPick(each.value)
                } label: {
                    BoardBackground(name: each.value)
                        .aspectRatio(1.5, contentMode: .fit)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .overlay {
                            if each.value == picked { RunovaIcon(glyph: RunovaIcons.check, size: 14, color: .white) }
                        }
                        .padding(3)
                        .overlay(
                            RoundedRectangle(cornerRadius: 12)
                                .strokeBorder(each.value == picked ? palette.primary : .clear, lineWidth: 2))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(each.label)
                .accessibilityAddTraits(each.value == picked ? .isSelected : [])
            }
        }
    }
}

struct BoardToggleRow: View {
    let title: String
    var detail: String?
    let on: Bool
    var enabled = true
    let onChange: (Bool) -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 0) {
                RunovaText(title, style: RunovaType.label)
                if let detail { RunovaText(detail, style: RunovaType.small, color: palette.mutedForeground) }
            }
            Spacer(minLength: 0)
            RunovaToggle(isOn: on, label: title, enabled: enabled, onChange: onChange)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
    }
}

/// Save and leave, under a field.
struct BoardSaveRow: View {
    var save = "Save"
    let enabled: Bool
    let onSave: () -> Void
    let onCancel: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            RunovaButton(text: save, enabled: enabled, action: onSave)
            RunovaButton(text: "Cancel", kind: .ghost, action: onCancel)
        }
    }
}

/// What a soft button looks like, for a picker that brings its own button.
struct BoardSoftLabel: View {
    let text: String
    let icon: String
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 8) {
            RunovaIcon(glyph: icon, size: 14, color: palette.foreground.opacity(0.88))
            RunovaText(text, style: RunovaType.labelStrong, color: palette.foreground.opacity(0.88), maxLines: 1)
        }
        .padding(.horizontal, 18)
        .frame(minHeight: 44)
        .background(Capsule().fill(palette.foreground.opacity(0.05)))
        .overlay(Capsule().strokeBorder(palette.foreground.opacity(0.08), lineWidth: 1))
        .contentShape(Capsule())
    }
}

/// What went wrong, over the bottom of a screen.
struct BoardProblemBar: View {
    let text: String
    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14)
        HStack(spacing: 10) {
            RunovaIcon(glyph: RunovaIcons.warning, size: 15, color: palette.severityCritical)
            RunovaText(text, style: RunovaType.small)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .background(shape.fill(palette.popover))
        .background(shape.fill(palette.destructive.opacity(0.12)))
        .overlay(shape.strokeBorder(palette.destructive.opacity(0.35), lineWidth: 1))
    }
}

// MARK: - Dates

/// Days as the core wants them, "2026-12-24", whatever calendar the phone shows.
enum BoardDay {
    static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.firstWeekday = 2
        return calendar
    }()

    private static func formatter(_ format: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = format
        return formatter
    }

    private static let iso = formatter("yyyy-MM-dd")
    private static let short = formatter("MMM d")
    private static let month = formatter("MMMM yyyy")

    static func parse(_ text: String) -> Date? { iso.date(from: text) }
    static func text(_ date: Date) -> String { iso.string(from: date) }
    /// "Dec 13" of "2026-12-13", or nothing.
    static func name(_ text: String) -> String { parse(text).map(short.string(from:)) ?? "" }
    static func monthName(_ date: Date) -> String { month.string(from: date) }
}

/// A month to pick a day from. `value` and what comes back are like "2026-12-24".
struct BoardDayPicker: View {
    let value: String
    let onPick: (String) -> Void
    @State private var shown: Date?
    @Environment(\.palette) private var palette

    private var month: Date {
        let calendar = BoardDay.calendar
        let day = shown ?? BoardDay.parse(value) ?? Date()
        return calendar.date(from: calendar.dateComponents([.year, .month], from: day)) ?? day
    }

    private var days: [Date] {
        let calendar = BoardDay.calendar
        let before = (calendar.component(.weekday, from: month) + 5) % 7
        let length = calendar.range(of: .day, in: .month, for: month)?.count ?? 30
        let weeks = (before + length + 6) / 7
        return (0..<(weeks * 7)).compactMap { calendar.date(byAdding: .day, value: $0 - before, to: month) }
    }

    private func turn(_ by: Int) { shown = BoardDay.calendar.date(byAdding: .month, value: by, to: month) }

    var body: some View {
        VStack(spacing: 2) {
            HStack(spacing: 0) {
                RunovaText(BoardDay.monthName(month), style: RunovaType.labelStrong).padding(.leading, 4)
                Spacer()
                BoardIconButton(icon: RunovaIcons.back, label: "Month before") { turn(-1) }
                BoardIconButton(icon: RunovaIcons.forward, label: "Month after") { turn(1) }
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 7), spacing: 2) {
                ForEach(Array("MTWTFSS".enumerated()), id: \.offset) { _, letter in
                    RunovaText(String(letter), style: RunovaType.caption, color: palette.mutedForeground)
                        .accessibilityHidden(true)
                }
                ForEach(days, id: \.self) { day($0) }
            }
        }
    }

    private func day(_ date: Date) -> some View {
        let calendar = BoardDay.calendar
        let inMonth = calendar.isDate(date, equalTo: month, toGranularity: .month)
        let on = BoardDay.text(date) == value
        let today = calendar.isDateInToday(date)
        let ink = on ? palette.primaryForeground : inMonth ? palette.foreground : palette.mutedForeground.opacity(0.35)
        return Button {
            onPick(BoardDay.text(date))
        } label: {
            RunovaText("\(calendar.component(.day, from: date))", style: RunovaType.label, color: ink)
                .frame(maxWidth: .infinity, minHeight: 42)
                .background(Circle().fill(on ? palette.primary : .clear))
                .overlay(Circle().strokeBorder(today && !on ? palette.primary : .clear, lineWidth: 1))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!inMonth)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// A time like "17:00": five to tap, and a little up and down from there.
struct BoardTimePicker: View {
    let value: String
    let onPick: (String) -> Void

    private var minutes: Int {
        let parts = value.split(separator: ":").compactMap { Int($0) }
        return parts.count == 2 ? parts[0] * 60 + parts[1] : 17 * 60
    }

    private func at(_ minutes: Int) {
        let wrapped = (minutes % 1440 + 1440) % 1440
        onPick(String(format: "%02d:%02d", wrapped / 60, wrapped % 60))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 4) {
                BoardIconButton(icon: RunovaIcons.minus, label: "An hour earlier") { at(minutes - 60) }
                RunovaText(String(format: "%02d", minutes / 60), style: RunovaType.heading)
                BoardIconButton(icon: RunovaIcons.add, label: "An hour later") { at(minutes + 60) }
                RunovaText(":", style: RunovaType.heading)
                BoardIconButton(icon: RunovaIcons.minus, label: "Five minutes earlier") { at(minutes - 5) }
                RunovaText(String(format: "%02d", minutes % 60), style: RunovaType.heading)
                BoardIconButton(icon: RunovaIcons.add, label: "Five minutes later") { at(minutes + 5) }
            }
            BoardChoiceChips(
                choices: ["09:00", "12:00", "15:00", "17:00", "20:00"].map { boardChoice($0, $0) }, picked: value,
                onPick: onPick)
        }
    }
}

func boardChoice(_ value: String, _ label: String) -> ChoiceView {
    ChoiceView(value: value, label: label, color: nil, group: "")
}

// MARK: - Text

/// Markdown as the core cut it up. Links open in the browser.
struct BoardRichText: View {
    let blocks: [TextBlock]
    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(blocks.indices, id: \.self) { at in block(blocks[at]) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func block(_ block: TextBlock) -> some View {
        switch block.kind {
        case .rule:
            Rectangle().fill(palette.foreground.opacity(0.12)).frame(height: 1).padding(.vertical, 4)
        case .code:
            spans(block, style: RunovaType.monoSmall)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .background(RoundedRectangle(cornerRadius: 10).fill(palette.foreground.opacity(0.06)))
        case .quote:
            spans(block, style: RunovaType.body, color: palette.mutedForeground)
                .padding(.leading, 12)
                .overlay(alignment: .leading) {
                    Rectangle().fill(palette.foreground.opacity(0.2)).frame(width: 3)
                }
        case .listItem:
            HStack(alignment: .top, spacing: 8) {
                RunovaText(block.marker ?? "", color: palette.mutedForeground)
                spans(block, style: RunovaType.body)
            }
            .padding(.leading, CGFloat(max(1, block.depth) - 1) * 16)
        case .heading:
            spans(block, style: block.depth <= 2 ? RunovaType.heading : RunovaType.title)
                .accessibilityAddTraits(.isHeader)
        case .paragraph:
            spans(block, style: RunovaType.body)
        }
    }

    private func spans(_ block: TextBlock, style: RunovaTextStyle, color: Color? = nil) -> some View {
        var text = AttributedString()
        for span in block.spans {
            var part = AttributedString(span.text)
            let weight = span.bold ? max(style.weight, 600) : style.weight
            let look = RunovaTextStyle(
                size: style.size, lineHeight: style.lineHeight, weight: weight, tracking: style.tracking,
                fontName: span.code ? "JetBrainsMono-Regular" : style.fontName)
            part.font = span.italic ? look.font.italic() : look.font
            part.foregroundColor = color ?? palette.foreground
            if span.strike { part.strikethroughStyle = Text.LineStyle.single }
            if span.code { part.backgroundColor = palette.foreground.opacity(0.08) }
            if let link = span.link, let url = URL(string: link) {
                part.link = url
                part.foregroundColor = palette.primary
            }
            text += part
        }
        return Text(text)
            .tint(palette.primary)
            .lineSpacing(max(0, style.lineHeight - style.uiFont.lineHeight))
            .fixedSize(horizontal: false, vertical: true)
    }
}

extension RunovaType {
    static let monoSmall = RunovaTextStyle(
        size: 12, lineHeight: 16, weight: 400, tracking: 0, fontName: "JetBrainsMono-Regular")
}
