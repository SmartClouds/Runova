import SwiftUI
import UIKit

/// What is in front of everything else, for the system's own screens that UIKit has to show.
@MainActor
enum Front {
    static var window: UIWindow? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return (scenes.first { $0.activationState == .foregroundActive } ?? scenes.first)?.keyWindow
    }

    static var controller: UIViewController? {
        var front = window?.rootViewController
        while let next = front?.presentedViewController, !next.isBeingDismissed { front = next }
        return front
    }

    static func show(_ controller: UIViewController) {
        guard let front = self.controller else { return }
        point(controller, at: front.view)
        front.present(controller, animated: true)
    }

    /// On an iPad a share sheet is a bubble, which has to point at something or UIKit ends the app.
    static func point(_ controller: UIViewController, at view: UIView) {
        guard let bubble = controller.popoverPresentationController else { return }
        bubble.sourceView = view
        bubble.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
        bubble.permittedArrowDirections = []
    }

    /// Closes every sheet, preview and picker, for an app that just locked: they are above the lock.
    static func closeAll() { closeAll(over: window?.rootViewController) }

    static func closeAll(over root: UIViewController?) {
        guard root?.presentedViewController != nil else { return }
        root?.dismiss(animated: false)
    }
}

/// Hides the app from the app switcher. It is a window of its own, because an overlay in the app's
/// window is under any sheet or preview that is open.
@MainActor
final class PrivacyCover {
    private(set) var window: UIWindow?

    func set(_ isShown: Bool, color: Color, over scene: UIWindowScene? = nil) {
        guard isShown else {
            window?.isHidden = true
            window = nil
            return
        }
        guard window == nil, let scene = scene ?? Front.window?.windowScene else { return }
        let cover = UIWindow(windowScene: scene)
        cover.windowLevel = .alert + 1
        let controller = UIViewController()
        controller.view.backgroundColor = UIColor(color)
        cover.rootViewController = controller
        cover.isHidden = false
        window = cover
    }
}

extension View {
    /// Covers the whole app, with whatever is open above it, while `isShown`.
    func privacyCover(_ isShown: Bool, color: Color) -> some View {
        modifier(PrivacyCovered(isShown: isShown, color: color))
    }
}

private struct PrivacyCovered: ViewModifier {
    let isShown: Bool
    let color: Color
    @State private var cover = PrivacyCover()

    func body(content: Content) -> some View {
        content.onChange(of: isShown) { cover.set($0, color: color) }
    }
}
