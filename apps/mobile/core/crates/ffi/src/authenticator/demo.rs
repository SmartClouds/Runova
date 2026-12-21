//! The demo's codes (E183): made-up sites with the keys the standards use in their examples, so a
//! store reviewer sees live codes. They are never saved and never synced.

use runova_crypto::handshake::os_random;
use runova_sync::client::ScopeInfo;
use runova_sync::keyring::ScopeKey;
use runova_sync::vault::{Entry, VaultSync};
use serde_json::json;

fn entry(id: &str, title: &str, account: &str, link: &str, favorite: bool) -> Entry {
    json!({
        "id": id, "type": "login", "title": title, "tags": [], "favorite": favorite,
        "notes": "", "createdAt": 1, "updatedAt": 1, "username": account, "password": "",
        "urls": [], "totpSecret": link, "passwordUpdatedAt": null,
    })
    .as_object()
    .cloned()
    .unwrap_or_default()
}

fn key() -> ScopeKey {
    let mut bytes = [0u8; 32];
    bytes.copy_from_slice(&os_random(32));
    ScopeKey::new(1, bytes)
}

fn scope(id: i64, team_id: Option<i64>, name: &str) -> ScopeInfo {
    ScopeInfo {
        id,
        team_id,
        name: name.to_owned(),
        can_write: true,
        epoch: 1,
        key_version: Some(1),
    }
}

pub(super) fn sample_codes() -> VaultSync {
    let mine = vec![
        entry(
            "demo-code-1",
            "GitHub",
            "sam@example.com",
            "otpauth://totp/GitHub:sam%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub",
            true,
        ),
        entry(
            "demo-code-2",
            "Cloudflare",
            "sam@example.com",
            "otpauth://totp/Cloudflare:sam%40example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Cloudflare",
            false,
        ),
        entry(
            "demo-code-3",
            "Bank",
            "sam",
            "otpauth://hotp/Bank:sam?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Bank&counter=4",
            false,
        ),
    ];
    let team = vec![entry(
        "demo-code-4",
        "Figma",
        "design@example.com",
        "otpauth://totp/Figma:design%40example.com?secret=KRSXG5CTMVRXEZLUKN2XAZLSKNSWG4TFOQ&issuer=Figma&digits=8",
        false,
    )];
    VaultSync::offline(vec![
        (scope(-1, None, "Personal"), key(), mine),
        (scope(-2, Some(-2), "Design team"), key(), team),
    ])
}
