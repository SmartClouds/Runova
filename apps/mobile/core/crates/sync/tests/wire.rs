//! The payload shapes the desktop writes besides "sealed whole": shared fields in the clear,
//! and secrets sealed beside them. The phone reads them as the desktop does, and refuses junk.

use runova_sync::keyring::{ItemPlace, Place, ScopeKey, seal_record};
use runova_sync::wire::{Decoded, WireError, decode_record};
use serde_json::{Map, Value, json};

const AT: ItemPlace<'static> = ItemPlace {
    scope_id: 7,
    collection: "projects",
    item_id: "a",
};

fn key() -> ScopeKey {
    ScopeKey::new(2, [9; 32])
}

fn object(value: Value) -> Map<String, Value> {
    value.as_object().cloned().expect("object")
}

fn sealed(plaintext: &str) -> String {
    let place: Place<'_> = AT.with_version(2);
    seal_record(&key(), &place, plaintext)
}

fn read(encryption: &str, payload: &str) -> Result<Decoded, WireError> {
    let key = key();
    decode_record(&AT, encryption, Some(2), payload, |v| {
        (v == 2).then_some(&key)
    })
}

#[test]
fn reads_shared_fields_sent_in_the_clear() {
    let payload = json!({ "v": 1, "shared": { "name": "Shop" }, "sealed": null }).to_string();
    assert_eq!(
        read("none", &payload),
        Ok(Decoded::Open {
            shared: object(json!({ "name": "Shop" })),
            secret: None
        })
    );
    let empty = json!({ "v": 1, "shared": { "name": "Shop" }, "sealed": "" }).to_string();
    assert!(matches!(
        read("e2ee", &empty),
        Ok(Decoded::Open { secret: None, .. })
    ));
}

#[test]
fn reads_secrets_sealed_beside_shared_fields() {
    let payload = json!({
        "v": 1,
        "shared": { "name": "Shop" },
        "sealed": sealed(r#"{"secret":{"token":"t0k"}}"#),
    })
    .to_string();
    assert_eq!(
        read("e2ee", &payload),
        Ok(Decoded::Open {
            shared: object(json!({ "name": "Shop" })),
            secret: Some(object(json!({ "token": "t0k" }))),
        })
    );
}

#[test]
fn refuses_what_is_not_a_record() {
    let cases = [
        json!({ "v": 1, "shared": "Shop", "sealed": null }),
        json!({ "v": 1, "shared": null, "sealed": null }),
        json!({ "v": 1, "shared": null, "sealed": sealed("[1,2]") }),
        json!({ "v": 1, "shared": null, "sealed": sealed("not json") }),
        json!({ "v": 1, "shared": null, "sealed": sealed(r#"{"secret":{}}"#) }),
        json!({ "v": 1, "shared": null, "sealed": "v1.AAAA.BBBB.CCCC" }),
    ];
    for case in cases {
        assert!(read("e2ee", &case.to_string()).is_err(), "{case}");
    }
}
