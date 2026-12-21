import CoreImage
import ImageIO
import PhotosUI
import SwiftUI

/// The Codes page (E185): one-time codes kept on the phone and synced end to end with the account's
/// other devices and its teams, drawn from the same view state as Android's `Authenticator.kt`. The
/// core sends codes only; a key reaches this page only after the phone's own check, in `revealed`,
/// and the app covers the page in the app switcher.
struct CodesIntents {
    var act: (CodesIntent) -> Void = { _ in }
    /// Puts a code on the pasteboard, this device only, gone after a minute.
    var copy: (CodeRowView) -> Void = { _ in }
}

private struct CodeClockKey: EnvironmentKey {
    static let defaultValue: Date? = nil
}

extension EnvironmentValues {
    /// The time codes are drawn at. Tests hold it still, so their pictures are always the same.
    var codeClock: Date? {
        get { self[CodeClockKey.self] }
        set { self[CodeClockKey.self] = newValue }
    }
}

/// The last seconds of a code, when its ring turns red and the next code shows.
private let ending = 5
/// When the ring turns amber.
private let soon = 10

/// "123 456", "123 4567", "1234 5678": the way people read a code out.
func spacedCode(_ code: String) -> String {
    let digits = Array(code)
    switch digits.count {
    case 6, 7: return String(digits[..<3]) + " " + String(digits[3...])
    case 8: return String(digits[..<4]) + " " + String(digits[4...])
    default: return code
    }
}

/// A code read out a digit at a time, as VoiceOver should say it.
private func digitByDigit(_ code: String) -> String { code.map(String.init).joined(separator: " ") }

private func plural(_ count: Int, _ one: String) -> String { count == 1 ? "1 \(one)" : "\(count) \(one)s" }

/// The text of a QR code in a picture, read on the phone at no more than 2048 pixels a side.
func readQrPicture(_ data: Data) -> String? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 2048,
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
        let detector = CIDetector(
            ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])
    else { return nil }
    return detector.features(in: CIImage(cgImage: image)).compactMap { ($0 as? CIQRCodeFeature)?.messageString }.first
}

private let codeStyle = RunovaTextStyle(
    size: 30, lineHeight: 36, weight: 600, tracking: 0.05, fontName: "JetBrainsMono-Regular")
private let smallMono = RunovaTextStyle(size: 12, lineHeight: 16, weight: 400, tracking: 0, fontName: "JetBrainsMono-Regular")
private let ringStyle = RunovaTextStyle(size: 10, lineHeight: 12, weight: 500, tracking: 0, fontName: "JetBrainsMono-Regular")
private let addingCodeStyle = RunovaTextStyle(
    size: 18, lineHeight: 24, weight: 600, tracking: 0, fontName: "JetBrainsMono-Regular")
private let keyStyle = RunovaTextStyle(
    size: 17, lineHeight: 24, weight: 400, tracking: 0.06, fontName: "JetBrainsMono-Regular")

private struct AddWays {
    let scan: () -> Void
    let picture: () -> Void
    let type: () -> Void
}

struct CodesTab: View {
    let view: AppView
    let intents: CodesIntents
    var withTitle = true

    @State private var choosing = false
    /// The sheet to type a key on. Open from the start only in a picture of it.
    @State var typing = false
    @State private var scanning = false
    @State private var picking = false
    @State private var picked: PhotosPickerItem?
    @Environment(\.palette) private var palette

    private var screen: CodesScreen { view.codes }

    var body: some View {
        if scanning {
            QrScanScreen(
                onCode: {
                    scanning = false
                    intents.act(.read(text: $0))
                },
                onCancel: { scanning = false },
                title: "Scan a sign-in code",
                hint:
                    "Point the camera at the QR code a site shows when you turn on two-step sign-in, or at Google Authenticator's export.",
                refusedHint: "Runova needs the camera to read the code. Allow it in the phone's settings, or type the key.")
        } else {
            page
                .photosPicker(isPresented: $picking, selection: $picked, matching: .images)
                .onChange(of: picked) { item in
                    guard let item else { return }
                    picked = nil
                    Task {
                        let data = try? await item.loadTransferable(type: Data.self)
                        let text = await Task.detached { data.flatMap(readQrPicture) }.value
                        // Nothing found reads as nothing, which the core says is not a sign-in code.
                        intents.act(.read(text: text ?? ""))
                    }
                }
                // A typed key stays on its sheet until the core takes it, so a mistake can be put right.
                .onChange(of: screen.adding != nil) { if $0 { typing = false } }
        }
    }

    private var ways: AddWays {
        AddWays(
            scan: {
                choosing = false
                scanning = true
            },
            picture: {
                choosing = false
                picking = true
            },
            type: {
                choosing = false
                typing = true
            })
    }

    private var addButton: some View {
        RunovaIconButton(icon: RunovaIcons.add, label: "Add a code", tint: palette.primary) { choosing = true }
    }

    private var page: some View {
        ZStack(alignment: .bottom) {
            if withTitle {
                RunovaScreen(title: "Vault", trailing: { addButton }) {
                    CodesBody(screen: screen, intents: intents, ways: ways, add: nil)
                }
            } else {
                // Under a computer's own bar, the add button sits on the sync line.
                CodesBody(screen: screen, intents: intents, ways: ways, add: AnyView(addButton))
            }
            if choosing {
                RunovaSheet(title: "Add a code", onClose: { choosing = false }) { AddWayRows(ways: ways) }
            }
            if typing { TypeKeySheet(intents: intents) { typing = false } }
            if let adding = screen.adding { AddingSheet(adding: adding, intents: intents) }
            if let detail = screen.detail {
                DetailSheet(detail: detail, intents: intents).id("\(detail.scopeId)/\(detail.id)/\(detail.issuer)")
            }
            if let revealed = screen.revealed { KeySheet(revealed: revealed, intents: intents) }
            if let ref = screen.confirmDelete {
                let detail = screen.detail.flatMap { $0.id == ref.id && $0.scopeId == ref.scopeId ? $0 : nil }
                let issuer =
                    detail?.issuer ?? screen.groups.flatMap(\.rows).first(where: { $0.id == ref.id })?.issuer
                    ?? "this code"
                ConfirmDeleteCode(issuer: issuer, withPassword: detail?.hasPassword == true) {
                    intents.act(.deleteAnswer(yes: $0))
                }
            }
            if let unlock = screen.unlock { UnlockSheet(unlock: unlock, intents: intents) }
            if let setUp = screen.setUp { SetUpSheet(setUp: setUp, intents: intents) }
            CodesSnackbar(screen: screen)
        }
    }
}

private struct CodesBody: View {
    let screen: CodesScreen
    let intents: CodesIntents
    let ways: AddWays
    let add: AnyView?

    @State private var search = ""
    @Environment(\.palette) private var palette

    private var rows: Int { screen.groups.reduce(0) { $0 + $1.rows.count } }
    private var nothingYet: Bool { search.isEmpty && rows == 0 && screen.groups.allSatisfy { $0.state == .open } }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 10) {
                if !screen.syncLine.isEmpty || add != nil {
                    HStack(spacing: 0) {
                        if !screen.syncLine.isEmpty {
                            SyncLine(screen: screen) { intents.act(.sync) }
                        }
                        Spacer(minLength: 0)
                        if let add { add }
                    }
                }
                if rows >= 3 || !search.isEmpty {
                    RunovaTextField(value: $search, placeholder: "Search codes", icon: RunovaIcons.search)
                        .onChange(of: search) { intents.act(.search(text: $0)) }
                }
                if let warning = screen.clockWarning { ClockWarning(text: warning) }
                ForEach(screen.conflicts, id: \.id) { ConflictCard(conflict: $0, intents: intents) }
                if screen.loading {
                    ForEach(0..<3, id: \.self) { _ in
                        RoundedRectangle(cornerRadius: 20).fill(palette.foreground.opacity(0.07)).frame(height: 96)
                    }
                } else if nothingYet {
                    NothingYet(ways: ways)
                } else {
                    if !search.isEmpty && rows == 0 {
                        RunovaText(
                            "No codes match \"\(search)\".", color: palette.mutedForeground, alignment: .center
                        )
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 24)
                    }
                    ForEach(screen.groups, id: \.scopeId) { group in
                        if screen.groups.count > 1 { GroupHeader(group: group) }
                        switch group.state {
                        case .needsKey: LockedCard(group: group) { intents.act(.askUnlock(scopeId: group.scopeId)) }
                        case .noKeyYet: SetUpCard { intents.act(.askSetUp) }
                        case .open:
                            ForEach(group.rows, id: \.id) { CodeCard(row: $0, intents: intents) }
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 6)
            .padding(.bottom, 96)
        }
        .onAppear { search = screen.search }
    }
}

private struct SyncLine: View {
    let screen: CodesScreen
    let onSync: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let dot =
            screen.offline
            ? palette.warning : screen.syncLine.hasPrefix("Synced") ? palette.primary : palette.mutedForeground
        Button(action: onSync) {
            HStack(spacing: 8) {
                Circle().fill(dot).frame(width: 7, height: 7)
                RunovaText(screen.syncLine, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
            }
            .padding(4)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(screen.syncLine) Sync now.")
    }
}

private struct ClockWarning: View {
    let text: String

    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14)
        HStack(spacing: 10) {
            RunovaIcon(glyph: RunovaIcons.clock, size: 15, color: palette.warning)
            RunovaText(text, style: RunovaType.small).frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(12)
        .background(shape.fill(palette.warning.opacity(0.12)))
        .overlay(shape.strokeBorder(palette.warning.opacity(0.3), lineWidth: 1))
    }
}

private struct ConflictCard: View {
    let conflict: CodeConflictView
    let intents: CodesIntents

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard {
            VStack(alignment: .leading, spacing: 6) {
                RunovaText(
                    conflict.theirsDeleted
                        ? "\(conflict.issuer) was deleted on another device"
                        : "\(conflict.issuer) changed here and on another device",
                    style: RunovaType.labelStrong)
                RunovaText(
                    conflict.readable
                        ? "Pick the copy to keep. The other one goes from every device."
                        : "The other copy was sealed with a key this phone doesn't hold yet.",
                    style: RunovaType.small, color: palette.mutedForeground)
                HStack(spacing: 8) {
                    RunovaButton(text: "Keep mine", kind: .soft, wide: true) {
                        intents.act(.keepMine(scopeId: conflict.scopeId, id: conflict.id))
                    }
                    RunovaButton(
                        text: conflict.theirsDeleted ? "Delete it" : "Take theirs",
                        kind: conflict.theirsDeleted ? .danger : .primary,
                        enabled: conflict.readable || conflict.theirsDeleted, wide: true
                    ) {
                        intents.act(.takeTheirs(scopeId: conflict.scopeId, id: conflict.id))
                    }
                }
                .padding(.top, 4)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

private struct GroupHeader: View {
    let group: CodeGroupView

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 8) {
            RunovaIcon(
                glyph: group.team ? RunovaIcons.team : RunovaIcons.account, size: 12, color: palette.mutedForeground)
            RunovaText(group.name, style: RunovaType.labelStrong, color: palette.mutedForeground, maxLines: 1)
            if !group.canWrite { RunovaBadge(text: "View only") }
        }
        .padding(.top, 8)
        .padding(.leading, 2)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

extension RunovaPalette {
    /// The tint of a code's tile, from the eight the core picks among by the issuer's name. The same
    /// order as `codeTint` in `Authenticator.kt`.
    func codeTint(_ tint: UInt32) -> Color {
        switch tint % 8 {
        case 0: return primary
        case 1: return severityInfo
        case 2: return severityMedium
        case 3: return severityLow
        case 4: return severityHigh
        case 5: return avatarInk(5)
        case 6: return warning
        default: return avatarInk(4)
        }
    }
}

private struct CodeTile: View {
    let initial: String
    let tint: UInt32
    var size: CGFloat = 44

    @Environment(\.palette) private var palette

    var body: some View {
        let ink = palette.codeTint(tint)
        let shape = RoundedRectangle(cornerRadius: size * 0.3)
        let letter = size * 0.42
        RunovaText(
            initial, style: RunovaTextStyle(size: letter, lineHeight: (letter * 1.25).rounded(), weight: 700),
            color: ink, maxLines: 1
        )
        .frame(width: size, height: size)
        .background(shape.fill(ink.opacity(0.15)))
        .overlay(shape.strokeBorder(ink.opacity(0.28), lineWidth: 1))
        .accessibilityHidden(true)
    }
}

private struct CodeCard: View {
    let row: CodeRowView
    let intents: CodesIntents

    @State private var copied = false
    @Environment(\.palette) private var palette
    @Environment(\.runovaMotion) private var motion
    @Environment(\.accessibilityReduceMotion) private var reduced
    @Environment(\.codeClock) private var clock

    private var smooth: Bool { motion && !reduced }

    private func open() { intents.act(.open(scopeId: row.scopeId, id: row.id)) }

    private func copy() {
        guard !row.broken, !row.code.isEmpty else { return }
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        intents.copy(row)
        intents.act(.copied(scopeId: row.scopeId, id: row.id))
        copied = true
    }

    var body: some View {
        // Redrawn on every frame while there is motion, else once a second; a held clock never ticks.
        TimelineView(.animation(minimumInterval: smooth ? nil : 1, paused: clock != nil)) { context in
            card(now: clock ?? context.date)
        }
        .task(id: copied) {
            guard copied else { return }
            try? await Task.sleep(nanoseconds: 1_600_000_000)
            copied = false
        }
    }

    private func card(now: Date) -> some View {
        let until = row.validUntilMs.map { Date(timeIntervalSince1970: Double($0) / 1000) }
        let left = until.map { max(0, Int((($0.timeIntervalSince(now)) * 1000 + 999) / 1000)) } ?? 0
        let isEnding = until != nil && left <= ending
        let shape = RoundedRectangle(cornerRadius: 20)
        return HStack(spacing: 12) {
            CodeTile(initial: row.initial, tint: row.tint)
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 5) {
                    if row.favorite { RunovaIcon(glyph: RunovaIcons.star, size: 11, color: palette.warning, label: "Favorite") }
                    RunovaText(row.issuer, style: RunovaType.labelStrong, maxLines: 1)
                }
                if !row.account.isEmpty {
                    RunovaText(row.account, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                }
                Spacer().frame(height: 4)
                if row.broken || row.code.isEmpty {
                    RunovaText("This key can't be read.", style: RunovaType.small, color: palette.destructive)
                } else {
                    ZStack(alignment: .leading) {
                        if copied {
                            HStack(spacing: 6) {
                                RunovaIcon(glyph: RunovaIcons.check, size: 16, color: palette.primary)
                                RunovaText("Copied", style: RunovaType.title, color: palette.primary)
                            }
                            .frame(height: 36)
                            .transition(.opacity)
                        } else {
                            RunovaText(
                                spacedCode(row.code), style: codeStyle,
                                color: isEnding ? palette.destructive : palette.foreground, maxLines: 1
                            )
                            .id(row.code)
                            .transition(.opacity)
                            .accessibilityLabel(
                                until == nil
                                    ? "\(row.issuer) code \(digitByDigit(row.code))"
                                    : "\(row.issuer) code \(digitByDigit(row.code)), \(plural(left, "second")) left")
                        }
                    }
                    .animation(smooth ? .easeInOut(duration: 0.25) : nil, value: copied)
                    .animation(smooth ? .easeInOut(duration: 0.25) : nil, value: row.code)
                    if isEnding, let next = row.nextCode, !copied {
                        RunovaText("Next \(spacedCode(next))", style: smallMono, color: palette.mutedForeground)
                            .transition(.opacity)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            VStack(spacing: 0) {
                RunovaIconButton(icon: RunovaIcons.more, label: "More about \(row.issuer)", action: open)
                if row.broken {
                    EmptyView()
                } else if row.hotp {
                    RunovaIconButton(icon: RunovaIcons.refresh, label: "Next code for \(row.issuer)", tint: palette.primary) {
                        intents.act(.next(scopeId: row.scopeId, id: row.id))
                    }
                } else if let until {
                    CountdownRing(until: until, period: Int(row.period), left: left, now: now)
                }
            }
        }
        .padding(.leading, 14)
        .padding(.trailing, 6)
        .padding(.vertical, 12)
        .runovaGlass(radius: 20)
        .contentShape(shape)
        .onTapGesture(perform: copy)
        .onLongPressGesture(perform: open)
        .accessibilityAction(named: "Copy the code", copy)
        .accessibilityAction(named: "More about \(row.issuer)", open)
    }
}

/// The time a code has left, as a ring that empties and turns amber, then red.
private struct CountdownRing: View {
    let until: Date
    let period: Int
    let left: Int
    let now: Date

    @Environment(\.palette) private var palette

    var body: some View {
        let tone = left <= ending ? palette.destructive : left <= soon ? palette.warning : palette.primary
        let whole = Double(max(period, 1))
        let remaining = min(max(until.timeIntervalSince(now), 0), whole) / whole
        ZStack {
            Circle().stroke(palette.foreground.opacity(0.08), lineWidth: 3)
            // Empties back toward the top, the way Android's ring sweeps.
            Circle()
                .trim(from: 0, to: remaining)
                .stroke(tone, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .scaleEffect(x: -1, y: 1)
            RunovaText("\(left)", style: ringStyle, color: tone, maxLines: 1)
        }
        .padding(5.5)
        .frame(width: 40, height: 40)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(plural(left, "second")) left")
    }
}

private struct LockedCard: View {
    let group: CodeGroupView
    let onUnlock: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let count = Int(group.waiting)
        let codes = count == 0 ? "your codes" : plural(count, "code")
        RunovaCard {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 12) {
                    RunovaIconTile(icon: RunovaIcons.lock, tone: .warning)
                    VStack(alignment: .leading, spacing: 2) {
                        RunovaText(
                            group.team ? "\(group.name)'s codes are locked" : "Your codes are locked on this phone",
                            style: RunovaType.labelStrong)
                        RunovaText(
                            group.team
                                ? "Type the team's passphrase once to bring \(codes) to this phone."
                                : "Type your passphrase once to bring \(codes) to this phone.",
                            style: RunovaType.small, color: palette.mutedForeground)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                RunovaButton(text: "Unlock", icon: RunovaIcons.unlock, wide: true, action: onUnlock)
                    .accessibilityLabel("Unlock \(group.name)")
            }
        }
    }
}

private struct SetUpCard: View {
    let onSetUp: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(spacing: 10) {
            RunovaHeroIcon(icon: RunovaIcons.shield)
            RunovaText("Keep your codes end to end encrypted", style: RunovaType.heading, alignment: .center)
            RunovaText(
                "Codes are sealed on this phone before they sync, so only your devices can read them. Choose a passphrase to start.",
                color: palette.mutedForeground, alignment: .center)
            RunovaButton(text: "Set up encryption", icon: RunovaIcons.shield, wide: true, action: onSetUp)
                .padding(.top, 6)
        }
        .padding(.top, 24)
        .padding(.horizontal, 8)
        .frame(maxWidth: .infinity)
    }
}

private struct NothingYet: View {
    let ways: AddWays

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(spacing: 8) {
            RunovaHeroIcon(icon: RunovaIcons.key)
            Spacer().frame(height: 4)
            RunovaText("Add your first code", style: RunovaType.heading)
            RunovaText(
                "Codes you add here reach your other devices, end to end encrypted, and work with no network.",
                color: palette.mutedForeground, alignment: .center)
            Spacer().frame(height: 8)
            AddWayRows(ways: ways)
        }
        .padding(.top, 20)
        .frame(maxWidth: .infinity)
    }
}

private struct AddWayRows: View {
    let ways: AddWays

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(spacing: 8) {
            AddWay(
                icon: RunovaIcons.qrCode, title: "Scan a QR code",
                detail: "The code a site shows when you turn on two-step sign-in", action: ways.scan)
            AddWay(icon: RunovaIcons.image, title: "From a picture", detail: "A screenshot of the code", action: ways.picture)
            AddWay(
                icon: RunovaIcons.keyboard, title: "Type the key",
                detail: "The letters a site gives in place of the code", action: ways.type)
            RunovaText(
                "Moving from Google Authenticator? Export your codes there and scan the code it shows.",
                style: RunovaType.small, color: palette.mutedForeground, alignment: .center
            )
            .frame(maxWidth: .infinity)
            .padding(.top, 6)
            .padding(.horizontal, 4)
        }
    }
}

private struct AddWay: View {
    let icon: String
    let title: String
    let detail: String
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 16)
        Button(action: action) {
            HStack(spacing: 12) {
                RunovaIconTile(icon: icon)
                VStack(alignment: .leading, spacing: 0) {
                    RunovaText(title, style: RunovaType.labelStrong)
                    RunovaText(detail, style: RunovaType.small, color: palette.mutedForeground)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                RunovaIcon(glyph: RunovaIcons.forward, size: 12, color: palette.mutedForeground)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(shape.fill(palette.foreground.opacity(0.04)))
            .overlay(shape.strokeBorder(palette.foreground.opacity(0.07), lineWidth: 1))
            .contentShape(shape)
        }
        .buttonStyle(.plain)
    }
}

private let digitChoices: [UInt32] = [6, 7, 8]
private let periodChoices: [UInt32] = [30, 60]
private let algorithmChoices = [("SHA1", "SHA-1"), ("SHA256", "SHA-256"), ("SHA512", "SHA-512")]

private struct TypeKeySheet: View {
    let intents: CodesIntents
    let onClose: () -> Void

    @State private var issuer = ""
    @State private var account = ""
    @State private var key = ""
    @State private var advanced = false
    @State private var counter = false
    @State private var digits = 0
    @State private var period = 0
    @State private var algorithm = 0
    @Environment(\.palette) private var palette

    private var ready: Bool {
        !key.trimmingCharacters(in: .whitespaces).isEmpty && !issuer.trimmingCharacters(in: .whitespaces).isEmpty
    }

    var body: some View {
        RunovaSheet(title: "Type the key", onClose: onClose) {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    RunovaTextField(value: $issuer, placeholder: "Site or app", icon: RunovaIcons.globe)
                    RunovaTextField(value: $account, placeholder: "Account or email", icon: RunovaIcons.account)
                    RunovaTextField(value: $key, placeholder: "Key", secure: true, icon: RunovaIcons.key)
                    Button {
                        advanced.toggle()
                    } label: {
                        HStack(spacing: 6) {
                            RunovaText("Advanced", style: RunovaType.label, color: palette.mutedForeground)
                            RunovaIcon(
                                glyph: advanced ? RunovaIcons.up : RunovaIcons.down, size: 10,
                                color: palette.mutedForeground)
                            Spacer(minLength: 0)
                            if !advanced {
                                RunovaText(
                                    "Time-based, 6 digits, 30 s", style: RunovaType.small,
                                    color: palette.mutedForeground)
                            }
                        }
                        .padding(.vertical, 6)
                        .padding(.horizontal, 4)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    if advanced {
                        RunovaSegmented(items: ["Time-based", "Counter-based"], selected: counter ? 1 : 0) {
                            counter = $0 == 1
                        }
                        RunovaSegmented(items: digitChoices.map { "\($0) digits" }, selected: digits) { digits = $0 }
                        if !counter {
                            RunovaSegmented(items: periodChoices.map { "\($0) s" }, selected: period) { period = $0 }
                        }
                        RunovaSegmented(items: algorithmChoices.map(\.1), selected: algorithm) { algorithm = $0 }
                        RunovaText(
                            "Change these only when the site says to. Most use the settings above.",
                            style: RunovaType.small, color: palette.mutedForeground)
                    }
                    RunovaButton(text: "Add", enabled: ready, icon: RunovaIcons.add, wide: true) {
                        intents.act(
                            .type(
                                issuer: issuer.trimmingCharacters(in: .whitespaces),
                                account: account.trimmingCharacters(in: .whitespaces), key: key, hotp: counter,
                                digits: digitChoices[digits], period: periodChoices[period],
                                algorithm: algorithmChoices[algorithm].0))
                    }
                    .padding(.top, 4)
                }
            }
            .frame(maxHeight: 520)
        }
    }
}

private struct AddingSheet: View {
    let adding: AddCodesView
    let intents: CodesIntents

    @Environment(\.palette) private var palette

    var body: some View {
        let count = adding.items.count
        let cancel = { intents.act(.cancelAdding) }
        RunovaSheet(title: count == 1 ? "Add this code" : "Add \(count) codes", onClose: cancel) {
            RunovaText(
                "Check that the code matches the site before you save.", style: RunovaType.small,
                color: palette.mutedForeground)
            ScrollView {
                VStack(spacing: 8) {
                    ForEach(Array(adding.items.enumerated()), id: \.offset) { index, item in
                        HStack(spacing: 12) {
                            CodeTile(
                                initial: item.issuer.isEmpty ? "#" : String(item.issuer.prefix(1)).uppercased(),
                                tint: UInt32(index), size: 38)
                            VStack(alignment: .leading, spacing: 0) {
                                RunovaText(
                                    item.issuer.isEmpty ? "No name" : item.issuer, style: RunovaType.labelStrong,
                                    maxLines: 1)
                                if !item.account.isEmpty {
                                    RunovaText(
                                        item.account, style: RunovaType.small, color: palette.mutedForeground,
                                        maxLines: 1)
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            VStack(alignment: .trailing, spacing: 2) {
                                RunovaText(spacedCode(item.code), style: addingCodeStyle, maxLines: 1)
                                if item.duplicate {
                                    RunovaBadge(text: "Already saved")
                                } else if item.hotp {
                                    RunovaBadge(text: "Counter")
                                }
                            }
                        }
                        .padding(12)
                        .background(RoundedRectangle(cornerRadius: 16).fill(palette.foreground.opacity(0.04)))
                    }
                }
            }
            .frame(maxHeight: 320)
            .fixedSize(horizontal: false, vertical: true)
            if adding.skipped > 0 {
                RunovaText(
                    "\(plural(Int(adding.skipped), "code")) in the export can't be used here.",
                    style: RunovaType.small, color: palette.warning)
            }
            if adding.targets.count > 1 {
                RunovaText("Save to", style: RunovaType.label, color: palette.mutedForeground)
                HStack(spacing: 8) {
                    ForEach(adding.targets, id: \.scopeId) { target in
                        RunovaChip(
                            text: target.name, icon: target.team ? RunovaIcons.team : RunovaIcons.account,
                            tone: adding.target == target.scopeId ? .primary : .soft
                        ) {
                            intents.act(.chooseTarget(scopeId: target.scopeId))
                        }
                    }
                }
            }
            HStack(spacing: 8) {
                RunovaButton(text: "Cancel", kind: .soft, wide: true, action: cancel)
                RunovaButton(text: "Save", icon: RunovaIcons.check, wide: true) { intents.act(.saveAdding) }
            }
            .padding(.top, 6)
        }
    }
}

private struct DetailSheet: View {
    let detail: CodeDetailView
    let intents: CodesIntents

    @State private var name: String
    @State private var account: String
    @Environment(\.palette) private var palette

    init(detail: CodeDetailView, intents: CodesIntents) {
        self.detail = detail
        self.intents = intents
        _name = State(initialValue: detail.issuer)
        _account = State(initialValue: detail.account)
    }

    private var changed: Bool {
        name.trimmingCharacters(in: .whitespaces) != detail.issuer
            || account.trimmingCharacters(in: .whitespaces) != detail.account
    }

    var body: some View {
        RunovaSheet(title: detail.issuer, onClose: { intents.act(.closeDetail) }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 8) {
                        RunovaText("In \(detail.place)", style: RunovaType.small, color: palette.mutedForeground)
                        if detail.hotp { RunovaBadge(text: "Counter") }
                    }
                    if detail.canEdit {
                        editing
                    } else {
                        RunovaText(
                            "You can see this team's codes but not change them.", style: RunovaType.small,
                            color: palette.mutedForeground)
                    }
                    RunovaButton(text: "Show the key", kind: .soft, icon: RunovaIcons.fingerprint, wide: true) {
                        intents.act(.reveal(scopeId: detail.scopeId, id: detail.id))
                    }
                    if detail.canEdit {
                        RunovaButton(text: "Delete", kind: .danger, icon: RunovaIcons.trash, wide: true) {
                            intents.act(.delete(scopeId: detail.scopeId, id: detail.id))
                        }
                    }
                }
            }
            .frame(maxHeight: 560)
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    @ViewBuilder private var editing: some View {
        RunovaTextField(value: $name, placeholder: "Name", icon: RunovaIcons.tag, label: "Name")
        RunovaTextField(value: $account, placeholder: "Account", icon: RunovaIcons.account, label: "Account")
        if changed {
            RunovaButton(
                text: "Save changes", enabled: !name.trimmingCharacters(in: .whitespaces).isEmpty, wide: true
            ) {
                intents.act(
                    .rename(
                        scopeId: detail.scopeId, id: detail.id, issuer: name.trimmingCharacters(in: .whitespaces),
                        account: account.trimmingCharacters(in: .whitespaces)))
            }
        }
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                RunovaText("Favorite", style: RunovaType.label)
                RunovaText("Kept at the top of the list", style: RunovaType.small, color: palette.mutedForeground)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            RunovaToggle(isOn: detail.favorite, label: "Favorite") {
                intents.act(.favorite(scopeId: detail.scopeId, id: detail.id, on: $0))
            }
        }
        .padding(.vertical, 2)
        if !detail.moveTo.isEmpty {
            RunovaText(detail.place == "Mine" ? "Share" : "Move", style: RunovaType.label, color: palette.mutedForeground)
            ForEach(detail.moveTo, id: \.scopeId) { target in
                let label =
                    detail.place == "Mine"
                    ? "Share with \(target.name)" : target.team ? "Move to \(target.name)" : "Move back to \(target.name)"
                RunovaButton(
                    text: label, kind: .soft, icon: target.team ? RunovaIcons.team : RunovaIcons.account, wide: true
                ) {
                    intents.act(.move(scopeId: detail.scopeId, id: detail.id, to: target.scopeId))
                }
            }
        }
    }
}

/// The key, after the phone's check, for typing or scanning into another app. It is never copied.
private struct KeySheet: View {
    let revealed: RevealedCodeKeyView
    let intents: CodesIntents

    @Environment(\.palette) private var palette

    var body: some View {
        let hide = { intents.act(.hideKey) }
        RunovaSheet(title: "\(revealed.issuer) key", onClose: hide) {
            RunovaText(
                "Scan the code or type the key into another authenticator app. It hides itself in a minute.",
                style: RunovaType.small, color: palette.mutedForeground)
            if let image = qrImage(revealed.link) {
                Image(uiImage: image)
                    .interpolation(.none)
                    .resizable()
                    .frame(width: 200, height: 200)
                    .padding(10)
                    .background(RoundedRectangle(cornerRadius: 16).fill(Color.white))
                    .frame(maxWidth: .infinity)
                    .accessibilityLabel("QR code of the key")
            }
            RunovaText(revealed.key, style: keyStyle, alignment: .center).frame(maxWidth: .infinity)
            RunovaButton(text: "Hide the key", kind: .soft, icon: RunovaIcons.hide, wide: true, action: hide)
        }
    }
}

private struct ConfirmDeleteCode: View {
    let issuer: String
    let withPassword: Bool
    let answer: (Bool) -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        ZStack {
            Color.black.opacity(0.6)
                .contentShape(Rectangle())
                .onTapGesture { answer(false) }
                .accessibilityHidden(true)
            RunovaCard {
                VStack(alignment: .leading, spacing: 8) {
                    RunovaText("Delete \(issuer)?", style: RunovaType.title)
                    RunovaText(
                        "It goes from this phone and every device it syncs with."
                            + (withPassword ? " The password saved with it goes too." : "")
                            + " Turn off two-step sign-in on the site first, or keep another way in.",
                        color: palette.mutedForeground)
                    HStack(spacing: 8) {
                        RunovaButton(text: "Keep it", kind: .soft, wide: true) { answer(false) }
                        RunovaButton(text: "Delete", kind: .danger, wide: true) { answer(true) }
                    }
                    .padding(.top, 8)
                }
            }
            .background(RoundedRectangle(cornerRadius: RunovaShape.lg + 2).fill(palette.popover))
            .padding(24)
            .accessibilityAddTraits(.isModal)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

private struct UnlockSheet: View {
    let unlock: UnlockCodesView
    let intents: CodesIntents

    @State private var text = ""
    @Environment(\.palette) private var palette

    private func send() {
        guard !text.isEmpty, !unlock.busy else { return }
        intents.act(.unlock(text: text))
        text = ""
    }

    var body: some View {
        RunovaSheet(
            title: unlock.team ? "Unlock \(unlock.name)" : "Unlock your codes", onClose: { intents.act(.cancelUnlock) }
        ) {
            RunovaText(
                unlock.team
                    ? "Type \(unlock.name)'s passphrase or its recovery phrase. This phone keeps the key, so you do this once."
                    : "Type your encryption passphrase or your recovery phrase. This phone keeps the key, so you do this once.",
                style: RunovaType.small, color: palette.mutedForeground)
            RunovaTextField(
                value: $text, placeholder: "Passphrase or recovery phrase", secure: true, icon: RunovaIcons.key,
                onDone: send)
            if let error = unlock.error {
                RunovaText(error, style: RunovaType.small, color: palette.destructive)
            }
            RunovaButton(
                text: unlock.busy ? "Unlocking" : "Unlock", enabled: !text.isEmpty && !unlock.busy,
                icon: RunovaIcons.unlock, wide: true, action: send)
        }
    }
}

private struct SetUpSheet: View {
    let setUp: SetUpCodesView
    let intents: CodesIntents

    @State private var passphrase = ""
    @State private var again = ""
    @Environment(\.palette) private var palette

    var body: some View {
        if !setUp.phrase.isEmpty {
            let done = { intents.act(.setUpDone) }
            RunovaSheet(title: "Your recovery phrase", onClose: done) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 10) {
                        RunovaText(
                            "Write these words down and keep them somewhere safe. They open your codes if you forget the passphrase, and they're also kept in Recovery phrases on this phone.",
                            style: RunovaType.small, color: palette.mutedForeground)
                        WordGrid(words: setUp.phrase)
                        RunovaButton(text: "I wrote it down", icon: RunovaIcons.check, wide: true, action: done)
                            .padding(.top, 4)
                    }
                }
                .frame(maxHeight: 640)
                .fixedSize(horizontal: false, vertical: true)
            }
        } else {
            RunovaSheet(title: "Set up encryption", onClose: { intents.act(.cancelSetUp) }) {
                RunovaText(
                    "Choose a passphrase for your codes. Your other devices open them with it, and the server never sees it.",
                    style: RunovaType.small, color: palette.mutedForeground)
                RunovaTextField(value: $passphrase, placeholder: "Passphrase", secure: true, icon: RunovaIcons.key)
                RunovaTextField(value: $again, placeholder: "Type it again", secure: true, icon: RunovaIcons.key)
                RunovaText(
                    setUp.error ?? "At least 12 characters. A few unrelated words work well.", style: RunovaType.small,
                    color: setUp.error != nil ? palette.destructive : palette.mutedForeground)
                RunovaButton(
                    text: setUp.busy ? "Setting up" : "Set up",
                    enabled: !passphrase.isEmpty && !again.isEmpty && !setUp.busy, icon: RunovaIcons.shield, wide: true
                ) {
                    intents.act(.setUp(passphrase: passphrase, again: again))
                    again = ""
                }
            }
        }
    }
}

/// What the core last said, at the foot of the page, until it goes quiet or is put away.
private struct CodesSnackbar: View {
    let screen: CodesScreen

    @State private var gone: String?

    var body: some View {
        if let said = screen.error ?? screen.notice, gone != said {
            RunovaSnackbar(text: said, onDismiss: { gone = said })
                .frame(maxWidth: 420)
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .task(id: said) {
                    try? await Task.sleep(nanoseconds: screen.error != nil ? 6_000_000_000 : 2_500_000_000)
                    gone = said
                }
        }
    }
}
