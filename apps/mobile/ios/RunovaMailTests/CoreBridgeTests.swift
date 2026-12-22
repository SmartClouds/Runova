import XCTest

@testable import RunovaMail

private final class Memory: SecureStore {
    private let lock = NSLock()
    private var values: [String: String] = [:]

    func get(key: String) -> String? { lock.withLock { values[key] } }

    func set(key: String, value: String) { lock.withLock { values[key] = value } }

    func remove(key: String) { _ = lock.withLock { values.removeValue(forKey: key) } }
}

private struct NeverShown: Error {
    let last: MailView?
}

private func emptyFolder() -> URL {
    FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
}

/// The real core, through the generated bindings.
@MainActor
final class CoreBridgeTests: XCTestCase {
    private func until(_ model: MailModel, _ isSo: @escaping (MailView) -> Bool) async throws -> MailView {
        for _ in 0..<500 {
            if let view = model.view, isSo(view) { return view }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        throw NeverShown(last: model.view)
    }

    func testANewPhoneIsAskedForAnEmailAddress() async throws {
        let model = MailModel(secure: Memory(), data: emptyFolder())
        model.start()

        let signIn = try await until(model) { $0.signIn != nil }.signIn

        XCTAssertEqual(signIn?.step, .email)
        XCTAssertEqual(signIn?.canCancel, false)
    }

    func testTheCoreAnswersWhatTheScreenSends() async throws {
        let model = MailModel(secure: Memory(), data: emptyFolder())
        model.start()
        _ = try await until(model) { $0.signIn != nil }

        try XCTUnwrap(model.core).submitEmail(email: "nobody")

        let view = try await until(model) { $0.signIn?.problem != nil }
        XCTAssertEqual(view.signIn?.step, .email)
    }

    func testTheKeychainKeepsASignInWhereTheExtensionCanReadIt() {
        let store = MailKeychain()
        store.set(key: "test", value: "one")
        store.set(key: "test", value: "two")

        XCTAssertEqual(store.get(key: "test"), "two")
        store.remove(key: "test")
        XCTAssertNil(store.get(key: "test"))
    }

    /// iOS ends an app that asks for one of these without saying why.
    func testEverythingTheAppAsksForSaysWhy() {
        for key in ["NSCameraUsageDescription", "NSFaceIDUsageDescription", "NSPhotoLibraryAddUsageDescription"] {
            let why = Bundle.main.object(forInfoDictionaryKey: key) as? String
            XCTAssertFalse(why?.isEmpty ?? true, key)
        }
    }
}
