import SwiftUI
import XCTest

@testable import Runova

/// The parts of the kit that reach under SwiftUI: sheets, the cover over the app, and typing.
@MainActor
final class FrontTests: XCTestCase {
    private var window: UIWindow!

    override func setUp() async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
    }

    override func tearDown() async throws {
        window.rootViewController?.dismiss(animated: false)
        window.isHidden = true
        window = nil
    }

    private func show(_ root: UIViewController) {
        window.rootViewController = root
        window.isHidden = false
        root.view.layoutIfNeeded()
        wait()
    }

    private func wait(_ seconds: TimeInterval = 0.3) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }

    /// Waits for UIKit, which does nothing asked of it while it is still showing something.
    private func until(_ isSo: () -> Bool) -> Bool {
        for _ in 0..<50 {
            if isSo() { return true }
            wait(0.1)
        }
        return isSo()
    }

    private func field(in view: UIView) -> UITextField? {
        (view as? UITextField) ?? view.subviews.lazy.compactMap { self.field(in: $0) }.first
    }

    /// Without a place to point at, UIKit ends the app on an iPad.
    func testAShareSheetPointsAtSomething() throws {
        let view = UIView(frame: CGRect(x: 0, y: 0, width: 800, height: 600))
        let sheet = UIActivityViewController(activityItems: ["words"], applicationActivities: nil)
        sheet.modalPresentationStyle = .popover
        Front.point(sheet, at: view)

        let bubble = try XCTUnwrap(sheet.popoverPresentationController)
        XCTAssertTrue(bubble.sourceView === view)
        XCTAssertEqual(bubble.sourceRect.origin, CGPoint(x: 400, y: 300))
        XCTAssertEqual(bubble.permittedArrowDirections, [])
    }

    func testLockingClosesWhatIsOpenAboveTheApp() {
        let root = UIViewController()
        show(root)
        let (preview, menu) = (UIViewController(), UIViewController())
        root.present(preview, animated: false)
        XCTAssertTrue(until { preview.viewIfLoaded?.window != nil && !preview.isBeingPresented })
        preview.present(menu, animated: false)
        XCTAssertTrue(until { menu.viewIfLoaded?.window != nil && !menu.isBeingPresented })

        Front.closeAll(over: root)
        XCTAssertTrue(until { root.presentedViewController == nil })
        XCTAssertNil(preview.viewIfLoaded?.window)
        // With nothing open it leaves the app alone.
        Front.closeAll(over: root)
        XCTAssertNotNil(root.view.window)
    }

    func testTheCoverIsAboveSheetsAndGoesAway() throws {
        let cover = PrivacyCover()
        cover.set(true, color: .black, over: window.windowScene)
        let shown = try XCTUnwrap(cover.window)
        XCTAssertFalse(shown.isHidden)
        XCTAssertGreaterThan(shown.windowLevel, .alert)

        cover.set(true, color: .black, over: window.windowScene)
        XCTAssertTrue(cover.window === shown)

        cover.set(false, color: .black)
        XCTAssertNil(cover.window)
        XCTAssertTrue(shown.isHidden)
    }

    func testACommandIsTypedAsItIs() throws {
        func typing(_ asIs: Bool) throws -> UITextField {
            let kit = RunovaTheme(dark: true) {
                RunovaTextField(value: .constant(""), placeholder: "Type a command", asIs: asIs)
            }
            let controller = UIHostingController(rootView: kit)
            show(controller)
            return try XCTUnwrap(field(in: controller.view))
        }

        let command = try typing(true)
        XCTAssertEqual(command.smartQuotesType, .no)
        XCTAssertEqual(command.smartDashesType, .no)
        XCTAssertEqual(command.smartInsertDeleteType, .no)
        XCTAssertNotEqual(try typing(false).smartQuotesType, .no)
    }

    func testDigitsOfOtherKeyboardsAreNumbers() {
        XCTAssertEqual(asciiDigits("۱۰"), "10")
        XCTAssertEqual(asciiDigits("١٢٣ ٤٥٦"), "123456")
        XCTAssertEqual(asciiDigits("port 8080", max: 3), "808")
        XCTAssertEqual(asciiDigits("½ x"), "")
    }
}
