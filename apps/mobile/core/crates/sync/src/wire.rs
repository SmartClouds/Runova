//! A synced record's payload, as the desktop writes it in `apps/desktop/src/main/sync/wire.ts`:
//! JSON text `{ v: 1, shared, sealed }`, the shared fields in the clear (or null when the whole
//! record is sealed) and the sealed part holding `{ shared, secret }` or `{ secret }`. The phone
//! only ever writes records sealed whole.

use crate::keyring::{ItemPlace, KeyError, ScopeKey, open_record, seal_record};
use serde_json::{Map, Value, json};
use thiserror::Error;
use zeroize::Zeroizing;

/// The server takes no payload over 1 MB, so the phone reads none either.
pub const MAX_PAYLOAD_BYTES: usize = 1024 * 1024;

#[derive(Debug, Error, Clone, Copy, PartialEq, Eq)]
pub enum WireError {
    #[error("A record too large to read.")]
    TooLarge,
    #[error("A record that is not in the sync format.")]
    Malformed,
    #[error("A record from a newer Runova. Update to read it.")]
    Newer,
    #[error("A record with nothing in it.")]
    Empty,
    #[error(transparent)]
    Key(#[from] KeyError),
}

#[derive(Clone, PartialEq)]
pub enum Decoded {
    Open {
        shared: Map<String, Value>,
        /// None when the record carries no secrets.
        secret: Option<Map<String, Value>>,
    },
    /// Sealed with a key this phone does not hold (yet, or not that version).
    NeedsKey,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Encoded {
    pub encryption: &'static str,
    pub key_version: u32,
    pub payload: String,
}

/// Reads a record. `key_for` gives the scope's key of a version, when the phone has it.
pub fn decode_record<'k>(
    place: &ItemPlace<'_>,
    encryption: &str,
    key_version: Option<u32>,
    payload: &str,
    key_for: impl Fn(u32) -> Option<&'k ScopeKey>,
) -> Result<Decoded, WireError> {
    if payload.len() > MAX_PAYLOAD_BYTES {
        return Err(WireError::TooLarge);
    }
    let payload: Value = serde_json::from_str(payload).map_err(|_| WireError::Malformed)?;
    let Some(fields) = payload.as_object() else {
        return Err(WireError::Malformed);
    };
    if fields.get("v").and_then(Value::as_u64) != Some(1) {
        return Err(WireError::Newer);
    }
    let shared = match fields.get("shared") {
        None | Some(Value::Null) => None,
        Some(Value::Object(shared)) => Some(shared),
        Some(_) => return Err(WireError::Malformed),
    };
    let sealed = match fields.get("sealed") {
        None | Some(Value::Null) => None,
        Some(Value::String(sealed)) if sealed.is_empty() => None,
        Some(Value::String(sealed)) => Some(sealed.as_str()),
        Some(_) => return Err(WireError::Malformed),
    };
    let sealed = match sealed {
        Some(sealed) if encryption != "none" => sealed,
        _ => {
            let shared = shared.ok_or(WireError::Empty)?;
            return Ok(Decoded::Open {
                shared: shared.clone(),
                secret: None,
            });
        }
    };
    let Some(key) = key_version.and_then(&key_for) else {
        return Ok(Decoded::NeedsKey);
    };
    let opened = open_record(key, &place.with_version(key.version()), sealed)?;
    let opened: Value = serde_json::from_str(&opened).map_err(|_| WireError::Malformed)?;
    let Some(opened) = opened.as_object() else {
        return Err(WireError::Malformed);
    };
    let shared = shared
        .or_else(|| opened.get("shared").and_then(Value::as_object))
        .ok_or(WireError::Empty)?;
    Ok(Decoded::Open {
        shared: shared.clone(),
        secret: opened.get("secret").and_then(Value::as_object).cloned(),
    })
}

/// A record sealed whole: nothing about it is readable without the scope's key.
pub fn encode_sealed_all(
    place: &ItemPlace<'_>,
    key: &ScopeKey,
    shared: &Map<String, Value>,
    secret: &Map<String, Value>,
) -> Result<Encoded, WireError> {
    let plaintext = Zeroizing::new(json!({ "shared": shared, "secret": secret }).to_string());
    let sealed = seal_record(key, &place.with_version(key.version()), &plaintext);
    let payload = json!({ "v": 1, "shared": null, "sealed": sealed }).to_string();
    if payload.len() > MAX_PAYLOAD_BYTES {
        return Err(WireError::TooLarge);
    }
    Ok(Encoded {
        encryption: "e2ee",
        key_version: key.version(),
        payload,
    })
}

/// Names the fields, never their values: a decoded record holds passwords and keys.
impl std::fmt::Debug for Decoded {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Decoded::Open { shared, secret } => f
                .debug_struct("Open")
                .field("shared", &shared.keys().collect::<Vec<_>>())
                .field(
                    "secret",
                    &secret.as_ref().map(|s| s.keys().collect::<Vec<_>>()),
                )
                .finish(),
            Decoded::NeedsKey => f.write_str("NeedsKey"),
        }
    }
}
