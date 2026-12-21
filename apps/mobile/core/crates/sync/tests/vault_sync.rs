//! The phone's sync of the Vault's codes against a fake server that keeps records the way the
//! website does: a revision per accepted record, a changes feed after a revision, and pushes
//! refused when they were based on an older revision.

use async_trait::async_trait;
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use runova_sync::client::{Reply, SyncError, SyncTransport, TransportError};
use runova_sync::keyring::{ItemPlace, KdfCost, ScopeKey};
use runova_sync::vault::{Unlock, VaultSync};
use runova_sync::wire::{Decoded, decode_record, encode_sealed_all};
use serde_json::{Map, Value, json};
use std::sync::Mutex;

const VAULT: &str = "vault-entries";

fn vectors() -> Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../../../packages/protocol/test-vectors/sync-record-v1.json"
    );
    serde_json::from_str(&std::fs::read_to_string(path).expect("the vector file")).expect("json")
}

/// Scope 7 of the vectors: its envelope opens with this passphrase into this key, version 2.
const SCOPE: i64 = 7;
const TEAM_SCOPE: i64 = 8;

fn passphrase() -> String {
    vectors()["passphrase"]
        .as_str()
        .expect("passphrase")
        .to_owned()
}

fn key() -> ScopeKey {
    let bytes: [u8; 32] = STANDARD
        .decode(vectors()["dataKey"].as_str().expect("dataKey"))
        .expect("base64")
        .try_into()
        .expect("32 bytes");
    ScopeKey::new(2, bytes)
}

fn entry(id: &str, title: &str, totp: &str) -> Map<String, Value> {
    json!({
        "id": id, "type": "login", "title": title, "tags": [], "favorite": false, "notes": "",
        "createdAt": 1, "updatedAt": 1, "username": "erin", "password": "S3ntinel-pass",
        "urls": [], "totpSecret": totp, "passwordUpdatedAt": null,
    })
    .as_object()
    .cloned()
    .expect("object")
}

const GITHUB: &str = "otpauth://totp/GitHub:octocat?secret=JBSWY3DPEHPK3PXP&issuer=GitHub";

#[derive(Clone, Debug)]
struct Stored {
    scope: i64,
    collection: String,
    item: String,
    revision: u64,
    deleted: bool,
    encryption: String,
    key_version: Option<u32>,
    payload: Option<String>,
}

struct Scope {
    id: i64,
    team: Option<i64>,
    can_write: bool,
    epoch: u64,
    key_version: Option<u32>,
    envelope: Option<Value>,
}

#[derive(Default)]
struct Server {
    scopes: Vec<Scope>,
    records: Vec<Stored>,
    revision: u64,
    /// Every push, in order: (scope, item, deleted).
    pushes: Vec<(i64, String, bool)>,
    /// Every body the phone sent.
    bodies: Vec<String>,
    /// A body to answer every changes request with, in place of the real one.
    changes_override: Option<String>,
    /// Answer the next push with this body, in place of the real one.
    push_override: Option<String>,
    /// A feed that always says there is more.
    endless: bool,
}

struct Fake(Mutex<Server>);

impl Fake {
    fn new(scopes: Vec<Scope>) -> Self {
        Fake(Mutex::new(Server {
            scopes,
            ..Server::default()
        }))
    }

    fn with(&self, change: impl FnOnce(&mut Server)) {
        change(&mut self.0.lock().unwrap());
    }

    /// A record as a computer with the key writes it.
    fn put(&self, scope: i64, item: &str, value: &Map<String, Value>) {
        let encoded = encode_sealed_all(
            &ItemPlace {
                scope_id: scope,
                collection: VAULT,
                item_id: item,
            },
            &key(),
            &Map::new(),
            value,
        )
        .expect("encodes");
        self.store(
            scope,
            VAULT,
            item,
            false,
            "e2ee",
            Some(2),
            Some(encoded.payload),
        );
    }

    #[allow(clippy::too_many_arguments)]
    fn store(
        &self,
        scope: i64,
        collection: &str,
        item: &str,
        deleted: bool,
        encryption: &str,
        key_version: Option<u32>,
        payload: Option<String>,
    ) -> u64 {
        let mut server = self.0.lock().unwrap();
        server.revision += 1;
        let revision = server.revision;
        server
            .records
            .retain(|r| !(r.scope == scope && r.collection == collection && r.item == item));
        server.records.push(Stored {
            scope,
            collection: collection.to_owned(),
            item: item.to_owned(),
            revision,
            deleted,
            encryption: encryption.to_owned(),
            key_version,
            payload,
        });
        revision
    }

    fn opened(&self, scope: i64, item: &str) -> Option<Map<String, Value>> {
        let server = self.0.lock().unwrap();
        let record = server
            .records
            .iter()
            .find(|r| r.scope == scope && r.item == item && !r.deleted)?;
        let key = key();
        match decode_record(
            &ItemPlace {
                scope_id: scope,
                collection: VAULT,
                item_id: item,
            },
            &record.encryption,
            record.key_version,
            record.payload.as_deref()?,
            |v| (v == 2).then_some(&key),
        ) {
            Ok(Decoded::Open { secret, .. }) => secret,
            _ => None,
        }
    }

    fn dto(record: &Stored) -> Value {
        json!({
            "collection": record.collection, "itemId": record.item, "revision": record.revision,
            "deleted": record.deleted, "encryption": record.encryption,
            "keyVersion": record.key_version, "payload": record.payload,
            "updatedAt": "2026-12-21T10:00:00Z",
        })
    }
}

fn reply(status: u16, body: Value) -> Result<Reply, TransportError> {
    Ok(Reply {
        status,
        body: body.to_string(),
        date_ms: None,
    })
}

fn query(path: &str, name: &str) -> Option<u64> {
    path.split_once('?')?
        .1
        .split('&')
        .find_map(|p| p.strip_prefix(&format!("{name}=")))?
        .parse()
        .ok()
}

#[async_trait]
impl SyncTransport for Fake {
    async fn request(
        &self,
        method: &str,
        path: &str,
        body: Option<String>,
    ) -> Result<Reply, TransportError> {
        let mut server = self.0.lock().unwrap();
        if let Some(body) = &body {
            server.bodies.push(body.clone());
        }
        let parts: Vec<&str> = path.split('?').next().unwrap_or("").split('/').collect();
        match (method, &parts[..]) {
            ("GET", ["", "api", "v1", "sync-scopes"]) => {
                let items: Vec<Value> = server
                    .scopes
                    .iter()
                    .map(|s| {
                        json!({
                            "id": s.id, "kind": if s.team.is_some() { "team" } else { "personal" },
                            "teamId": s.team, "name": format!("Scope {}", s.id),
                            "canWrite": s.can_write, "canManage": true,
                            "latestRevision": server.revision, "epoch": s.epoch,
                            "keyVersion": s.key_version,
                            "policy": { "servers": false, "environments": false, "everything": false },
                        })
                    })
                    .collect();
                reply(200, json!({ "items": items }))
            }
            ("GET", ["", "api", "v1", "sync-scopes", id, "keys", "current"]) => {
                let id: i64 = id.parse().unwrap();
                match server.scopes.iter().find(|s| s.id == id) {
                    Some(Scope {
                        envelope: Some(envelope),
                        ..
                    }) => reply(
                        200,
                        json!({ "version": envelope["version"], "envelope": envelope, "setAt": "2026-12-01T00:00:00Z" }),
                    ),
                    _ => reply(404, json!({ "title": "No key yet" })),
                }
            }
            ("PUT", ["", "api", "v1", "sync-scopes", id, "keys", "current"]) => {
                let id: i64 = id.parse().unwrap();
                let sent: Value = serde_json::from_str(body.as_deref().unwrap()).unwrap();
                let scope = server.scopes.iter_mut().find(|s| s.id == id).unwrap();
                if scope.envelope.is_some() {
                    return reply(409, json!({ "title": "This scope already has a key." }));
                }
                scope.key_version = Some(sent["version"].as_u64().unwrap() as u32);
                scope.envelope = Some(sent["envelope"].clone());
                Ok(Reply {
                    status: 204,
                    body: String::new(),
                    date_ms: None,
                })
            }
            ("GET", ["", "api", "v1", "sync-scopes", _, "changes"]) if server.endless => {
                let since = query(path, "since").unwrap_or(0);
                reply(
                    200,
                    json!({ "records": [], "next": since + 1, "more": true }),
                )
            }
            ("GET", ["", "api", "v1", "sync-scopes", id, "changes"]) => {
                if let Some(body) = &server.changes_override {
                    return Ok(Reply {
                        status: 200,
                        body: body.clone(),
                        date_ms: None,
                    });
                }
                let id: i64 = id.parse().unwrap();
                let since = query(path, "since").unwrap_or(0);
                let limit = query(path, "limit").unwrap_or(500) as usize;
                let mut list: Vec<&Stored> = server
                    .records
                    .iter()
                    .filter(|r| r.scope == id && r.revision > since)
                    .collect();
                list.sort_by_key(|r| r.revision);
                let more = list.len() > limit;
                list.truncate(limit);
                let next = list.last().map_or(since, |r| r.revision);
                let records: Vec<Value> = list.into_iter().map(Fake::dto).collect();
                reply(
                    200,
                    json!({ "records": records, "next": next, "more": more }),
                )
            }
            ("POST", ["", "api", "v1", "sync-scopes", id, "records"]) => {
                let id: i64 = id.parse().unwrap();
                let scope = server.scopes.iter().find(|s| s.id == id).unwrap();
                if !scope.can_write {
                    return reply(403, json!({ "title": "Viewer" }));
                }
                let current = scope.key_version;
                if let Some(body) = server.push_override.take() {
                    return Ok(Reply {
                        status: 200,
                        body,
                        date_ms: None,
                    });
                }
                let body: Value = serde_json::from_str(body.as_deref().unwrap()).unwrap();
                let mut accepted = Vec::new();
                let mut conflicts = Vec::new();
                for record in body["records"].as_array().unwrap() {
                    let item = record["itemId"].as_str().unwrap().to_owned();
                    let collection = record["collection"].as_str().unwrap().to_owned();
                    let key_version = record["keyVersion"].as_u64().map(|v| v as u32);
                    if record["encryption"] == "e2ee" && key_version != current {
                        return reply(409, json!({ "title": "The key changed" }));
                    }
                    let stored = server
                        .records
                        .iter()
                        .find(|r| r.scope == id && r.collection == collection && r.item == item)
                        .cloned();
                    let base = record["baseRevision"].as_u64().unwrap();
                    if stored.as_ref().map_or(0, |r| r.revision) != base {
                        conflicts.push(Fake::dto(stored.as_ref().unwrap()));
                        continue;
                    }
                    let deleted = record["deleted"].as_bool().unwrap();
                    server.pushes.push((id, item.clone(), deleted));
                    server.revision += 1;
                    let revision = server.revision;
                    server.records.retain(|r| {
                        !(r.scope == id && r.collection == collection && r.item == item)
                    });
                    server.records.push(Stored {
                        scope: id,
                        collection: collection.clone(),
                        item: item.clone(),
                        revision,
                        deleted,
                        encryption: record["encryption"].as_str().unwrap().to_owned(),
                        key_version,
                        payload: record["payload"].as_str().map(str::to_owned),
                    });
                    accepted.push(
                        json!({ "collection": collection, "itemId": item, "revision": revision }),
                    );
                }
                reply(200, json!({ "accepted": accepted, "conflicts": conflicts }))
            }
            _ => reply(404, json!({ "title": "Not found" })),
        }
    }
}

fn personal() -> Scope {
    Scope {
        id: SCOPE,
        team: None,
        can_write: true,
        epoch: 1,
        key_version: Some(2),
        envelope: Some(vectors()["envelope"].clone()),
    }
}

fn team(can_write: bool) -> Scope {
    // The team's key is wrapped for scope 7 in the vectors; the phone holds team keys it was
    // given in tests directly.
    Scope {
        id: TEAM_SCOPE,
        team: Some(3),
        can_write,
        epoch: 1,
        key_version: Some(2),
        envelope: None,
    }
}

async fn unlocked(server: &Fake) -> VaultSync {
    let mut sync = VaultSync::default();
    sync.sync(server).await.expect("first sync");
    sync.unlock(server, SCOPE, Unlock::Passphrase(&passphrase()))
        .await
        .expect("unlocks");
    sync.sync(server).await.expect("sync with the key");
    sync
}

#[tokio::test]
async fn keeps_only_the_entries_that_have_a_code() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    server.put(SCOPE, "b", &entry("b", "Bank", ""));
    let mut note = entry("c", "Wi-Fi", "");
    note.insert("type".into(), json!("note"));
    server.put(SCOPE, "c", &note);

    let sync = unlocked(&server).await;
    let held: Vec<String> = sync.entries(SCOPE).map(|(id, _)| id.to_owned()).collect();
    assert_eq!(held, ["a"]);
    // The whole entry is kept, password included, so an edit sends it all back.
    let (_, kept) = sync.entries(SCOPE).next().unwrap();
    assert_eq!(kept["password"], "S3ntinel-pass");
}

#[tokio::test]
async fn without_the_key_it_reads_nothing_and_sends_nothing() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = VaultSync::default();
    sync.sync(&server).await.expect("syncs");
    assert_eq!(sync.entries(SCOPE).count(), 0);
    assert_eq!(sync.waiting_for_key(SCOPE), 1);
    assert!(sync.needs_key(SCOPE));
    assert_eq!(
        sync.save(SCOPE, entry("n", "New", GITHUB)).err(),
        Some(SyncError::NeedsKey)
    );
    assert!(server.0.lock().unwrap().bodies.is_empty());

    assert_eq!(
        sync.unlock(&server, SCOPE, Unlock::Passphrase("wrong"))
            .await
            .err(),
        Some(SyncError::Key(
            runova_sync::keyring::KeyError::WrongPassphrase
        ))
    );
    sync.unlock(&server, SCOPE, Unlock::Passphrase(&passphrase()))
        .await
        .expect("unlocks");
    sync.sync(&server).await.expect("syncs");
    assert_eq!(sync.entries(SCOPE).count(), 1);
    assert_eq!(sync.waiting_for_key(SCOPE), 0);
}

#[tokio::test]
async fn unlocks_with_the_recovery_phrase_too() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = VaultSync::default();
    sync.sync(&server).await.expect("syncs");
    let phrase = vectors()["recoveryPhrase"].as_str().unwrap().to_owned();
    sync.unlock(&server, SCOPE, Unlock::Recovery(&phrase))
        .await
        .expect("unlocks");
    sync.sync(&server).await.expect("syncs");
    assert_eq!(sync.entries(SCOPE).count(), 1);
}

#[tokio::test]
async fn a_code_added_here_is_sent_sealed_whole_and_a_computer_opens_it() {
    let server = Fake::new(vec![personal()]);
    let mut sync = unlocked(&server).await;
    sync.save(SCOPE, entry("p-1", "GitHub", GITHUB))
        .expect("saves");
    sync.sync(&server).await.expect("syncs");

    assert_eq!(
        server.opened(SCOPE, "p-1"),
        Some(entry("p-1", "GitHub", GITHUB))
    );
    for body in &server.0.lock().unwrap().bodies {
        for leak in [
            "GitHub",
            "octocat",
            "erin",
            "JBSWY3DPEHPK3PXP",
            "S3ntinel",
            "otpauth",
        ] {
            assert!(!body.contains(leak), "{leak} went out in the clear: {body}");
        }
    }
}

#[tokio::test]
async fn an_edit_sends_back_everything_the_entry_holds() {
    let server = Fake::new(vec![personal()]);
    let mut desktop = entry("a", "GitHub", GITHUB);
    desktop.insert("icon".into(), json!("data:image/png;base64,iVBORw0KGgo="));
    desktop.insert("autoSubmit".into(), json!(true));
    server.put(SCOPE, "a", &desktop);
    let mut sync = unlocked(&server).await;

    let mut renamed = sync.entries(SCOPE).next().unwrap().1.clone();
    renamed.insert("title".into(), json!("GitHub work"));
    sync.save(SCOPE, renamed).expect("saves");
    sync.sync(&server).await.expect("syncs");

    let stored = server.opened(SCOPE, "a").unwrap();
    assert_eq!(stored["title"], "GitHub work");
    assert_eq!(stored["password"], "S3ntinel-pass");
    assert_eq!(stored["icon"], "data:image/png;base64,iVBORw0KGgo=");
    assert_eq!(stored["autoSubmit"], true);
}

#[tokio::test]
async fn an_edit_made_elsewhere_meanwhile_waits_as_a_conflict() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = unlocked(&server).await;

    // A computer renames it after the phone read it; the phone renames it too.
    server.put(SCOPE, "a", &entry("a", "From the computer", GITHUB));
    let mut mine = sync.entries(SCOPE).next().unwrap().1.clone();
    mine.insert("title".into(), json!("From the phone"));
    sync.save(SCOPE, mine).expect("saves");
    sync.sync(&server).await.expect("syncs");

    let conflicts = sync.conflicts();
    assert_eq!(conflicts.len(), 1);
    assert_eq!(conflicts[0].item_id, "a");
    assert_eq!(
        conflicts[0].theirs.as_ref().unwrap()["title"],
        "From the computer"
    );
    // Until the person picks, the server keeps the computer's copy.
    assert_eq!(
        server.opened(SCOPE, "a").unwrap()["title"],
        "From the computer"
    );

    sync.keep_mine(SCOPE, "a").expect("settles");
    sync.sync(&server).await.expect("syncs");
    assert!(sync.conflicts().is_empty());
    assert_eq!(
        server.opened(SCOPE, "a").unwrap()["title"],
        "From the phone"
    );
}

#[tokio::test]
async fn taking_theirs_settles_a_conflict_without_sending_anything() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = unlocked(&server).await;
    server.put(SCOPE, "a", &entry("a", "From the computer", GITHUB));
    let mut mine = sync.entries(SCOPE).next().unwrap().1.clone();
    mine.insert("title".into(), json!("From the phone"));
    sync.save(SCOPE, mine).expect("saves");
    sync.sync(&server).await.expect("syncs");

    sync.take_theirs(SCOPE, "a").expect("settles");
    let pushes = server.0.lock().unwrap().pushes.len();
    sync.sync(&server).await.expect("syncs");
    assert_eq!(server.0.lock().unwrap().pushes.len(), pushes);
    assert_eq!(
        sync.entries(SCOPE).next().unwrap().1["title"],
        "From the computer"
    );
}

#[tokio::test]
async fn a_delete_from_elsewhere_removes_the_code() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = unlocked(&server).await;
    server.store(SCOPE, VAULT, "a", true, "e2ee", Some(2), None);
    sync.sync(&server).await.expect("syncs");
    assert_eq!(sync.entries(SCOPE).count(), 0);
}

#[tokio::test]
async fn deleting_here_sends_a_delete() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = unlocked(&server).await;
    sync.delete(SCOPE, "a").expect("deletes");
    assert_eq!(sync.entries(SCOPE).count(), 0);
    sync.sync(&server).await.expect("syncs");
    assert_eq!(server.opened(SCOPE, "a"), None);
    assert_eq!(
        server.0.lock().unwrap().pushes.last(),
        Some(&(SCOPE, "a".into(), true))
    );
}

#[tokio::test]
async fn an_older_hotp_counter_from_elsewhere_never_moves_it_back() {
    let server = Fake::new(vec![personal()]);
    let at = |c: u32| format!("otpauth://hotp/Bank:erin?secret=JBSWY3DPEHPK3PXP&counter={c}");
    server.put(SCOPE, "h", &entry("h", "Bank", &at(5)));
    let mut sync = unlocked(&server).await;
    server.put(SCOPE, "h", &entry("h", "Bank", &at(3)));
    sync.sync(&server).await.expect("syncs");
    let held = sync.entries(SCOPE).next().unwrap().1["totpSecret"].clone();
    assert!(held.as_str().unwrap().contains("counter=5"), "{held}");
    // And the higher counter goes back to the others.
    sync.sync(&server).await.expect("syncs");
    let stored = server.opened(SCOPE, "h").unwrap()["totpSecret"].clone();
    assert!(stored.as_str().unwrap().contains("counter=5"), "{stored}");
}

#[tokio::test]
async fn refuses_a_record_sent_in_the_clear() {
    let server = Fake::new(vec![personal()]);
    let mut sync = unlocked(&server).await;
    let planted = json!({ "v": 1, "shared": entry("x", "Planted", GITHUB), "sealed": null });
    server.store(
        SCOPE,
        VAULT,
        "x",
        false,
        "none",
        None,
        Some(planted.to_string()),
    );
    sync.sync(&server).await.expect("syncs");
    assert_eq!(sync.entries(SCOPE).count(), 0);
    assert_eq!(sync.refused(SCOPE), 1);
}

#[tokio::test]
async fn a_moved_or_changed_record_is_refused_and_the_last_good_copy_stays() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    server.put(SCOPE, "b", &entry("b", "Bank", GITHUB));
    let mut sync = unlocked(&server).await;
    // The server serves b's sealed record as a's: it was sealed for b and must not open as a.
    let b = server
        .0
        .lock()
        .unwrap()
        .records
        .iter()
        .find(|r| r.item == "b")
        .unwrap()
        .payload
        .clone();
    server.store(SCOPE, VAULT, "a", false, "e2ee", Some(2), b);
    sync.sync(&server).await.expect("syncs");
    let a = sync.entries(SCOPE).find(|(id, _)| *id == "a").unwrap().1;
    assert_eq!(a["title"], "GitHub");
    assert_eq!(sync.refused(SCOPE), 1);
}

#[tokio::test]
async fn a_key_version_or_epoch_going_back_is_refused() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = unlocked(&server).await;
    server.with(|s| s.scopes[0].key_version = Some(1));
    assert_eq!(sync.sync(&server).await.err(), Some(SyncError::Downgrade));
    server.with(|s| {
        s.scopes[0].key_version = Some(2);
        s.scopes[0].epoch = 0;
    });
    assert_eq!(sync.sync(&server).await.err(), Some(SyncError::Downgrade));
    // Nothing was forgotten on the way.
    assert_eq!(sync.entries(SCOPE).count(), 1);
}

#[tokio::test]
async fn a_new_epoch_sends_back_what_the_phone_holds_once_it_has_the_key_again() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = unlocked(&server).await;
    // Every record was deleted on the server, which starts a new epoch. The phone can not tell
    // that from a key made again under the same version, so it asks for the key again.
    server.with(|s| {
        s.records.clear();
        s.scopes[0].epoch = 2;
    });
    sync.sync(&server).await.expect("syncs");
    assert!(sync.needs_key(SCOPE));
    assert!(server.opened(SCOPE, "a").is_none());
    assert_eq!(sync.entries(SCOPE).count(), 1, "the codes still show");
    sync.unlock(&server, SCOPE, Unlock::Passphrase(&passphrase()))
        .await
        .expect("unlocks");
    sync.sync(&server).await.expect("syncs");
    assert_eq!(
        server.opened(SCOPE, "a"),
        Some(entry("a", "GitHub", GITHUB))
    );
}

#[tokio::test]
async fn a_scope_that_is_gone_takes_its_keys_and_codes_with_it() {
    let server = Fake::new(vec![personal(), team(true)]);
    server.put(TEAM_SCOPE, "t", &entry("t", "Team", GITHUB));
    let mut sync = unlocked(&server).await;
    sync.set_key(TEAM_SCOPE, key());
    sync.sync(&server).await.expect("syncs");
    assert_eq!(sync.entries(TEAM_SCOPE).count(), 1);

    // Removed from the team.
    server.with(|s| s.scopes.retain(|s| s.id != TEAM_SCOPE));
    sync.sync(&server).await.expect("syncs");
    assert_eq!(sync.entries(TEAM_SCOPE).count(), 0);
    assert!(!sync.has_key(TEAM_SCOPE));
    assert!(sync.scopes().all(|s| s.id != TEAM_SCOPE));
}

#[tokio::test]
async fn sharing_writes_to_the_team_before_it_deletes_from_the_account() {
    let server = Fake::new(vec![personal(), team(true)]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = unlocked(&server).await;
    sync.set_key(TEAM_SCOPE, key());
    sync.sync(&server).await.expect("syncs");

    sync.move_entry(SCOPE, TEAM_SCOPE, "a").expect("moves");
    sync.sync(&server).await.expect("syncs");
    let pushes = server.0.lock().unwrap().pushes.clone();
    let added = pushes
        .iter()
        .position(|p| *p == (TEAM_SCOPE, "a".into(), false));
    let removed = pushes.iter().position(|p| *p == (SCOPE, "a".into(), true));
    assert!(added.unwrap() < removed.unwrap(), "{pushes:?}");
    assert_eq!(
        server.opened(TEAM_SCOPE, "a"),
        Some(entry("a", "GitHub", GITHUB))
    );
    assert_eq!(server.opened(SCOPE, "a"), None);
}

#[tokio::test]
async fn a_viewer_can_read_the_team_codes_but_not_change_them() {
    let server = Fake::new(vec![personal(), team(false)]);
    server.put(TEAM_SCOPE, "t", &entry("t", "Team", GITHUB));
    let mut sync = unlocked(&server).await;
    sync.set_key(TEAM_SCOPE, key());
    sync.sync(&server).await.expect("syncs");
    assert_eq!(sync.entries(TEAM_SCOPE).count(), 1);
    assert_eq!(
        sync.save(TEAM_SCOPE, entry("t", "Mine now", GITHUB)).err(),
        Some(SyncError::ReadOnly)
    );
    assert_eq!(
        sync.delete(TEAM_SCOPE, "t").err(),
        Some(SyncError::ReadOnly)
    );
}

#[tokio::test]
async fn reads_a_long_feed_page_by_page() {
    let server = Fake::new(vec![personal()]);
    for n in 0..60 {
        let id = format!("e{n}");
        server.put(SCOPE, &id, &entry(&id, "Code", GITHUB));
    }
    let sync = unlocked(&server).await;
    assert_eq!(sync.entries(SCOPE).count(), 60);
}

#[tokio::test]
async fn an_oversized_or_broken_answer_is_refused_before_it_is_read() {
    let server = Fake::new(vec![personal()]);
    let mut sync = unlocked(&server).await;
    server.with(|s| {
        s.changes_override = Some(format!(
            "{{\"records\":[],\"pad\":\"{}\"}}",
            "x".repeat(40 << 20)
        ))
    });
    assert_eq!(sync.sync(&server).await.err(), Some(SyncError::TooLarge));
    server.with(|s| s.changes_override = Some("[1,2".into()));
    assert_eq!(sync.sync(&server).await.err(), Some(SyncError::Malformed));
    server
        .with(|s| s.changes_override = Some("{\"records\":[],\"next\":-4,\"more\":false}".into()));
    assert_eq!(sync.sync(&server).await.err(), Some(SyncError::Malformed));
}

#[tokio::test]
async fn keeps_its_state_whole_through_a_save_and_a_load() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = unlocked(&server).await;
    sync.save(SCOPE, entry("p", "Pending", GITHUB))
        .expect("saves");
    let text = sync.to_text();
    let mut loaded = VaultSync::from_text(&text).expect("loads");
    assert!(loaded.has_key(SCOPE));
    assert_eq!(loaded.entries(SCOPE).count(), 2);
    // The pending change survives and still goes out.
    loaded.sync(&server).await.expect("syncs");
    assert_eq!(
        server.opened(SCOPE, "p"),
        Some(entry("p", "Pending", GITHUB))
    );
    for junk in ["", "{}", "[]", "{\"v\":9}", "null"] {
        assert!(VaultSync::from_text(junk).is_err(), "{junk}");
    }
}

fn sealed_payload(scope: i64, item: &str, value: &Map<String, Value>) -> String {
    encode_sealed_all(
        &ItemPlace {
            scope_id: scope,
            collection: VAULT,
            item_id: item,
        },
        &key(),
        &Map::new(),
        value,
    )
    .expect("encodes")
    .payload
}

#[tokio::test]
async fn a_key_reset_in_a_new_epoch_needs_the_key_again_and_never_reuses_the_old_one() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = unlocked(&server).await;
    // The key was deleted and made again: a new epoch, under a version the phone already
    // holds a key for. That old key must not be used.
    server.with(|s| {
        s.records.clear();
        s.scopes[0].epoch = 2;
        s.scopes[0].key_version = Some(2);
    });
    sync.sync(&server).await.expect("syncs");
    assert!(!sync.has_key(SCOPE));
    assert!(sync.needs_key(SCOPE));
    assert_eq!(
        sync.save(SCOPE, entry("n", "New", GITHUB)).err(),
        Some(SyncError::NeedsKey)
    );
    assert!(
        server.0.lock().unwrap().records.is_empty(),
        "nothing was sealed under a key that is gone"
    );
}

#[tokio::test]
async fn a_key_that_vanishes_within_an_epoch_is_refused() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = unlocked(&server).await;
    server.with(|s| s.scopes[0].key_version = None);
    assert_eq!(sync.sync(&server).await.err(), Some(SyncError::Downgrade));
    server.with(|s| s.scopes[0].key_version = Some(1));
    assert_eq!(sync.sync(&server).await.err(), Some(SyncError::Downgrade));
    server.with(|s| s.scopes[0].key_version = Some(2));
    sync.sync(&server).await.expect("syncs");
    assert!(sync.has_key(SCOPE));
}

#[tokio::test]
async fn an_endless_feed_stops_and_carries_on_at_the_next_sync() {
    let server = Fake::new(vec![personal()]);
    let mut sync = unlocked(&server).await;
    server.with(|s| s.endless = true);
    let started = std::time::Instant::now();
    sync.sync(&server).await.expect("stops on its own");
    assert!(started.elapsed() < std::time::Duration::from_secs(5));
}

#[tokio::test]
async fn made_up_push_answers_are_ignored() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = unlocked(&server).await;
    sync.save(SCOPE, entry("p", "Pending", GITHUB))
        .expect("saves");
    sync.delete(SCOPE, "a").expect("deletes");
    let ghost = |item: &str| {
        json!({ "collection": VAULT, "itemId": item, "revision": 99, "deleted": true,
            "encryption": "none", "keyVersion": null, "payload": null, "updatedAt": "x" })
    };
    let made_up = json!({
        // The first push sends only "p", so this says nothing true about "a".
        "accepted": [{ "collection": VAULT, "itemId": "a", "revision": 98 }],
        "conflicts": [ghost("ghost2"), ghost("ghost3")],
    });
    server.with(|s| s.push_override = Some(made_up.to_string()));
    sync.sync(&server).await.expect("syncs");
    assert!(sync.conflicts().is_empty(), "{:?}", sync.conflicts());
    // Nothing that was really sent is taken as done.
    server.with(|s| s.push_override = None);
    sync.sync(&server).await.expect("syncs");
    assert_eq!(
        server.opened(SCOPE, "p"),
        Some(entry("p", "Pending", GITHUB))
    );
    assert_eq!(server.opened(SCOPE, "a"), None);
}

#[tokio::test]
async fn records_with_ids_the_server_would_never_give_are_not_kept() {
    let server = Fake::new(vec![personal()]);
    let mut sync = unlocked(&server).await;
    for id in ["x".repeat(65), "a b".to_owned(), "naïve".to_owned()] {
        server.store(SCOPE, VAULT, &id, false, "none", None, Some("{}".into()));
    }
    sync.sync(&server).await.expect("syncs");
    assert_eq!(sync.refused(SCOPE), 0);
    assert_eq!(sync.waiting_for_key(SCOPE), 0);
}

#[tokio::test]
async fn debug_output_never_shows_a_secret() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = unlocked(&server).await;
    server.put(SCOPE, "a", &entry("a", "From the computer", GITHUB));
    sync.save(SCOPE, entry("a", "From the phone", GITHUB))
        .expect("saves");
    sync.sync(&server).await.expect("syncs");
    let printed = format!(
        "{sync:?} {:?} {:?} {:?}",
        sync.conflicts(),
        Unlock::Passphrase(&passphrase()),
        Unlock::Recovery("grace glory team")
    );
    for secret in ["S3ntinel", "JBSWY3DP", "otpauth", "violet", "grace"] {
        assert!(!printed.contains(secret), "{secret} in {printed}");
    }
    let opener = key();
    let decoded = decode_record(
        &ItemPlace {
            scope_id: SCOPE,
            collection: VAULT,
            item_id: "a",
        },
        "e2ee",
        Some(2),
        &sealed_payload(SCOPE, "a", &entry("a", "GitHub", GITHUB)),
        |v| (v == 2).then_some(&opener),
    );
    assert!(!format!("{decoded:?}").contains("S3ntinel"));
}

#[tokio::test]
async fn taking_theirs_never_moves_an_hotp_counter_back() {
    let server = Fake::new(vec![personal()]);
    let at = |c: u32| format!("otpauth://hotp/Bank:erin?secret=JBSWY3DPEHPK3PXP&counter={c}");
    server.put(SCOPE, "h", &entry("h", "Bank", &at(5)));
    let mut sync = unlocked(&server).await;
    server.put(SCOPE, "h", &entry("h", "Renamed", &at(3)));
    sync.save(SCOPE, entry("h", "Bank", &at(10)))
        .expect("saves");
    sync.sync(&server).await.expect("syncs");
    assert_eq!(sync.conflicts().len(), 1);
    sync.take_theirs(SCOPE, "h").expect("settles");
    let (_, held) = sync.entries(SCOPE).next().unwrap();
    assert_eq!(held["title"], "Renamed");
    assert!(
        held["totpSecret"].as_str().unwrap().contains("counter=10"),
        "{held:?}"
    );
    // And the higher counter goes back out.
    sync.sync(&server).await.expect("syncs");
    let stored = server.opened(SCOPE, "h").unwrap();
    assert!(
        stored["totpSecret"]
            .as_str()
            .unwrap()
            .contains("counter=10")
    );
}

#[tokio::test]
async fn moving_an_entry_onto_its_own_scope_is_refused() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = unlocked(&server).await;
    assert!(sync.move_entry(SCOPE, SCOPE, "a").is_err());
    assert_eq!(sync.entries(SCOPE).count(), 1);
}

#[tokio::test]
async fn a_move_deletes_nothing_until_the_team_has_taken_the_entry() {
    let server = Fake::new(vec![personal(), team(true)]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = unlocked(&server).await;
    sync.set_key(TEAM_SCOPE, key());
    sync.sync(&server).await.expect("syncs");
    // The team already has an "a" the phone has not read yet, so the write there will clash.
    let mut sync_before = sync.clone();
    server.put(TEAM_SCOPE, "a", &entry("a", "Team copy", GITHUB));
    sync_before
        .move_entry(SCOPE, TEAM_SCOPE, "a")
        .expect("moves");
    // While the move waits, the entry shows only in the team.
    assert_eq!(sync_before.entries(SCOPE).count(), 0);
    sync_before.sync(&server).await.expect("syncs");
    assert_eq!(sync_before.conflicts().len(), 1);
    assert_eq!(
        server.opened(SCOPE, "a"),
        Some(entry("a", "GitHub", GITHUB))
    );
    sync = sync_before;
    sync.keep_mine(TEAM_SCOPE, "a").expect("settles");
    sync.sync(&server).await.expect("syncs");
    assert_eq!(
        server.opened(TEAM_SCOPE, "a"),
        Some(entry("a", "GitHub", GITHUB))
    );
    assert_eq!(server.opened(SCOPE, "a"), None);
}

#[tokio::test]
async fn a_copy_that_is_already_the_same_settles_without_a_conflict() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = unlocked(&server).await;
    server.put(SCOPE, "a", &entry("a", "Same", GITHUB));
    sync.save(SCOPE, entry("a", "Same", GITHUB)).expect("saves");
    let pushes = server.0.lock().unwrap().pushes.len();
    sync.sync(&server).await.expect("syncs");
    assert!(sync.conflicts().is_empty());
    assert_eq!(server.0.lock().unwrap().pushes.len(), pushes);
}

#[tokio::test]
async fn an_older_revision_never_replaces_a_newer_copy() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "Old", GITHUB));
    server.put(SCOPE, "a", &entry("a", "New", GITHUB));
    let mut sync = unlocked(&server).await;
    let old = json!({ "records": [{
        "collection": VAULT, "itemId": "a", "revision": 1, "deleted": false, "encryption": "e2ee",
        "keyVersion": 2, "payload": sealed_payload(SCOPE, "a", &entry("a", "Old", GITHUB)),
        "updatedAt": "x" }], "next": 10, "more": false });
    server.with(|s| s.changes_override = Some(old.to_string()));
    sync.sync(&server).await.expect("syncs");
    assert_eq!(sync.entries(SCOPE).next().unwrap().1["title"], "New");
}

#[tokio::test]
async fn a_conflict_the_phone_can_not_read_still_shows() {
    let server = Fake::new(vec![personal()]);
    server.put(SCOPE, "a", &entry("a", "GitHub", GITHUB));
    let mut sync = unlocked(&server).await;
    sync.save(SCOPE, entry("a", "Mine", GITHUB)).expect("saves");
    // Elsewhere it was written under a key this phone does not hold.
    server.store(
        SCOPE,
        VAULT,
        "a",
        false,
        "e2ee",
        Some(3),
        Some("{\"v\":1,\"shared\":null,\"sealed\":\"v1.a.b.c\"}".into()),
    );
    sync.sync(&server).await.expect("syncs");
    assert_eq!(sync.conflicts().len(), 1);
    assert!(!sync.conflicts()[0].readable);
    assert_eq!(sync.conflicts()[0].theirs, None);
}

#[tokio::test]
async fn an_entry_too_large_to_send_is_refused_when_saved() {
    let server = Fake::new(vec![personal()]);
    let mut sync = unlocked(&server).await;
    let mut huge = entry("big", "Big", GITHUB);
    huge.insert("notes".into(), json!("x".repeat(600 * 1024)));
    assert_eq!(sync.save(SCOPE, huge).err(), Some(SyncError::TooLarge));
}

fn keyless() -> Scope {
    Scope {
        id: SCOPE,
        team: None,
        can_write: true,
        epoch: 1,
        key_version: None,
        envelope: None,
    }
}

const CHEAP: KdfCost = KdfCost {
    log_n: 10,
    r: 8,
    p: 1,
};

#[tokio::test]
async fn an_account_with_no_key_gets_one_made_here_and_its_codes_go_out_under_it() {
    let server = Fake::new(vec![keyless()]);
    let mut sync = VaultSync::default();
    sync.sync(&server).await.expect("syncs");
    assert!(sync.has_no_key_yet(SCOPE));
    assert!(!sync.needs_key(SCOPE));
    let phrase = sync
        .set_up_key(&server, SCOPE, "violet lantern orbit 42", CHEAP)
        .await
        .expect("sets up");
    assert!(sync.has_key(SCOPE));
    assert!(!sync.has_no_key_yet(SCOPE));
    sync.save(SCOPE, entry("a", "GitHub", GITHUB))
        .expect("saves");
    sync.sync(&server).await.expect("syncs");
    // Another device opens it with the passphrase, or with the phrase the phone showed.
    let mut other = VaultSync::default();
    other.sync(&server).await.unwrap();
    other
        .unlock(&server, SCOPE, Unlock::Recovery(&phrase))
        .await
        .expect("the phrase opens it");
    other.sync(&server).await.unwrap();
    assert_eq!(other.entries(SCOPE).count(), 1);
    let mut third = VaultSync::default();
    third.sync(&server).await.unwrap();
    third
        .unlock(
            &server,
            SCOPE,
            Unlock::Passphrase("violet lantern orbit 42"),
        )
        .await
        .expect("the passphrase opens it");
}

#[tokio::test]
async fn a_key_is_never_made_over_one_that_exists() {
    let server = Fake::new(vec![personal()]);
    let mut sync = VaultSync::default();
    sync.sync(&server).await.unwrap();
    assert_eq!(
        sync.set_up_key(&server, SCOPE, "violet lantern orbit 42", CHEAP)
            .await
            .err(),
        Some(SyncError::KeyChanged)
    );
    // The server hid its key from the list, but still has it: its answer is kept to.
    let server = Fake::new(vec![keyless()]);
    let mut sync = VaultSync::default();
    sync.sync(&server).await.unwrap();
    server.with(|s| s.scopes[0].envelope = Some(vectors()["envelope"].clone()));
    assert_eq!(
        sync.set_up_key(&server, SCOPE, "violet lantern orbit 42", CHEAP)
            .await
            .err(),
        Some(SyncError::KeyChanged)
    );
    assert!(!sync.has_key(SCOPE));
}

#[tokio::test]
async fn a_team_key_is_not_made_on_the_phone() {
    let mut keyless_team = team(true);
    keyless_team.key_version = None;
    let server = Fake::new(vec![keyless(), keyless_team]);
    let mut sync = VaultSync::default();
    sync.sync(&server).await.unwrap();
    assert_eq!(
        sync.set_up_key(&server, TEAM_SCOPE, "violet lantern orbit 42", CHEAP)
            .await
            .err(),
        Some(SyncError::Forbidden)
    );
    assert!(server.0.lock().unwrap().scopes[1].envelope.is_none());
}

#[tokio::test]
async fn saving_never_moves_an_hotp_counter_back() {
    let server = Fake::new(vec![personal()]);
    let at = |c: u32| format!("otpauth://hotp/Bank:erin?secret=JBSWY3DPEHPK3PXP&counter={c}");
    server.put(SCOPE, "h", &entry("h", "Bank", &at(10)));
    let mut sync = unlocked(&server).await;
    // An edit made from an older copy, such as a rename that waited while a sync ran.
    sync.save(SCOPE, entry("h", "Renamed", &at(3)))
        .expect("saves");
    let (_, held) = sync.entries(SCOPE).next().unwrap();
    assert_eq!(held["title"], "Renamed");
    assert!(held["totpSecret"].as_str().unwrap().contains("counter=10"));
}
