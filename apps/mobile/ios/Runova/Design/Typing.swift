import SwiftUI
import UIKit

/// The digits in what somebody typed, as 0 to 9. A Persian or Arabic keyboard types its own, which
/// count as numbers but which neither `UInt32` nor the core can read.
func asciiDigits(_ text: String, max: Int = .max) -> String {
    let digits = text.compactMap { character -> String? in
        guard let value = character.wholeNumberValue, (0...9).contains(value) else { return nil }
        return String(value)
    }
    return digits.prefix(max).joined()
}

extension View {
    /// Keeps iOS from making curly quotes and long dashes of what is typed in this field, which would
    /// change a command. SwiftUI has no setting for it, so this sets it on the field underneath.
    @ViewBuilder func typedAsIs(_ isOn: Bool) -> some View {
        if isOn { background(TypedAsIs()) } else { self }
    }
}

private struct TypedAsIs: UIViewRepresentable {
    func makeUIView(context: Context) -> Probe { Probe() }

    func updateUIView(_ view: Probe, context: Context) { view.setNeedsLayout() }

    final class Probe: UIView {
        override init(frame: CGRect) {
            super.init(frame: frame)
            isUserInteractionEnabled = false
        }

        required init?(coder: NSCoder) { nil }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            // The field can join the window after this does.
            DispatchQueue.main.async { [weak self] in self?.apply() }
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            apply()
        }

        private func apply() {
            var around = superview
            while let view = around {
                if let field = Self.field(in: view) {
                    field.smartQuotesType = .no
                    field.smartDashesType = .no
                    field.smartInsertDeleteType = .no
                    return
                }
                around = view.superview
            }
        }

        private static func field(in view: UIView) -> UITextField? {
            if let field = view as? UITextField { return field }
            for child in view.subviews {
                if let field = field(in: child) { return field }
            }
            return nil
        }
    }
}
