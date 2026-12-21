//! The scope keys of the account's end-to-end encrypted sync (E48), as the desktop makes them in
//! `apps/desktop/src/main/account/keyring.ts`. Each scope (the account, or a team) has a data key
//! of 32 random bytes. The server keeps it only wrapped: by a key scrypt derives from the
//! passphrase, and by a key HKDF derives from the recovery key. Records are AES-256-GCM under the
//! data key, with the scope, collection, item and key version as authenticated data, so a record
//! moved to another place does not open.
//!
//! The server is not trusted with any of it: its scrypt settings are checked against the
//! desktop's bounds before scrypt runs, and every part of an envelope is checked for its size.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use hkdf::Hkdf;
use runova_crypto::phrase::{canonical_secret, entropy_to_phrase, phrase_to_entropy};
use serde_json::{Value, json};
use sha2::Sha256;
use std::fmt;
use thiserror::Error;
use zeroize::Zeroizing;

const KEY_BYTES: usize = 32;
const IV_BYTES: usize = 12;
const TAG_BYTES: usize = 16;
const KEY_FORMAT: &str = "runova-sync-key";
const RECORD_FORMAT: &str = "v1";
/// scrypt needs 128 * N * r bytes; the desktop refuses anything over this, and so does the phone.
const KDF_MAX_MEMORY: u64 = 128 * 1024 * 1024;

#[derive(Debug, Error, Clone, Copy, PartialEq, Eq)]
pub enum KeyError {
    #[error("The key settings from the server are out of range.")]
    OutOfRange,
    #[error("The key from the server is damaged.")]
    BadEnvelope,
    #[error("That passphrase is not right.")]
    WrongPassphrase,
    #[error(
        "That is not a recovery key. It has 24 words, or eight groups of seven characters if it is older."
    )]
    NotRecoveryKey,
    #[error("That recovery key is not right.")]
    WrongRecoveryKey,
    #[error("Not a sealed record.")]
    NotSealed,
    #[error("A record that does not open: changed, or not where it belongs.")]
    DoesNotOpen,
    #[error("Use at least 12 characters. A few unrelated words work well.")]
    ShortPassphrase,
    #[error("That passphrase is too easy to guess. Add more words or make it longer.")]
    WeakPassphrase,
}

/// What scrypt costs for a new key: N as a power of two, r and p.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KdfCost {
    pub log_n: u8,
    pub r: u32,
    pub p: u32,
}

impl KdfCost {
    /// The desktop's `DEFAULT_VAULT_KDF_COST`: N 2^16, r 8, p 1 (64 MB).
    pub const DEFAULT: KdfCost = KdfCost {
        log_n: 16,
        r: 8,
        p: 1,
    };
}

/// A new scope key, its envelope for the server, and the recovery phrase to show once.
#[derive(Clone)]
pub struct MadeKey {
    pub key: ScopeKey,
    pub envelope: Value,
    pub recovery_phrase: Zeroizing<String>,
}

impl fmt::Debug for MadeKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MadeKey")
            .field("version", &self.key.version)
            .field("recovery_phrase", &"<hidden>")
            .finish()
    }
}

/// A scope's data key and its version. Wiped when dropped; never printed.
#[derive(Clone, PartialEq, Eq)]
pub struct ScopeKey {
    version: u32,
    bytes: Zeroizing<[u8; KEY_BYTES]>,
}

impl ScopeKey {
    pub fn new(version: u32, bytes: [u8; KEY_BYTES]) -> Self {
        Self {
            version,
            bytes: Zeroizing::new(bytes),
        }
    }

    pub fn version(&self) -> u32 {
        self.version
    }

    pub fn bytes(&self) -> &[u8; KEY_BYTES] {
        &self.bytes
    }
}

impl fmt::Debug for ScopeKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ScopeKey")
            .field("version", &self.version)
            .field("bytes", &"<hidden>")
            .finish()
    }
}

/// Where a record lives. Its sealed part only opens at the same place.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Place<'a> {
    pub scope_id: i64,
    pub collection: &'a str,
    pub item_id: &'a str,
    pub key_version: u32,
}

/// A record's place before the key version is known.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ItemPlace<'a> {
    pub scope_id: i64,
    pub collection: &'a str,
    pub item_id: &'a str,
}

impl<'a> Place<'a> {
    pub fn without_version(&self) -> ItemPlace<'a> {
        ItemPlace {
            scope_id: self.scope_id,
            collection: self.collection,
            item_id: self.item_id,
        }
    }
}

impl<'a> ItemPlace<'a> {
    pub fn with_version(&self, key_version: u32) -> Place<'a> {
        Place {
            scope_id: self.scope_id,
            collection: self.collection,
            item_id: self.item_id,
            key_version,
        }
    }
}

#[derive(Clone)]
struct Wrapped {
    iv: [u8; IV_BYTES],
    tag: [u8; TAG_BYTES],
    ciphertext: Vec<u8>,
}

struct Kdf {
    log_n: u8,
    r: u32,
    p: u32,
    salt: String,
}

/// What the server stores for a scope, checked part by part. It can not open any of it.
#[derive(Clone)]
pub struct KeyEnvelope {
    version: u32,
    passphrase: Wrapped,
    kdf: Value,
    recovery: Wrapped,
    recovery_salt: Vec<u8>,
}

impl KeyEnvelope {
    pub fn version(&self) -> u32 {
        self.version
    }
}

/// A whole number as JavaScript's `Number.isInteger` sees one (`1024.0` is one).
fn whole(value: &Value) -> Option<u64> {
    if let Some(n) = value.as_u64() {
        return Some(n);
    }
    let f = value.as_f64()?;
    (f.fract() == 0.0 && (0.0..=9_007_199_254_740_991.0).contains(&f)).then_some(f as u64)
}

fn read_kdf(value: &Value) -> Option<Kdf> {
    if value["name"].as_str()? != "scrypt" {
        return None;
    }
    let n = whole(&value["N"])?;
    let r = whole(&value["r"])?;
    let p = whole(&value["p"])?;
    let salt = value["salt"].as_str()?;
    let salt_length = salt.encode_utf16().count();
    let fits = n.is_power_of_two()
        && (1 << 10..=1 << 20).contains(&n)
        && (1..=32).contains(&r)
        && (1..=16).contains(&p)
        && 128 * n * r <= KDF_MAX_MEMORY
        && (16..=128).contains(&salt_length);
    fits.then(|| Kdf {
        log_n: n.trailing_zeros() as u8,
        r: r as u32,
        p: p as u32,
        salt: salt.to_owned(),
    })
}

/// The desktop's `isKdfWithinBounds`: scrypt only, N a power of two from 2^10 to 2^20, r 1 to 32,
/// p 1 to 16, at most 128 MB, and a salt of 16 to 128 characters.
pub fn kdf_within_bounds(value: &Value) -> bool {
    read_kdf(value).is_some()
}

fn decode_exact<const N: usize>(value: &Value) -> Option<[u8; N]> {
    STANDARD.decode(value.as_str()?).ok()?.try_into().ok()
}

fn read_wrapped(value: &Value) -> Option<Wrapped> {
    let ciphertext = STANDARD.decode(value["ciphertext"].as_str()?).ok()?;
    if ciphertext.len() != KEY_BYTES {
        return None;
    }
    Some(Wrapped {
        iv: decode_exact(&value["iv"])?,
        tag: decode_exact(&value["authTag"])?,
        ciphertext,
    })
}

/// Reads an envelope from the server. The scrypt settings are only checked when they are used, so
/// a recovery key still opens an envelope whose passphrase part asks for too much.
pub fn read_envelope(value: &Value) -> Result<KeyEnvelope, KeyError> {
    let read = || -> Option<KeyEnvelope> {
        let version = whole(&value["version"]).filter(|v| (1..=u64::from(u32::MAX)).contains(v))?;
        if !value["passphrase"]["kdf"].is_object() {
            return None;
        }
        let recovery_salt = STANDARD.decode(value["recovery"]["salt"].as_str()?).ok()?;
        if recovery_salt.len() > 1024 {
            return None;
        }
        Some(KeyEnvelope {
            version: version as u32,
            passphrase: read_wrapped(&value["passphrase"])?,
            kdf: value["passphrase"]["kdf"].clone(),
            recovery: read_wrapped(&value["recovery"])?,
            recovery_salt,
        })
    };
    read().ok_or(KeyError::BadEnvelope)
}

fn cipher(key: &[u8; KEY_BYTES]) -> Aes256Gcm {
    Aes256Gcm::new(&Key::<Aes256Gcm>::from(*key))
}

fn open(key: &[u8; KEY_BYTES], wrapped: &Wrapped, aad: &str) -> Option<Zeroizing<Vec<u8>>> {
    let mut sealed = Vec::with_capacity(wrapped.ciphertext.len() + TAG_BYTES);
    sealed.extend_from_slice(&wrapped.ciphertext);
    sealed.extend_from_slice(&wrapped.tag);
    cipher(key)
        .decrypt(
            &Nonce::from(wrapped.iv),
            Payload {
                msg: &sealed,
                aad: aad.as_bytes(),
            },
        )
        .ok()
        .map(Zeroizing::new)
}

fn random<const N: usize>() -> [u8; N] {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).expect("the OS random generator");
    bytes
}

/// `{iv, authTag, ciphertext}` as the desktop's `encrypt` writes them, under a fresh IV.
fn wrap(key: &[u8; KEY_BYTES], plaintext: &[u8], aad: &str) -> Value {
    let iv = random::<IV_BYTES>();
    let sealed = cipher(key)
        .encrypt(
            &Nonce::from(iv),
            Payload {
                msg: plaintext,
                aad: aad.as_bytes(),
            },
        )
        .expect("AES-GCM seals 32 bytes");
    let (ciphertext, tag) = sealed.split_at(sealed.len() - TAG_BYTES);
    json!({
        "iv": STANDARD.encode(iv),
        "authTag": STANDARD.encode(tag),
        "ciphertext": STANDARD.encode(ciphertext),
    })
}

fn passphrase_kek(
    secret: &str,
    salt: &str,
    log_n: u8,
    r: u32,
    p: u32,
) -> Result<Zeroizing<[u8; KEY_BYTES]>, KeyError> {
    let params = scrypt::Params::new(log_n, r, p).map_err(|_| KeyError::OutOfRange)?;
    let mut kek = Zeroizing::new([0u8; KEY_BYTES]);
    // The desktop passes the base64 salt to Node's scrypt as a string: its UTF-8 bytes are the salt.
    scrypt::scrypt(secret.as_bytes(), salt.as_bytes(), &params, kek.as_mut())
        .map_err(|_| KeyError::OutOfRange)?;
    Ok(kek)
}

fn recovery_kek(
    recovery: &[u8; KEY_BYTES],
    salt: &[u8],
) -> Result<Zeroizing<[u8; KEY_BYTES]>, KeyError> {
    let mut kek = Zeroizing::new([0u8; KEY_BYTES]);
    Hkdf::<Sha256>::new(Some(salt), recovery)
        .expand(KEY_FORMAT.as_bytes(), kek.as_mut())
        .map_err(|_| KeyError::BadEnvelope)?;
    Ok(kek)
}

/// A new data key for a scope, wrapped by the passphrase and by a new recovery key, as the
/// desktop's `createScopeKey` makes one. The phrase is shown once and kept nowhere.
pub fn make_scope_key(
    scope_id: i64,
    passphrase: &str,
    version: u32,
    cost: KdfCost,
) -> Result<MadeKey, KeyError> {
    match crate::strength::passphrase_problem(passphrase) {
        Some(crate::strength::PassphraseProblem::Short) => return Err(KeyError::ShortPassphrase),
        Some(crate::strength::PassphraseProblem::Weak) => return Err(KeyError::WeakPassphrase),
        None => {}
    }
    let data = Zeroizing::new(random::<KEY_BYTES>());
    let recovery = Zeroizing::new(random::<KEY_BYTES>());
    let salt = STANDARD.encode(random::<32>());
    let secret = canonical_secret(passphrase);
    let kek = passphrase_kek(&secret, &salt, cost.log_n, cost.r, cost.p)?;
    let mut by_passphrase = wrap(
        &kek,
        data.as_slice(),
        &wrap_aad(scope_id, version, "passphrase"),
    );
    by_passphrase["kdf"] = json!({
        "name": "scrypt",
        "N": 1u64 << cost.log_n,
        "r": cost.r,
        "p": cost.p,
        "salt": salt,
    });
    let recovery_salt = random::<32>();
    let mut by_recovery = wrap(
        &*recovery_kek(&recovery, &recovery_salt)?,
        data.as_slice(),
        &wrap_aad(scope_id, version, "recovery"),
    );
    by_recovery["salt"] = Value::from(STANDARD.encode(recovery_salt));
    let envelope = json!({
        "version": version,
        "passphrase": by_passphrase,
        "recovery": by_recovery,
    });
    if read_kdf(&envelope["passphrase"]["kdf"]).is_none() {
        return Err(KeyError::OutOfRange);
    }
    Ok(MadeKey {
        key: ScopeKey::new(version, *data),
        envelope,
        recovery_phrase: entropy_to_phrase(&recovery),
    })
}

fn wrap_aad(scope_id: i64, version: u32, how: &str) -> String {
    format!("{KEY_FORMAT}|{scope_id}|{version}|{how}")
}

fn as_key(version: u32, bytes: &[u8]) -> Option<ScopeKey> {
    let bytes: [u8; KEY_BYTES] = bytes.try_into().ok()?;
    Some(ScopeKey::new(version, bytes))
}

/// The scope's data key from the passphrase. A recovery phrase typed as the passphrase is read
/// in its one form, as the desktop does.
pub fn unwrap_with_passphrase(
    envelope: &KeyEnvelope,
    passphrase: &str,
    scope_id: i64,
) -> Result<ScopeKey, KeyError> {
    let kdf = read_kdf(&envelope.kdf).ok_or(KeyError::OutOfRange)?;
    let secret = canonical_secret(passphrase);
    let kek = passphrase_kek(&secret, &kdf.salt, kdf.log_n, kdf.r, kdf.p)?;
    let aad = wrap_aad(scope_id, envelope.version, "passphrase");
    let opened = open(&kek, &envelope.passphrase, &aad).ok_or(KeyError::WrongPassphrase)?;
    as_key(envelope.version, &opened).ok_or(KeyError::BadEnvelope)
}

// Recovery keys from before E107: Crockford base32 in eight groups of seven, with no I, L, O or U.
const LEGACY_ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const LEGACY_LENGTH: usize = 8 * 7;

fn legacy_recovery_key(text: &str) -> Option<Zeroizing<[u8; KEY_BYTES]>> {
    let clean: Zeroizing<String> = Zeroizing::new(
        text.to_uppercase()
            .chars()
            .filter(|c| !c.is_whitespace() && *c != '-')
            .map(|c| match c {
                'O' => '0',
                'I' | 'L' => '1',
                other => other,
            })
            .collect(),
    );
    if clean.len() != LEGACY_LENGTH {
        return None;
    }
    let mut bytes = Zeroizing::new(Vec::with_capacity(35));
    let mut bits = 0u32;
    let mut value = 0u32;
    for c in clean.bytes() {
        let index = LEGACY_ALPHABET.iter().position(|&a| a == c)? as u32;
        value = (value << 5) | index;
        bits += 5;
        if bits >= 8 {
            bytes.push(((value >> (bits - 8)) & 255) as u8);
            bits -= 8;
        }
        value &= (1 << bits) - 1;
    }
    let mut key = Zeroizing::new([0u8; KEY_BYTES]);
    key.copy_from_slice(&bytes[..KEY_BYTES]);
    Some(key)
}

/// The scope's data key from the recovery key: its 24 words, or a key from before phrases.
pub fn unwrap_with_recovery(
    envelope: &KeyEnvelope,
    recovery: &str,
    scope_id: i64,
) -> Result<ScopeKey, KeyError> {
    let recovery = phrase_to_entropy(recovery)
        .or_else(|| legacy_recovery_key(recovery))
        .ok_or(KeyError::NotRecoveryKey)?;
    let kek = recovery_kek(&recovery, &envelope.recovery_salt)?;
    let aad = wrap_aad(scope_id, envelope.version, "recovery");
    let opened = open(&kek, &envelope.recovery, &aad).ok_or(KeyError::WrongRecoveryKey)?;
    as_key(envelope.version, &opened).ok_or(KeyError::BadEnvelope)
}

fn record_aad(place: &Place<'_>) -> String {
    format!(
        "runova-sync|{}|{}|{}|{}",
        place.scope_id, place.collection, place.item_id, place.key_version
    )
}

/// Opens a record's sealed part, `v1.iv.tag.ciphertext`, at the place it was asked for.
pub fn open_record(
    key: &ScopeKey,
    place: &Place<'_>,
    sealed: &str,
) -> Result<Zeroizing<String>, KeyError> {
    let parts: Vec<&str> = sealed.split('.').collect();
    let [format, iv, tag, ciphertext] = parts[..] else {
        return Err(KeyError::NotSealed);
    };
    if format != RECORD_FORMAT || iv.is_empty() || tag.is_empty() || ciphertext.is_empty() {
        return Err(KeyError::NotSealed);
    }
    let wrapped = Wrapped {
        iv: decode_exact(&Value::from(iv)).ok_or(KeyError::NotSealed)?,
        tag: decode_exact(&Value::from(tag)).ok_or(KeyError::NotSealed)?,
        ciphertext: STANDARD
            .decode(ciphertext)
            .map_err(|_| KeyError::NotSealed)?,
    };
    let opened = open(&key.bytes, &wrapped, &record_aad(place)).ok_or(KeyError::DoesNotOpen)?;
    let text = std::str::from_utf8(&opened).map_err(|_| KeyError::DoesNotOpen)?;
    Ok(Zeroizing::new(text.to_owned()))
}

/// Seals `plaintext` (JSON text) for its place under a fresh random IV.
pub fn seal_record(key: &ScopeKey, place: &Place<'_>, plaintext: &str) -> String {
    seal_record_with_iv(key, place, plaintext, random::<IV_BYTES>())
}

/// `seal_record` with a chosen IV, so tests can compare with the desktop byte for byte. An IV must
/// never be used twice with one key: everything else uses `seal_record`.
#[doc(hidden)]
pub fn seal_record_with_iv(
    key: &ScopeKey,
    place: &Place<'_>,
    plaintext: &str,
    iv: [u8; IV_BYTES],
) -> String {
    let aad = record_aad(place);
    let sealed = cipher(&key.bytes)
        .encrypt(
            &Nonce::from(iv),
            Payload {
                msg: plaintext.as_bytes(),
                aad: aad.as_bytes(),
            },
        )
        .expect("AES-GCM seals any length the server takes");
    let (ciphertext, tag) = sealed.split_at(sealed.len() - TAG_BYTES);
    [
        RECORD_FORMAT.to_owned(),
        STANDARD.encode(iv),
        STANDARD.encode(tag),
        STANDARD.encode(ciphertext),
    ]
    .join(".")
}
