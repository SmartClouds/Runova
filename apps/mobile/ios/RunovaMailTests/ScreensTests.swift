import SwiftUI
import XCTest

@testable import RunovaMail

let sam = AccountView(
    id: "1", email: "sam@example.com", name: "Sam Reed", server: "mail.example.com", initials: "SR", tone: 0,
    isActive: true, isSignedOut: false, unread: 3)
let kim = AccountView(
    id: "2", email: "kim@example.com", name: "Kim Vos", server: "mail.example.com", initials: "KV", tone: 2,
    isActive: false, isSignedOut: true, unread: 0)

func mailView(accounts: [AccountView], signIn: SignInView?, mailbox: MailboxView? = nil) -> MailView {
    MailView(
        accounts: accounts, mailbox: mailbox, search: nil, reader: nil, composer: nil, notice: nil,
        preferences: PreferencesView(undoSeconds: 10, loadsPictures: false, picturesFrom: []), signIn: signIn)
}

func signIn(
    _ step: SignInStep, server: String = "mail.example.com", busy: Bool = false, problem: String? = nil
) -> MailView {
    mailView(
        accounts: [],
        signIn: SignInView(
            step: step, email: step == .email ? "" : "sam@example.com", server: server, busy: busy, problem: problem,
            canCancel: false))
}

/// The same states and file names as the screen tests on Android.
@MainActor
final class ScreensTests: XCTestCase {
    private func render(_ view: MailView, _ name: String, lock: LockState = LockState(), dark: Bool = true) throws {
        let root = RunovaTheme(dark: dark) {
            MailRoot(view: view, lock: lock, intents: MailIntents(), version: "4.9.0")
        }
        let controller = UIHostingController(rootView: root.ignoresSafeArea())
        let bounds = CGRect(x: 0, y: 0, width: 390, height: 844)
        let window = UIWindow(frame: bounds)
        window.rootViewController = controller
        window.isHidden = false
        controller.view.frame = bounds
        controller.view.layoutIfNeeded()
        let format = UIGraphicsImageRendererFormat()
        format.scale = 3
        let image = UIGraphicsImageRenderer(bounds: bounds, format: format).image { _ in
            controller.view.drawHierarchy(in: bounds, afterScreenUpdates: true)
        }
        let folder = ProcessInfo.processInfo.environment["SNAPSHOT_OUTPUT"] ?? NSTemporaryDirectory() + "mail"
        try FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(name).png"))
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func testSignIn() throws {
        try render(signIn(.email), "sign-in-email")
        try render(signIn(.password), "sign-in-password")
        try render(
            signIn(.server, server: "nowhere.org", problem: "There is no Runova Mail server at nowhere.org."),
            "sign-in-server-light", dark: false)
        try render(signIn(.code, busy: true), "sign-in-code-busy")
        try render(signIn(.newPassword), "sign-in-new-password")
    }

    func testAccounts() throws {
        try render(mailView(accounts: [sam, kim], signIn: nil), "accounts")
        try render(mailView(accounts: [sam], signIn: nil), "locked", lock: LockState(isOn: true, isLocked: true))
    }

    func testTheLogoAndTheFontsAreInTheApp() {
        for name in ["mail_logo", "mail_logo_light"] {
            XCTAssertNotNil(Bundle.main.url(forResource: name, withExtension: "png", subdirectory: "mail"))
        }
        XCTAssertNotNil(UIFont(name: "Inter-Regular", size: 14))
        XCTAssertNotNil(UIFont(name: "FontAwesome7Free-Solid", size: 16))
    }
}
