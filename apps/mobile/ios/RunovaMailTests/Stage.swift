import SwiftUI
import XCTest

@testable import RunovaMail

/// SwiftUI says what is on the screen only to somebody who listens, and nothing public starts to listen.
private let listens: Void = {
    let root = ProcessInfo.processInfo.environment["IPHONE_SIMULATOR_ROOT"] ?? ""
    guard let library = dlopen(root + "/usr/lib/libAccessibility.dylib", RTLD_NOW),
        let symbol = dlsym(library, "_AXSSetAutomationEnabled")
    else { return }
    typealias Listen = @convention(c) (Int32) -> Void
    unsafeBitCast(symbol, to: Listen.self)(1)
}()

/// What a test shows the app, so it can change while it is on.
@MainActor
private final class Shown: ObservableObject {
    @Published var view: MailView?

    init(_ view: MailView?) {
        self.view = view
    }
}

private struct StageRoot: View {
    @ObservedObject var shown: Shown
    let lock: LockState
    let dark: Bool
    let core: FakeCore
    let phone: FakePhone
    let letterPage: DrawLetter

    var body: some View {
        RunovaTheme(dark: dark) {
            MailRoot(view: shown.view, lock: lock, core: core, phone: phone, version: "4.9.0", times: times)
        }
        .environment(\.letterPage, letterPage)
    }
}

/// The whole app in a window, driven the way VoiceOver drives it: by what things are called.
@MainActor
final class Stage {
    static let phone = CGSize(width: 390, height: 844)
    static let tablet = CGSize(width: 1280, height: 800)

    let core = FakeCore()
    let owner: FakePhone
    /// The letter that is drawn last. A web view would draw it in another process, which no picture shows.
    private(set) var page: LetterPage?
    private let window: UIWindow
    private let shown: Shown
    private unowned let test: XCTestCase

    init(
        _ test: XCTestCase, _ view: MailView?, lock: LockState = LockState(), dark: Bool = true, size: CGSize = Stage.phone,
        answers: [String: Any] = [:]
    ) {
        _ = listens
        self.test = test
        shown = Shown(view)
        owner = FakePhone(core)
        window = Self.scene().map(UIWindow.init(windowScene:)) ?? UIWindow()
        window.frame = CGRect(origin: .zero, size: size)
        core.answers.merge(answers) { $1 }
        window.overrideUserInterfaceStyle = dark ? .dark : .light
        let root = StageRoot(shown: shown, lock: lock, dark: dark, core: core, phone: owner) { [weak self] page in
            self?.page = page
            return AnyView(
                RunovaText(page.document, color: dark ? nil : .black).padding(6).frame(maxWidth: .infinity, alignment: .leading))
        }
        window.rootViewController = UIHostingController(rootView: root)
        window.makeKeyAndVisible()
        settle()
    }

    /// The scene the app is in. A window outside of every scene is never the key window, so a field in it cannot
    /// take the cursor from another, and iOS draws none of it.
    private static func scene() -> UIWindowScene? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
    }

    func close() {
        window.rootViewController?.dismiss(animated: false)
        window.isHidden = true
        window.rootViewController = nil
    }

    var view: MailView? {
        get { shown.view }
        set {
            shown.view = newValue
            settle()
        }
    }

    /// Long enough for what moves to stand still, and for a fake answer to arrive.
    func settle(_ seconds: TimeInterval = 0.7) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }

    private var front: UIViewController? {
        var front = window.rootViewController
        while let next = front?.presentedViewController, !next.isBeingDismissed { front = next }
        return front
    }

    // What is there

    private func elements(_ root: NSObject) -> [NSObject] {
        if root.accessibilityElementsHidden { return [] }
        if let view = root as? UIView, view.isHidden || view.alpha < 0.01 { return [] }
        var found = root.isAccessibilityElement ? [root] : []
        let count = root.accessibilityElementCount()
        if count != NSNotFound && count > 0 {
            for index in 0..<count {
                if let child = root.accessibilityElement(at: index) as? NSObject { found += elements(child) }
            }
        } else if let view = root as? UIView {
            for child in view.subviews { found += elements(child) }
        }
        return found
    }

    /// Those called exactly that, or else those that say it among other words.
    private func elements(named name: String) -> [NSObject] {
        guard let view = front?.view else { return [] }
        let all = elements(view)
        let exact = all.filter { $0.accessibilityLabel == name }
        // A row is read as one, so it is found by what is in it.
        return exact.isEmpty ? all.filter { $0.accessibilityLabel?.contains(name) == true } : exact
    }

    private func element(_ name: String) -> NSObject? { elements(named: name).first }

    func has(_ name: String) -> Bool {
        if let alert = front as? UIAlertController { return alert.title == name || alert.message == name }
        return element(name) != nil
    }

    // What somebody does

    func tap(_ name: String, file: StaticString = #filePath, at line: UInt = #line) {
        if let alert = front as? UIAlertController { return press(name, in: alert, file, line) }
        let found = elements(named: name)
        guard let first = found.first else { return XCTFail("There is no \(name).", file: file, line: line) }
        // A switch is called what the words beside it say, and words do nothing when they are pressed.
        let done = found.contains { $0.accessibilityActivate() } || touch(first)
        XCTAssertTrue(done, "\(name) does nothing.", file: file, line: line)
        settle()
    }

    /// What VoiceOver does when pressing does nothing: it touches the middle, which puts the cursor in a field.
    private func touch(_ element: NSObject) -> Bool {
        guard let field = input(under: element) else { return false }
        return field.isFirstResponder || field.becomeFirstResponder()
    }

    private func input(under element: NSObject) -> UIView? {
        if let view = element as? UIView, view is UIKeyInput { return view }
        // The point is on the screen. UIKit only converts the other way, so the window does it from its screen.
        let spot = element.accessibilityActivationPoint
        let point = window.windowScene.map { window.convert(spot, from: $0.screen.coordinateSpace) } ?? spot
        func find(_ view: UIView) -> UIView? {
            if view.isHidden || view.alpha < 0.01 { return nil }
            if view is UIKeyInput, view.canBecomeFirstResponder, view.convert(view.bounds, to: window).contains(point) {
                return view
            }
            for child in view.subviews.reversed() {
                if let found = find(child) { return found }
            }
            return nil
        }
        return find(window)
    }

    private func press(_ name: String, in alert: UIAlertController, _ file: StaticString, _ line: UInt) {
        guard let action = alert.actions.first(where: { $0.title == name }) else {
            return XCTFail("The question has no \(name).", file: file, line: line)
        }
        alert.dismiss(animated: false)
        // Nothing public presses a button of an alert.
        typealias Handler = @convention(block) (UIAlertAction) -> Void
        if let block = action.value(forKey: "handler") {
            unsafeBitCast(block as AnyObject, to: Handler.self)(action)
        }
        settle()
    }

    func act(_ action: String, on name: String, file: StaticString = #filePath, at line: UInt = #line) {
        let found = elements(named: name).lazy
            .compactMap { element in element.accessibilityCustomActions?.first { $0.name == action } }.first
        guard let found else { return XCTFail("\(name) has no \(action).", file: file, line: line) }
        _ = found.actionHandler?(found)
        settle()
    }

    func type(_ text: String, into name: String, file: StaticString = #filePath, at line: UInt = #line) {
        tap(name, file: file, at: line)
        type(text, file: file, at: line)
    }

    /// Into what has the cursor, letter by letter as a keyboard does.
    func type(_ text: String, file: StaticString = #filePath, at line: UInt = #line) {
        guard let field = Self.focused(in: window) as? UIKeyInput else {
            return XCTFail("Nothing has the cursor.", file: file, line: line)
        }
        // A keyboard sends each letter as an event of its own. Put in all at once, SwiftUI hands the text field's
        // binding only the last of them, and onChange sees one change where somebody typed four.
        for letter in text {
            field.insertText(String(letter))
            settle(0.05)
        }
        settle()
    }

    private static func focused(in view: UIView) -> UIView? {
        if view.isFirstResponder { return view }
        for child in view.subviews { if let found = focused(in: child) { return found } }
        return nil
    }

    var editor: RichField? {
        func find(_ view: UIView) -> RichField? {
            if let field = view as? RichField { return field }
            for child in view.subviews { if let found = find(child) { return found } }
            return nil
        }
        return find(window)
    }

    // What came of it

    /// What was asked of the core and the phone since the last time, in order.
    func assertAsked(_ wanted: String..., file: StaticString = #filePath, at line: UInt = #line) {
        XCTAssertEqual(core.asked, wanted, file: file, line: line)
        core.asked = []
    }

    /// The same file names as the screen tests on Android.
    func snapshot(_ name: String) throws {
        let format = UIGraphicsImageRendererFormat()
        format.scale = window.bounds.width > 1000 ? 1.5 : 3
        // The window, so what lies over the app is in it as well.
        let image = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let folder = ProcessInfo.processInfo.environment["SNAPSHOT_OUTPUT"] ?? NSTemporaryDirectory() + "mail"
        try FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(name).png"))
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        test.add(attachment)
    }
}

/// A test that has a `Stage`, and leaves none behind.
@MainActor
class StageCase: XCTestCase {
    private var stages: [Stage] = []

    override func tearDown() async throws {
        for stage in stages { stage.close() }
        stages = []
    }

    func show(
        _ view: MailView?, lock: LockState = LockState(), dark: Bool = true, size: CGSize = Stage.phone,
        answers: [String: Any] = [:]
    ) -> Stage {
        let stage = Stage(self, view, lock: lock, dark: dark, size: size, answers: answers)
        stages.append(stage)
        return stage
    }
}
