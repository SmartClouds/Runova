//! The phone keeps each account's codes and scope keys in its secure store (Keystore or
//! Keychain), under a slot of its own, and wipes that slot when the account goes.

use runova_sync::store::{SecretStore, forget, load, save, slot};
use runova_sync::vault::VaultSync;
use std::collections::BTreeMap;
use std::sync::Mutex;

#[derive(Default)]
struct Memory(Mutex<BTreeMap<String, String>>);

impl SecretStore for Memory {
    fn get(&self, key: String) -> Option<String> {
        self.0.lock().unwrap().get(&key).cloned()
    }
    fn set(&self, key: String, value: String) {
        self.0.lock().unwrap().insert(key, value);
    }
    fn remove(&self, key: String) {
        self.0.lock().unwrap().remove(&key);
    }
}

#[test]
fn each_account_has_its_own_slot() {
    assert_eq!(slot(11), "vault-sync:11");
    assert_ne!(slot(11), slot(22));
}

#[test]
fn saves_loads_and_forgets_an_account() {
    let store = Memory::default();
    assert_eq!(load(&store, 11).to_text(), VaultSync::default().to_text());
    save(&store, 11, &VaultSync::default());
    save(&store, 22, &VaultSync::default());
    assert!(store.get(slot(11)).is_some());
    let _ = load(&store, 11);
    forget(&store, 11);
    assert!(store.get(slot(11)).is_none());
    assert!(store.get(slot(22)).is_some(), "the other account is kept");
}

#[test]
fn a_damaged_slot_starts_fresh_and_is_removed() {
    let store = Memory::default();
    store.set(slot(11), "{not json".into());
    let fresh = load(&store, 11);
    assert_eq!(fresh.to_text(), VaultSync::default().to_text());
    assert!(store.get(slot(11)).is_none());
}
