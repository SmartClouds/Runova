import SwiftUI

/// Keeps sign-ins in the Keychain, where the notification extension can read them too.
final class MailKeychain: SecureStore {
    private let items = KeychainItems(
        service: "com.runovahq.mail.secure",
        group: Bundle.main.object(forInfoDictionaryKey: "RunovaKeychainGroup") as? String)

    func get(key: String) -> String? { items.get(key) }

    func set(key: String, value: String) { items.set(key, value) }

    func remove(key: String) { items.remove(key) }
}

/// Holds the core and publishes what it says for SwiftUI.
@MainActor
final class MailModel: ObservableObject {
    @Published private(set) var view: MailView?

    let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
    private let secure: SecureStore
    private let data: URL
    private var core: MailCore?

    init(secure: SecureStore = MailKeychain(), data: URL = MailModel.mailFolder()) {
        self.secure = secure
        self.data = data
    }

    /// The app's own folder for mail. No backup takes it along, and it opens once the phone was unlocked.
    nonisolated static func mailFolder() -> URL {
        var folder = URL.applicationSupportDirectory.appending(path: "mail", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(
            at: folder, withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? folder.setResourceValues(values)
        return folder
    }

    func start() {
        guard core == nil else { return }
        core = try? MailCore(
            config: MailConfig(
                platform: "ios", appVersion: version, deviceName: UIDevice.current.name, dataDir: data.path),
            secure: secure,
            listener: Listener(model: self))
    }

    func resume() { core?.resume() }

    func pause() { core?.pause() }

    fileprivate func show(_ view: MailView) { self.view = view }

    func intents(lock: AppLock) -> MailIntents {
        let core = core
        return MailIntents(
            startSignIn: { core?.startSignIn() },
            signInAgain: { core?.signInAgain(account: $0) },
            cancelSignIn: { core?.cancelSignIn() },
            back: { core?.back() },
            submitEmail: { core?.submitEmail(email: $0) },
            submitServer: { core?.submitServer(address: $0) },
            submitPassword: { core?.submitPassword(password: $0) },
            submitCode: { core?.submitCode(code: $0) },
            submitNewPassword: { core?.submitNewPassword(password: $0) },
            switchAccount: { core?.switchAccount(account: $0) },
            signOut: { core?.signOut(account: $0) },
            lock: LockIntents(unlock: { lock.askToUnlock() }, turn: { lock.askToTurn(on: $0) }))
    }
}

/// The core calls this from its own thread.
private final class Listener: MailListener {
    private weak var model: MailModel?

    init(model: MailModel) {
        self.model = model
    }

    func onView(view: MailView) {
        // The main queue keeps the views in the order the core sent them.
        DispatchQueue.main.async { [weak model] in
            MainActor.assumeIsolated { model?.show(view) }
        }
    }

    func writtenDate(at: Int64) -> String {
        Date(timeIntervalSince1970: Double(at) / 1000).formatted(date: .complete, time: .shortened)
    }
}
