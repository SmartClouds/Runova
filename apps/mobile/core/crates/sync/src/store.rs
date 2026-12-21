//! Where the phone keeps an account's codes and scope keys: its secure store (Keystore or
//! Keychain, this device only), one slot per account, wiped when the account goes.

use crate::vault::VaultSync;

/// The phone's secure store, as the app hands it to the core.
pub trait SecretStore: Send + Sync {
    fn get(&self, key: String) -> Option<String>;
    fn set(&self, key: String, value: String);
    fn remove(&self, key: String);
}

/// The slot of an account, beside its `tokens:{id}`.
pub fn slot(account_id: i64) -> String {
    format!("vault-sync:{account_id}")
}

/// The account's state, or a fresh one. A slot that does not read is removed rather than kept.
pub fn load(store: &dyn SecretStore, account_id: i64) -> VaultSync {
    let Some(text) = store.get(slot(account_id)).map(zeroize::Zeroizing::new) else {
        return VaultSync::default();
    };
    VaultSync::from_text(&text).unwrap_or_else(|_| {
        store.remove(slot(account_id));
        VaultSync::default()
    })
}

pub fn save(store: &dyn SecretStore, account_id: i64, sync: &VaultSync) {
    store.set(slot(account_id), sync.to_text().to_string());
}

/// Wipes the account's codes and keys from the phone.
pub fn forget(store: &dyn SecretStore, account_id: i64) {
    store.remove(slot(account_id));
}
