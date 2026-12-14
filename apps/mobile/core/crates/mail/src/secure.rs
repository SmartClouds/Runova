//! Where the phone keeps what nobody else may read: the Android Keystore or the iOS Keychain.

/// The platform's side of it. Both processes of the iOS app, the app and its notification
/// extension, read the same one.
#[uniffi::export(with_foreign)]
pub trait SecureStore: Send + Sync {
    fn get(&self, key: String) -> Option<String>;
    fn set(&self, key: String, value: String);
    fn remove(&self, key: String);
}
