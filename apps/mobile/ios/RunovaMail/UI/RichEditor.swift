import SwiftUI
import UIKit

/// The system's own text field with the marks a letter can have. What they mean is in `RichBuffer`.
final class RichField: UITextView, UITextViewDelegate, NSTextStorageDelegate {
    private let buffer: RichBuffer
    private let signs = LineSigns()
    private let hint = UILabel()
    private var edits: [(range: NSRange, longer: Int)] = []
    /// The field changes itself, and nobody typed or moved the cursor.
    private var isOwn = false

    var onText: (RichText) -> Void = { _ in }
    var onState: (EditorState) -> Void = { _ in }
    var palette = RunovaTokens.dark { didSet { look() } }
    var placeholder = "" { didSet { hint.text = placeholder } }

    init() {
        let storage = NSTextStorage()
        let layout = NSLayoutManager()
        let container = NSTextContainer(size: CGSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        container.lineFragmentPadding = 0
        layout.addTextContainer(container)
        storage.addLayoutManager(layout)
        buffer = RichBuffer(text: storage)
        super.init(frame: .zero, textContainer: container)
        storage.delegate = self
        delegate = self
        isScrollEnabled = false
        backgroundColor = .clear
        textContainerInset = .zero
        autocapitalizationType = .sentences
        // Colors and sizes from another page would not go out, so they do not come in either.
        allowsEditingTextAttributes = false
        hint.isAccessibilityElement = false
        signs.field = self
        signs.isUserInteractionEnabled = false
        signs.backgroundColor = .clear
        signs.contentMode = .redraw
        insertSubview(signs, at: 0)
        addSubview(hint)
        buffer.replace = { [weak self] range, words in self?.put(words, at: range) }
        look()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("It is never made from a file.") }

    // What is in it

    func show(_ text: RichText) {
        own { buffer.show(text) }
        edits = []
        undoManager?.removeAllActions()
        selectedRange = NSRange(location: textStorage.length, length: 0)
        look()
        told()
    }

    func read() -> RichText { buffer.read() }

    private func own(_ change: () -> Void) {
        let before = isOwn
        isOwn = true
        change()
        isOwn = before
    }

    /// Through the same door as the keyboard, so it can be undone with the rest.
    private func put(_ words: String, at range: NSRange) {
        guard let from = position(from: beginningOfDocument, offset: range.location),
            let to = position(from: from, offset: range.length), let place = textRange(from: from, to: to)
        else { return }
        replace(place, withText: words)
        // Not every system says this about a change that the app made.
        settle()
    }

    // The buttons

    func toggle(_ mark: Mark) {
        buffer.toggle(mark, selectedRange)
        if selectedRange.length > 0 { onText(read()) }
        look()
        told()
    }

    func toggle(_ kind: LineKind) {
        buffer.toggle(kind, selectedRange)
        changedLines()
    }

    func link(_ address: String) {
        let end = buffer.link(address, selectedRange)
        selectedRange = NSRange(location: end, length: 0)
        changedLines()
    }

    /// Takes the one that is there away, or says which one there is.
    override func toggleBoldface(_ sender: Any?) { toggle(.bold) }

    override func toggleItalics(_ sender: Any?) { toggle(.italic) }

    override func toggleUnderline(_ sender: Any?) { toggle(.underline) }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        let marks = [#selector(toggleBoldface(_:)), #selector(toggleItalics(_:)), #selector(toggleUnderline(_:))]
        return marks.contains(action) || super.canPerformAction(action, withSender: sender)
    }

    // Typing

    func textStorage(
        _ storage: NSTextStorage, didProcessEditing mask: NSTextStorage.EditActions, range: NSRange, changeInLength delta: Int
    ) {
        if mask.contains(.editedCharacters) && !isOwn { edits.append((range, delta)) }
    }

    func textView(_ view: UITextView, shouldChangeTextIn range: NSRange, replacementText words: String) -> Bool {
        guard words == "\n", buffer.enters(range) else { return true }
        changedLines()
        return false
    }

    override func deleteBackward() {
        if markedTextRange == nil && buffer.erases(selectedRange) { return changedLines() }
        super.deleteBackward()
    }

    func textViewDidChange(_ view: UITextView) { settle() }

    private func settle() {
        guard !edits.isEmpty else { return }
        let all = edits
        edits = []
        for edit in all { buffer.changed(edit.range, longer: edit.longer) }
        changedLines()
        follow()
    }

    func textViewDidChangeSelection(_ view: UITextView) {
        // Typing moves the cursor too, before it says that it changed the text.
        guard !isOwn && edits.isEmpty else { return }
        buffer.moved()
        told()
    }

    private func changedLines() {
        look()
        onText(read())
        told()
    }

    private func told() {
        let state = buffer.state(selectedRange)
        typingAttributes = attributes(state.marks, state.kind, isLink: false)
        hint.isHidden = textStorage.length > 0 || state.kind != .plain
        onState(state)
    }

    /// Keeps the cursor in sight in the page around it, which does the scrolling.
    private func follow() {
        DispatchQueue.main.async { [weak self] in
            guard let self, let end = self.selectedTextRange?.end else { return }
            var around = self.superview
            while let view = around, !(view is UIScrollView) { around = view.superview }
            guard let page = around as? UIScrollView else { return }
            let cursor = self.caretRect(for: end).insetBy(dx: 0, dy: -16)
            if !cursor.isInfinite && !cursor.isNull {
                page.scrollRectToVisible(self.convert(cursor, to: page), animated: false)
            }
        }
    }

    // How it looks

    private func attributes(_ marks: Set<Mark>, _ kind: LineKind, isLink: Bool) -> [NSAttributedString.Key: Any] {
        let style = NSMutableParagraphStyle()
        let indent: CGFloat = kind == .plain ? 0 : kind == .quote ? 16 : 26
        style.firstLineHeadIndent = indent
        style.headIndent = indent
        style.minimumLineHeight = 22
        var all: [NSAttributedString.Key: Any] = [
            .font: Self.font(marks), .paragraphStyle: style,
            .foregroundColor: UIColor(isLink ? palette.primary : palette.foreground),
        ]
        if marks.contains(.underline) { all[.underlineStyle] = NSUnderlineStyle.single.rawValue }
        if marks.contains(.strike) { all[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
        // The font has no slanted letters of its own.
        if marks.contains(.italic) { all[.obliqueness] = 0.2 }
        return all
    }

    private static func font(_ marks: Set<Mark>) -> UIFont {
        RunovaTextStyle(size: 15, lineHeight: 22, weight: marks.contains(.bold) ? 700 : 400).uiFont
    }

    private func look() {
        // Words that are still being put together belong to the keyboard.
        guard markedTextRange == nil else { return }
        own {
            textStorage.beginEditing()
            for (range, kind) in zip(buffer.lines(), buffer.kinds) {
                let whole = NSRange(location: range.location, length: min(range.length + 1, textStorage.length - range.location))
                textStorage.enumerateAttributes(in: whole) { found, part, _ in
                    for key in [NSAttributedString.Key.underlineStyle, .strikethroughStyle, .obliqueness] {
                        textStorage.removeAttribute(key, range: part)
                    }
                    textStorage.addAttributes(
                        attributes(RichBuffer.marks(found), kind, isLink: found[.mailLink] != nil), range: part)
                }
            }
            textStorage.endEditing()
        }
        tintColor = UIColor(palette.primary)
        hint.font = Self.font([])
        hint.textColor = UIColor(palette.mutedForeground.opacity(0.75))
        setNeedsLayout()
        signs.setNeedsDisplay()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        signs.frame = CGRect(origin: .zero, size: bounds.size)
        hint.sizeToFit()
        signs.setNeedsDisplay()
    }

    /// The bullet, the number or the bar before each line.
    fileprivate func drawSigns() {
        var number = 0
        for (range, kind) in zip(buffer.lines(), buffer.kinds) {
            number = kind == .number ? number + 1 : 0
            guard kind != .plain, let start = position(from: beginningOfDocument, offset: range.location),
                let end = position(from: start, offset: range.length)
            else { continue }
            let first = caretRect(for: start)
            switch kind {
            case .quote:
                UIColor(palette.foreground.opacity(0.25)).setFill()
                let bar = CGRect(x: 0, y: first.minY, width: 3, height: caretRect(for: end).maxY - first.minY)
                UIBezierPath(roundedRect: bar, cornerRadius: 1.5).fill()
            case .bullet:
                UIColor(palette.primary).setFill()
                UIBezierPath(ovalIn: CGRect(x: 9.4, y: first.midY - 2.6, width: 5.2, height: 5.2)).fill()
            case .number:
                let words = NSAttributedString(
                    string: "\(number).", attributes: [.font: Self.font([]), .foregroundColor: UIColor(palette.primary)])
                let size = words.size()
                words.draw(at: CGPoint(x: 21 - size.width, y: first.midY - size.height / 2))
            case .plain: break
            }
        }
    }
}

private final class LineSigns: UIView {
    weak var field: RichField?

    override func draw(_ rect: CGRect) { field?.drawSigns() }
}

/// Joins an editor and the buttons that belong to it.
@MainActor
final class EditorHandle: ObservableObject {
    @Published fileprivate(set) var state = EditorState()
    fileprivate(set) weak var field: RichField?

    func focus() { field?.becomeFirstResponder() }

    fileprivate func join(_ field: RichField) {
        self.field = field
        field.onState = { [weak self] state in
            // It can say so while SwiftUI draws, and nothing may change then.
            DispatchQueue.main.async { if self?.state != state { self?.state = state } }
        }
    }
}

/// Text with marks. What it starts with is only put in again when `revision` changes.
struct RichEditor: UIViewRepresentable {
    let text: RichText
    let revision: UInt32
    let handle: EditorHandle
    let placeholder: String
    let onText: (RichText) -> Void

    @Environment(\.palette) private var palette

    final class Coordinator {
        var shown: UInt32?
        var isDark: Bool?
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> RichField {
        let field = RichField()
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        handle.join(field)
        return field
    }

    func updateUIView(_ field: RichField, context: Context) {
        field.onText = onText
        field.placeholder = placeholder
        if context.coordinator.isDark != palette.paper.isDark {
            context.coordinator.isDark = palette.paper.isDark
            field.palette = palette
        }
        if context.coordinator.shown != revision {
            context.coordinator.shown = revision
            field.show(text)
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: RichField, context: Context) -> CGSize? {
        guard let width = proposal.width, width.isFinite, width > 0 else { return nil }
        let size = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        return CGSize(width: width, height: max(140, size.height.rounded(.up)))
    }
}

/// The marks, as buttons above the keyboard.
struct EditorBar: View {
    @ObservedObject var handle: EditorHandle

    @State private var linking: String?
    @Environment(\.palette) private var palette

    private func mark(_ mark: Mark, _ icon: String, _ label: String) -> some View {
        RoundButton(icon: icon, label: label, isPlain: true, isOn: handle.state.marks.contains(mark)) {
            handle.field?.toggle(mark)
        }
    }

    private func kind(_ kind: LineKind, _ icon: String, _ label: String) -> some View {
        RoundButton(icon: icon, label: label, isPlain: true, isOn: handle.state.kind == kind) {
            handle.field?.toggle(kind)
        }
    }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 0) {
                mark(.bold, RunovaIcons.bold, "Bold")
                mark(.italic, RunovaIcons.italic, "Italic")
                mark(.underline, RunovaIcons.underline, "Underline")
                mark(.strike, RunovaIcons.strike, "Strike through")
                Rectangle().fill(palette.foreground.opacity(0.12)).frame(width: 1, height: 20).padding(.horizontal, 6)
                kind(.bullet, RunovaIcons.processes, "List")
                kind(.number, RunovaIcons.numbers, "Numbered list")
                kind(.quote, RunovaIcons.quote, "Quote")
                RoundButton(icon: RunovaIcons.link, label: "Link", isPlain: true, isOn: handle.state.link != nil) {
                    linking = handle.state.link ?? ""
                }
            }
            .padding(.horizontal, 6)
        }
        .fixedSize(horizontal: false, vertical: true)
        .mailForm(about: $linking, title: { $0.isEmpty ? "Add a link" : "Change the link" }) { start in
            LinkForm(start: start, onClose: { linking = nil }) { handle.field?.link($0) }
        }
    }
}

private struct LinkForm: View {
    let start: String
    let onClose: () -> Void
    let onLink: (String) -> Void

    @State private var typed: String

    init(start: String, onClose: @escaping () -> Void, onLink: @escaping (String) -> Void) {
        self.start = start
        self.onClose = onClose
        self.onLink = onLink
        _typed = State(initialValue: start)
    }

    private func finish(_ address: String) {
        onClose()
        onLink(address)
    }

    var body: some View {
        let address = linkOf(typed)
        RunovaTextField(
            value: $typed, placeholder: "https://example.com", label: "Address", keyboard: .URL, startsFocused: true
        ) { if let address { finish(address) } }
        FormButtons(
            action: "Save", isBusy: false, isReady: address != nil, cancel: start.isEmpty ? "Cancel" : "Take it away",
            cancelKind: start.isEmpty ? .soft : .danger, onCancel: { if start.isEmpty { onClose() } else { finish("") } },
            onSave: { if let address { finish(address) } })
    }
}
