import SwiftUI

/// How full a ring reads, in the colours `RunovaProgress` turns at 75% and 90%.
enum RingTone {
    case calm, busy, hot

    func color(_ palette: RunovaPalette) -> Color {
        switch self {
        case .calm: return palette.primary
        case .busy: return palette.warning
        case .hot: return palette.destructive
        }
    }
}

/// Three quarters of a circle, open at the foot, as on Android.
private let ringStart = 0.375
private let ringSweep = 0.75

/// A gauge as an open ring that sweeps in to `fraction`, from 0 to 1, with `content` in its middle.
struct RunovaRing<Content: View>: View {
    let fraction: Double
    let tone: RingTone
    let description: String
    var size: CGFloat = 96
    var stroke: CGFloat = 9
    @ViewBuilder let content: () -> Content

    @Environment(\.palette) private var palette
    @Environment(\.runovaMotion) private var motion
    @State private var shown = 0.0

    private var target: Double { min(max(fraction, 0), 1) }

    var body: some View {
        let color = tone.color(palette)
        // Without motion, as in a screenshot, the ring is drawn finished.
        let shown = motion ? self.shown : target
        ZStack {
            Circle()
                .trim(from: 0, to: ringSweep)
                .stroke(palette.foreground.opacity(0.08), style: StrokeStyle(lineWidth: stroke, lineCap: .round))
                .rotationEffect(.degrees(360 * ringStart))
            Circle()
                .trim(from: 0, to: ringSweep * shown)
                .stroke(color.opacity(0.18), style: StrokeStyle(lineWidth: stroke * 1.8, lineCap: .round))
                .rotationEffect(.degrees(360 * ringStart))
            Circle()
                .trim(from: 0, to: ringSweep * shown)
                .stroke(color, style: StrokeStyle(lineWidth: stroke, lineCap: .round))
                .rotationEffect(.degrees(360 * ringStart))
            content()
        }
        .padding(stroke * 0.9)
        .frame(width: size, height: size)
        .onAppear { sweep() }
        .onChange(of: target) { _ in sweep() }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(description)
        .accessibilityValue("\(Int((target * 100).rounded()))%")
    }

    private func sweep() {
        if motion {
            withAnimation(.easeOut(duration: 0.7)) { shown = target }
        } else {
            shown = target
        }
    }
}

/// A line of recent values, each a share from 0 to 1 of the chart's height, oldest first, with a
/// gradient under it. `second` draws a quieter line on the same scale, like the upload under the
/// download.
struct RunovaSparkline: View {
    let points: [Double]
    let description: String
    var color: Color?
    var second: [Double] = []

    @Environment(\.palette) private var palette

    var body: some View {
        let ink = color ?? palette.primary
        GeometryReader { geometry in
            let size = geometry.size
            let edge: CGFloat = 6
            let line: CGFloat = 2
            ZStack {
                ForEach([0.25, 0.5, 0.75], id: \.self) { at in
                    Path { path in
                        path.move(to: CGPoint(x: 0, y: size.height * at))
                        path.addLine(to: CGPoint(x: size.width, y: size.height * at))
                    }
                    .stroke(palette.foreground.opacity(0.06), style: StrokeStyle(lineWidth: 1, dash: [3, 4]))
                }
                if let path = curve(second, size, edge: edge, line: line) {
                    path.stroke(
                        palette.foreground.opacity(0.45),
                        style: StrokeStyle(lineWidth: line * 0.8, lineCap: .round, lineJoin: .round))
                }
                if let path = curve(points, size, edge: edge, line: line) {
                    area(under: path, size, edge: edge).fill(
                        LinearGradient(
                            colors: [ink.opacity(0.32), ink.opacity(0)], startPoint: .top, endPoint: .bottom))
                    path.stroke(ink, style: StrokeStyle(lineWidth: line, lineCap: .round, lineJoin: .round))
                    let last = place(points.count - 1, points, size, edge: edge, line: line)
                    Circle().fill(ink.opacity(0.25)).frame(width: 12, height: 12).position(last)
                    Circle().fill(ink).frame(width: 6, height: 6).position(last)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(description)
    }

    private func area(under path: Path, _ size: CGSize, edge: CGFloat) -> Path {
        var fill = path
        fill.addLine(to: CGPoint(x: size.width - edge, y: size.height))
        fill.addLine(to: CGPoint(x: edge, y: size.height))
        fill.closeSubpath()
        return fill
    }

    private func place(_ index: Int, _ values: [Double], _ size: CGSize, edge: CGFloat, line: CGFloat) -> CGPoint {
        let wide = size.width - edge * 2
        let step = values.count > 1 ? wide / CGFloat(values.count - 1) : 0
        let height = size.height - line * 2
        let value = min(max(values[index], 0), 1)
        return CGPoint(x: edge + CGFloat(index) * step, y: line + height * (1 - value))
    }

    private func curve(_ values: [Double], _ size: CGSize, edge: CGFloat, line: CGFloat) -> Path? {
        guard !values.isEmpty else { return nil }
        return Path { path in
            let first = place(0, values, size, edge: edge, line: line)
            path.move(to: first)
            if values.count == 1 {
                path.addLine(to: CGPoint(x: size.width - edge, y: first.y))
                return
            }
            // Smooth the line through each point's middle with the one before it.
            for index in 1..<values.count {
                let from = place(index - 1, values, size, edge: edge, line: line)
                let to = place(index, values, size, edge: edge, line: line)
                let mid = (from.x + to.x) / 2
                path.addCurve(to: to, control1: CGPoint(x: mid, y: from.y), control2: CGPoint(x: mid, y: to.y))
            }
        }
    }
}
