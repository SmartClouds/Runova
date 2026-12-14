import Foundation

/// What the app and its extensions both have.
enum MailGroup {
    /// Nil when the app was built without the group, as a test is.
    static var id: String? { Bundle.main.object(forInfoDictionaryKey: "RunovaAppGroup") as? String }

    static var settings: UserDefaults { id.flatMap { UserDefaults(suiteName: $0) } ?? .standard }

    /// The setting of the app lock. With it on, a notification tells no word of the mail.
    static let lock = "app-lock"
}
