import Foundation

/// Keeps sign-ins in the Keychain, where the notification extension can read them too.
final class MailKeychain: SecureStore {
    private let items = KeychainItems(
        service: "com.runovahq.mail.secure",
        group: Bundle.main.object(forInfoDictionaryKey: "RunovaKeychainGroup") as? String)

    func get(key: String) -> String? { items.get(key) }

    func set(key: String, value: String) { items.set(key, value) }

    func remove(key: String) { items.remove(key) }
}
