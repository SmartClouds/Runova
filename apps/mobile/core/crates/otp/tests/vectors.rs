//! One-time codes (E181) against `otp-v1.json`, the file the desktop's `vault/otp.ts` replays too,
//! so a link or code reads the same on a phone and on a computer.

use runova_otp::{
    Algorithm, LIMITS, OtpKind, OtpParams, group_code, is_otp_migration, keep_higher_otp_counter,
    otp_code, read_otp, read_otp_migration, write_otp_link,
};
use serde_json::Value;

fn vectors() -> Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../../../packages/protocol/test-vectors/otp-v1.json"
    );
    serde_json::from_str(&std::fs::read_to_string(path).expect("the vector file")).expect("json")
}

fn list<'a>(file: &'a Value, name: &str) -> &'a Vec<Value> {
    file[name].as_array().expect(name)
}

fn text<'a>(case: &'a Value, name: &str) -> &'a str {
    case[name].as_str().expect(name)
}

fn number(case: &Value, name: &str) -> u64 {
    case[name].as_u64().expect(name)
}

fn algorithm(name: &str) -> Algorithm {
    match name {
        "SHA1" => Algorithm::Sha1,
        "SHA256" => Algorithm::Sha256,
        "SHA512" => Algorithm::Sha512,
        other => panic!("algorithm {other}"),
    }
}

fn params(value: &Value) -> OtpParams {
    OtpParams {
        kind: match text(value, "type") {
            "totp" => OtpKind::Totp,
            "hotp" => OtpKind::Hotp,
            other => panic!("type {other}"),
        },
        issuer: text(value, "issuer").to_owned(),
        account: text(value, "account").to_owned(),
        secret: text(value, "secret").to_owned(),
        algorithm: algorithm(text(value, "algorithm")),
        digits: number(value, "digits") as u8,
        period: number(value, "period") as u32,
        counter: text(value, "counter").parse().expect("counter"),
    }
}

fn totp_with(case: &Value) -> OtpParams {
    OtpParams {
        kind: OtpKind::Totp,
        issuer: String::new(),
        account: String::new(),
        secret: text(case, "secret").to_owned(),
        algorithm: algorithm(text(case, "algorithm")),
        digits: number(case, "digits") as u8,
        period: case["period"].as_u64().unwrap_or(30) as u32,
        counter: 0,
    }
}

#[test]
fn uses_the_same_limits_as_the_file() {
    let file = vectors();
    let limits = &file["limits"];
    assert_eq!(number(limits, "linkChars") as usize, LIMITS.link_chars);
    assert_eq!(
        number(limits, "migrationChars") as usize,
        LIMITS.migration_chars
    );
    assert_eq!(
        number(limits, "migrationBytes") as usize,
        LIMITS.migration_bytes
    );
    assert_eq!(
        number(limits, "migrationEntries") as usize,
        LIMITS.migration_entries
    );
    assert_eq!(number(limits, "labelChars") as usize, LIMITS.label_chars);
    assert_eq!(number(limits, "keyBytesMin") as usize, LIMITS.key_bytes_min);
    assert_eq!(number(limits, "keyBytesMax") as usize, LIMITS.key_bytes_max);
    assert_eq!(number(limits, "periodMax") as u32, LIMITS.period_max);
}

#[test]
fn gives_every_totp_code_of_the_file() {
    let file = vectors();
    for case in list(&file, "totp") {
        let shown = otp_code(&totp_with(case), number(case, "nowMs") as i64).expect("a code");
        assert_eq!(shown.code, text(case, "code"), "{case}");
        assert_eq!(shown.next.as_deref(), Some(text(case, "next")), "{case}");
        assert_eq!(shown.period, number(case, "period") as u32);
        assert_eq!(shown.valid_until_ms, Some(number(case, "validUntilMs")));
    }
}

#[test]
fn gives_every_hotp_code_of_the_file() {
    let file = vectors();
    for case in list(&file, "hotp") {
        let mut otp = totp_with(case);
        otp.kind = OtpKind::Hotp;
        otp.counter = text(case, "counter").parse().expect("counter");
        let shown = otp_code(&otp, 0).expect("a code");
        assert_eq!(shown.code, text(case, "code"), "{case}");
        assert_eq!(shown.valid_until_ms, None);
    }
}

#[test]
fn reads_every_link_of_the_file() {
    let file = vectors();
    for case in list(&file, "parse") {
        let read = read_otp(text(case, "input"));
        match case.get("error") {
            Some(error) => assert_eq!(
                read.as_ref().map_err(|e| e.code()).err(),
                Some(error.as_str().expect("error")),
                "{}",
                text(case, "note")
            ),
            None => assert_eq!(
                read.as_ref().ok(),
                Some(&params(&case["otp"])),
                "{}: {:?}",
                text(case, "note"),
                read.as_ref().err()
            ),
        }
    }
}

#[test]
fn writes_every_link_of_the_file_and_reads_it_back() {
    let file = vectors();
    for case in list(&file, "build") {
        let otp = params(&case["otp"]);
        assert_eq!(write_otp_link(&otp), text(case, "uri"));
        assert_eq!(read_otp(text(case, "uri")).ok(), Some(otp));
    }
}

#[test]
fn groups_codes_as_the_file_shows_them() {
    let file = vectors();
    for case in list(&file, "group") {
        assert_eq!(group_code(text(case, "code")), text(case, "shown"));
    }
}

#[test]
fn reads_every_export_of_the_file() {
    let file = vectors();
    for case in list(&file, "migration") {
        let input = text(case, "input");
        assert!(is_otp_migration(input));
        let read = read_otp_migration(input);
        match case.get("error") {
            Some(error) => assert_eq!(
                read.as_ref().map_err(|e| e.code()).err(),
                Some(error.as_str().expect("error")),
                "{}",
                text(case, "note")
            ),
            None => {
                let read = read.unwrap_or_else(|e| panic!("{}: {e:?}", text(case, "note")));
                let want: Vec<OtpParams> = list(case, "entries").iter().map(params).collect();
                assert_eq!(read.entries, want, "{}", text(case, "note"));
                assert_eq!(read.skipped as u64, number(case, "skipped"));
            }
        }
    }
}

#[test]
fn keeps_the_higher_counter_as_the_file_says() {
    let file = vectors();
    let cases = list(&file, "merge");
    assert!(!cases.is_empty());
    for case in cases {
        assert_eq!(
            keep_higher_otp_counter(text(case, "local"), text(case, "incoming")),
            text(case, "result"),
            "{}",
            text(case, "note")
        );
    }
}
