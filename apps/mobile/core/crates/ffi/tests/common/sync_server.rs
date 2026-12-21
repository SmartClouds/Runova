//! The website's end-to-end sync routes (E182, E183), as the phone's Codes page meets them. Each
//! scope has its own key, wrapped as a computer wraps it, so the phone opens it with a passphrase
//! and every record goes over sealed, as on the real server.

use runova_ffi::backend::{RawReply, Refusal};
use runova_sync::keyring::unwrap_with_passphrase;
use runova_sync::keyring::{ItemPlace, KdfCost, ScopeKey, make_scope_key, read_envelope};
use runova_sync::wire::{Decoded, decode_record, encode_sealed_all};
use serde_json::{Map, Value, json};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::sync::Notify;

pub const VAULT: &str = "vault-entries";
pub const MINE: i64 = 7;
pub const TEAM: i64 = 8;
pub const PASSPHRASE: &str = "violet lantern orbit 42";
pub const TEAM_PASSPHRASE: &str = "copper meadow quartz 17";
const CHEAP: KdfCost = KdfCost {
    log_n: 10,
    r: 8,
    p: 1,
};

#[derive(Clone)]
pub struct Stored {
    pub scope: i64,
    pub item: String,
    pub revision: u64,
    pub deleted: bool,
    pub encryption: String,
    pub key_version: Option<u32>,
    pub payload: Option<String>,
}

pub struct Scope {
    pub id: i64,
    pub team: Option<i64>,
    pub name: String,
    pub can_write: bool,
    pub epoch: u64,
    pub key_version: Option<u32>,
    pub envelope: Option<Value>,
    /// The data key, as a computer holding it would.
    pub key: Option<ScopeKey>,
}

impl Scope {
    fn with_key(id: i64, team: Option<i64>, name: &str, passphrase: &str) -> Self {
        let made = make_scope_key(id, passphrase, 1, CHEAP).expect("a key");
        Scope {
            id,
            team,
            name: name.to_owned(),
            can_write: true,
            epoch: 1,
            key_version: Some(1),
            envelope: Some(made.envelope),
            key: Some(made.key),
        }
    }

    pub fn mine() -> Self {
        Self::with_key(MINE, None, "Personal", PASSPHRASE)
    }

    pub fn team(can_write: bool) -> Self {
        Scope {
            can_write,
            ..Self::with_key(TEAM, Some(3), "Design team", TEAM_PASSPHRASE)
        }
    }

    pub fn keyless() -> Self {
        Scope {
            id: MINE,
            team: None,
            name: "Personal".to_owned(),
            can_write: true,
            epoch: 1,
            key_version: None,
            envelope: None,
            key: None,
        }
    }
}

#[derive(Default)]
pub struct Server {
    pub scopes: Vec<Scope>,
    pub records: Vec<Stored>,
    pub revision: u64,
    /// Every body the phone sent.
    pub bodies: Vec<String>,
    /// Every request, as "METHOD path".
    pub asked: Vec<String>,
    /// The server's clock is this far ahead of the phone's.
    pub clock_ahead_ms: Option<i64>,
    /// A key sent is stored, but its answer never reaches the phone.
    pub lose_key_answer: bool,
}

#[derive(Default)]
pub struct SyncServer {
    pub state: Mutex<Server>,
    /// No answer comes, as with no network.
    pub down: AtomicBool,
    /// Requests wait at the door until `release`.
    held: AtomicBool,
    door: Notify,
    /// Only a key being stored waits, until `release_keys`.
    keys_held: AtomicBool,
    keys_door: Notify,
}

pub fn entry(id: &str, title: &str, link: &str) -> Map<String, Value> {
    json!({
        "id": id, "type": "login", "title": title, "tags": [], "favorite": false, "notes": "",
        "createdAt": 1, "updatedAt": 1, "username": "erin", "password": "S3ntinel-pass",
        "urls": [], "totpSecret": link, "passwordUpdatedAt": null,
    })
    .as_object()
    .cloned()
    .expect("object")
}

pub const GITHUB: &str = "otpauth://totp/GitHub:octocat?secret=JBSWY3DPEHPK3PXP&issuer=GitHub";

fn reply(status: u16, body: Value) -> RawReply {
    RawReply {
        status,
        body: body.to_string(),
        date_ms: None,
    }
}

fn query(path: &str, name: &str) -> Option<u64> {
    path.split_once('?')?
        .1
        .split('&')
        .find_map(|p| p.strip_prefix(&format!("{name}=")))?
        .parse()
        .ok()
}

fn dto(record: &Stored) -> Value {
    json!({
        "collection": VAULT, "itemId": record.item, "revision": record.revision,
        "deleted": record.deleted, "encryption": record.encryption,
        "keyVersion": record.key_version, "payload": record.payload,
        "updatedAt": "2026-12-21T10:00:00Z",
    })
}

impl SyncServer {
    pub fn new(scopes: Vec<Scope>) -> Self {
        let server = SyncServer::default();
        server.state.lock().unwrap().scopes = scopes;
        server
    }

    pub fn with(&self, change: impl FnOnce(&mut Server)) {
        change(&mut self.state.lock().unwrap());
    }

    pub fn hold(&self) {
        self.held.store(true, Ordering::SeqCst);
    }

    pub fn release(&self) {
        self.held.store(false, Ordering::SeqCst);
        self.door.notify_waiters();
    }

    pub fn hold_keys(&self) {
        self.keys_held.store(true, Ordering::SeqCst);
    }

    pub fn release_keys(&self) {
        self.keys_held.store(false, Ordering::SeqCst);
        self.keys_door.notify_waiters();
    }

    /// The scope's key as the server holds it, wrapped.
    pub fn envelope(&self, scope: i64) -> Option<Value> {
        let state = self.state.lock().unwrap();
        state
            .scopes
            .iter()
            .find(|s| s.id == scope)
            .and_then(|s| s.envelope.clone())
    }

    fn key_of(&self, scope: i64) -> ScopeKey {
        let state = self.state.lock().unwrap();
        let scope = state.scopes.iter().find(|s| s.id == scope).expect("scope");
        if let Some(key) = &scope.key {
            return key.clone();
        }
        // A key the phone made: opened as another device would, with the passphrase.
        let envelope = read_envelope(scope.envelope.as_ref().expect("a key")).unwrap();
        unwrap_with_passphrase(&envelope, PASSPHRASE, scope.id).expect("opens")
    }

    /// A record as a computer with the key writes it.
    pub fn put(&self, scope: i64, item: &str, value: &Map<String, Value>) {
        let key = self.key_of(scope);
        let payload = encode_sealed_all(
            &ItemPlace {
                scope_id: scope,
                collection: VAULT,
                item_id: item,
            },
            &key,
            &Map::new(),
            value,
        )
        .expect("encodes")
        .payload;
        self.store(scope, item, false, Some(key.version()), Some(payload));
    }

    pub fn remove(&self, scope: i64, item: &str) {
        self.store(scope, item, true, None, None);
    }

    fn store(
        &self,
        scope: i64,
        item: &str,
        deleted: bool,
        key_version: Option<u32>,
        payload: Option<String>,
    ) {
        let mut state = self.state.lock().unwrap();
        state.revision += 1;
        let revision = state.revision;
        state
            .records
            .retain(|r| !(r.scope == scope && r.item == item));
        state.records.push(Stored {
            scope,
            item: item.to_owned(),
            revision,
            deleted,
            encryption: if deleted { "none" } else { "e2ee" }.to_owned(),
            key_version,
            payload,
        });
    }

    /// The entry as a computer with the key opens it.
    pub fn opened(&self, scope: i64, item: &str) -> Option<Map<String, Value>> {
        let record = {
            let state = self.state.lock().unwrap();
            state
                .records
                .iter()
                .find(|r| r.scope == scope && r.item == item && !r.deleted)
                .cloned()?
        };
        let key = self.key_of(scope);
        match decode_record(
            &ItemPlace {
                scope_id: scope,
                collection: VAULT,
                item_id: item,
            },
            &record.encryption,
            record.key_version,
            record.payload.as_deref()?,
            |v| (v == key.version()).then_some(&key),
        ) {
            Ok(Decoded::Open { secret, .. }) => secret,
            _ => None,
        }
    }

    /// The ids of the live entries of a scope.
    pub fn items(&self, scope: i64) -> Vec<String> {
        let state = self.state.lock().unwrap();
        let mut items: Vec<String> = state
            .records
            .iter()
            .filter(|r| r.scope == scope && !r.deleted)
            .map(|r| r.item.clone())
            .collect();
        items.sort();
        items
    }

    pub async fn exchange(
        &self,
        method: &str,
        path: &str,
        body: Option<String>,
    ) -> Result<RawReply, Refusal> {
        if self.held.load(Ordering::SeqCst) {
            let opened = self.door.notified();
            if self.held.load(Ordering::SeqCst) {
                opened.await;
            }
        }
        let storing_key = method == "PUT" && path.ends_with("/keys/current");
        if storing_key && self.keys_held.load(Ordering::SeqCst) {
            let opened = self.keys_door.notified();
            if self.keys_held.load(Ordering::SeqCst) {
                opened.await;
            }
        }
        if self.down.load(Ordering::SeqCst) {
            return Err(Refusal::offline());
        }
        let mut answer = self.answer(method, path, body);
        if storing_key && self.state.lock().unwrap().lose_key_answer {
            return Err(Refusal::offline());
        }
        let ahead = self.state.lock().unwrap().clock_ahead_ms;
        answer.date_ms = ahead.map(|ahead| now_ms() + ahead);
        Ok(answer)
    }

    fn answer(&self, method: &str, path: &str, body: Option<String>) -> RawReply {
        let mut state = self.state.lock().unwrap();
        state.asked.push(format!("{method} {path}"));
        if let Some(body) = &body {
            state.bodies.push(body.clone());
        }
        let parts: Vec<&str> = path.split('?').next().unwrap_or("").split('/').collect();
        match (method, &parts[..]) {
            ("GET", ["", "api", "v1", "sync-scopes"]) => {
                let items: Vec<Value> = state
                    .scopes
                    .iter()
                    .map(|s| {
                        json!({
                            "id": s.id, "kind": if s.team.is_some() { "team" } else { "personal" },
                            "teamId": s.team, "name": s.name, "canWrite": s.can_write,
                            "canManage": s.can_write, "latestRevision": state.revision,
                            "epoch": s.epoch, "keyVersion": s.key_version,
                            "policy": { "servers": false, "environments": false, "everything": false },
                        })
                    })
                    .collect();
                reply(200, json!({ "items": items }))
            }
            ("GET", ["", "api", "v1", "sync-scopes", id, "keys", "current"]) => {
                let id: i64 = id.parse().unwrap();
                match state.scopes.iter().find(|s| s.id == id) {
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
                let scope = state.scopes.iter_mut().find(|s| s.id == id).unwrap();
                if scope.envelope.is_some() {
                    return reply(409, json!({ "title": "This scope already has a key." }));
                }
                scope.key_version = Some(sent["version"].as_u64().unwrap() as u32);
                scope.envelope = Some(sent["envelope"].clone());
                RawReply {
                    status: 204,
                    body: String::new(),
                    date_ms: None,
                }
            }
            ("GET", ["", "api", "v1", "sync-scopes", id, "changes"]) => {
                let id: i64 = id.parse().unwrap();
                let since = query(path, "since").unwrap_or(0);
                let limit = query(path, "limit").unwrap_or(500) as usize;
                let mut list: Vec<&Stored> = state
                    .records
                    .iter()
                    .filter(|r| r.scope == id && r.revision > since)
                    .collect();
                list.sort_by_key(|r| r.revision);
                let more = list.len() > limit;
                list.truncate(limit);
                let next = list.last().map_or(since, |r| r.revision);
                let records: Vec<Value> = list.into_iter().map(dto).collect();
                reply(
                    200,
                    json!({ "records": records, "next": next, "more": more }),
                )
            }
            ("POST", ["", "api", "v1", "sync-scopes", id, "records"]) => {
                let id: i64 = id.parse().unwrap();
                let scope = state.scopes.iter().find(|s| s.id == id).unwrap();
                if !scope.can_write {
                    return reply(403, json!({ "title": "Viewer" }));
                }
                let current = scope.key_version;
                let body: Value = serde_json::from_str(body.as_deref().unwrap()).unwrap();
                let mut accepted = Vec::new();
                let mut conflicts = Vec::new();
                for record in body["records"].as_array().unwrap() {
                    let item = record["itemId"].as_str().unwrap().to_owned();
                    let key_version = record["keyVersion"].as_u64().map(|v| v as u32);
                    if record["encryption"] == "e2ee" && key_version != current {
                        return reply(409, json!({ "title": "The key changed" }));
                    }
                    let stored = state
                        .records
                        .iter()
                        .find(|r| r.scope == id && r.item == item)
                        .cloned();
                    let base = record["baseRevision"].as_u64().unwrap();
                    if stored.as_ref().map_or(0, |r| r.revision) != base {
                        conflicts.push(dto(stored.as_ref().unwrap()));
                        continue;
                    }
                    state.revision += 1;
                    let revision = state.revision;
                    state.records.retain(|r| !(r.scope == id && r.item == item));
                    state.records.push(Stored {
                        scope: id,
                        item: item.clone(),
                        revision,
                        deleted: record["deleted"].as_bool().unwrap(),
                        encryption: record["encryption"].as_str().unwrap().to_owned(),
                        key_version,
                        payload: record["payload"].as_str().map(str::to_owned),
                    });
                    accepted
                        .push(json!({ "collection": VAULT, "itemId": item, "revision": revision }));
                }
                reply(200, json!({ "accepted": accepted, "conflicts": conflicts }))
            }
            _ => reply(404, json!({ "title": "Not here" })),
        }
    }
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64
}
