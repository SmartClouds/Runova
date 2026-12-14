import SwiftUI

/// What only the phone itself can do for the screens.
@MainActor
protocol Phone: AnyObject {
    func unlock()
    func turnLock(_ isOn: Bool)
    func open(_ file: FileOnPhone)
    func share(_ file: FileOnPhone)
    func save(_ file: FileOnPhone)
    func openLink(_ address: String)
    /// What `isSecret` leaves the clipboard by itself, and never goes to another device.
    func copy(_ text: String, isSecret: Bool)
    /// These go into the letter that is open.
    func pickFiles()
    func pickPhotos()
    func takePhoto()
    /// Whether the phone lets the app notify anybody, which is for its owner to say.
    func mayNotify() async -> Bool
    /// Asks them, when they never said.
    func askToNotify() async -> Bool
    func openNotificationSettings()
    /// Opens the page where somebody signs in to Runova. The core gets what it comes back with.
    func signInToRunova(_ link: String)
}

extension Phone {
    func copy(_ text: String) { copy(text, isSecret: false) }
}

private struct CoreKey: EnvironmentKey {
    static let defaultValue: (any MailCoreProtocol)? = nil
}

private struct PhoneKey: EnvironmentKey {
    static let defaultValue: (any Phone)? = nil
}

private struct TimesKey: EnvironmentKey {
    static let defaultValue = Times()
}

extension EnvironmentValues {
    /// The Rust core, which decides everything about mail. `MailRoot` gives it to every screen.
    var core: any MailCoreProtocol {
        get {
            guard let core = self[CoreKey.self] else { preconditionFailure("The core is given at the root.") }
            return core
        }
        set { self[CoreKey.self] = newValue }
    }

    var phone: any Phone {
        get {
            guard let phone = self[PhoneKey.self] else { preconditionFailure("The phone is given at the root.") }
            return phone
        }
        set { self[PhoneKey.self] = newValue }
    }

    var times: Times {
        get { self[TimesKey.self] }
        set { self[TimesKey.self] = newValue }
    }
}
