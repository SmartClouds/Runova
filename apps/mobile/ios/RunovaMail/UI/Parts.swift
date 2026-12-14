import SwiftUI

extension RunovaTextStyle {
    func weight(_ weight: CGFloat) -> RunovaTextStyle {
        RunovaTextStyle(size: size, lineHeight: lineHeight, weight: weight, tracking: tracking, fontName: fontName)
    }
}

/// A round button with nothing but a sign, at least as large as a finger.
struct RoundButton: View {
    let icon: String
    let label: String
    var isPlain = false
    var isOn = false
    var isEnabled = true
    let action: () -> Void

    @Environment(\.palette) private var palette

    private var fill: Color {
        if isOn { return palette.primary.opacity(0.14) }
        return isPlain ? .clear : palette.foreground.opacity(0.05)
    }

    var body: some View {
        Button(action: action) {
            RunovaIcon(glyph: icon, size: 15, color: isOn ? palette.primary : palette.foreground.opacity(0.88))
                .frame(width: 36, height: 36)
                .background(Circle().fill(fill))
                .frame(width: 44, height: 44)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .disabled(!isEnabled)
        .opacity(isEnabled ? 1 : 0.35)
        .accessibilityLabel(label)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}

/// Something is on its way.
struct Spinner: View {
    var size: CGFloat = 18
    var color: Color?

    @State private var turns = false
    @Environment(\.palette) private var palette

    var body: some View {
        let ink = color ?? palette.primary
        ZStack {
            Circle().stroke(ink.opacity(0.18), lineWidth: 2)
            Circle()
                .trim(from: 0, to: 0.25)
                .stroke(ink, style: StrokeStyle(lineWidth: 2, lineCap: .round))
                .rotationEffect(.degrees(turns ? 270 : -90))
                .animation(.linear(duration: 0.85).repeatForever(autoreverses: false), value: turns)
        }
        .padding(1)
        .frame(width: size, height: size)
        .onAppear { turns = true }
        .accessibilityHidden(true)
    }
}

/// A light that passes over the places where something will be.
private struct Shimmer: ViewModifier {
    @State private var passed = false
    @Environment(\.palette) private var palette
    @Environment(\.accessibilityReduceMotion) private var isCalm

    func body(content: Content) -> some View {
        content
            .overlay {
                GeometryReader { space in
                    LinearGradient(
                        colors: [.clear, palette.foreground.opacity(0.16), .clear], startPoint: .leading,
                        endPoint: .trailing
                    )
                    .frame(width: space.size.width * 0.6)
                    .offset(x: space.size.width * (passed ? 1.2 : -0.8))
                    .animation(.linear(duration: 1.3).repeatForever(autoreverses: false), value: passed)
                }
                .mask { content }
                .allowsHitTesting(false)
            }
            .onAppear { passed = !isCalm }
    }
}

extension View {
    func shimmer() -> some View { modifier(Shimmer()) }

    /// A page that fits does not bounce, where iOS can be told so.
    @ViewBuilder func scrollBounceWhenNeeded() -> some View {
        if #available(iOS 16.4, *) { scrollBounceBehavior(.basedOnSize) } else { self }
    }
}

/// A line where a text will be, as wide as this part of the place it is in.
struct SkeletonLine: View {
    let part: CGFloat

    var body: some View {
        GeometryReader { space in RunovaSkeleton(width: space.size.width * part) }.frame(height: 14)
    }
}

enum LabelColors {
    private static let all: [(String, Color)] = [
        ("gray", hsl(220, 0.09, 0.55)), ("red", hsl(0, 0.72, 0.55)), ("orange", hsl(25, 0.90, 0.52)),
        ("yellow", hsl(45, 0.90, 0.48)), ("green", hsl(142, 0.60, 0.40)), ("teal", hsl(175, 0.65, 0.38)),
        ("blue", hsl(214, 0.80, 0.55)), ("purple", hsl(265, 0.65, 0.60)), ("pink", hsl(330, 0.70, 0.58)),
        ("brown", hsl(25, 0.40, 0.42)),
    ]

    static let names = all.map(\.0)

    static func named(_ name: String) -> Color { all.first { $0.0 == name }?.1 ?? all[0].1 }

    /// The colors are written as on the web, and SwiftUI takes another kind of three numbers.
    private static func hsl(_ hue: Double, _ saturation: Double, _ lightness: Double) -> Color {
        let brightness = lightness + saturation * min(lightness, 1 - lightness)
        return Color(
            hue: hue / 360, saturation: brightness == 0 ? 0 : 2 * (1 - lightness / brightness), brightness: brightness)
    }
}

struct LabelDot: View {
    let color: String
    var size: CGFloat = 10

    var body: some View { Circle().fill(LabelColors.named(color)).frame(width: size, height: size) }
}

struct LabelChip: View {
    let label: LabelView

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 5) {
            LabelDot(color: label.color, size: 7)
            RunovaText(label.name, style: RunovaType.caption, color: palette.foreground.opacity(0.8), maxLines: 1)
        }
        .padding(.horizontal, 8)
        .frame(minHeight: 18)
        .background(Capsule().fill(palette.foreground.opacity(0.06)))
        .frame(maxWidth: 140, alignment: .leading)
        .fixedSize(horizontal: true, vertical: false)
    }
}

/// How much room one part of a `Flow` takes at least. It gets all that is left of its line.
private struct FillsKey: LayoutValueKey {
    static let defaultValue: CGFloat? = nil
}

extension View {
    func fillsLine(atLeast width: CGFloat) -> some View { layoutValue(key: FillsKey.self, value: width) }
}

/// Puts things next to each other, and goes on on the next line when there is no more room.
struct Flow: Layout {
    var spacing: CGFloat = 8
    var lineSpacing: CGFloat = 8

    private func places(_ width: CGFloat, _ subviews: Subviews) -> (frames: [CGRect], size: CGSize) {
        var frames: [CGRect] = []
        var (x, y, height, widest) = (CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0))
        var lineStart = 0
        func endLine() {
            // Things of different heights stand in the middle of their line.
            for index in lineStart..<frames.count { frames[index].origin.y += (height - frames[index].height) / 2 }
            lineStart = frames.count
        }
        for subview in subviews {
            let atLeast = subview[FillsKey.self]
            var size = subview.sizeThatFits(ProposedViewSize(width: atLeast == nil ? width : nil, height: nil))
            size.width = min(atLeast ?? size.width, width)
            if x > 0 && x + size.width > width {
                endLine()
                y += height + lineSpacing
                (x, height) = (0, 0)
            }
            if atLeast != nil { size.width = width.isFinite ? width - x : size.width }
            frames.append(CGRect(origin: CGPoint(x: x, y: y), size: size))
            x += size.width + spacing
            height = max(height, size.height)
            widest = max(widest, x - spacing)
        }
        endLine()
        return (frames, CGSize(width: widest, height: y + height))
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        places(proposal.width ?? .infinity, subviews).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (subview, frame) in zip(subviews, places(bounds.width, subviews).frames) {
            subview.place(
                at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                proposal: ProposedViewSize(width: frame.width, height: frame.height))
        }
    }
}

extension FileKind {
    var icon: String {
        switch self {
        case .pdf: return RunovaIcons.filePdf
        case .image: return RunovaIcons.fileImage
        case .video: return RunovaIcons.fileVideo
        case .audio: return RunovaIcons.fileAudio
        case .word: return RunovaIcons.fileWord
        case .sheet: return RunovaIcons.fileSheet
        case .slides: return RunovaIcons.fileSlides
        case .zip: return RunovaIcons.fileZip
        case .code: return RunovaIcons.fileCode
        case .text: return RunovaIcons.logs
        case .other: return RunovaIcons.file
        }
    }
}

extension PlaceKind {
    var icon: String {
        switch self {
        case .inboxes: return RunovaIcons.scenes
        case .inbox: return RunovaIcons.inbox
        case .starred: return RunovaIcons.star
        case .drafts: return RunovaIcons.drafts
        case .sent: return RunovaIcons.send
        case .archive: return RunovaIcons.archive
        case .spam: return RunovaIcons.ban
        case .trash: return RunovaIcons.trash
        case .all: return RunovaIcons.envelope
        case .folder: return RunovaIcons.folder
        case .label: return RunovaIcons.tag
        }
    }
}
