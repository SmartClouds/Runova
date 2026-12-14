//! The accounts on the phone: who they are, where their mail is, and their tokens. All of it is in
//! the platform's secure store, so a sign-out that removes it there leaves nothing.

use crate::secure::SecureStore;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, ZeroizeOnDrop};

const INDEX: &str = "accounts";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Index {
    pub active: Option<String>,
    #[serde(default)]
    pub items: Vec<Saved>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Saved {
    /// The mail server's own id for the person, which no two servers share.
    pub id: String,
    pub server: String,
    pub email: String,
    pub name: String,
    /// The server ended the sign-in. The account stays listed until the password is entered again.
    #[serde(default)]
    pub is_signed_out: bool,
}

#[derive(Clone, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct Tokens {
    pub access: String,
    pub refresh: String,
    /// Milliseconds since 1970.
    pub expires_at: i64,
}

impl Index {
    pub fn read(store: &dyn SecureStore) -> Self {
        store
            .get(INDEX.to_owned())
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    pub fn write(&self, store: &dyn SecureStore) {
        if self.items.is_empty() {
            return store.remove(INDEX.to_owned());
        }
        if let Ok(text) = serde_json::to_string(self) {
            store.set(INDEX.to_owned(), text);
        }
    }

    pub fn get(&self, id: &str) -> Option<&Saved> {
        self.items.iter().find(|a| a.id == id)
    }

    pub fn get_mut(&mut self, id: &str) -> Option<&mut Saved> {
        self.items.iter_mut().find(|a| a.id == id)
    }

    /// Adds an account, or puts it over the one that is there, and makes it the one in use.
    pub fn put(&mut self, account: Saved) {
        self.active = Some(account.id.clone());
        match self.get_mut(&account.id) {
            Some(there) => *there = account,
            None => self.items.push(account),
        }
    }

    pub fn remove(&mut self, id: &str) {
        self.items.retain(|a| a.id != id);
        if self.active.as_deref() == Some(id) {
            self.active = self.items.first().map(|a| a.id.clone());
        }
    }
}

fn slot(id: &str) -> String {
    format!("tokens:{id}")
}

pub fn load_tokens(store: &dyn SecureStore, id: &str) -> Option<Tokens> {
    serde_json::from_str(&store.get(slot(id))?).ok()
}

pub fn save_tokens(store: &dyn SecureStore, id: &str, tokens: &Tokens) {
    if let Ok(text) = serde_json::to_string(tokens) {
        store.set(slot(id), text);
    }
}

pub fn remove_tokens(store: &dyn SecureStore, id: &str) {
    store.remove(slot(id));
}

/// What runovahq.com and a push call the account, so neither learns the mail server's id for it.
pub fn tag_of(id: &str) -> String {
    let mut tag = URL_SAFE_NO_PAD.encode(Sha256::digest(id));
    tag.truncate(22);
    tag
}

/// One or two letters that stand for somebody.
pub fn initials(name: &str, email: &str) -> String {
    let words: Vec<&str> = name.split_whitespace().collect();
    let picked: Vec<&str> = match words.as_slice() {
        [first, .., last] if !name.contains('@') => vec![first, last],
        [only] if !only.contains('@') => vec![only],
        _ => vec![email],
    };
    picked
        .iter()
        .filter_map(|w| w.chars().find(|c| c.is_alphanumeric()))
        .flat_map(char::to_uppercase)
        .collect()
}

/// Which of the kit's six colors somebody has. The same address has the same one everywhere.
pub fn tone(email: &str) -> u32 {
    let sum = email.trim().bytes().fold(5381_u32, |hash, b| {
        hash.wrapping_mul(33) ^ u32::from(b.to_ascii_lowercase())
    });
    sum % 6
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn initials_come_from_the_name_and_else_from_the_address() {
        for (name, email, letters) in [
            ("Sam Reed", "sam@example.com", "SR"),
            ("Ana de la Cruz", "a@example.com", "AC"),
            ("Kim", "k@example.com", "K"),
            ("", "zoe@example.com", "Z"),
            ("zoe@example.com", "zoe@example.com", "Z"),
            ("(Support) Team", "s@example.com", "ST"),
            ("élodie", "e@example.com", "É"),
            ("", "", ""),
        ] {
            assert_eq!(initials(name, email), letters, "{name}");
        }
    }

    #[test]
    fn a_tone_stays_with_the_address() {
        assert_eq!(tone("Sam@Example.com"), tone("sam@example.com"));
        assert!(tone("kim@example.com") < 6);
    }

    #[test]
    fn taking_the_account_in_use_away_moves_on_to_another() {
        let account = |id: &str| Saved {
            id: id.to_owned(),
            server: "https://mail.example.com".to_owned(),
            email: format!("{id}@example.com"),
            name: String::new(),
            is_signed_out: false,
        };
        let mut index = Index::default();
        index.put(account("a"));
        index.put(account("b"));
        assert_eq!(index.active.as_deref(), Some("b"));

        index.remove("b");
        assert_eq!(index.active.as_deref(), Some("a"));
        index.remove("a");
        assert_eq!(index.active, None);
    }
}
