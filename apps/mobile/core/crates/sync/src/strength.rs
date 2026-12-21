//! How easy a passphrase is to guess: the desktop's `estimateStrength`
//! (`packages/core/src/vault/strength.ts`) with no context, held to it by
//! `packages/protocol/test-vectors/strength-v1.json`. The phone uses it for the passphrase of an
//! account's first key (E183), which must pass the same test the desktop sets.

use runova_crypto::phrase::is_valid_phrase;

/// The shortest passphrase a new key is made with, counted as the desktop counts it.
pub const PASSPHRASE_MIN_LENGTH: usize = 12;

/// The passwords that top every breach list, lowercased, as the desktop lists them.
pub const COMMON_PASSWORDS: &str = include_str!("common_passwords.txt");

const KEYBOARD_ROWS: [&str; 4] = ["qwertyuiop", "asdfghjkl;", "zxcvbnm,./", "1234567890"];
/// How much a character that follows a repeat, sequence or pattern still counts.
const PATTERN_WEIGHT: f64 = 0.2;

pub fn score_for_bits(bits: f64) -> u8 {
    match bits {
        b if b < 28.0 => 0,
        b if b < 36.0 => 1,
        b if b < 60.0 => 2,
        b if b < 80.0 => 3,
        _ => 4,
    }
}

fn is_common(word: &str) -> bool {
    COMMON_PASSWORDS.split_whitespace().any(|w| w == word)
}

fn pool_size(chars: &[char]) -> u32 {
    let mut size = 0;
    if chars.iter().any(char::is_ascii_lowercase) {
        size += 26;
    }
    if chars.iter().any(char::is_ascii_uppercase) {
        size += 26;
    }
    if chars.iter().any(char::is_ascii_digit) {
        size += 10;
    }
    let symbol =
        |c: &char| matches!(*c as u32, 0x20..=0x2f | 0x3a..=0x40 | 0x5b..=0x60 | 0x7b..=0x7e);
    if chars.iter().any(symbol) {
        size += 33;
    }
    if chars.iter().any(|c| *c as u32 > 0x7e) {
        size += 100;
    }
    size
}

/// Lowers every weight in [start, end) except the first to `weight`.
fn discount(weights: &mut [f64], start: usize, end: usize, weight: f64) {
    let end = end.min(weights.len());
    for w in weights.iter_mut().take(end).skip(start + 1) {
        *w = w.min(weight);
    }
}

/// JavaScript's `/^[\d\W_]+/` and `/[\d\W_]+$/` removed: anything but an ASCII letter at the ends.
fn strip_decorations(value: &str) -> &str {
    value.trim_matches(|c: char| !c.is_ascii_alphabetic())
}

/// The code point index in `original` of a UTF-16 offset in `lower`, as the desktop works it out.
fn index_of_unit(original: &str, unit: usize) -> usize {
    let mut units = 0;
    let mut index = 0;
    for c in original.chars() {
        if units >= unit {
            break;
        }
        units += c.len_utf16();
        index += 1;
    }
    index
}

fn utf16_offset(text: &str, byte: usize) -> usize {
    text[..byte].encode_utf16().count()
}

fn digits(chars: &[char], at: usize, count: usize) -> bool {
    chars.len() >= at + count && chars[at..at + count].iter().all(char::is_ascii_digit)
}

fn separator(chars: &[char], at: usize) -> bool {
    matches!(chars.get(at), Some('-' | '/' | '.'))
}

/// The length of `\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|(?:19|20)\d{2}` matched at `at`, trying the
/// alternatives and the greedy counts in the order JavaScript does.
fn date_at(chars: &[char], at: usize) -> Option<usize> {
    for a in [2, 1] {
        if !digits(chars, at, a) || !separator(chars, at + a) {
            continue;
        }
        let second = at + a + 1;
        for b in [2, 1] {
            if !digits(chars, second, b) || !separator(chars, second + b) {
                continue;
            }
            let third = second + b + 1;
            for c in [4, 3, 2] {
                if digits(chars, third, c) {
                    return Some(third + c - at);
                }
            }
        }
    }
    let century = matches!(chars.get(at..at + 2), Some(['1', '9'] | ['2', '0']));
    (century && digits(chars, at + 2, 2)).then_some(4)
}

/// The estimated bits of a passphrase, after the same penalties the desktop gives.
pub fn estimate_bits(password: &str) -> f64 {
    let chars: Vec<char> = password.chars().collect();
    if chars.is_empty() {
        return 0.0;
    }
    let mut weights = vec![1.0; chars.len()];
    for i in 1..chars.len() {
        let previous = chars[i - 1] as i64;
        let current = chars[i] as i64;
        let repeat = current == previous;
        let step = !repeat && (current - previous).abs() == 1 && chars[i].is_alphanumeric();
        if repeat || step {
            weights[i] = PATTERN_WEIGHT;
        }
    }

    let lower = password.to_lowercase();
    for row in KEYBOARD_ROWS {
        let reversed: String = row.chars().rev().collect();
        for line in [row.to_owned(), reversed] {
            for len in (4..=line.len()).rev() {
                for start in 0..=line.len() - len {
                    let piece = &line[start..start + len];
                    let mut from = 0;
                    while let Some(found) = lower[from..].find(piece) {
                        let byte = from + found;
                        let unit = utf16_offset(&lower, byte);
                        discount(
                            &mut weights,
                            index_of_unit(password, unit),
                            index_of_unit(password, unit + len),
                            PATTERN_WEIGHT,
                        );
                        // Patterns are ASCII, so the next byte starts a character.
                        from = byte + 1;
                    }
                }
            }
        }
    }

    let mut at = 0;
    while at < chars.len() {
        match date_at(&chars, at) {
            Some(len) => {
                discount(&mut weights, at, at + len, 0.0);
                at += len;
            }
            None => at += 1,
        }
    }

    let pool = f64::from(pool_size(&chars));
    let mut bits = weights.iter().sum::<f64>() * pool.log2();
    if is_common(&lower) || is_common(strip_decorations(&lower)) {
        bits = bits.min(10.0);
    }
    bits
}

pub fn estimate_score(password: &str) -> u8 {
    score_for_bits(estimate_bits(password))
}

/// Why a passphrase is not good enough for a new key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PassphraseProblem {
    Short,
    Weak,
}

impl PassphraseProblem {
    /// In the desktop's words.
    pub fn message(self) -> &'static str {
        match self {
            PassphraseProblem::Short => {
                "Use at least 12 characters. A few unrelated words work well."
            }
            PassphraseProblem::Weak => {
                "That passphrase is too easy to guess. Add more words or make it longer."
            }
        }
    }
}

/// The desktop's `passphraseProblem`: why a passphrase is not good enough for a new key, or None.
/// A recovery phrase is always good enough.
pub fn passphrase_problem(passphrase: &str) -> Option<PassphraseProblem> {
    if is_valid_phrase(passphrase) {
        return None;
    }
    if passphrase.encode_utf16().count() < PASSPHRASE_MIN_LENGTH {
        return Some(PassphraseProblem::Short);
    }
    if estimate_score(passphrase) < 3 {
        return Some(PassphraseProblem::Weak);
    }
    None
}
