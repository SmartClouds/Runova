import SwiftUI
import UIKit

/// Text to select any part of, with the system's own handles, loupe and menu. SwiftUI's text only
/// copies as a whole.
struct SelectableText: UIViewRepresentable {
    let text: String
    let font: UIFont
    let ink: UIColor
    let tint: UIColor
    /// Where to open, in UTF-16 units.
    var from = 0

    func makeUIView(context: Context) -> OpeningTextView {
        let view = OpeningTextView()
        view.isEditable = false
        view.isSelectable = true
        view.alwaysBounceVertical = true
        view.backgroundColor = .clear
        view.textContainerInset = UIEdgeInsets(top: 12, left: 9, bottom: 12, right: 9)
        view.accessibilityLabel = "Text to copy"
        return view
    }

    func updateUIView(_ view: OpeningTextView, context: Context) {
        view.textColor = ink
        view.tintColor = tint
        view.font = font
        // Setting it again would drop what is selected.
        guard view.text != text else { return }
        view.text = text
        view.opensAt = from
    }
}

/// Scrolls to a place in its text once it knows its size.
final class OpeningTextView: UITextView {
    var opensAt: Int?

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let from = opensAt, bounds.height > 0 else { return }
        opensAt = nil
        let layout = layoutManager
        layout.ensureLayout(for: textContainer)
        let length = (text as NSString).length
        guard from > 0, from < length else { return }
        let glyph = layout.glyphIndexForCharacter(at: from)
        let line = layout.lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil)
        let insets = textContainerInset.top + textContainerInset.bottom
        let furthest = max(0, layout.usedRect(for: textContainer).height + insets - bounds.height)
        setContentOffset(CGPoint(x: 0, y: min(line.minY, furthest)), animated: false)
    }
}

/// "Copy all", which says so for a moment once it did.
private struct CopyAll: View {
    let text: String

    @State private var copies = 0
    @State private var copied = false

    var body: some View {
        RunovaChip(
            text: copied ? "Copied" : "Copy all", icon: copied ? RunovaIcons.check : RunovaIcons.copy, tone: .primary
        ) {
            UIPasteboard.general.string = text
            copied = true
            copies += 1
        }
        .task(id: copies) {
            guard copied else { return }
            try? await Task.sleep(nanoseconds: 1_600_000_000)
            if !Task.isCancelled { copied = false }
        }
    }
}

/// All the terminal printed, holding still and wrapped to the phone.
struct TerminalCopyPage: View {
    let copy: TerminalCopyView
    let onDone: () -> Void

    var body: some View {
        let theme = RunovaTokens.terminal
        RunovaScreen(
            title: "Copy text", subtitle: "Hold and drag to select a part", onBack: onDone,
            trailing: {
                if !copy.text.isEmpty { CopyAll(text: copy.text).padding(.trailing, 6) }
            }
        ) {
            Group {
                if copy.text.isEmpty {
                    RunovaText("There is no text here yet.", color: theme.foreground.opacity(0.55))
                } else {
                    SelectableText(
                        text: copy.text,
                        font: UIFont(name: "JetBrainsMono-Regular", size: 12)
                            ?? .monospacedSystemFont(ofSize: 12, weight: .regular),
                        ink: UIColor(theme.foreground), tint: UIColor(RunovaTokens.dark.primary),
                        from: Int(copy.shownFrom))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(theme.background)
        }
    }
}

/// One message of a chat, opened to select a part of it.
struct SelectTextSheet: View {
    let text: String

    @Environment(\.dismiss) private var dismiss
    @Environment(\.palette) private var palette

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                RunovaText("Select text", style: RunovaType.title)
                Spacer(minLength: 0)
                CopyAll(text: text)
                RunovaIconButton(icon: RunovaIcons.close, label: "Close") { dismiss() }
            }
            .padding(.leading, 18)
            .padding(.trailing, 8)
            .padding(.top, 14)
            .padding(.bottom, 6)
            SelectableText(
                text: text, font: UIFont(name: "Inter-Regular", size: 15) ?? .systemFont(ofSize: 15),
                ink: UIColor(palette.foreground), tint: UIColor(palette.primary))
        }
        .background(palette.background.ignoresSafeArea())
        .presentationDetents([.medium, .large])
    }
}
