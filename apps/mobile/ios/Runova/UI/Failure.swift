import SwiftUI

/// Something that went wrong, as a card: an icon for the kind of failure, a short title and the
/// core's plain words. The raw text from a library never reaches the screen, since the core
/// describes it first. The same card as `Failure.kt`.
struct FailureCard: View {
    let failure: FailureView
    let onDismiss: () -> Void
    let onRetry: (() -> Void)?

    @Environment(\.palette) private var palette

    init(message: String, onDismiss: @escaping () -> Void, onRetry: (() -> Void)? = nil) {
        failure = describeFailure(message: message)
        self.onDismiss = onDismiss
        self.onRetry = onRetry
    }

    /// Trying again only helps when Runova could not be reached.
    var showsRetry: Bool { onRetry != nil && failure.kind != .general }

    private var look: (icon: String, tone: BadgeTone) {
        switch failure.kind {
        case .offline: return (RunovaIcons.network, .warning)
        case .server: return (RunovaIcons.server, .danger)
        case .general: return (RunovaIcons.warning, .danger)
        }
    }

    var body: some View {
        let ink = palette.ink(look.tone)
        let shape = RoundedRectangle(cornerRadius: 16)
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                RunovaIconTile(icon: look.icon, tone: look.tone, size: 40)
                VStack(alignment: .leading, spacing: 3) {
                    RunovaText(failure.title, style: RunovaType.labelStrong)
                    RunovaText(failure.message, style: RunovaType.small, color: palette.mutedForeground)
                }
                .padding(.top, 1)
                Spacer(minLength: 0)
                RunovaIconButton(icon: RunovaIcons.close, label: "Dismiss", action: onDismiss)
            }
            if showsRetry, let onRetry {
                RetryPill(ink: ink, action: onRetry)
                    .padding(.leading, 52)
            }
        }
        .padding(.leading, 14)
        .padding(.trailing, 4)
        .padding(.vertical, 14)
        .background(ZStack { shape.fill(palette.card); shape.fill(ink.opacity(0.07)) })
        .overlay(shape.strokeBorder(ink.opacity(0.3), lineWidth: 1))
        .accessibilityElement(children: .contain)
    }
}

/// Try again as a small pill in the card's own colour, so it reads as part of the card.
private struct RetryPill: View {
    let ink: Color
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                RunovaIcon(glyph: RunovaIcons.refresh, size: 11, color: ink)
                RunovaText("Try again", style: RunovaTextStyle(size: 12, lineHeight: 16, weight: 600), color: ink, maxLines: 1)
            }
            .padding(.horizontal, 11)
            .frame(height: 30)
            .background(Capsule().fill(ink.opacity(0.14)))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}
