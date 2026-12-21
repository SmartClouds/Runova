//! The Vault's codes on the phone (E182): the `vault-entries` collection of each scope the
//! account can see, kept like a computer keeps it, but only for the entries that have an
//! authenticator key. An entry is kept whole, password included, so an edit made here sends
//! back everything it holds; the phone only ever draws its code.
//!
//! The rules a server can not bend:
//! - entries only travel sealed whole, under the key of exactly the scope's current version, and
//!   with no key nothing goes;
//! - a record opens only at the place it was asked for, and one that does not is refused while the
//!   last good copy stays;
//! - within an epoch the key version never goes back or away, and an epoch never goes back; a new
//!   epoch forgets every key of the old one;
//! - a scope that is gone takes its keys and entries with it;
//! - what the server answers is capped (pages per sync, bytes per entry and per scope, ids it
//!   could never have given) and a push answer only counts for what was sent;
//! - an HOTP counter never goes back (`runova_otp::keep_higher_otp_counter`).

use crate::client::{self, PUSH_LIMIT, PushRecord, RecordDto, ScopeInfo, SyncError, SyncTransport};
use crate::keyring::{
    ItemPlace, KdfCost, MadeKey, ScopeKey, make_scope_key, read_envelope, unwrap_with_passphrase,
    unwrap_with_recovery,
};
use crate::wire::{Decoded, decode_record, encode_sealed_all};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use runova_otp::keep_higher_otp_counter;
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use zeroize::Zeroizing;

pub const COLLECTION: &str = "vault-entries";
/// The most codes kept per scope, and the most ids remembered as waiting or refused.
pub const MAX_HELD: usize = 5000;
/// The largest entry kept or sent. The desktop's own limits keep real entries far below it.
pub const MAX_ENTRY_BYTES: usize = 512 * 1024;
/// The most a scope's entries may take together in the phone's secure store.
pub const MAX_SCOPE_BYTES: usize = 16 * 1024 * 1024;
/// Pages read per scope in one sync. A feed longer than this carries on at the next sync.
pub const MAX_PAGES: usize = 200;
const STATE_FORMAT: u64 = 1;

pub type Entry = Map<String, Value>;

/// How the person opens a scope's key.
#[derive(Clone, Copy)]
pub enum Unlock<'a> {
    Passphrase(&'a str),
    Recovery(&'a str),
}

impl fmt::Debug for Unlock<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Unlock::Passphrase(_) => "Passphrase(<hidden>)",
            Unlock::Recovery(_) => "Recovery(<hidden>)",
        })
    }
}

#[derive(Clone, PartialEq)]
struct Held {
    /// The server's revision this copy is based on; 0 for one the server has never had.
    revision: u64,
    /// None for a delete made here and not sent yet.
    entry: Option<Entry>,
    /// Changed here and not sent yet.
    pending: bool,
    /// What the entry takes in the store, counted against `MAX_SCOPE_BYTES`.
    size: usize,
}

impl Held {
    fn new(revision: u64, entry: Option<Entry>, pending: bool) -> Self {
        let size = entry.as_ref().map_or(0, entry_size);
        Self {
            revision,
            entry,
            pending,
            size,
        }
    }
}

#[derive(Clone)]
struct ScopeState {
    info: ScopeInfo,
    keys: BTreeMap<u32, ScopeKey>,
    /// The highest key version the server has listed in this epoch.
    max_key_version: Option<u32>,
    cursor: u64,
    held: BTreeMap<String, Held>,
    /// Records sealed with a key this phone does not hold.
    waiting: BTreeSet<String>,
    /// Records that did not open where they were asked for, or came in the clear.
    refused: BTreeSet<String>,
}

impl ScopeState {
    fn new(info: ScopeInfo) -> Self {
        Self {
            max_key_version: info.key_version,
            info,
            keys: BTreeMap::new(),
            cursor: 0,
            held: BTreeMap::new(),
            waiting: BTreeSet::new(),
            refused: BTreeSet::new(),
        }
    }

    /// The key of exactly the version the server lists now, never an older one.
    fn current_key(&self) -> Option<&ScopeKey> {
        self.keys.get(&self.info.key_version?)
    }

    fn held_bytes(&self) -> usize {
        self.held.values().map(|h| h.size).sum()
    }

    fn fits(&self, id: &str, size: usize) -> bool {
        let replaced = self.held.get(id).map_or(0, |h| h.size);
        let count_ok = self.held.contains_key(id) || self.held.len() < MAX_HELD;
        count_ok
            && size <= MAX_ENTRY_BYTES
            && self.held_bytes() - replaced + size <= MAX_SCOPE_BYTES
    }

    fn mark(set: &mut BTreeSet<String>, id: &str) {
        if set.len() < MAX_HELD {
            set.insert(id.to_owned());
        }
    }

    /// Marks an entry deleted here, to go out at the next sync.
    fn tombstone(&mut self, id: &str) {
        let Some(held) = self.held.get_mut(id) else {
            return;
        };
        if held.revision == 0 {
            self.held.remove(id);
        } else {
            *held = Held::new(held.revision, None, true);
        }
    }
}

/// An item changed both here and elsewhere, waiting for the person to pick.
#[derive(Clone, PartialEq)]
pub struct Conflict {
    pub scope_id: i64,
    pub item_id: String,
    /// The other copy; None when it was deleted there, or can not be read here.
    pub theirs: Option<Entry>,
    /// False when the other copy is sealed with a key this phone does not hold.
    pub readable: bool,
    pub revision: u64,
}

/// An entry on its way from one scope to another. It leaves the old scope only once the new one
/// has taken it, so nothing is lost when the write there fails or clashes.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Move {
    from: i64,
    to: i64,
    item_id: String,
}

#[derive(Clone, Default)]
pub struct VaultSync {
    scopes: BTreeMap<i64, ScopeState>,
    conflicts: Vec<Conflict>,
    moves: Vec<Move>,
    clock_offset_ms: Option<i64>,
}

// Debug output names what is there, never what an entry holds.
impl fmt::Debug for Held {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Held")
            .field("revision", &self.revision)
            .field("pending", &self.pending)
            .field("deleted", &self.entry.is_none())
            .finish()
    }
}

impl fmt::Debug for ScopeState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ScopeState")
            .field("info", &self.info)
            .field("keys", &self.keys.keys().collect::<Vec<_>>())
            .field("cursor", &self.cursor)
            .field("held", &self.held)
            .field("waiting", &self.waiting.len())
            .field("refused", &self.refused.len())
            .finish()
    }
}

impl fmt::Debug for Conflict {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Conflict")
            .field("scope_id", &self.scope_id)
            .field("item_id", &self.item_id)
            .field("theirs", &self.theirs.as_ref().map(|_| "<hidden>"))
            .field("readable", &self.readable)
            .field("revision", &self.revision)
            .finish()
    }
}

impl fmt::Debug for VaultSync {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("VaultSync")
            .field("scopes", &self.scopes)
            .field("conflicts", &self.conflicts)
            .field("moves", &self.moves)
            .finish()
    }
}

fn has_code(entry: &Entry) -> bool {
    entry.get("type").and_then(Value::as_str) == Some("login")
        && entry
            .get("totpSecret")
            .and_then(Value::as_str)
            .is_some_and(|key| !key.trim().is_empty())
}

/// The server's rule for item ids: 1 to 64 letters, digits, `.`, `:`, `-` or `_`.
fn valid_item_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b':' | b'-' | b'_'))
}

fn entry_size(entry: &Entry) -> usize {
    serde_json::to_string(entry).map_or(usize::MAX, |text| Zeroizing::new(text).len())
}

fn totp_of(entry: &Entry) -> &str {
    entry
        .get("totpSecret")
        .and_then(Value::as_str)
        .unwrap_or("")
}

/// `theirs` with the higher HOTP counter of the two, and whether that changed it.
fn with_higher_counter(local: Option<&Entry>, mut theirs: Entry) -> (Entry, bool) {
    let Some(local) = local else {
        return (theirs, false);
    };
    let kept = keep_higher_otp_counter(totp_of(local), totp_of(&theirs));
    if kept == totp_of(&theirs) {
        return (theirs, false);
    }
    theirs.insert("totpSecret".into(), Value::from(kept));
    (theirs, true)
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

impl VaultSync {
    /// A state made on the phone alone and never synced: the demo's sample codes. Each scope comes
    /// with its key and the entries it holds.
    pub fn offline(scopes: Vec<(ScopeInfo, ScopeKey, Vec<Entry>)>) -> Self {
        let mut sync = VaultSync::default();
        for (info, key, entries) in scopes {
            let mut scope = ScopeState::new(info);
            scope.keys.insert(key.version(), key);
            for entry in entries {
                if let Some(id) = entry.get("id").and_then(Value::as_str).map(str::to_owned) {
                    scope.held.insert(id, Held::new(1, Some(entry), false));
                }
            }
            sync.scopes.insert(scope.info.id, scope);
        }
        sync
    }

    /// The scopes the account can see, as the last sync found them.
    pub fn scopes(&self) -> impl Iterator<Item = &ScopeInfo> {
        self.scopes.values().map(|s| &s.info)
    }

    fn moving(&self, scope_id: i64, item_id: &str) -> bool {
        self.moves
            .iter()
            .any(|m| m.from == scope_id && m.item_id == item_id)
    }

    /// The codes of a scope, by item id. One on its way to another scope shows only there.
    pub fn entries(&self, scope_id: i64) -> impl Iterator<Item = (&str, &Entry)> {
        self.scopes
            .get(&scope_id)
            .into_iter()
            .flat_map(|s| s.held.iter())
            .filter(move |(id, _)| !self.moving(scope_id, id))
            .filter_map(|(id, held)| held.entry.as_ref().map(|e| (id.as_str(), e)))
    }

    pub fn has_key(&self, scope_id: i64) -> bool {
        self.scopes
            .get(&scope_id)
            .is_some_and(|s| s.current_key().is_some())
    }

    /// The scope has a key on the account that this phone does not hold.
    pub fn needs_key(&self, scope_id: i64) -> bool {
        self.scopes
            .get(&scope_id)
            .is_some_and(|s| s.info.key_version.is_some() && s.current_key().is_none())
    }

    /// The account has no key for this scope at all yet: nothing can be synced until one is made.
    pub fn has_no_key_yet(&self, scope_id: i64) -> bool {
        self.scopes
            .get(&scope_id)
            .is_some_and(|s| s.info.key_version.is_none() && s.max_key_version.is_none())
    }

    /// Records this phone could not open for want of a key.
    pub fn waiting_for_key(&self, scope_id: i64) -> usize {
        self.scopes.get(&scope_id).map_or(0, |s| s.waiting.len())
    }

    /// Records refused: changed, moved, sent in the clear, or too large.
    pub fn refused(&self, scope_id: i64) -> usize {
        self.scopes.get(&scope_id).map_or(0, |s| s.refused.len())
    }

    pub fn conflicts(&self) -> &[Conflict] {
        &self.conflicts
    }

    /// How far the server's clock is ahead of the phone's, from the last sync. The server sets
    /// it, so it is only ever shown as a warning, never used to change a code.
    pub fn clock_offset_ms(&self) -> Option<i64> {
        self.clock_offset_ms
    }

    /// Holds a scope's key opened elsewhere (a team key typed on another screen, or tests).
    pub fn set_key(&mut self, scope_id: i64, key: ScopeKey) {
        if let Some(scope) = self.scopes.get_mut(&scope_id) {
            scope.keys.insert(key.version(), key);
            // Read the feed again from the start: what waited for this key can open now.
            scope.cursor = 0;
        }
    }

    /// Opens the scope's key from the server with what the person typed.
    pub async fn unlock(
        &mut self,
        transport: &dyn SyncTransport,
        scope_id: i64,
        how: Unlock<'_>,
    ) -> Result<(), SyncError> {
        let scope = self.scopes.get(&scope_id).ok_or(SyncError::NotFound)?;
        let floor = scope.max_key_version.max(scope.info.key_version);
        let envelope = client::current_key(transport, scope_id)
            .await?
            .ok_or(SyncError::NoKeyYet)?;
        let envelope = read_envelope(&envelope)?;
        if floor.is_some_and(|floor| envelope.version() < floor) {
            return Err(SyncError::Downgrade);
        }
        let key = match how {
            Unlock::Passphrase(text) => {
                // scrypt takes a while and its cost is the server's to pick, within bounds: off
                // the async threads.
                let text = Zeroizing::new(text.to_owned());
                tokio::task::spawn_blocking(move || {
                    unwrap_with_passphrase(&envelope, &text, scope_id)
                })
                .await
                .map_err(|_| SyncError::Server(0))??
            }
            Unlock::Recovery(text) => unwrap_with_recovery(&envelope, text, scope_id)?,
        };
        self.set_key(scope_id, key);
        Ok(())
    }

    /// Makes the first key of the account's own scope, stores it wrapped on the server and holds
    /// it. Returns the recovery phrase, to be shown once. Refused for a team (made by its owner on
    /// a computer) and whenever the server has a key already.
    pub async fn set_up_key(
        &mut self,
        transport: &dyn SyncTransport,
        scope_id: i64,
        passphrase: &str,
        cost: KdfCost,
    ) -> Result<Zeroizing<String>, SyncError> {
        let made = self
            .make_first_key(transport, scope_id, passphrase, cost)
            .await?;
        self.store_first_key(transport, scope_id, &made).await?;
        Ok(made.recovery_phrase)
    }

    /// The first step of `set_up_key`: a new key for the account's own scope, made only when the
    /// server says once more that it has none. Nothing is stored or held yet, so the caller can
    /// keep the recovery phrase before the key reaches the server.
    pub async fn make_first_key(
        &self,
        transport: &dyn SyncTransport,
        scope_id: i64,
        passphrase: &str,
        cost: KdfCost,
    ) -> Result<MadeKey, SyncError> {
        let scope = self.scopes.get(&scope_id).ok_or(SyncError::NotFound)?;
        if scope.info.team_id.is_some() || !scope.info.can_write {
            return Err(SyncError::Forbidden);
        }
        if !self.has_no_key_yet(scope_id) {
            return Err(SyncError::KeyChanged);
        }
        // Asked again just before: a list that left a key out must not fork the account.
        if client::current_key(transport, scope_id).await?.is_some() {
            return Err(SyncError::KeyChanged);
        }
        let passphrase = Zeroizing::new(passphrase.to_owned());
        let made =
            tokio::task::spawn_blocking(move || make_scope_key(scope_id, &passphrase, 1, cost))
                .await
                .map_err(|_| SyncError::Server(0))??;
        Ok(made)
    }

    /// The second step: stores the made key on the server and holds it. Sending the same key
    /// again is safe. When the answer is lost, or the server says it has a key, the server is asked
    /// which key it holds: if it is this one, it was stored.
    pub async fn store_first_key(
        &mut self,
        transport: &dyn SyncTransport,
        scope_id: i64,
        made: &MadeKey,
    ) -> Result<(), SyncError> {
        let scope = self.scopes.get(&scope_id).ok_or(SyncError::NotFound)?;
        if scope.info.team_id.is_some() || !scope.info.can_write {
            return Err(SyncError::Forbidden);
        }
        if let Err(error) = client::put_key(transport, scope_id, 1, &made.envelope).await {
            let ours = match client::current_key(transport, scope_id).await {
                Ok(Some(held)) => held == made.envelope,
                _ => false,
            };
            if !ours {
                return Err(error);
            }
        }
        if let Some(scope) = self.scopes.get_mut(&scope_id) {
            scope.info.key_version = Some(1);
            scope.max_key_version = Some(1);
            scope.keys.insert(1, made.key.clone());
        }
        Ok(())
    }

    fn writable(&mut self, scope_id: i64) -> Result<&mut ScopeState, SyncError> {
        let scope = self.scopes.get_mut(&scope_id).ok_or(SyncError::NotFound)?;
        if !scope.info.can_write {
            return Err(SyncError::ReadOnly);
        }
        if scope.current_key().is_none() {
            return Err(SyncError::NeedsKey);
        }
        Ok(scope)
    }

    /// Adds or changes an entry here. It goes out at the next sync.
    pub fn save(&mut self, scope_id: i64, entry: Entry) -> Result<(), SyncError> {
        let id = entry
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| valid_item_id(id))
            .ok_or(SyncError::Malformed)?
            .to_owned();
        let scope = self.writable(scope_id)?;
        let held = scope.held.get(&id).and_then(|h| h.entry.as_ref());
        let (entry, _) = with_higher_counter(held, entry);
        let size = entry_size(&entry);
        if !scope.fits(&id, size) {
            return Err(SyncError::TooLarge);
        }
        let revision = scope.held.get(&id).map_or(0, |h| h.revision);
        scope
            .held
            .insert(id, Held::new(revision, Some(entry), true));
        Ok(())
    }

    pub fn delete(&mut self, scope_id: i64, item_id: &str) -> Result<(), SyncError> {
        let scope = self.writable(scope_id)?;
        if !scope.held.contains_key(item_id) {
            return Err(SyncError::NotFound);
        }
        scope.tombstone(item_id);
        self.moves
            .retain(|m| !(m.item_id == item_id && (m.from == scope_id || m.to == scope_id)));
        Ok(())
    }

    /// Moves an entry to another scope: shares it with a team, or takes it back. It is written to
    /// the new scope first and deleted from the old one only once the new one has taken it.
    pub fn move_entry(&mut self, from: i64, to: i64, item_id: &str) -> Result<(), SyncError> {
        if from == to {
            return Err(SyncError::SameScope);
        }
        if self.moving(from, item_id) {
            return Err(SyncError::NotFound);
        }
        self.writable(to)?;
        let entry = self
            .writable(from)?
            .held
            .get(item_id)
            .and_then(|h| h.entry.clone())
            .ok_or(SyncError::NotFound)?;
        self.save(to, entry)?;
        self.moves.push(Move {
            from,
            to,
            item_id: item_id.to_owned(),
        });
        Ok(())
    }

    pub fn keep_mine(&mut self, scope_id: i64, item_id: &str) -> Result<(), SyncError> {
        let conflict = self.take_conflict(scope_id, item_id)?;
        let scope = self.scopes.get_mut(&scope_id).ok_or(SyncError::NotFound)?;
        let held = scope.held.get_mut(item_id).ok_or(SyncError::NotFound)?;
        held.revision = conflict.revision;
        held.pending = true;
        Ok(())
    }

    pub fn take_theirs(&mut self, scope_id: i64, item_id: &str) -> Result<(), SyncError> {
        let conflict = self.take_conflict(scope_id, item_id)?;
        let scope = self.scopes.get_mut(&scope_id).ok_or(SyncError::NotFound)?;
        match conflict.theirs {
            Some(theirs) if has_code(&theirs) => {
                let local = scope.held.get(item_id).and_then(|h| h.entry.as_ref());
                let (entry, raised) = with_higher_counter(local, theirs);
                scope.held.insert(
                    item_id.to_owned(),
                    Held::new(conflict.revision, Some(entry), raised),
                );
            }
            _ => {
                scope.held.remove(item_id);
            }
        }
        self.moves
            .retain(|m| !(m.item_id == item_id && (m.to == scope_id || m.from == scope_id)));
        Ok(())
    }

    fn take_conflict(&mut self, scope_id: i64, item_id: &str) -> Result<Conflict, SyncError> {
        let at = self
            .conflicts
            .iter()
            .position(|c| c.scope_id == scope_id && c.item_id == item_id)
            .ok_or(SyncError::NotFound)?;
        Ok(self.conflicts.remove(at))
    }

    fn add_conflict(&mut self, conflict: Conflict) {
        self.conflicts
            .retain(|c| !(c.scope_id == conflict.scope_id && c.item_id == conflict.item_id));
        self.conflicts.push(conflict);
    }

    fn in_conflict(&self, scope_id: i64, item_id: &str) -> bool {
        self.conflicts
            .iter()
            .any(|c| c.scope_id == scope_id && c.item_id == item_id)
    }

    /// Reads what changed on the server and sends what changed here.
    pub async fn sync(&mut self, transport: &dyn SyncTransport) -> Result<(), SyncError> {
        let (scopes, date) = client::scopes(transport).await?;
        if let Some(date) = date {
            self.clock_offset_ms = Some(date - now_ms());
        }
        // Checked for every scope before anything changes, so a refused answer forgets nothing.
        for info in &scopes {
            if let Some(known) = self.scopes.get(&info.id) {
                if info.epoch < known.info.epoch {
                    return Err(SyncError::Downgrade);
                }
                let same_epoch = info.epoch == known.info.epoch;
                let went_back = match (info.key_version, known.max_key_version) {
                    (None, Some(_)) => true,
                    (Some(new), Some(max)) => new < max,
                    _ => false,
                };
                if same_epoch && went_back {
                    return Err(SyncError::Downgrade);
                }
            }
        }
        let seen: BTreeSet<i64> = scopes.iter().map(|s| s.id).collect();
        // A scope the account can not see any more takes its keys and codes with it.
        self.scopes.retain(|id, _| seen.contains(id));
        self.conflicts.retain(|c| seen.contains(&c.scope_id));
        self.moves
            .retain(|m| seen.contains(&m.from) && seen.contains(&m.to));
        for info in scopes {
            let id = info.id;
            let scope = self
                .scopes
                .entry(id)
                .or_insert_with(|| ScopeState::new(info.clone()));
            let new_epoch = info.epoch > scope.info.epoch;
            if new_epoch {
                // Everything was deleted on the server, its key too, perhaps: forget the old
                // keys and send back what this phone holds once there is a key again.
                scope.keys.clear();
                scope.max_key_version = None;
                scope.cursor = 0;
                scope.held.retain(|_, held| held.entry.is_some());
                for held in scope.held.values_mut() {
                    held.revision = 0;
                    held.pending = true;
                }
                scope.waiting.clear();
                scope.refused.clear();
            }
            scope.max_key_version = scope.max_key_version.max(info.key_version);
            scope.info = info;
            if new_epoch {
                self.conflicts.retain(|c| c.scope_id != id);
                self.moves.retain(|m| m.from != id && m.to != id);
            }
        }
        let ids: Vec<i64> = self.scopes.keys().copied().collect();
        for id in &ids {
            self.pull(transport, *id).await?;
        }
        // Writes first, then deletes, so an entry moved to a team is never only deleted.
        for deletes in [false, true] {
            for id in &ids {
                self.push(transport, *id, deletes).await?;
            }
        }
        Ok(())
    }

    async fn pull(
        &mut self,
        transport: &dyn SyncTransport,
        scope_id: i64,
    ) -> Result<(), SyncError> {
        for _ in 0..MAX_PAGES {
            let cursor = self.scopes[&scope_id].cursor;
            let page = client::changes(transport, scope_id, cursor).await?;
            if page.next < cursor || (page.more && page.next == cursor) {
                return Err(SyncError::Malformed);
            }
            for record in &page.records {
                if record.collection == COLLECTION && record.revision > cursor {
                    self.apply(scope_id, record);
                }
            }
            if let Some(scope) = self.scopes.get_mut(&scope_id) {
                scope.cursor = page.next;
            }
            if !page.more {
                return Ok(());
            }
        }
        Ok(())
    }

    fn apply(&mut self, scope_id: i64, record: &RecordDto) {
        let Some(scope) = self.scopes.get_mut(&scope_id) else {
            return;
        };
        if let Some(conflict) = apply_to(scope, scope_id, record) {
            self.add_conflict(conflict);
        }
    }

    async fn push(
        &mut self,
        transport: &dyn SyncTransport,
        scope_id: i64,
        deletes: bool,
    ) -> Result<(), SyncError> {
        let records: Vec<PushRecord> = {
            let scope = &self.scopes[&scope_id];
            let Some(key) = scope.current_key().filter(|_| scope.info.can_write) else {
                return Ok(());
            };
            let mut records = Vec::new();
            for (id, held) in &scope.held {
                if !held.pending
                    || held.entry.is_none() != deletes
                    || self.in_conflict(scope_id, id)
                {
                    continue;
                }
                let payload = match &held.entry {
                    Some(entry) => {
                        let place = ItemPlace {
                            scope_id,
                            collection: COLLECTION,
                            item_id: id,
                        };
                        // One entry that can not go out does not hold back the others.
                        match encode_sealed_all(&place, key, &Map::new(), entry) {
                            Ok(encoded) => Some(encoded.payload),
                            Err(_) => continue,
                        }
                    }
                    None => None,
                };
                records.push(PushRecord {
                    collection: COLLECTION.to_owned(),
                    item_id: id.clone(),
                    base_revision: held.revision,
                    deleted: deletes,
                    key_version: key.version(),
                    payload,
                });
            }
            records
        };
        for chunk in records.chunks(PUSH_LIMIT) {
            let pushed = client::push(transport, scope_id, chunk).await?;
            // Only what was sent in this push counts: an answer about anything else is made up.
            let sent: BTreeSet<&str> = chunk.iter().map(|r| r.item_id.as_str()).collect();
            let mut taken = Vec::new();
            let scope = self.scopes.get_mut(&scope_id).ok_or(SyncError::NotFound)?;
            for (collection, id, revision) in pushed.accepted {
                if collection != COLLECTION || !sent.contains(id.as_str()) {
                    continue;
                }
                match scope.held.get_mut(&id) {
                    Some(held) if held.entry.is_none() => {
                        scope.held.remove(&id);
                    }
                    Some(held) => {
                        held.revision = revision;
                        held.pending = false;
                        taken.push(id);
                    }
                    None => {}
                }
            }
            for record in pushed.conflicts {
                if record.collection == COLLECTION && sent.contains(record.item_id.as_str()) {
                    self.apply_conflict(scope_id, &record);
                }
            }
            self.finish_moves(scope_id, &taken);
        }
        Ok(())
    }

    /// The new scope took these entries: they now leave the scope they came from.
    fn finish_moves(&mut self, to: i64, taken: &[String]) {
        let (done, waiting): (Vec<Move>, Vec<Move>) = std::mem::take(&mut self.moves)
            .into_iter()
            .partition(|m| m.to == to && taken.contains(&m.item_id));
        self.moves = waiting;
        for m in done {
            if let Some(scope) = self.scopes.get_mut(&m.from) {
                scope.tombstone(&m.item_id);
            }
        }
    }

    /// A push refused because the server's copy moved on: that copy waits beside ours.
    fn apply_conflict(&mut self, scope_id: i64, record: &RecordDto) {
        let Some(scope) = self.scopes.get(&scope_id) else {
            return;
        };
        let read = if record.deleted {
            Some(None)
        } else {
            match (record.encryption.as_str(), record.payload.as_deref()) {
                ("e2ee", Some(payload)) => match decode_record(
                    &ItemPlace {
                        scope_id,
                        collection: COLLECTION,
                        item_id: &record.item_id,
                    },
                    "e2ee",
                    record.key_version,
                    payload,
                    |v| scope.keys.get(&v),
                ) {
                    Ok(Decoded::Open {
                        secret: Some(entry),
                        ..
                    }) => Some(Some(entry)),
                    _ => None,
                },
                _ => None,
            }
        };
        self.add_conflict(Conflict {
            scope_id,
            item_id: record.item_id.clone(),
            readable: read.is_some(),
            theirs: read.flatten(),
            revision: record.revision,
        });
    }

    /// Everything, keys included, as text for the phone's secure store. Wiped when dropped.
    pub fn to_text(&self) -> Zeroizing<String> {
        let scopes: Vec<Value> = self
            .scopes
            .values()
            .map(|s| {
                json!({
                    "id": s.info.id,
                    "teamId": s.info.team_id,
                    "name": s.info.name,
                    "canWrite": s.info.can_write,
                    "epoch": s.info.epoch,
                    "keyVersion": s.info.key_version,
                    "maxKeyVersion": s.max_key_version,
                    "cursor": s.cursor,
                    "keys": s.keys.values().map(|k| json!({
                        "version": k.version(),
                        "key": STANDARD.encode(k.bytes()),
                    })).collect::<Vec<_>>(),
                    "held": s.held.iter().map(|(id, h)| json!({
                        "id": id,
                        "revision": h.revision,
                        "pending": h.pending,
                        "entry": h.entry,
                    })).collect::<Vec<_>>(),
                    "waiting": s.waiting,
                    "refused": s.refused,
                })
            })
            .collect();
        let conflicts: Vec<Value> = self
            .conflicts
            .iter()
            .map(|c| {
                json!({
                    "scopeId": c.scope_id,
                    "itemId": c.item_id,
                    "theirs": c.theirs,
                    "readable": c.readable,
                    "revision": c.revision,
                })
            })
            .collect();
        let moves: Vec<Value> = self
            .moves
            .iter()
            .map(|m| json!({ "from": m.from, "to": m.to, "itemId": m.item_id }))
            .collect();
        Zeroizing::new(
            json!({
                "v": STATE_FORMAT,
                "scopes": scopes,
                "conflicts": conflicts,
                "moves": moves,
            })
            .to_string(),
        )
    }

    /// The state `to_text` wrote. Anything else is refused whole.
    pub fn from_text(text: &str) -> Result<Self, SyncError> {
        let value: Value = serde_json::from_str(text).map_err(|_| SyncError::Malformed)?;
        read_state(&value).ok_or(SyncError::Malformed)
    }
}

/// Takes one record of the feed into a scope. A conflict is returned for the caller to keep.
fn apply_to(scope: &mut ScopeState, scope_id: i64, record: &RecordDto) -> Option<Conflict> {
    let id = record.item_id.as_str();
    // An id the server would never give is not kept, not even as refused.
    if !valid_item_id(id) {
        return None;
    }
    let local = scope.held.get(id).cloned();
    let pending = local.clone().filter(|h| h.pending);
    // A copy no newer than the one held tells nothing new.
    if local
        .as_ref()
        .is_some_and(|h| !h.pending && h.revision >= record.revision)
    {
        return None;
    }
    if record.deleted {
        scope.waiting.remove(id);
        scope.refused.remove(id);
        match pending {
            Some(held) if held.entry.is_some() && record.revision > held.revision => {
                return Some(Conflict {
                    scope_id,
                    item_id: id.to_owned(),
                    theirs: None,
                    readable: true,
                    revision: record.revision,
                });
            }
            // Deleted here and there alike: nothing is left to send.
            Some(held) if held.entry.is_none() => {
                scope.held.remove(id);
            }
            Some(_) => {}
            None => {
                scope.held.remove(id);
            }
        }
        return None;
    }
    // Vault entries only ever travel sealed whole; one sent any other way is not taken.
    let opened = match (record.encryption.as_str(), record.payload.as_deref()) {
        ("e2ee", Some(payload)) => decode_record(
            &ItemPlace {
                scope_id,
                collection: COLLECTION,
                item_id: id,
            },
            "e2ee",
            record.key_version,
            payload,
            |v| scope.keys.get(&v),
        ),
        _ => {
            ScopeState::mark(&mut scope.refused, id);
            return None;
        }
    };
    let mut entry = match opened {
        Ok(Decoded::Open {
            secret: Some(entry),
            ..
        }) => entry,
        Ok(Decoded::NeedsKey) => {
            ScopeState::mark(&mut scope.waiting, id);
            return None;
        }
        Ok(Decoded::Open { secret: None, .. }) | Err(_) => {
            // The last good copy stays.
            ScopeState::mark(&mut scope.refused, id);
            return None;
        }
    };
    scope.waiting.remove(id);
    scope.refused.remove(id);
    entry.insert("id".into(), Value::from(id));
    if let Some(held) = pending {
        if held.entry.as_ref() == Some(&entry) {
            // The same as what waits to go out: nothing to send, and nothing to pick.
            scope.held.insert(
                id.to_owned(),
                Held::new(record.revision, Some(entry), false),
            );
            return None;
        }
        if record.revision > held.revision {
            return Some(Conflict {
                scope_id,
                item_id: id.to_owned(),
                theirs: Some(entry),
                readable: true,
                revision: record.revision,
            });
        }
        return None;
    }
    if !has_code(&entry) {
        scope.held.remove(id);
        return None;
    }
    if !scope.fits(id, entry_size(&entry)) {
        ScopeState::mark(&mut scope.refused, id);
        return None;
    }
    let (entry, raised) = with_higher_counter(local.as_ref().and_then(|h| h.entry.as_ref()), entry);
    scope.held.insert(
        id.to_owned(),
        Held::new(record.revision, Some(entry), raised),
    );
    None
}

fn strings(value: &Value) -> Option<BTreeSet<String>> {
    value
        .as_array()?
        .iter()
        .map(|v| v.as_str().map(str::to_owned))
        .collect()
}

fn version_of(value: &Value) -> Option<Option<u32>> {
    match value {
        Value::Null => Some(None),
        v => Some(Some(u32::try_from(v.as_u64()?).ok()?)),
    }
}

fn read_state(value: &Value) -> Option<VaultSync> {
    if value["v"].as_u64()? != STATE_FORMAT {
        return None;
    }
    let mut sync = VaultSync::default();
    for s in value["scopes"].as_array()? {
        let info = ScopeInfo {
            id: s["id"].as_i64()?,
            team_id: match &s["teamId"] {
                Value::Null => None,
                team => Some(team.as_i64()?),
            },
            name: s["name"].as_str()?.to_owned(),
            can_write: s["canWrite"].as_bool()?,
            epoch: s["epoch"].as_u64()?,
            key_version: version_of(&s["keyVersion"])?,
        };
        let mut scope = ScopeState::new(info);
        scope.max_key_version = version_of(&s["maxKeyVersion"])?;
        scope.cursor = s["cursor"].as_u64()?;
        for k in s["keys"].as_array()? {
            let bytes: Zeroizing<Vec<u8>> =
                Zeroizing::new(STANDARD.decode(k["key"].as_str()?).ok()?);
            let bytes: [u8; 32] = bytes.as_slice().try_into().ok()?;
            let version = u32::try_from(k["version"].as_u64()?).ok()?;
            scope.keys.insert(version, ScopeKey::new(version, bytes));
        }
        for h in s["held"].as_array()? {
            let entry = match &h["entry"] {
                Value::Null => None,
                entry => Some(entry.as_object()?.clone()),
            };
            scope.held.insert(
                h["id"].as_str()?.to_owned(),
                Held::new(h["revision"].as_u64()?, entry, h["pending"].as_bool()?),
            );
        }
        scope.waiting = strings(&s["waiting"])?;
        scope.refused = strings(&s["refused"])?;
        sync.scopes.insert(scope.info.id, scope);
    }
    for c in value["conflicts"].as_array()? {
        sync.conflicts.push(Conflict {
            scope_id: c["scopeId"].as_i64()?,
            item_id: c["itemId"].as_str()?.to_owned(),
            theirs: match &c["theirs"] {
                Value::Null => None,
                theirs => Some(theirs.as_object()?.clone()),
            },
            readable: c["readable"].as_bool()?,
            revision: c["revision"].as_u64()?,
        });
    }
    for m in value["moves"].as_array()? {
        sync.moves.push(Move {
            from: m["from"].as_i64()?,
            to: m["to"].as_i64()?,
            item_id: m["itemId"].as_str()?.to_owned(),
        });
    }
    Some(sync)
}
