//! The website's sync routes (`docs/website/api-contract.md`, Sync), behind a transport the app
//! gives: the phone's own HTTP client with its account token, or a fake in tests. Every answer is
//! capped in size before it is read, and read strictly: a server that sends something else is
//! refused rather than half understood.

use crate::keyring::KeyError;
use crate::wire::WireError;
use async_trait::async_trait;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use thiserror::Error;

/// The largest answer read: a page of `PAGE_LIMIT` records of up to 1 MB each, and some room.
pub const MAX_REPLY_BYTES: usize = 32 * 1024 * 1024;
/// Records asked for per page. Small, so a page of large records still fits `MAX_REPLY_BYTES`.
pub const PAGE_LIMIT: usize = 25;
/// The most records the server takes in one push.
pub const PUSH_LIMIT: usize = 100;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reply {
    pub status: u16,
    pub body: String,
    /// The server's clock from its `Date` header, in ms since 1970, when there was one.
    pub date_ms: Option<i64>,
}

#[derive(Debug, Error, Clone, PartialEq, Eq)]
#[error("{0}")]
pub struct TransportError(pub String);

#[async_trait]
pub trait SyncTransport: Send + Sync {
    /// `path` starts with `/api/v1/`. The transport adds the account's token and should stop
    /// reading an answer past `MAX_REPLY_BYTES`.
    async fn request(
        &self,
        method: &str,
        path: &str,
        body: Option<String>,
    ) -> Result<Reply, TransportError>;
}

#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum SyncError {
    #[error("No connection to Runova.")]
    Offline,
    #[error("Signed out.")]
    SignedOut,
    #[error("This account may not do that.")]
    Forbidden,
    #[error("That is gone from the account.")]
    Gone,
    #[error("The encryption key changed. Type the passphrase again.")]
    KeyChanged,
    #[error("Too much to read at once.")]
    TooLarge,
    #[error("Runova is busy. Try again in a minute.")]
    Busy,
    #[error("Runova could not do that right now ({0}).")]
    Server(u16),
    #[error("An answer from the server that is not in the sync format.")]
    Malformed,
    #[error("This needs the encryption passphrase first.")]
    NeedsKey,
    #[error("There is no encryption key on this account yet.")]
    NoKeyYet,
    #[error("You can read these codes but not change them.")]
    ReadOnly,
    #[error("The server sent an older key or history than this phone already knows.")]
    Downgrade,
    #[error("That code is not here any more.")]
    NotFound,
    #[error("It is already there.")]
    SameScope,
    #[error(transparent)]
    Key(#[from] KeyError),
    #[error(transparent)]
    Wire(#[from] WireError),
}

/// A scope as the server describes it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScopeInfo {
    pub id: i64,
    pub team_id: Option<i64>,
    pub name: String,
    pub can_write: bool,
    pub epoch: u64,
    pub key_version: Option<u32>,
}

/// A record as the server stores it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecordDto {
    pub collection: String,
    pub item_id: String,
    pub revision: u64,
    pub deleted: bool,
    pub encryption: String,
    pub key_version: Option<u32>,
    pub payload: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Page {
    pub records: Vec<RecordDto>,
    pub next: u64,
    pub more: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PushRecord {
    pub collection: String,
    pub item_id: String,
    pub base_revision: u64,
    pub deleted: bool,
    pub key_version: u32,
    pub payload: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Pushed {
    /// `(collection, item id, revision)` of each record written.
    pub accepted: Vec<(String, String, u64)>,
    /// The stored copy of each record that had moved on since its base revision.
    pub conflicts: Vec<RecordDto>,
}

/// The largest key answer read: an envelope is a few hundred bytes.
const MAX_KEY_REPLY_BYTES: usize = 64 * 1024;

async fn exchange(
    transport: &dyn SyncTransport,
    method: &str,
    path: &str,
    body: Option<Value>,
    max_bytes: usize,
) -> Result<Reply, SyncError> {
    let reply = transport
        .request(method, path, body.map(|b| b.to_string()))
        .await
        .map_err(|_| SyncError::Offline)?;
    if reply.body.len() > max_bytes {
        return Err(SyncError::TooLarge);
    }
    match reply.status {
        200..=299 => {}
        401 => return Err(SyncError::SignedOut),
        403 => return Err(SyncError::Forbidden),
        404 => return Err(SyncError::Gone),
        409 => return Err(SyncError::KeyChanged),
        413 => return Err(SyncError::TooLarge),
        429 => return Err(SyncError::Busy),
        status => return Err(SyncError::Server(status)),
    }
    Ok(reply)
}

async fn call<T: DeserializeOwned>(
    transport: &dyn SyncTransport,
    method: &str,
    path: &str,
    body: Option<Value>,
    max_bytes: usize,
) -> Result<(T, Option<i64>), SyncError> {
    let reply = exchange(transport, method, path, body, max_bytes).await?;
    // Read straight into the shapes below, so an answer of any other shape fails at its first
    // wrong value instead of being built up in memory first.
    let value = serde_json::from_str(&reply.body).map_err(|_| SyncError::Malformed)?;
    Ok((value, reply.date_ms))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScopeRaw {
    id: i64,
    team_id: Option<i64>,
    name: String,
    can_write: bool,
    epoch: u64,
    key_version: Option<u32>,
}

#[derive(Deserialize)]
struct ScopesRaw {
    items: Vec<ScopeRaw>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecordRaw {
    collection: String,
    item_id: String,
    revision: u64,
    deleted: bool,
    encryption: String,
    key_version: Option<u32>,
    payload: Option<String>,
}

#[derive(Deserialize)]
struct PageRaw {
    records: Vec<RecordRaw>,
    next: u64,
    more: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AcceptedRaw {
    collection: String,
    item_id: String,
    revision: u64,
}

#[derive(Deserialize)]
struct PushedRaw {
    accepted: Vec<AcceptedRaw>,
    conflicts: Vec<RecordRaw>,
}

#[derive(Deserialize)]
struct KeyRaw {
    envelope: Value,
}

fn key_version(version: Option<u32>) -> Result<Option<u32>, SyncError> {
    match version {
        Some(0) => Err(SyncError::Malformed),
        other => Ok(other),
    }
}

fn record_of(raw: RecordRaw) -> Result<RecordDto, SyncError> {
    Ok(RecordDto {
        collection: raw.collection,
        item_id: raw.item_id,
        revision: raw.revision,
        deleted: raw.deleted,
        encryption: raw.encryption,
        key_version: key_version(raw.key_version)?,
        payload: raw.payload,
    })
}

/// The account's scopes, and the server's clock when it said.
pub async fn scopes(
    transport: &dyn SyncTransport,
) -> Result<(Vec<ScopeInfo>, Option<i64>), SyncError> {
    let (raw, date): (ScopesRaw, _) = call(
        transport,
        "GET",
        "/api/v1/sync-scopes",
        None,
        MAX_REPLY_BYTES,
    )
    .await?;
    let scopes = raw
        .items
        .into_iter()
        .map(|s| {
            Ok(ScopeInfo {
                id: s.id,
                team_id: s.team_id,
                name: s.name,
                can_write: s.can_write,
                epoch: s.epoch,
                key_version: key_version(s.key_version)?,
            })
        })
        .collect::<Result<_, SyncError>>()?;
    Ok((scopes, date))
}

/// The scope's wrapped key, or None when it has none yet.
pub async fn current_key(
    transport: &dyn SyncTransport,
    scope_id: i64,
) -> Result<Option<Value>, SyncError> {
    let path = format!("/api/v1/sync-scopes/{scope_id}/keys/current");
    match call::<KeyRaw>(transport, "GET", &path, None, MAX_KEY_REPLY_BYTES).await {
        Ok((raw, _)) if raw.envelope.is_object() => Ok(Some(raw.envelope)),
        Ok(_) => Err(SyncError::Malformed),
        Err(SyncError::Gone) => Ok(None),
        Err(error) => Err(error),
    }
}

pub async fn changes(
    transport: &dyn SyncTransport,
    scope_id: i64,
    since: u64,
) -> Result<Page, SyncError> {
    let path = format!("/api/v1/sync-scopes/{scope_id}/changes?since={since}&limit={PAGE_LIMIT}");
    let (raw, _): (PageRaw, _) = call(transport, "GET", &path, None, MAX_REPLY_BYTES).await?;
    if raw.records.len() > PAGE_LIMIT {
        return Err(SyncError::Malformed);
    }
    Ok(Page {
        records: raw
            .records
            .into_iter()
            .map(record_of)
            .collect::<Result<_, _>>()?,
        next: raw.next,
        more: raw.more,
    })
}

pub async fn push(
    transport: &dyn SyncTransport,
    scope_id: i64,
    records: &[PushRecord],
) -> Result<Pushed, SyncError> {
    let body = json!({
        "records": records
            .iter()
            .map(|r| json!({
                "collection": r.collection,
                "itemId": r.item_id,
                "baseRevision": r.base_revision,
                "deleted": r.deleted,
                // A delete carries nothing to seal, as the desktop sends it.
                "encryption": if r.deleted { "none" } else { "e2ee" },
                "keyVersion": if r.deleted { None } else { Some(r.key_version) },
                "payload": r.payload,
            }))
            .collect::<Vec<_>>(),
    });
    let path = format!("/api/v1/sync-scopes/{scope_id}/records");
    let (raw, _): (PushedRaw, _) =
        call(transport, "POST", &path, Some(body), MAX_REPLY_BYTES).await?;
    Ok(Pushed {
        accepted: raw
            .accepted
            .into_iter()
            .map(|a| (a.collection, a.item_id, a.revision))
            .collect(),
        conflicts: raw
            .conflicts
            .into_iter()
            .map(record_of)
            .collect::<Result<_, _>>()?,
    })
}

/// Stores a scope's first key. The server answers 409 when it has one already, and that answer is
/// kept to: a key is never made over another.
pub async fn put_key(
    transport: &dyn SyncTransport,
    scope_id: i64,
    version: u32,
    envelope: &Value,
) -> Result<(), SyncError> {
    let path = format!("/api/v1/sync-scopes/{scope_id}/keys/current");
    let body = json!({ "version": version, "envelope": envelope });
    exchange(transport, "PUT", &path, Some(body), MAX_KEY_REPLY_BYTES)
        .await
        .map(|_| ())
}
