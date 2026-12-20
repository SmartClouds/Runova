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
                RunovaButton(text: "Try again", kind: .soft, icon: RunovaIcons.refresh, action: onRetry)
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
