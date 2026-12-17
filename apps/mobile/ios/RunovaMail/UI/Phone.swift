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
    /// What `MailRoot` gives every screen. `.environment(\.givenCore, ...)` writes through a key path, and Swift
    /// reads a computed property before it sets it, so these may be nil. Only `core` and `phone` insist.
    var givenCore: (any MailCoreProtocol)? {
        get { self[CoreKey.self] }
        set { self[CoreKey.self] = newValue }
    }

    var givenPhone: (any Phone)? {
        get { self[PhoneKey.self] }
        set { self[PhoneKey.self] = newValue }
    }

    /// The Rust core, which decides everything about mail. Read only, so nobody writes it through a key path.
    var core: any MailCoreProtocol {
        guard let core = givenCore else { preconditionFailure("The core is given at the root.") }
        return core
    }

    var phone: any Phone {
        guard let phone = givenPhone else { preconditionFailure("The phone is given at the root.") }
        return phone
    }

    var times: Times {
        get { self[TimesKey.self] }
        set { self[TimesKey.self] = newValue }
    }
}
