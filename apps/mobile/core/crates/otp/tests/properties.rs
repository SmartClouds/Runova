//! What must hold for any input, not only the vectors: links read back as written, junk never
//! panics, and the secret never shows in debug output.

use runova_otp::{
    Algorithm, OtpKind, OtpParams, otp_code, read_otp, read_otp_migration, write_otp_link,
};
use std::time::{Duration, Instant};

/// A small fixed generator, so a failure repeats.
struct Seeded(u64);

impl Seeded {
    fn next(&mut self) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        self.0 >> 33
    }
}

fn base(kind: OtpKind, issuer: &str, account: &str) -> OtpParams {
    OtpParams {
        kind,
        issuer: issuer.to_owned(),
        account: account.to_owned(),
        secret: "JBSWY3DPEHPK3PXP".to_owned(),
        algorithm: Algorithm::Sha256,
        digits: 8,
        period: if kind == OtpKind::Totp { 45 } else { 30 },
        counter: if kind == OtpKind::Hotp {
            9_007_199_254_740_993
        } else {
            0
        },
    }
}

#[test]
fn reads_back_every_link_it_writes_whatever_the_names_hold() {
    let names = [
        "",
        "a",
        "Big Bank",
        "a:b",
        "x/y?z&w=v#f",
        "Café ☕",
        "100% sure",
        "it's (fine)*!",
    ];
    for issuer in names {
        for account in names {
            for kind in [OtpKind::Totp, OtpKind::Hotp] {
                let otp = base(kind, issuer, account);
                let link = write_otp_link(&otp);
                assert_eq!(read_otp(&link).ok(), Some(otp), "{link}");
            }
        }
    }
}

#[test]
fn never_panics_on_junk_and_never_takes_long() {
    let pieces = [
        "otpauth://",
        "totp",
        "hotp",
        "/",
        "?",
        "&",
        "=",
        "%",
        "%E2",
        ":",
        "secret",
        "JBSW",
        "#",
        "+",
        " ",
        "\u{202e}",
        "digits",
        "9",
        "counter",
        "é",
    ];
    let mut seeded = Seeded(3);
    let started = Instant::now();
    for _ in 0..3000 {
        let length = seeded.next() % 30;
        let text: String = (0..length)
            .map(|_| pieces[(seeded.next() as usize) % pieces.len()])
            .collect();
        let _ = read_otp(&text);
        let _ = read_otp_migration(&format!("otpauth-migration://offline?data={text}"));
    }
    assert!(started.elapsed() < Duration::from_secs(5));
}

#[test]
fn never_panics_on_random_export_bytes() {
    use base64::Engine as _;
    let mut seeded = Seeded(11);
    for _ in 0..2000 {
        let length = seeded.next() % 64;
        let bytes: Vec<u8> = (0..length).map(|_| seeded.next() as u8).collect();
        let data = base64::engine::general_purpose::STANDARD.encode(bytes);
        let _ = read_otp_migration(&format!("otpauth-migration://offline?data={data}"));
    }
}

#[test]
fn next_hotp_code_is_the_code_of_the_next_counter() {
    let mut otp = base(OtpKind::Hotp, "", "");
    otp.counter = 41;
    let first = otp_code(&otp, 0).expect("a code");
    otp.counter = 42;
    let second = otp_code(&otp, 0).expect("a code");
    assert_eq!(first.next, Some(second.code));
    otp.counter = u64::MAX;
    assert_eq!(otp_code(&otp, 0).expect("a code").next, None);
}

#[test]
fn treats_a_clock_before_1970_as_1970() {
    let otp = base(OtpKind::Totp, "", "");
    assert_eq!(
        otp_code(&otp, -5_000).expect("a code"),
        otp_code(&otp, 0).expect("a code")
    );
}

#[test]
fn debug_output_never_shows_the_key() {
    let otp = base(OtpKind::Totp, "Bank", "erin");
    let shown = format!("{otp:?}");
    assert!(!shown.contains("JBSWY3DPEHPK3PXP"), "{shown}");
    assert!(shown.contains("Bank"));
}

#[test]
fn a_pasted_link_of_many_thousand_names_is_read_quickly() {
    // Under the 4096-character cap a link has few names, but an export may be 128K characters.
    let names: String = (0..16_000).map(|n| format!("&a{n}")).collect();
    let started = Instant::now();
    let pasted = format!("otpauth-migration://offline?data=AA{names}");
    let _ = read_otp_migration(&pasted);
    let link = format!("otpauth://totp/x?secret=JBSWY3DPEHPK3PXP{}", &names[..4000]);
    let _ = read_otp(&link);
    assert!(
        started.elapsed() < Duration::from_millis(500),
        "took {:?}",
        started.elapsed()
    );
}
