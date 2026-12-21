//! `packages/protocol/test-vectors/sync-record-v1.json`, written by the desktop's own key ring
//! (`apps/desktop/src/main/account/syncVectors.test.ts`): the phone must open what a computer
//! sealed, seal what a computer opens, and refuse what a computer refuses.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use runova_sync::keyring::{
    KdfCost, KeyError, Place, ScopeKey, kdf_within_bounds, make_scope_key, open_record,
    read_envelope, seal_record, seal_record_with_iv, unwrap_with_passphrase, unwrap_with_recovery,
};
use runova_sync::wire::{Decoded, decode_record, encode_sealed_all};
use serde_json::{Map, Value, json};

fn vectors() -> Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../../../packages/protocol/test-vectors/sync-record-v1.json"
    );
    serde_json::from_str(&std::fs::read_to_string(path).expect("the vector file")).expect("json")
}

fn text<'a>(value: &'a Value, name: &str) -> &'a str {
    value[name].as_str().expect(name)
}

fn data_key(file: &Value) -> [u8; 32] {
    STANDARD
        .decode(text(file, "dataKey"))
        .expect("base64")
        .try_into()
        .expect("32 bytes")
}

fn scope(file: &Value) -> i64 {
    file["scopeId"].as_i64().expect("scopeId")
}

fn version(file: &Value) -> u32 {
    file["keyVersion"].as_u64().expect("keyVersion") as u32
}

fn key(file: &Value) -> ScopeKey {
    ScopeKey::new(version(file), data_key(file))
}

fn place(value: &Value) -> (i64, String, String, u32) {
    (
        value["scopeId"].as_i64().expect("scopeId"),
        text(value, "collection").to_owned(),
        text(value, "itemId").to_owned(),
        value["keyVersion"].as_u64().expect("keyVersion") as u32,
    )
}

#[test]
fn opens_the_scope_key_with_the_passphrase() {
    let file = vectors();
    let envelope = read_envelope(&file["envelope"]).expect("an envelope");
    let opened =
        unwrap_with_passphrase(&envelope, text(&file, "passphrase"), scope(&file)).expect("opens");
    assert_eq!(opened.bytes(), &data_key(&file));
    assert_eq!(opened.version(), version(&file));

    assert_eq!(
        unwrap_with_passphrase(&envelope, "wrong", scope(&file)).err(),
        Some(KeyError::WrongPassphrase)
    );
    // A key wrapped for one scope does not open for another.
    assert_eq!(
        unwrap_with_passphrase(&envelope, text(&file, "passphrase"), scope(&file) + 1).err(),
        Some(KeyError::WrongPassphrase)
    );
}

#[test]
fn a_recovery_phrase_used_as_the_passphrase_is_read_in_its_one_form() {
    let file = vectors();
    let envelope = read_envelope(&file["phraseEnvelope"]).expect("an envelope");
    let opened =
        unwrap_with_passphrase(&envelope, text(&file, "sloppyRecoveryPhrase"), scope(&file))
            .expect("opens");
    assert_eq!(opened.bytes(), &data_key(&file));
}

#[test]
fn opens_the_scope_key_with_the_recovery_key_in_every_form() {
    let file = vectors();
    let envelope = read_envelope(&file["envelope"]).expect("an envelope");
    for name in [
        "recoveryPhrase",
        "sloppyRecoveryPhrase",
        "legacyRecoveryKey",
        "legacyRecoveryKeyTyped",
    ] {
        let opened = unwrap_with_recovery(&envelope, text(&file, name), scope(&file))
            .unwrap_or_else(|e| panic!("{name}: {e:?}"));
        assert_eq!(opened.bytes(), &data_key(&file), "{name}");
    }
    assert_eq!(
        unwrap_with_recovery(&envelope, "not a key", scope(&file)).err(),
        Some(KeyError::NotRecoveryKey)
    );
    // A real phrase, but not the one for this key.
    let other = "abandon ".repeat(23) + "art";
    assert_eq!(
        unwrap_with_recovery(&envelope, &other, scope(&file)).err(),
        Some(KeyError::WrongRecoveryKey)
    );
}

#[test]
fn opens_and_seals_records_exactly_as_the_desktop_does() {
    let file = vectors();
    let key = key(&file);
    for record in file["records"].as_array().expect("records") {
        let note = text(record, "note");
        let (scope_id, collection, item_id, key_version) = place(&record["place"]);
        let at = Place {
            scope_id,
            collection: &collection,
            item_id: &item_id,
            key_version,
        };
        let opened = open_record(&key, &at, text(record, "sealed")).expect(note);
        assert_eq!(opened.as_str(), text(record, "plaintext"), "{note}");

        let iv: [u8; 12] = STANDARD
            .decode(text(record, "iv"))
            .expect("iv")
            .try_into()
            .expect("12 bytes");
        assert_eq!(
            seal_record_with_iv(&key, &at, text(record, "plaintext"), iv),
            text(record, "sealed"),
            "{note}"
        );

        // The payload as it travels, read through the wire format.
        let decoded = decode_record(
            &at.without_version(),
            "e2ee",
            Some(key_version),
            text(record, "payload"),
            |v| (v == key.version()).then_some(&key),
        )
        .expect(note);
        let plain: Value = serde_json::from_str(text(record, "plaintext")).expect("json");
        assert_eq!(
            decoded,
            Decoded::Open {
                shared: Map::new(),
                secret: plain["secret"].as_object().cloned(),
            },
            "{note}"
        );
    }
}

#[test]
fn a_record_sealed_here_opens_with_a_fresh_iv_each_time() {
    let file = vectors();
    let key = key(&file);
    let at = Place {
        scope_id: scope(&file),
        collection: "vault-entries",
        item_id: "p-1",
        key_version: key.version(),
    };
    let one = seal_record(&key, &at, "{\"a\":1}");
    let two = seal_record(&key, &at, "{\"a\":1}");
    assert_ne!(one, two);
    assert_eq!(
        open_record(&key, &at, &one).expect("opens").as_str(),
        "{\"a\":1}"
    );
}

#[test]
fn refuses_what_the_desktop_refuses() {
    let file = vectors();
    let key = key(&file);
    for case in file["refused"].as_array().expect("refused") {
        let (scope_id, collection, item_id, key_version) = place(&case["place"]);
        let at = Place {
            scope_id,
            collection: &collection,
            item_id: &item_id,
            key_version,
        };
        assert!(
            open_record(&key, &at, text(case, "sealed")).is_err(),
            "{}",
            text(case, "note")
        );
    }
}

#[test]
fn checks_scrypt_settings_against_the_desktop_bounds() {
    let file = vectors();
    for case in file["kdf"].as_array().expect("kdf") {
        assert_eq!(
            kdf_within_bounds(&case["kdf"]),
            case["ok"].as_bool().expect("ok"),
            "{}",
            case["kdf"]
        );
    }
}

#[test]
fn never_runs_scrypt_for_settings_out_of_bounds() {
    let file = vectors();
    let mut envelope = file["envelope"].clone();
    // 2^21 at r 8 would want 2 GB. It must be refused before any work.
    envelope["passphrase"]["kdf"]["N"] = json!(2_097_152);
    let started = std::time::Instant::now();
    let refused = read_envelope(&envelope)
        .and_then(|e| unwrap_with_passphrase(&e, text(&file, "passphrase"), scope(&file)));
    assert_eq!(refused.err(), Some(KeyError::OutOfRange));
    assert!(started.elapsed() < std::time::Duration::from_millis(200));
}

#[test]
fn refuses_envelopes_that_are_not_whole() {
    let file = vectors();
    let whole = file["envelope"].clone();
    let mut cases = Vec::new();
    for (path, value) in [
        (&["version"][..], json!(0)),
        (&["version"][..], json!(1.5)),
        (&["version"][..], json!("2")),
        (&["passphrase", "iv"][..], json!(7)),
        (&["passphrase", "iv"][..], json!("AAAA")),
        (&["passphrase", "authTag"][..], json!("AAAA")),
        (&["passphrase", "ciphertext"][..], json!("AA".repeat(40))),
        (&["recovery", "salt"][..], json!(null)),
        (&["passphrase", "kdf"][..], json!(null)),
    ] {
        let mut changed = whole.clone();
        let mut at = &mut changed;
        for part in &path[..path.len() - 1] {
            at = &mut at[*part];
        }
        at[path[path.len() - 1]] = value;
        cases.push(changed);
    }
    cases.push(json!(null));
    cases.push(json!("envelope"));
    for case in cases {
        assert!(read_envelope(&case).is_err(), "{case}");
    }
}

#[test]
fn seals_vault_entries_whole_with_nothing_in_the_clear() {
    let file = vectors();
    let key = key(&file);
    let record = &file["records"][0];
    let plain: Value = serde_json::from_str(text(record, "plaintext")).expect("json");
    let secret = plain["secret"].as_object().expect("secret").clone();
    let at = Place {
        scope_id: scope(&file),
        collection: "vault-entries",
        item_id: secret["id"].as_str().expect("id"),
        key_version: key.version(),
    };
    let encoded =
        encode_sealed_all(&at.without_version(), &key, &Map::new(), &secret).expect("encodes");
    assert_eq!(encoded.encryption, "e2ee");
    assert_eq!(encoded.key_version, key.version());
    for leak in ["GitHub", "octocat", "JBSWY3DPEHPK3PXP", "otpauth"] {
        assert!(
            !encoded.payload.contains(leak),
            "{leak} travelled in the clear"
        );
    }
    let decoded = decode_record(
        &at.without_version(),
        "e2ee",
        Some(key.version()),
        &encoded.payload,
        |v| (v == key.version()).then_some(&key),
    )
    .expect("decodes");
    assert_eq!(
        decoded,
        Decoded::Open {
            shared: Map::new(),
            secret: Some(secret),
        }
    );
}

#[test]
fn a_record_without_its_key_waits_and_a_newer_format_is_refused() {
    let file = vectors();
    let record = &file["records"][0];
    let (scope_id, collection, item_id, key_version) = place(&record["place"]);
    let at = Place {
        scope_id,
        collection: &collection,
        item_id: &item_id,
        key_version,
    };
    let none = |_: u32| -> Option<&ScopeKey> { None };
    assert_eq!(
        decode_record(
            &at.without_version(),
            "e2ee",
            Some(key_version),
            text(record, "payload"),
            none
        ),
        Ok(Decoded::NeedsKey)
    );
    let newer = json!({ "v": 2, "shared": null, "sealed": "v1.a.b.c" }).to_string();
    assert!(decode_record(&at.without_version(), "e2ee", Some(1), &newer, none).is_err());
    let huge = format!(
        "{{\"v\":1,\"shared\":null,\"sealed\":\"{}\"}}",
        "A".repeat(1 << 21)
    );
    assert!(decode_record(&at.without_version(), "e2ee", Some(1), &huge, none).is_err());
    for junk in [
        "",
        "null",
        "[]",
        "{\"v\":1}",
        "{\"v\":1,\"shared\":null,\"sealed\":7}",
    ] {
        assert!(
            decode_record(&at.without_version(), "e2ee", Some(1), junk, none).is_err(),
            "{junk}"
        );
    }
}

fn same_shape(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len()
                && a.iter()
                    .all(|(k, v)| b.get(k).is_some_and(|w| same_shape(v, w)))
        }
        (Value::String(_), Value::String(_)) => true,
        (Value::Number(_), Value::Number(_)) => true,
        _ => false,
    }
}

#[test]
fn a_key_made_here_is_wrapped_exactly_as_the_desktop_wraps_one() {
    let file = vectors();
    let cheap = KdfCost {
        log_n: 10,
        r: 8,
        p: 1,
    };
    let made = make_scope_key(7, "a long passphrase here", 1, cheap).expect("makes");
    assert!(
        same_shape(&made.envelope, &file["envelope"]),
        "{}",
        made.envelope
    );
    assert_eq!(made.envelope["version"], 1);
    assert_eq!(made.envelope["passphrase"]["kdf"]["N"], 1024);
    assert!(kdf_within_bounds(&made.envelope["passphrase"]["kdf"]));
    let envelope = read_envelope(&made.envelope).expect("reads");
    let by_passphrase = unwrap_with_passphrase(&envelope, "a long passphrase here", 7).unwrap();
    assert_eq!(by_passphrase, made.key);
    assert_eq!(made.recovery_phrase.split(' ').count(), 24);
    let by_phrase = unwrap_with_recovery(&envelope, &made.recovery_phrase, 7).unwrap();
    assert_eq!(by_phrase, made.key);
    // It is bound to its scope and version, like the desktop's.
    assert!(unwrap_with_passphrase(&envelope, "a long passphrase here", 8).is_err());
    // Each key, salt and IV is new.
    let again = make_scope_key(7, "a long passphrase here", 1, cheap).unwrap();
    assert_ne!(again.key, made.key);
    assert_ne!(again.recovery_phrase, made.recovery_phrase);
    assert_ne!(
        again.envelope["passphrase"]["kdf"]["salt"],
        made.envelope["passphrase"]["kdf"]["salt"]
    );
    assert_ne!(
        again.envelope["recovery"]["iv"],
        made.envelope["recovery"]["iv"]
    );
    assert!(!format!("{made:?}").contains(made.recovery_phrase.as_str()));
}

#[test]
fn a_key_is_made_only_with_a_passphrase_as_long_as_the_desktop_asks_for() {
    let cost = KdfCost::DEFAULT;
    assert_eq!((cost.log_n, cost.r, cost.p), (16, 8, 1));
    assert_eq!(
        make_scope_key(7, "eleven char", 1, cost).err(),
        Some(KeyError::ShortPassphrase)
    );
    assert_eq!(
        make_scope_key(7, "            ", 1, cost).err(),
        Some(KeyError::WeakPassphrase)
    );
    assert_eq!(
        make_scope_key(7, "password1234", 1, cost).err(),
        Some(KeyError::WeakPassphrase)
    );
}
