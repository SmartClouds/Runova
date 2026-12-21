//! One-time codes (E181): RFC 4226 (HOTP) and RFC 6238 (TOTP), `otpauth://` links, and Google
//! Authenticator's export. A vault login keeps a code as an `otpauth://` link in `totpSecret`; a
//! bare base32 key means the usual SHA-1, 6 digits and 30 seconds.
//!
//! `packages/protocol/test-vectors/otp-v1.json` pins every rule here, and the desktop's
//! `packages/core/src/vault/otp.ts` replays the same file. Reading is strict and bounded, because a
//! link comes from a QR code anyone can print: anything outside the limits is refused with a
//! reason, never cut down to fit, and nothing here panics on what it is given.

use base64::Engine as _;
use base64::alphabet;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use hmac::{Hmac, KeyInit, Mac};
use std::fmt;
use zeroize::{Zeroize, Zeroizing};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OtpKind {
    Totp,
    Hotp,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Algorithm {
    Sha1,
    Sha256,
    Sha512,
}

impl Algorithm {
    pub fn name(self) -> &'static str {
        match self {
            Algorithm::Sha1 => "SHA1",
            Algorithm::Sha256 => "SHA256",
            Algorithm::Sha512 => "SHA512",
        }
    }
}

/// A code's settings. `secret` is base32, upper case, with no padding, and is wiped when dropped.
#[derive(Clone, PartialEq, Eq)]
pub struct OtpParams {
    pub kind: OtpKind,
    pub issuer: String,
    pub account: String,
    pub secret: String,
    pub algorithm: Algorithm,
    pub digits: u8,
    /// Seconds a TOTP code lasts. 30 for HOTP, where it means nothing.
    pub period: u32,
    /// HOTP's counter. 0 for TOTP.
    pub counter: u64,
}

impl Drop for OtpParams {
    fn drop(&mut self) {
        self.secret.zeroize();
    }
}

/// Never shows the key, so a log line or a panic message can't carry it.
impl fmt::Debug for OtpParams {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OtpParams")
            .field("kind", &self.kind)
            .field("issuer", &self.issuer)
            .field("account", &self.account)
            .field("secret", &"<hidden>")
            .field("algorithm", &self.algorithm)
            .field("digits", &self.digits)
            .field("period", &self.period)
            .field("counter", &self.counter)
            .finish()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OtpError {
    NotOtpauth,
    TooLong,
    BadType,
    BadLink,
    BadSecret,
    SecretTooShort,
    SecretTooLong,
    BadAlgorithm,
    BadDigits,
    BadPeriod,
    BadCounter,
    LabelTooLong,
    BadMigration,
}

impl OtpError {
    /// The name the vector file and the desktop use.
    pub fn code(self) -> &'static str {
        match self {
            OtpError::NotOtpauth => "not-otpauth",
            OtpError::TooLong => "too-long",
            OtpError::BadType => "bad-type",
            OtpError::BadLink => "bad-link",
            OtpError::BadSecret => "bad-secret",
            OtpError::SecretTooShort => "secret-too-short",
            OtpError::SecretTooLong => "secret-too-long",
            OtpError::BadAlgorithm => "bad-algorithm",
            OtpError::BadDigits => "bad-digits",
            OtpError::BadPeriod => "bad-period",
            OtpError::BadCounter => "bad-counter",
            OtpError::LabelTooLong => "label-too-long",
            OtpError::BadMigration => "bad-migration",
        }
    }

    /// Words for the person, the same as the desktop's.
    pub fn text(self) -> &'static str {
        match self {
            OtpError::NotOtpauth => "That isn't an authenticator code or key.",
            OtpError::TooLong => "That's too long to be an authenticator code.",
            OtpError::BadType => "Runova reads time-based and counter-based codes only.",
            OtpError::BadLink => "The link is damaged.",
            OtpError::BadSecret => "The key is missing or has characters a key can't have.",
            OtpError::SecretTooShort => "The key is too short to be safe.",
            OtpError::SecretTooLong => "The key is too long.",
            OtpError::BadAlgorithm => "Runova reads SHA-1, SHA-256 and SHA-512 codes only.",
            OtpError::BadDigits => "A code has 6 to 8 digits.",
            OtpError::BadPeriod => "A code lasts from 1 to 300 seconds.",
            OtpError::BadCounter => "The counter isn't a number Runova can use.",
            OtpError::LabelTooLong => "The name is longer than 200 characters.",
            OtpError::BadMigration => "That export code is damaged or from another app.",
        }
    }
}

pub struct Limits {
    pub link_chars: usize,
    pub migration_chars: usize,
    pub migration_bytes: usize,
    pub migration_entries: usize,
    pub label_chars: usize,
    pub key_bytes_min: usize,
    pub key_bytes_max: usize,
    pub period_max: u32,
}

pub const LIMITS: Limits = Limits {
    link_chars: 4096,
    migration_chars: 131_072,
    migration_bytes: 65_536,
    migration_entries: 500,
    label_chars: 200,
    key_bytes_min: 10,
    key_bytes_max: 128,
    period_max: 300,
};

const BASE32: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const LINK_PREFIX: &str = "otpauth://";
const MIGRATION_PREFIX: &str = "otpauth-migration://";

// --- base32 -----------------------------------------------------------------------------------

fn encode_base32(bytes: &[u8]) -> String {
    let mut text = String::with_capacity(bytes.len().div_ceil(5) * 8);
    let mut bits = 0u32;
    let mut value = 0u32;
    for &byte in bytes {
        value = (value << 8) | u32::from(byte);
        bits += 8;
        while bits >= 5 {
            text.push(BASE32[((value >> (bits - 5)) & 31) as usize] as char);
            bits -= 5;
        }
        value &= (1 << bits) - 1;
    }
    if bits > 0 {
        text.push(BASE32[((value << (5 - bits)) & 31) as usize] as char);
    }
    text
}

/// Spaces and dashes are taken out, case is ignored, and padding may only end the key.
fn decode_key(raw: &str) -> Result<Zeroizing<Vec<u8>>, OtpError> {
    let mut clean: Zeroizing<String> = Zeroizing::new(
        raw.chars()
            .filter(|c| !matches!(c, ' ' | '\t' | '-'))
            .map(|c| c.to_ascii_uppercase())
            .collect(),
    );
    let kept = clean.trim_end_matches('=').len();
    clean.truncate(kept);
    if clean.is_empty() || !clean.bytes().all(|b| BASE32.contains(&b)) {
        return Err(OtpError::BadSecret);
    }
    let mut bytes = Zeroizing::new(Vec::with_capacity(clean.len() * 5 / 8));
    let mut bits = 0u32;
    let mut value = 0u32;
    for b in clean.bytes() {
        let index = BASE32.iter().position(|&x| x == b).unwrap_or(0) as u32;
        value = (value << 5) | index;
        bits += 5;
        if bits >= 8 {
            bytes.push(((value >> (bits - 8)) & 255) as u8);
            bits -= 8;
        }
        value &= (1 << bits) - 1;
    }
    if bytes.len() < LIMITS.key_bytes_min {
        return Err(OtpError::SecretTooShort);
    }
    if bytes.len() > LIMITS.key_bytes_max {
        return Err(OtpError::SecretTooLong);
    }
    Ok(bytes)
}

/// The key's bytes, for computing codes.
pub fn key_bytes(secret: &str) -> Result<Zeroizing<Vec<u8>>, OtpError> {
    decode_key(secret)
}

// --- names ------------------------------------------------------------------------------------

/// Characters that draw nothing, or change the direction of what follows, are taken out of names:
/// control characters, soft hyphens, joiners and zero-width marks, direction marks and overrides,
/// line and paragraph separators, invisible operators, blank fillers and tag characters. A QR code
/// could otherwise show one site's name while holding another's, or hide characters. The
/// TypeScript side (`packages/core/src/vault/otp.ts`) takes out exactly the same list.
fn hidden(c: char) -> bool {
    matches!(c,
        '\u{0}'..='\u{1f}'
        | '\u{7f}'..='\u{9f}'
        | '\u{ad}'
        | '\u{34f}'
        | '\u{61c}'
        | '\u{115f}'
        | '\u{1160}'
        | '\u{17b4}'
        | '\u{17b5}'
        | '\u{180b}'..='\u{180f}'
        | '\u{200b}'..='\u{200f}'
        | '\u{2028}'..='\u{202e}'
        | '\u{2060}'..='\u{206f}'
        | '\u{3164}'
        | '\u{feff}'
        | '\u{ffa0}'
        | '\u{fff9}'..='\u{fffb}'
        | '\u{e0000}'..='\u{e007f}')
}

fn clean_name(name: &str) -> Result<String, OtpError> {
    let kept: String = name.chars().filter(|&c| !hidden(c)).collect();
    let clean = kept.trim();
    if clean.chars().count() > LIMITS.label_chars {
        return Err(OtpError::LabelTooLong);
    }
    Ok(clean.to_owned())
}

/// Who issued the code and for which account, from a label (`Issuer:account`) and an issuer.
fn names(label: &str, issuer: &str) -> Result<(String, String), OtpError> {
    let prefixed = format!("{issuer}:");
    let (from_label, account) = if !issuer.is_empty() && label.starts_with(&prefixed) {
        ("", &label[prefixed.len()..])
    } else {
        match label.split_once(':') {
            Some((before, after)) => (before, after),
            None => ("", label),
        }
    };
    let issuer = if issuer.is_empty() {
        from_label
    } else {
        issuer
    };
    Ok((clean_name(issuer)?, clean_name(account)?))
}

// --- links ------------------------------------------------------------------------------------

/// What JavaScript's `trim` takes off, so both sides read the same text.
fn js_trim(text: &str) -> &str {
    text.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

fn starts_with_fold(text: &str, prefix: &str) -> bool {
    text.len() >= prefix.len()
        && text.as_bytes()[..prefix.len()].eq_ignore_ascii_case(prefix.as_bytes())
}

fn hex_value(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// As JavaScript's `decodeURIComponent`: a broken escape or broken UTF-8 is refused.
fn percent_decode(text: &str, plus_is_space: bool) -> Result<String, OtpError> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' => {
                let high = bytes.get(i + 1).copied().and_then(hex_value);
                let low = bytes.get(i + 2).copied().and_then(hex_value);
                match (high, low) {
                    (Some(h), Some(l)) => out.push(h * 16 + l),
                    _ => return Err(OtpError::BadLink),
                }
                i += 3;
            }
            b'+' if plus_is_space => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8(out).map_err(|_| OtpError::BadLink)
}

fn percent_encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for b in text.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

struct Link<'a> {
    head: &'a str,
    params: Vec<(String, String)>,
}

impl Link<'_> {
    fn get(&self, name: &str) -> Option<&str> {
        self.params
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    }
}

impl Drop for Link<'_> {
    fn drop(&mut self) {
        for (_, value) in &mut self.params {
            value.zeroize();
        }
    }
}

/// The part before `?` and the decoded parameters after it; the first of a repeated name wins.
fn split_link(rest: &str) -> Result<Link<'_>, OtpError> {
    let body = rest.split_once('#').map_or(rest, |(before, _)| before);
    let (head, query) = match body.split_once('?') {
        Some((head, query)) => (head, Some(query)),
        None => (body, None),
    };
    let mut link = Link {
        head,
        params: Vec::new(),
    };
    // A set beside the list, so a pasted link of many thousand names is not quadratic.
    let mut seen = std::collections::HashSet::new();
    for piece in query.into_iter().flat_map(|q| q.split('&')) {
        if piece.is_empty() {
            continue;
        }
        let (name, value) = piece.split_once('=').unwrap_or((piece, ""));
        let name = percent_decode(name, true)?.to_lowercase();
        let value = percent_decode(value, true)?;
        if seen.insert(name.clone()) {
            link.params.push((name, value));
        }
    }
    Ok(link)
}

fn read_algorithm(value: Option<&str>) -> Result<Algorithm, OtpError> {
    match value.map(str::to_uppercase).as_deref() {
        None => Ok(Algorithm::Sha1),
        Some("SHA1") => Ok(Algorithm::Sha1),
        Some("SHA256") => Ok(Algorithm::Sha256),
        Some("SHA512") => Ok(Algorithm::Sha512),
        Some(_) => Err(OtpError::BadAlgorithm),
    }
}

fn read_whole(
    value: &str,
    max_digits: usize,
    min: u32,
    max: u32,
    error: OtpError,
) -> Result<u32, OtpError> {
    if value.is_empty() || value.len() > max_digits || !value.bytes().all(|b| b.is_ascii_digit()) {
        return Err(error);
    }
    let number: u32 = value.parse().map_err(|_| error)?;
    if number < min || number > max {
        return Err(error);
    }
    Ok(number)
}

fn read_counter(value: Option<&str>) -> Result<u64, OtpError> {
    let Some(value) = value else { return Ok(0) };
    if value.is_empty() || value.len() > 20 || !value.bytes().all(|b| b.is_ascii_digit()) {
        return Err(OtpError::BadCounter);
    }
    value.parse().map_err(|_| OtpError::BadCounter)
}

fn read_link(text: &str) -> Result<OtpParams, OtpError> {
    if text.chars().count() > LIMITS.link_chars {
        return Err(OtpError::TooLong);
    }
    let link = split_link(&text[LINK_PREFIX.len()..])?;
    let (kind_text, path) = link.head.split_once('/').unwrap_or((link.head, ""));
    let kind = match kind_text.to_lowercase().as_str() {
        "totp" => OtpKind::Totp,
        "hotp" => OtpKind::Hotp,
        _ => return Err(OtpError::BadType),
    };
    let label = percent_decode(path, false)?;
    let key = decode_key(link.get("secret").ok_or(OtpError::BadSecret)?)?;
    let algorithm = read_algorithm(link.get("algorithm"))?;
    let digits = match link.get("digits") {
        None => 6,
        Some(value) => read_whole(value, 2, 6, 8, OtpError::BadDigits)? as u8,
    };
    let period = match (kind, link.get("period")) {
        (OtpKind::Totp, Some(value)) => {
            read_whole(value, 3, 1, LIMITS.period_max, OtpError::BadPeriod)?
        }
        _ => 30,
    };
    let counter = match kind {
        OtpKind::Hotp => read_counter(link.get("counter"))?,
        OtpKind::Totp => 0,
    };
    let (issuer, account) = names(&label, link.get("issuer").unwrap_or(""))?;
    Ok(OtpParams {
        kind,
        issuer,
        account,
        secret: encode_base32(&key),
        algorithm,
        digits,
        period,
        counter,
    })
}

/// An `otpauth://` link, or a bare base32 key (spaces and dashes allowed) with the usual settings.
/// Anything else, a web link included, is `NotOtpauth` and is never opened.
pub fn read_otp(text: &str) -> Result<OtpParams, OtpError> {
    let trimmed = js_trim(text);
    if starts_with_fold(trimmed, LINK_PREFIX) {
        return read_link(trimmed);
    }
    let compact: Zeroizing<String> = Zeroizing::new(
        trimmed
            .chars()
            .filter(|c| !matches!(c, ' ' | '\t' | '-'))
            .collect(),
    );
    let body = compact.trim_end_matches('=');
    let looks_like_key = !body.is_empty()
        && body
            .bytes()
            .all(|b| b.is_ascii_alphabetic() || (b'2'..=b'7').contains(&b));
    if !looks_like_key {
        return Err(OtpError::NotOtpauth);
    }
    if compact.len() > LIMITS.link_chars {
        return Err(OtpError::TooLong);
    }
    let key = decode_key(&compact)?;
    Ok(OtpParams {
        kind: OtpKind::Totp,
        issuer: String::new(),
        account: String::new(),
        secret: encode_base32(&key),
        algorithm: Algorithm::Sha1,
        digits: 6,
        period: 30,
        counter: 0,
    })
}

/// What to keep when a synced copy of an entry arrives. An HOTP counter only ever goes up, or codes
/// already used would work again, so when both copies hold the same key and settings the higher
/// counter is kept. Anything else is taken as it arrived. `packages/core` does the same.
pub fn keep_higher_otp_counter(local: &str, incoming: &str) -> String {
    let (Ok(here), Ok(there)) = (read_otp(local), read_otp(incoming)) else {
        return incoming.to_owned();
    };
    let same = here.kind == OtpKind::Hotp
        && there.kind == OtpKind::Hotp
        && here.secret == there.secret
        && here.algorithm == there.algorithm
        && here.digits == there.digits;
    if !same || here.counter <= there.counter {
        return incoming.to_owned();
    }
    let mut kept = there;
    kept.counter = here.counter;
    write_otp_link(&kept)
}

/// The canonical link: every setting written out, so any authenticator reads it the same.
pub fn write_otp_link(otp: &OtpParams) -> String {
    // With no issuer, an account holding a colon gets an empty issuer before it, or it would be
    // read back as `issuer:account`.
    let label = if !otp.issuer.is_empty() || otp.account.contains(':') {
        format!(
            "{}:{}",
            percent_encode(&otp.issuer),
            percent_encode(&otp.account)
        )
    } else {
        percent_encode(&otp.account)
    };
    let kind = match otp.kind {
        OtpKind::Totp => "totp",
        OtpKind::Hotp => "hotp",
    };
    let mut link = format!("{LINK_PREFIX}{kind}/{label}?secret={}", otp.secret);
    if !otp.issuer.is_empty() {
        link.push_str(&format!("&issuer={}", percent_encode(&otp.issuer)));
    }
    link.push_str(&format!(
        "&algorithm={}&digits={}",
        otp.algorithm.name(),
        otp.digits
    ));
    match otp.kind {
        OtpKind::Totp => link.push_str(&format!("&period={}", otp.period)),
        OtpKind::Hotp => link.push_str(&format!("&counter={}", otp.counter)),
    }
    link
}

// --- Google Authenticator's export ------------------------------------------------------------

pub struct Migration {
    pub entries: Vec<OtpParams>,
    /// Codes Runova can't use: MD5, a key out of bounds, an unknown type.
    pub skipped: usize,
}

pub fn is_otp_migration(text: &str) -> bool {
    starts_with_fold(js_trim(text), MIGRATION_PREFIX)
}

enum Value<'a> {
    Int(u64),
    Bytes(&'a [u8]),
    Skipped,
}

struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> Reader<'a> {
    fn done(&self) -> bool {
        self.at >= self.bytes.len()
    }

    fn varint(&mut self) -> Result<u64, OtpError> {
        let mut value: u128 = 0;
        for i in 0..10 {
            let byte = *self.bytes.get(self.at).ok_or(OtpError::BadMigration)?;
            self.at += 1;
            value |= u128::from(byte & 0x7f) << (7 * i);
            if byte & 0x80 == 0 {
                return u64::try_from(value).map_err(|_| OtpError::BadMigration);
            }
        }
        Err(OtpError::BadMigration)
    }

    fn take(&mut self, length: u64) -> Result<&'a [u8], OtpError> {
        let left = (self.bytes.len() - self.at) as u64;
        if length > left {
            return Err(OtpError::BadMigration);
        }
        let start = self.at;
        self.at += length as usize;
        Ok(&self.bytes[start..self.at])
    }

    fn field(&mut self) -> Result<(u64, Value<'a>), OtpError> {
        let tag = self.varint()?;
        let number = tag >> 3;
        if number == 0 {
            return Err(OtpError::BadMigration);
        }
        let value = match tag & 7 {
            0 => Value::Int(self.varint()?),
            1 => {
                self.take(8)?;
                Value::Skipped
            }
            2 => {
                let length = self.varint()?;
                Value::Bytes(self.take(length)?)
            }
            5 => {
                self.take(4)?;
                Value::Skipped
            }
            _ => return Err(OtpError::BadMigration),
        };
        Ok((number, value))
    }
}

/// One code of the export, or None for one Runova can't use (it is counted as skipped).
fn migration_entry(bytes: &[u8]) -> Option<OtpParams> {
    let mut reader = Reader { bytes, at: 0 };
    let mut secret: Option<&[u8]> = None;
    let mut name = "";
    let mut issuer = "";
    let (mut algorithm, mut digits, mut kind, mut counter) = (0u64, 0u64, 0u64, 0u64);
    while !reader.done() {
        let (number, value) = reader.field().ok()?;
        match (number, value) {
            (1, Value::Bytes(b)) => secret = Some(b),
            (2, Value::Bytes(b)) => name = text_of(b)?,
            (3, Value::Bytes(b)) => issuer = text_of(b)?,
            (4, Value::Int(v)) => algorithm = v,
            (5, Value::Int(v)) => digits = v,
            (6, Value::Int(v)) => kind = v,
            (7, Value::Int(v)) => counter = v,
            (1..=7, _) => return None,
            _ => {}
        }
    }
    let secret = secret?;
    if secret.len() < LIMITS.key_bytes_min || secret.len() > LIMITS.key_bytes_max {
        return None;
    }
    let algorithm = match algorithm {
        0 | 1 => Algorithm::Sha1,
        2 => Algorithm::Sha256,
        3 => Algorithm::Sha512,
        _ => return None,
    };
    let digits = match digits {
        0 | 1 => 6,
        2 => 8,
        _ => return None,
    };
    let kind = match kind {
        0 | 2 => OtpKind::Totp,
        1 => OtpKind::Hotp,
        _ => return None,
    };
    let (issuer, account) = names(name, issuer).ok()?;
    Some(OtpParams {
        kind,
        issuer,
        account,
        secret: encode_base32(secret),
        algorithm,
        digits,
        period: 30,
        counter: if kind == OtpKind::Hotp { counter } else { 0 },
    })
}

/// As the browser's `atob`, which allows bits after the last whole byte.
const FORGIVING: GeneralPurpose = GeneralPurpose::new(
    &alphabet::STANDARD,
    GeneralPurposeConfig::new()
        .with_decode_allow_trailing_bits(true)
        .with_decode_padding_mode(DecodePaddingMode::Indifferent),
);

/// UTF-8 text as the browser's `TextDecoder` reads it: a leading byte order mark is dropped.
fn text_of(bytes: &[u8]) -> Option<&str> {
    let text = std::str::from_utf8(bytes).ok()?;
    Some(text.strip_prefix('\u{feff}').unwrap_or(text))
}

fn decode_base64(text: &str) -> Result<Zeroizing<Vec<u8>>, OtpError> {
    // Every exported key is in this text, so it is wiped like the bytes it decodes to.
    let clean: Zeroizing<String> = text
        .chars()
        .map(|c| match c {
            ' ' | '-' => '+',
            '_' => '/',
            other => other,
        })
        .collect::<String>()
        .into();
    let clean = clean.trim_end_matches('=');
    if !clean
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
        || clean.len() % 4 == 1
    {
        return Err(OtpError::BadMigration);
    }
    if clean.len() * 3 / 4 > LIMITS.migration_bytes {
        return Err(OtpError::TooLong);
    }
    FORGIVING
        .decode(clean)
        .map(Zeroizing::new)
        .map_err(|_| OtpError::BadMigration)
}

/// Google Authenticator's "Transfer accounts" code. Codes Runova can't use are counted as skipped.
pub fn read_otp_migration(text: &str) -> Result<Migration, OtpError> {
    let trimmed = js_trim(text);
    if !starts_with_fold(trimmed, MIGRATION_PREFIX) {
        return Err(OtpError::BadMigration);
    }
    if trimmed.chars().count() > LIMITS.migration_chars {
        return Err(OtpError::TooLong);
    }
    let link =
        split_link(&trimmed[MIGRATION_PREFIX.len()..]).map_err(|_| OtpError::BadMigration)?;
    if !link.head.eq_ignore_ascii_case("offline") {
        return Err(OtpError::BadMigration);
    }
    let data = link.get("data").filter(|d| !d.is_empty());
    let bytes = decode_base64(data.ok_or(OtpError::BadMigration)?)?;
    let mut reader = Reader {
        bytes: &bytes,
        at: 0,
    };
    let mut entries = Vec::new();
    let mut found = 0;
    let mut skipped = 0;
    while !reader.done() {
        let (number, value) = reader.field()?;
        let (1, Value::Bytes(entry)) = (number, value) else {
            continue;
        };
        found += 1;
        if found > LIMITS.migration_entries {
            return Err(OtpError::BadMigration);
        }
        match migration_entry(entry) {
            Some(otp) => entries.push(otp),
            None => skipped += 1,
        }
    }
    Ok(Migration { entries, skipped })
}

// --- codes ------------------------------------------------------------------------------------

fn mac(key: &[u8], message: &[u8], algorithm: Algorithm) -> Zeroizing<Vec<u8>> {
    // HMAC takes a key of any length, so these never fail.
    Zeroizing::new(match algorithm {
        Algorithm::Sha1 => {
            let mut m = <Hmac<sha1::Sha1> as KeyInit>::new_from_slice(key).expect("any key length");
            m.update(message);
            m.finalize().into_bytes().to_vec()
        }
        Algorithm::Sha256 => {
            let mut m =
                <Hmac<sha2::Sha256> as KeyInit>::new_from_slice(key).expect("any key length");
            m.update(message);
            m.finalize().into_bytes().to_vec()
        }
        Algorithm::Sha512 => {
            let mut m =
                <Hmac<sha2::Sha512> as KeyInit>::new_from_slice(key).expect("any key length");
            m.update(message);
            m.finalize().into_bytes().to_vec()
        }
    })
}

/// RFC 4226: HMAC of the 64-bit counter, cut down to `digits` digits.
pub fn hotp_code(key: &[u8], counter: u64, algorithm: Algorithm, digits: u8) -> String {
    let mac = mac(key, &counter.to_be_bytes(), algorithm);
    let offset = (mac[mac.len() - 1] & 15) as usize;
    let value = u32::from_be_bytes([
        mac[offset],
        mac[offset + 1],
        mac[offset + 2],
        mac[offset + 3],
    ]) & 0x7fff_ffff;
    let digits = u32::from(digits.clamp(1, 9));
    format!(
        "{:0width$}",
        value % 10u32.pow(digits),
        width = digits as usize
    )
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Shown {
    pub code: String,
    /// The code after this one, or None after HOTP's last counter.
    pub next: Option<String>,
    pub period: u32,
    /// When a TOTP code stops being good, in ms since 1970. None for HOTP.
    pub valid_until_ms: Option<u64>,
}

/// The code to show now, the next one, and when this one stops being good.
pub fn otp_code(otp: &OtpParams, now_ms: i64) -> Result<Shown, OtpError> {
    let key = decode_key(&otp.secret)?;
    match otp.kind {
        OtpKind::Hotp => Ok(Shown {
            code: hotp_code(&key, otp.counter, otp.algorithm, otp.digits),
            next: otp
                .counter
                .checked_add(1)
                .map(|next| hotp_code(&key, next, otp.algorithm, otp.digits)),
            period: otp.period,
            valid_until_ms: None,
        }),
        OtpKind::Totp => {
            let period = u64::from(otp.period.max(1));
            let step = (now_ms.max(0) as u64 / 1000) / period;
            Ok(Shown {
                code: hotp_code(&key, step, otp.algorithm, otp.digits),
                next: Some(hotp_code(&key, step + 1, otp.algorithm, otp.digits)),
                period: otp.period,
                valid_until_ms: Some((step + 1) * period * 1000),
            })
        }
    }
}

/// `123 456`, `123 4567`, `1234 5678`: easier to read out and type.
pub fn group_code(code: &str) -> String {
    if !code.is_ascii() {
        return code.to_owned();
    }
    match code.len() {
        6 | 7 => format!("{} {}", &code[..3], &code[3..]),
        8 => format!("{} {}", &code[..4], &code[4..]),
        _ => code.to_owned(),
    }
}
