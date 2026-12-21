import SwiftUI

/// A glyph of the icon font as a picture, for the places where iOS only draws pictures.
@MainActor
enum GlyphImage {
    private static var made: [String: UIImage] = [:]

    static func of(_ glyph: String, size: CGFloat = 20) -> UIImage {
        let key = "\(glyph)/\(size)"
        if let image = made[key] { return image }
        let font = UIFont(name: "FontAwesome7Free-Solid", size: size) ?? .systemFont(ofSize: size)
        let text = NSAttributedString(string: glyph, attributes: [.font: font, .foregroundColor: UIColor.black])
        let image = UIGraphicsImageRenderer(size: text.size()).image { _ in text.draw(at: .zero) }
            .withRenderingMode(.alwaysTemplate)
        made[key] = image
        return image
    }
}
