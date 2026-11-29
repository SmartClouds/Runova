import SwiftUI
import UIKit

private struct RunovaMotionKey: EnvironmentKey {
    static let defaultValue = true
}

extension EnvironmentValues {
    /// Off in tests, so a screenshot is always the finished picture.
    var runovaMotion: Bool {
        get { self[RunovaMotionKey.self] }
        set { self[RunovaMotionKey.self] = newValue }
    }
}

/// One of the files in the shared brand folder.
func brandImage(_ name: String, _ ext: String) -> UIImage? {
    Bundle.main.url(forResource: name, withExtension: ext, subdirectory: "brand")
        .flatMap { UIImage(contentsOfFile: $0.path) }
}

/// The app's mark, in the version drawn for this theme.
struct RunovaLogo: View {
    let size: CGFloat

    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Group {
            if let image = brandImage(scheme == .dark ? "runova_logo" : "runova_logo_light", "png") {
                Image(uiImage: image).resizable().scaledToFit()
            }
        }
        .frame(width: size, height: size)
        .accessibilityLabel("Runova")
    }
}

// MARK: - Motion helpers

/// Where a clock that starts over every `period` seconds is, from 0 to 1. Still, it rests at 0.3,
/// as `flow` does in `Intro.kt`.
private func flow(_ date: Date?, _ period: Double) -> Double {
    guard let date else { return 0.3 }
    return date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: period) / period
}

/// Eases from `from` to `to` and back, `period` seconds each way. Still, it rests at `to`.
private func swing(_ date: Date?, _ from: Double, _ to: Double, _ period: Double) -> Double {
    guard date != nil else { return to }
    let wave = 0.5 - 0.5 * cos(2 * .pi * flow(date, period * 2))
    return from + (to - from) * wave
}

/// The same number on both apps for the same `index` and `salt`, from 0 to 1.
private func noise(_ index: Int, _ salt: Int) -> Double {
    let value = sin(Double(index) * 12.9898 + Double(salt) * 78.233) * 43758.5453
    return value - floor(value)
}

private func circle(_ center: CGPoint, _ radius: CGFloat) -> Path {
    Path(ellipseIn: CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2))
}

/// Redraws every frame while `on`, handing the time over; still, it hands over nil.
private struct Ticking<Content: View>: View {
    let on: Bool
    @ViewBuilder let content: (Date?) -> Content

    var body: some View {
        if on {
            TimelineView(.animation) { timeline in content(timeline.date) }
        } else {
            content(nil)
        }
    }
}

/// Lifts a piece of a page into place each time the page comes round.
private struct Rise: ViewModifier {
    let active: Bool
    let delay: Double

    @Environment(\.runovaMotion) private var allowed
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var shown = false

    private var motion: Bool { allowed && !reduced }
    private var visible: Bool { !motion || shown }

    func body(content: Content) -> some View {
        content
            .opacity(visible ? 1 : 0)
            .offset(y: visible ? 0 : 16)
            .onAppear { update(active) }
            .onChange(of: active) { update($0) }
    }

    private func update(_ on: Bool) {
        guard motion else { return }
        if on {
            withAnimation(.easeOut(duration: 0.52).delay(delay)) { shown = true }
        } else {
            shown = false
        }
    }
}

/// Slides a piece in from one side, with a little bounce, each time the page comes round.
private struct SlideIn: ViewModifier {
    let active: Bool
    let delay: Double
    let fromLeft: Bool

    @Environment(\.runovaMotion) private var allowed
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var shown = false

    private var motion: Bool { allowed && !reduced }
    private var visible: Bool { !motion || shown }

    func body(content: Content) -> some View {
        content
            .opacity(visible ? 1 : 0)
            .offset(x: visible ? 0 : (fromLeft ? -56 : 56))
            .onAppear { update(active) }
            .onChange(of: active) { update($0) }
    }

    private func update(_ on: Bool) {
        guard motion else { return }
        if on {
            withAnimation(.spring(response: 0.6, dampingFraction: 0.62).delay(delay)) { shown = true }
        } else {
            shown = false
        }
    }
}

private extension View {
    func rise(_ active: Bool, _ delay: Double) -> some View {
        modifier(Rise(active: active, delay: delay))
    }

    func slideIn(_ active: Bool, _ delay: Double, fromLeft: Bool) -> some View {
        modifier(SlideIn(active: active, delay: delay, fromLeft: fromLeft))
    }
}

/// True while animations should play.
private struct MotionReader<Content: View>: View {
    @ViewBuilder let content: (Bool) -> Content

    @Environment(\.runovaMotion) private var allowed
    @Environment(\.accessibilityReduceMotion) private var reduced

    var body: some View { content(allowed && !reduced) }
}

/// A blend of two colours, `amount` of the way from `from` to `to`.
private func mix(_ from: Color, _ to: Color, _ amount: Double) -> Color {
    var a = (r: CGFloat(0), g: CGFloat(0), b: CGFloat(0), o: CGFloat(0))
    var b = (r: CGFloat(0), g: CGFloat(0), b: CGFloat(0), o: CGFloat(0))
    UIColor(from).getRed(&a.r, green: &a.g, blue: &a.b, alpha: &a.o)
    UIColor(to).getRed(&b.r, green: &b.g, blue: &b.b, alpha: &b.o)
    let t = CGFloat(min(max(amount, 0), 1))
    return Color(
        red: Double(a.r + (b.r - a.r) * t), green: Double(a.g + (b.g - a.g) * t),
        blue: Double(a.b + (b.b - a.b) * t), opacity: Double(a.o + (b.o - a.o) * t))
}

// MARK: - Backdrop

/// A soft light behind the page, in the page's own colour.
private struct Aurora: View {
    let motion: Bool
    let tint: Color

    var body: some View {
        Ticking(on: motion) { date in
            let drift = swing(date, 0, 1, 7)
            Canvas { context, size in
                let width = size.width
                let height = size.height
                let whole = Path(CGRect(origin: .zero, size: size))
                context.fill(
                    whole,
                    with: .radialGradient(
                        Gradient(colors: [tint.opacity(0.26), .clear]),
                        center: CGPoint(x: width * (0.22 + 0.5 * drift), y: height * 0.2), startRadius: 0,
                        endRadius: width * 0.95))
                context.fill(
                    whole,
                    with: .radialGradient(
                        Gradient(colors: [tint.opacity(0.1), .clear]),
                        center: CGPoint(x: width * (0.9 - 0.5 * drift), y: height * 0.56), startRadius: 0,
                        endRadius: width * 0.8))
            }
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
    }
}

private struct Mote {
    let x: Double
    let y: Double
    let radius: Double
    let speed: Double
    let twinkle: Double
    let phase: Double
    let strength: Double

    init(_ index: Int) {
        x = noise(index, 1)
        y = noise(index, 2)
        radius = 0.7 + noise(index, 3) * 1.5
        speed = Double(1 + Int(noise(index, 4) * 2))
        twinkle = Double(6 + Int(noise(index, 5) * 10))
        phase = noise(index, 6)
        strength = 0.2 + noise(index, 7) * 0.45
    }
}

private let motes = (0..<44).map(Mote.init)

/// Specks of light drifting up the page, twinkling as they go.
private struct Particles: View {
    let motion: Bool
    let tint: Color

    var body: some View {
        Ticking(on: motion) { date in
            let time = flow(date, 90)
            Canvas { context, size in
                for mote in motes {
                    let y = ((mote.y - time * mote.speed).truncatingRemainder(dividingBy: 1) + 1)
                        .truncatingRemainder(dividingBy: 1)
                    let shine = 0.5 + 0.5 * sin((time * mote.twinkle + mote.phase) * 2 * .pi)
                    context.fill(
                        circle(CGPoint(x: mote.x * size.width, y: y * size.height), mote.radius),
                        with: .color(tint.opacity(mote.strength * (0.3 + 0.7 * shine))))
                }
            }
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
    }
}

/// The light and the specks, in a colour that slides from page to page.
private struct Backdrop: View, Animatable {
    var position: Double
    let tints: [Color]
    let motion: Bool

    var animatableData: Double {
        get { position }
        set { position = newValue }
    }

    var body: some View {
        let at = min(max(position, 0), Double(tints.count - 1))
        let from = min(Int(at), tints.count - 2)
        let tint = mix(tints[from], tints[from + 1], at - Double(from))
        ZStack {
            Aurora(motion: motion, tint: tint)
            Particles(motion: motion, tint: tint)
        }
    }
}

/// The mark, with a slanted band of light crossing it, painted only where the mark is.
private struct SweptLogo: View {
    let size: CGFloat
    let progress: Double?

    var body: some View {
        RunovaLogo(size: size)
            .overlay {
                if let progress, progress >= 0 && progress <= 1 {
                    LightBand(progress: progress).mask(RunovaLogo(size: size))
                }
            }
    }
}

/// A bright arc round `center` that fades in towards its glowing head, turned `degrees`.
private func orbitArc(
    _ context: GraphicsContext, center: CGPoint, radius: CGFloat, degrees: Double, color: Color, width: CGFloat
) {
    var spin = context
    spin.translateBy(x: center.x, y: center.y)
    spin.rotate(by: .degrees(degrees))
    spin.stroke(
        circle(.zero, radius),
        with: .conicGradient(Gradient(colors: [Color.clear, color.opacity(0.9)]), center: .zero),
        style: StrokeStyle(lineWidth: width, lineCap: .round))
    let head = CGPoint(x: radius, y: 0)
    spin.fill(
        circle(head, 7),
        with: .radialGradient(Gradient(colors: [color, Color.clear]), center: head, startRadius: 0, endRadius: 7))
    spin.fill(circle(head, 1.8), with: .color(Color.white))
}

/// What fills the screen while the app gets going: the mark arrives with a bounce, a light passes
/// over it, and an arc runs round it for as long as the wait lasts.
struct RunovaSplash: View {
    @State private var entered = false
    @Environment(\.palette) private var palette

    var body: some View {
        MotionReader { motion in
            let shown = entered || !motion
            ZStack {
                Aurora(motion: motion, tint: palette.primary)
                Particles(motion: motion, tint: palette.primary)
                VStack(spacing: 0) {
                    Ticking(on: motion) { date in
                        SplashMark(date: date)
                    }
                    .scaleEffect(shown ? 1 : 0.7)
                    .opacity(shown ? 1 : 0)
                    Spacer().frame(height: 16)
                    RunovaText("Runova", style: RunovaType.heading)
                        .rise(true, 0.25)
                    Spacer().frame(height: 4)
                    RunovaText("Getting things ready", style: RunovaType.small, color: palette.mutedForeground)
                        .rise(true, 0.4)
                }
            }
            .onAppear {
                guard motion else { return }
                withAnimation(.spring(response: 0.8, dampingFraction: 0.55)) { entered = true }
            }
        }
    }
}

/// One frame of the splash's mark and its rings, at `date`, or the still picture without one.
private struct SplashMark: View {
    let date: Date?

    @Environment(\.palette) private var palette

    var body: some View {
        let halo = swing(date, 0.65, 1, 1.4)
        let spin = flow(date, 1.3)
        let drift = flow(date, 30)
        let sweep = (flow(date, 2.6) - 0.15) / 0.4
        let primary = palette.primary
        let faint = palette.foreground.opacity(0.14)
        ZStack {
            Canvas { context, size in
                let center = CGPoint(x: size.width / 2, y: size.height / 2)
                context.fill(
                    circle(center, size.width / 2),
                    with: .radialGradient(
                        Gradient(colors: [primary.opacity(0.32 * halo), Color.clear]), center: center, startRadius: 0,
                        endRadius: size.width * CGFloat(0.3 + 0.06 * halo)))
                var ring = context
                ring.translateBy(x: center.x, y: center.y)
                ring.rotate(by: .degrees(drift * 360))
                ring.stroke(
                    circle(.zero, 96), with: .color(faint),
                    style: StrokeStyle(lineWidth: 1, lineCap: .round, dash: [2, 8]))
                context.stroke(circle(center, 110), with: .color(primary.opacity(0.1)), lineWidth: 2.5)
                orbitArc(context, center: center, radius: 110, degrees: spin * 360, color: primary, width: 2.5)
            }
            SweptLogo(size: 124, progress: date == nil ? nil : sweep)
        }
        .frame(width: 240, height: 240)
    }
}

// MARK: - Intro

private struct IntroPage {
    let title: String
    let detail: String
    let tint: (RunovaPalette) -> Color
}

private let introPages = [
    IntroPage(
        title: "Welcome to Runova",
        detail: "Your computers, your agents and every deploy, together in one place that fits in your pocket.",
        tint: { $0.primary }),
    IntroPage(
        title: "Every computer, in your pocket",
        detail: "See which of your machines are online and step into any of them, from anywhere.",
        tint: { $0.primary }),
    IntroPage(
        title: "Your agents, one tap away",
        detail: "Follow Claude Code, Codex and your shells as they run, and answer the moment one needs you.",
        tint: { _ in RunovaTokens.terminal.brightCyan }),
    IntroPage(
        title: "Ship from wherever you are",
        detail:
            "Review a diff, commit, restart a container or rerun a pipeline. When something breaks, your phone hears first.",
        tint: { $0.warning }),
    IntroPage(
        title: "Private by design",
        detail:
            "Your phone connects straight to your computer whenever it can, and anything relayed stays end-to-end encrypted.",
        tint: { $0.success }),
]

/// The welcome a new install opens on. Always dark, because the art is lit from behind.
struct IntroScreen: View {
    let onDone: () -> Void
    var startPage = 0

    var body: some View {
        RunovaTheme(dark: true) {
            IntroBody(onDone: onDone, page: startPage)
        }
        // Light text in the status bar, as the intro is always dark.
        .preferredColorScheme(.dark)
    }
}

private struct IntroBody: View {
    let onDone: () -> Void
    @State var page: Int

    @Environment(\.palette) private var palette

    private var last: Bool { page == introPages.count - 1 }

    var body: some View {
        MotionReader { motion in
            ZStack {
                palette.background.ignoresSafeArea()
                Backdrop(position: Double(page), tints: introPages.map { $0.tint(palette) }, motion: motion)
                    .animation(motion ? .easeInOut(duration: 0.6) : nil, value: page)
                VStack(spacing: 0) {
                    HStack(spacing: 6) {
                        // The welcome page has the big mark, so the small one waits for the next page.
                        HStack(spacing: 6) {
                            RunovaLogo(size: 30)
                            RunovaText("Runova", style: RunovaType.labelStrong)
                        }
                        .opacity(page == 0 ? 0 : 1)
                        .accessibilityHidden(page == 0)
                        .animation(motion ? .easeInOut(duration: 0.3) : nil, value: page)
                        Spacer(minLength: 0)
                        if !last { RunovaChip(text: "Skip", action: onDone) }
                    }
                    .padding(.horizontal, 16)
                    .frame(minHeight: 60)
                    TabView(selection: $page) {
                        ForEach(introPages.indices, id: \.self) { index in
                            pageView(index, motion: motion).tag(index)
                        }
                    }
                    .tabViewStyle(.page(indexDisplayMode: .never))
                    PageDots(current: page, count: introPages.count, motion: motion)
                    RunovaButton(text: last ? "Get started" : "Next", icon: RunovaIcons.forward) {
                        if last {
                            onDone()
                        } else {
                            withAnimation(motion ? .easeInOut(duration: 0.3) : nil) { page += 1 }
                        }
                    }
                    .overlay {
                        if last && motion { Shine().clipShape(Capsule()).allowsHitTesting(false) }
                    }
                    .animation(motion ? .easeInOut(duration: 0.28) : nil, value: last)
                    .frame(maxWidth: .infinity)
                    .padding(.horizontal, 24)
                    .padding(.bottom, 24)
                }
            }
        }
    }

    private func pageView(_ index: Int, motion: Bool) -> some View {
        let active = index == page
        return GeometryReader { geometry in
            let width = max(geometry.size.width, 1)
            // How far this page has been pushed aside by a finger, as a share of the screen.
            let away = -geometry.frame(in: .global).minX / width
            let far = min(abs(away), 1)
            VStack(spacing: 0) {
                Group {
                    switch index {
                    case 0: WelcomeArt(active: active, motion: motion)
                    case 1: DevicesArt(active: active, motion: motion)
                    case 2: TerminalArt(active: active, motion: motion)
                    case 3: ShipArt(active: active, motion: motion)
                    default: PrivateArt(active: active, motion: motion)
                    }
                }
                .padding(.horizontal, 28)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .scaleEffect(1 - far * 0.08)
                .opacity(1 - far * 0.6)
                .offset(x: away * width * 0.35)
                .accessibilityHidden(true)
                VStack(spacing: 0) {
                    RunovaText(introPages[index].title, style: RunovaType.heading, alignment: .center)
                        .padding(.horizontal, 28)
                        .rise(active, 0.08)
                    Spacer().frame(height: 10)
                    RunovaText(introPages[index].detail, color: palette.mutedForeground, alignment: .center)
                        .padding(.horizontal, 32)
                        .frame(minHeight: 72, alignment: .top)
                        .rise(active, 0.16)
                }
                .offset(x: away * width * 0.15)
            }
        }
    }
}

/// A band of light that crosses the button now and then.
private struct Shine: View {
    var body: some View {
        TimelineView(.animation) { timeline in
            let progress = flow(timeline.date, 3.8) / 0.4
            Canvas { context, size in
                guard progress < 1 else { return }
                let band = size.height * 1.6
                let x = -band + progress * (size.width + band * 2)
                context.fill(
                    Path(CGRect(origin: .zero, size: size)),
                    with: .linearGradient(
                        Gradient(colors: [.clear, .white.opacity(0.34), .clear]),
                        startPoint: CGPoint(x: x - band / 2, y: 0), endPoint: CGPoint(x: x + band / 2, y: size.height)))
            }
        }
    }
}

private struct PageDots: View {
    let current: Int
    let count: Int
    let motion: Bool

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 6) {
            ForEach(0..<count, id: \.self) { index in
                let on = index == current
                Capsule()
                    .fill(on ? palette.primary : palette.foreground.opacity(0.2))
                    .frame(width: on ? 24 : 6, height: 6)
                    .background(Capsule().fill(palette.primary.opacity(on ? 0.14 : 0)).padding(-3))
            }
        }
        .animation(motion ? .easeInOut(duration: 0.26) : nil, value: current)
        .padding(.vertical, 18)
        .accessibilityHidden(true)
    }
}

/// A ring that grows out of a badge's dot, like a heartbeat.
private struct PulseRing: View {
    let shift: Double
    let color: Color

    var body: some View {
        TimelineView(.animation) { timeline in
            let pulse = (flow(timeline.date, 1.8) + shift).truncatingRemainder(dividingBy: 1)
            Canvas { context, size in
                context.stroke(
                    circle(CGPoint(x: 12, y: size.height / 2), 3 + 7 * pulse),
                    with: .color(color.opacity(0.7 * (1 - pulse))), lineWidth: 1.2)
            }
        }
        .allowsHitTesting(false)
    }
}

private struct ArtRow: View {
    let icon: String
    let tone: BadgeTone
    let title: String
    let detail: String
    let badge: String
    let badgeTone: BadgeTone
    /// Where the badge's heartbeat starts, or nil for none.
    var pulse: Double?

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 12) {
            RunovaIconTile(icon: icon, tone: tone, size: 36)
            VStack(alignment: .leading, spacing: 0) {
                RunovaText(title, style: RunovaType.labelStrong, maxLines: 1)
                RunovaText(detail, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
            }
            Spacer(minLength: 0)
            RunovaBadge(text: badge, tone: badgeTone, dot: true)
                .overlay {
                    if let pulse { PulseRing(shift: pulse, color: palette.ink(badgeTone)) }
                }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .runovaGlass()
    }
}

/// A tile on a solid backing, so the rings behind it stop at its edge.
private struct SolidTile: View {
    let icon: String
    let tone: BadgeTone
    let size: CGFloat

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaIconTile(icon: icon, tone: tone, size: size)
            .background(RoundedRectangle(cornerRadius: 12).fill(palette.background))
    }
}

// MARK: - Welcome

private struct Orbiter {
    let icon: String
    let tone: BadgeTone
    let outer: Bool
    /// Where the tile rests in the still picture, in degrees clockwise from three o'clock.
    let angle: Double
}

private let orbiters = [
    Orbiter(icon: RunovaIcons.systems, tone: .primary, outer: false, angle: 205),
    Orbiter(icon: RunovaIcons.agent, tone: .warning, outer: true, angle: 330),
    Orbiter(icon: RunovaIcons.shield, tone: .success, outer: true, angle: 115),
]

/// The mark arrives with a bounce, a light passes over it, and what is ahead circles round it.
private struct WelcomeArt: View {
    let active: Bool
    let motion: Bool

    @State private var entered = false

    var body: some View {
        let shown = entered || !motion
        GeometryReader { geometry in
            let side = min(geometry.size.width, geometry.size.height, 340)
            Ticking(on: motion && active) { date in
                WelcomeScene(side: side, date: date, shown: shown)
            }
            .scaleEffect(shown ? 1 : 0.6)
            .opacity(shown ? 1 : 0)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .onAppear {
            guard motion else { return }
            withAnimation(.spring(response: 0.9, dampingFraction: 0.55)) { entered = true }
        }
    }
}

/// One frame of the welcome art, at `date`, or the still picture without one.
private struct WelcomeScene: View {
    let side: CGFloat
    let date: Date?
    let shown: Bool

    @Environment(\.palette) private var palette

    private var inner: CGFloat { side * 0.33 }
    private var outer: CGFloat { side * 0.47 }
    private var mark: CGFloat { side * 0.44 }
    // Still, `flow` rests at 0.3, so turning back by that much puts each tile at its angle.
    private var turn: Double { flow(date, 48) - 0.3 }

    var body: some View {
        let sweep = (flow(date, 4.8) - 0.06) / 0.3
        ZStack {
            rings
            SweptLogo(size: mark, progress: date == nil ? nil : sweep)
                .scaleEffect(shown ? 1 : 0.55)
            ForEach(orbiters.indices, id: \.self) { index in
                tile(orbiters[index])
            }
        }
        .frame(width: side, height: side)
    }

    private func tile(_ orbiter: Orbiter) -> some View {
        let radius: CGFloat = orbiter.outer ? outer : inner
        let way: Double = orbiter.outer ? -1 : 1
        let angle: Double = (orbiter.angle + way * turn * 360) * .pi / 180
        return SolidTile(icon: orbiter.icon, tone: orbiter.tone, size: 40)
            .scaleEffect(shown ? 1 : 0.2)
            .offset(x: CGFloat(cos(angle)) * radius, y: CGFloat(sin(angle)) * radius)
    }

    private var rings: some View {
        let halo = swing(date, 0.7, 1, 2.6)
        let turn = self.turn
        let inner = self.inner
        let outer = self.outer
        let primary = palette.primary
        let faint = palette.foreground.opacity(0.16)
        return Canvas { context, size in
            let center = CGPoint(x: size.width / 2, y: size.height / 2)
            context.fill(
                circle(center, size.width / 2),
                with: .radialGradient(
                    Gradient(colors: [primary.opacity(0.34 * halo), Color.clear]), center: center,
                    startRadius: 0, endRadius: size.width * CGFloat(0.36 + 0.06 * halo)))
            let rings: [(radius: CGFloat, ink: Color, width: CGFloat, way: Double)] = [
                (inner, primary.opacity(0.38), 1.2, 1),
                (outer, faint, 1, -1),
            ]
            for ring in rings {
                var spun = context
                spun.translateBy(x: center.x, y: center.y)
                spun.rotate(by: .degrees(ring.way * turn * 360))
                spun.stroke(
                    circle(.zero, ring.radius), with: .color(ring.ink),
                    style: StrokeStyle(lineWidth: ring.width, lineCap: .round, dash: [2, 8]))
            }
            // Two sparks riding the rings the other way round.
            let sparks: [(radius: CGFloat, start: Double, way: Double)] = [(inner, 40, -1), (outer, 250, 1)]
            for spark in sparks {
                let angle = (spark.start + spark.way * turn * 720) * .pi / 180
                let spot = CGPoint(
                    x: center.x + CGFloat(cos(angle)) * spark.radius, y: center.y + CGFloat(sin(angle)) * spark.radius)
                context.fill(
                    circle(spot, 6),
                    with: .radialGradient(
                        Gradient(colors: [primary, Color.clear]), center: spot, startRadius: 0, endRadius: 6))
                context.fill(circle(spot, 1.5), with: .color(Color.white.opacity(0.9)))
            }
        }
    }
}

/// A slanted band of light, `progress` of the way across.
private struct LightBand: View {
    let progress: Double

    var body: some View {
        Canvas { context, size in
            let band = size.width * 0.3
            let middle = CGPoint(x: -band + progress * (size.width + band * 2), y: size.height / 2)
            context.fill(
                Path(CGRect(origin: .zero, size: size)),
                with: .linearGradient(
                    Gradient(colors: [.clear, .white.opacity(0.75), .clear]),
                    startPoint: CGPoint(x: middle.x - band, y: middle.y - band * 0.55),
                    endPoint: CGPoint(x: middle.x + band, y: middle.y + band * 0.55)))
        }
    }
}

/// A hero tile sending out rings, like a signal. With `orbit`, a bright arc also circles it, as a
/// guard would.
private struct Beacon: View {
    let icon: String
    let active: Bool
    let motion: Bool
    var orbit = false

    @Environment(\.palette) private var palette

    var body: some View {
        ZStack {
            Ticking(on: motion && active) { date in
                let wave = flow(date, 2.6)
                let turn = flow(date, 5.2)
                Canvas { context, size in
                    let center = CGPoint(x: size.width / 2, y: size.height / 2)
                    for index in 0..<2 {
                        let travel = (wave + Double(index) * 0.5).truncatingRemainder(dividingBy: 1)
                        context.stroke(
                            circle(center, 38 + 36 * travel),
                            with: .color(palette.primary.opacity(0.4 * (1 - travel))), lineWidth: 1.5)
                    }
                    if orbit {
                        orbitArc(context, center: center, radius: 50, degrees: turn * 360, color: palette.primary, width: 2)
                    }
                }
            }
            RunovaHeroIcon(icon: icon)
        }
        .frame(width: 150, height: 150)
    }
}

// MARK: - Pages

private struct DevicesArt: View {
    let active: Bool
    let motion: Bool

    var body: some View {
        let moving = motion && active
        VStack(spacing: 10) {
            Beacon(icon: RunovaIcons.mobile, active: active, motion: motion)
            ArtRow(
                icon: RunovaIcons.systems, tone: .primary, title: "Studio PC", detail: "Windows, 3 agents running",
                badge: "Online", badgeTone: .success, pulse: moving ? 0 : nil
            )
            .slideIn(active, 0.12, fromLeft: true)
            ArtRow(
                icon: RunovaIcons.systems, tone: .primary, title: "MacBook Pro", detail: "macOS", badge: "Online",
                badgeTone: .success, pulse: moving ? 0.4 : nil
            )
            .padding(.horizontal, 10)
            .slideIn(active, 0.24, fromLeft: false)
            ArtRow(
                icon: RunovaIcons.server, tone: .neutral, title: "Build server", detail: "Linux", badge: "Offline",
                badgeTone: .neutral
            )
            .padding(.horizontal, 20)
            .slideIn(active, 0.36, fromLeft: true)
        }
    }
}

private let terminalLines: [(text: String, strong: Bool)] = [
    ("> Fix the login redirect", true),
    ("Reading auth/session.ts", false),
    ("Edited 2 files", false),
    ("All 243 tests passed", true),
]

private let terminalLength = terminalLines.reduce(0) { $0 + $1.text.count }

private struct TerminalArt: View {
    let active: Bool
    let motion: Bool

    @State private var typed = terminalLength
    @Environment(\.palette) private var palette

    private var asking: Bool { typed == terminalLength }
    private var moving: Bool { motion && active }

    var body: some View {
        let theme = RunovaTokens.terminal
        let shape = RoundedRectangle(cornerRadius: 18)
        VStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Circle().fill(palette.destructive).frame(width: 9, height: 9)
                    Circle().fill(palette.warning).frame(width: 9, height: 9)
                    Circle().fill(palette.primary).frame(width: 9, height: 9)
                    RunovaText("claude", style: RunovaType.small, color: palette.mutedForeground)
                        .padding(.leading, 8)
                    Spacer(minLength: 0)
                    RunovaBadge(text: asking ? "Needs input" : "Working", tone: asking ? .warning : .primary, dot: true)
                }
                .padding(.bottom, 4)
                Ticking(on: moving) { date in
                    let blink = flow(date, 0.9)
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(terminalLines.indices, id: \.self) { index in
                            line(index, cursor: date != nil && index == cursorLine && blink < 0.55)
                        }
                    }
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(shape.fill(theme.background))
            .overlay(shape.strokeBorder(palette.foreground.opacity(0.12), lineWidth: 1))
            ArtRow(
                icon: RunovaIcons.agent, tone: .warning, title: "Apply this change?", detail: "Claude Code is waiting",
                badge: "Yes", badgeTone: .primary, pulse: moving && asking ? 0 : nil
            )
            .opacity(asking ? 1 : 0)
            .scaleEffect(asking ? 1 : 0.94)
            .offset(y: asking ? 0 : 28)
            .animation(motion ? .spring(response: 0.45, dampingFraction: 0.6) : nil, value: asking)
        }
        .task(id: moving) {
            guard moving else {
                typed = terminalLength
                return
            }
            while !Task.isCancelled {
                typed = 0
                try? await Task.sleep(nanoseconds: 500_000_000)
                for line in terminalLines {
                    // The prompt is typed by a person, the rest streams out of the agent.
                    let pause: UInt64 = line.strong && line.text.hasPrefix(">") ? 55 : 16
                    for _ in 0..<line.text.count {
                        try? await Task.sleep(nanoseconds: pause * 1_000_000)
                        if Task.isCancelled { return }
                        typed += 1
                    }
                    try? await Task.sleep(nanoseconds: 420_000_000)
                }
                try? await Task.sleep(nanoseconds: 3_200_000_000)
            }
        }
    }

    /// The first line still being typed, or the last one once all are done.
    private var cursorLine: Int {
        var end = 0
        for index in terminalLines.indices {
            end += terminalLines[index].text.count
            if typed < end { return index }
        }
        return terminalLines.count - 1
    }

    private func line(_ index: Int, cursor: Bool) -> some View {
        let theme = RunovaTokens.terminal
        let entry = terminalLines[index]
        let before = terminalLines[..<index].reduce(0) { $0 + $1.text.count }
        let shown = min(max(typed - before, 0), entry.text.count)
        var text = AttributedString(String(entry.text.prefix(shown)))
        text.foregroundColor = entry.strong ? theme.foreground : palette.mutedForeground
        var rest = String(entry.text.dropFirst(shown))
        if cursor {
            var block = AttributedString(rest.first.map { String($0) } ?? " ")
            block.foregroundColor = theme.background
            block.backgroundColor = theme.cursor
            text += block
            rest = String(rest.dropFirst())
        }
        // Kept but unseen, so every line holds its place while it is typed.
        var hidden = AttributedString(rest)
        hidden.foregroundColor = Color.clear
        text += hidden
        return Text(text)
            .font(RunovaType.mono.font)
            .lineLimit(1)
            .frame(minHeight: RunovaType.mono.lineHeight)
    }
}

private struct ShipArt: View {
    let active: Bool
    let motion: Bool

    @State private var done = 2
    @Environment(\.palette) private var palette

    private var percent: Int { min(done * 32 + 4, 100) }

    var body: some View {
        VStack(spacing: 12) {
            VStack(spacing: 16) {
                HStack(spacing: 8) {
                    RunovaIconTile(icon: RunovaIcons.git, size: 30)
                    RunovaText("main", style: RunovaType.labelStrong)
                    Spacer(minLength: 0)
                    RunovaText("2 commits ahead", style: RunovaType.small, color: palette.mutedForeground)
                }
                HStack(alignment: .top, spacing: 0) {
                    PipelineStep(label: "Build", index: 0, done: done, motion: motion)
                    PipelineLink(on: done > 0, motion: motion)
                    PipelineStep(label: "Test", index: 1, done: done, motion: motion)
                    PipelineLink(on: done > 1, motion: motion)
                    PipelineStep(label: "Deploy", index: 2, done: done, motion: motion)
                }
                VStack(spacing: 6) {
                    HStack {
                        RunovaText("Deploying to production", style: RunovaType.small, color: palette.mutedForeground)
                        Spacer(minLength: 0)
                        RunovaText("\(percent)%", style: RunovaType.small)
                    }
                    RunovaProgress(percent: Double(percent))
                }
            }
            .padding(16)
            .runovaGlass()
            ArtRow(
                icon: RunovaIcons.deploy, tone: .success, title: "web-1", detail: "Restarted just now", badge: "Running",
                badgeTone: .success
            )
            .rise(active, 0.2)
        }
        .task(id: active) {
            guard active && motion else {
                done = 2
                return
            }
            while !Task.isCancelled {
                for (step, wait) in [(0, 1000), (1, 1000), (2, 1500), (3, 2800)] {
                    withAnimation(.easeInOut(duration: 0.5)) { done = step }
                    try? await Task.sleep(nanoseconds: UInt64(wait) * 1_000_000)
                }
            }
        }
    }
}

private struct PipelineStep: View {
    let label: String
    let index: Int
    let done: Int
    let motion: Bool

    @State private var pop: CGFloat = 1
    @State private var burst: Double = 0
    @Environment(\.palette) private var palette

    private var finished: Bool { index < done }
    private var running: Bool { index == done }

    var body: some View {
        VStack(spacing: 6) {
            Ticking(on: running && motion) { date in
                RunovaIconTile(
                    icon: finished ? RunovaIcons.check : running ? RunovaIcons.bolt : RunovaIcons.clock,
                    tone: finished ? .success : running ? .primary : .neutral, size: 44
                )
                .scaleEffect(pop * CGFloat(swing(date, 1, 1.06, 0.65)))
            }
            .overlay {
                Sparks(progress: burst, color: palette.primary)
                    .frame(width: 110, height: 110)
                    .allowsHitTesting(false)
            }
            RunovaText(label, style: RunovaType.caption, color: palette.mutedForeground)
        }
        .onChange(of: finished) { now in
            guard now && motion else {
                pop = 1
                burst = 0
                return
            }
            withAnimation(.easeOut(duration: 0.14)) { pop = 1.16 }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.14) {
                withAnimation(.spring(response: 0.35, dampingFraction: 0.35)) { pop = 1 }
            }
            // The last step throws off sparks when it lands.
            if index == 2 {
                burst = 0
                withAnimation(.easeOut(duration: 0.9)) { burst = 1 }
            }
        }
    }
}

/// Eight short rays flying out from the middle, `progress` of the way.
private struct Sparks: View, Animatable {
    var progress: Double
    let color: Color

    var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    var body: some View {
        Canvas { context, size in
            guard progress > 0 && progress < 1 else { return }
            let center = CGPoint(x: size.width / 2, y: size.height / 2)
            let from = 24 + 10 * progress
            let length = 2 + 8 * (1 - progress)
            for ray in 0..<8 {
                let angle = Double(ray) * .pi / 4
                var path = Path()
                path.move(to: CGPoint(x: center.x + cos(angle) * from, y: center.y + sin(angle) * from))
                path.addLine(
                    to: CGPoint(x: center.x + cos(angle) * (from + length), y: center.y + sin(angle) * (from + length)))
                context.stroke(
                    path, with: .color(color.opacity(1 - progress)),
                    style: StrokeStyle(lineWidth: 2, lineCap: .round))
            }
        }
    }
}

/// The line between two steps, filled as the work moves on, with a bright head while it runs.
private struct PipelineLink: View {
    let on: Bool
    let motion: Bool

    @Environment(\.palette) private var palette

    var body: some View {
        LinkLine(fill: on ? 1 : 0, track: palette.foreground.opacity(0.12), ink: palette.primary)
            .animation(motion && on ? .easeInOut(duration: 0.7) : nil, value: on)
            .frame(height: 10)
            .padding(.horizontal, 6)
            .padding(.top, 17)
            .frame(maxWidth: .infinity)
    }
}

private struct LinkLine: View, Animatable {
    var fill: Double
    let track: Color
    let ink: Color

    var animatableData: Double {
        get { fill }
        set { fill = newValue }
    }

    var body: some View {
        Canvas { context, size in
            let middle = size.height / 2
            let style = StrokeStyle(lineWidth: 2, lineCap: .round)
            var whole = Path()
            whole.move(to: CGPoint(x: 0, y: middle))
            whole.addLine(to: CGPoint(x: size.width, y: middle))
            context.stroke(whole, with: .color(track), style: style)
            guard fill > 0 else { return }
            let end = CGPoint(x: size.width * fill, y: middle)
            var done = Path()
            done.move(to: CGPoint(x: 0, y: middle))
            done.addLine(to: end)
            context.stroke(done, with: .color(ink), style: style)
            if fill < 1 {
                context.fill(
                    circle(end, 6),
                    with: .radialGradient(Gradient(colors: [ink, .clear]), center: end, startRadius: 0, endRadius: 6))
                context.fill(circle(end, 1.6), with: .color(.white.opacity(0.9)))
            }
        }
    }
}

private struct PrivateArt: View {
    let active: Bool
    let motion: Bool

    var body: some View {
        VStack(spacing: 0) {
            Beacon(icon: RunovaIcons.shield, active: active, motion: motion, orbit: true)
            Spacer().frame(height: 12)
            HStack(spacing: 0) {
                RunovaIconTile(icon: RunovaIcons.mobile, size: 68)
                ZStack {
                    FlowLine(motion: motion && active).frame(height: 24)
                    SolidTile(icon: RunovaIcons.lock, tone: .success, size: 30)
                }
                .padding(.horizontal, 10)
                RunovaIconTile(icon: RunovaIcons.systems, size: 68)
            }
            Spacer().frame(height: 24)
            HStack(spacing: 8) {
                RunovaBadge(text: "Direct", tone: .primary, dot: true)
                RunovaBadge(text: "End-to-end encrypted", tone: .success, dot: true)
            }
            .rise(active, 0.16)
        }
    }
}

/// Packets travelling along a dashed line, from the phone to the computer, each with a short tail.
private struct FlowLine: View {
    let motion: Bool

    @Environment(\.palette) private var palette

    var body: some View {
        Ticking(on: motion) { date in
            let travel = flow(date, 2.2)
            Canvas { context, size in
                let middle = size.height / 2
                var path = Path()
                path.move(to: CGPoint(x: 0, y: middle))
                path.addLine(to: CGPoint(x: size.width, y: middle))
                context.stroke(
                    path, with: .color(palette.foreground.opacity(0.22)),
                    style: StrokeStyle(lineWidth: 2, lineCap: .round, dash: [2, 7]))
                for index in 0..<3 {
                    let place = (travel + Double(index) / 3).truncatingRemainder(dividingBy: 1)
                    for (back, alpha) in [(0.06, 0.18), (0.03, 0.4)] where place - back > 0 {
                        context.fill(
                            circle(CGPoint(x: size.width * (place - back), y: middle), 2.2 + 1.5 * alpha),
                            with: .color(palette.primary.opacity(alpha)))
                    }
                    context.fill(
                        circle(CGPoint(x: size.width * place, y: middle), 4), with: .color(palette.primary))
                }
            }
        }
    }
}
