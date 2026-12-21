//! The Codes page (E183): one-time codes kept on the phone and synced end to end, through the
//! account's sync (E182), with its other devices and its teams. It works with no computer and,
//! once the codes reached the phone, with no network.
//!
//! The account's state (`runova_sync::vault::VaultSync`) sits in the secure store, one slot per
//! account. Work that waits on the network runs on a copy, one job at a time; what the person
//! changes meanwhile is done on the state at once and done again on the copy when it comes back,
//! so nothing is lost and nothing waits. A job that ends after the account changed is dropped.
//!
//! Only codes cross into native code. A key does so only after the phone's own check, for one
//! minute at most, and is wiped when it leaves the screen.

mod acts;
mod demo;
pub mod view;

use crate::backend::Backend;
use crate::engine::{Done, Runner};
use crate::labels::ago_label;
use crate::secure::SecureStore;
use acts::Edit;
use async_trait::async_trait;
use runova_otp::{OtpKind, OtpParams, otp_code, read_otp};
use runova_sync::client::{MAX_REPLY_BYTES, Reply, SyncError, SyncTransport, TransportError};
use runova_sync::keyring::KdfCost;
use runova_sync::store::{self, SecretStore};
use runova_sync::vault::{Entry, Unlock, VaultSync};
use serde_json::Value;
use std::collections::VecDeque;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tokio::task::JoinHandle;
use view::*;
use zeroize::{Zeroize, Zeroizing};

/// How often the page syncs while it is on screen.
const SYNC_EVERY_MS: i64 = 60_000;
/// A clock this far from the server's gets a warning: sites allow a step or so either way.
const CLOCK_GAP_MS: i64 = 30_000;
/// A key on screen closes by itself after this.
const REVEAL_FOR: Duration = Duration::from_secs(60);

pub(crate) const PERSONAL: &str = "Mine";
const SYNC_FAILED: &str = "Codes couldn't be synced. They still work on this phone.";
const OFFLINE: &str = "Offline. Codes still work.";
const PHRASE_LABEL: &str = "Runova sync recovery phrase";
const PHRASE_PURPOSE: &str = "sync-recovery";

/// The phone's secure store, as the sync crate asks for it.
struct Slots(Arc<dyn SecureStore>);

impl SecretStore for Slots {
    fn get(&self, key: String) -> Option<String> {
        self.0.get(key)
    }

    fn set(&self, key: String, value: String) {
        self.0.set(key, value);
    }

    fn remove(&self, key: String) {
        self.0.remove(key);
    }
}

/// The website, as the sync crate asks for it: answers as they came, signed in as the account.
/// A job's wire goes dead once another account is in use, so a request never goes out under the
/// next account's sign-in.
struct Wire {
    backend: Arc<dyn Backend>,
    live: Arc<AtomicU64>,
    generation: u64,
}

#[async_trait]
impl SyncTransport for Wire {
    async fn request(
        &self,
        method: &str,
        path: &str,
        body: Option<String>,
    ) -> Result<Reply, TransportError> {
        if self.live.load(Ordering::SeqCst) != self.generation {
            return Err(TransportError("another account".to_owned()));
        }
        match self
            .backend
            .exchange(method, path, body, MAX_REPLY_BYTES)
            .await
        {
            Ok(reply) => Ok(Reply {
                status: reply.status,
                body: reply.body,
                date_ms: reply.date_ms,
            }),
            Err(crate::backend::Refusal::SignedOut) => Ok(Reply {
                status: 401,
                body: String::new(),
                date_ms: None,
            }),
            Err(_) => Err(TransportError("no answer".to_owned())),
        }
    }
}

/// A change made here, done again on a job's copy when it comes back.
#[derive(Clone)]
enum Op {
    /// A new code.
    Save(i64, Entry),
    Edit(i64, String, Edit),
    Delete(i64, String),
    Move(i64, i64, String),
    KeepMine(i64, String),
    TakeTheirs(i64, String),
}

impl Op {
    fn apply(&self, sync: &mut VaultSync) -> Result<(), SyncError> {
        match self {
            Op::Save(scope, entry) => sync.save(*scope, entry.clone()),
            Op::Edit(scope, id, edit) => {
                let mut entry = sync
                    .entries(*scope)
                    .find(|(held, _)| *held == id.as_str())
                    .map(|(_, e)| e.clone())
                    .ok_or(SyncError::NotFound)?;
                edit.apply(&mut entry);
                sync.save(*scope, entry)
            }
            Op::Delete(scope, id) => sync.delete(*scope, id),
            Op::Move(from, to, id) => sync.move_entry(*from, *to, id),
            Op::KeepMine(scope, id) => sync.keep_mine(*scope, id),
            Op::TakeTheirs(scope, id) => sync.take_theirs(*scope, id),
        }
    }
}

enum Job {
    Sync,
    Unlock {
        scope_id: i64,
        text: Zeroizing<String>,
    },
    SetUp {
        scope_id: i64,
        passphrase: Zeroizing<String>,
    },
}

enum Outcome {
    Synced(Result<(), SyncError>),
    Unlocked(Result<(), SyncError>),
    /// With the id the new phrase was kept under, once it was.
    SetUp(Result<Zeroizing<String>, SyncError>, Option<String>),
}

/// What the phone's check was asked for.
enum Pending {
    Reveal(CodeRef),
    Delete(CodeRef),
}

#[derive(Default)]
pub(crate) struct CodesState {
    sync: VaultSync,
    /// Whose codes these are. None until the account in use is known.
    account: Option<i64>,
    loaded: bool,
    /// The demo's made-up codes: never saved, never synced.
    demo: bool,
    /// Counts accounts; a job started for an earlier one is dropped.
    generation: u64,
    /// The generation now in use, as a job's wire reads it.
    live: Arc<AtomicU64>,
    /// The account is signed in and started: until then no job goes out.
    started: bool,
    running: bool,
    jobs: VecDeque<Job>,
    /// Changes made while a job runs.
    ops: Vec<Op>,
    last_synced_ms: Option<i64>,
    offline: bool,
    problem: Option<String>,
    /// Codes read and waiting for "Save", and where they go.
    adding: Vec<OtpParams>,
    skipped: u32,
    target: Option<i64>,
    detail: Option<CodeRef>,
    pending: Option<Pending>,
    in_background: bool,
    rollover_at: Option<i64>,
    rollover: Option<JoinHandle<()>>,
    hide_key: Option<JoinHandle<()>>,
}

pub(crate) fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

fn link_of(entry: &Entry) -> &str {
    entry
        .get("totpSecret")
        .and_then(Value::as_str)
        .unwrap_or("")
}

fn text_of<'a>(entry: &'a Entry, field: &str) -> &'a str {
    entry.get(field).and_then(Value::as_str).unwrap_or("")
}

/// The name and account a code shows: the link's own, else the entry's title and username.
fn names(entry: &Entry, otp: Option<&OtpParams>) -> (String, String) {
    let issuer = otp
        .map(|o| o.issuer.as_str())
        .filter(|i| !i.is_empty())
        .unwrap_or_else(|| text_of(entry, "title"));
    let account = otp
        .map(|o| o.account.as_str())
        .filter(|a| !a.is_empty())
        .unwrap_or_else(|| text_of(entry, "username"));
    (issuer.to_owned(), account.to_owned())
}

fn initial(name: &str) -> String {
    name.chars()
        .find(|c| c.is_alphanumeric())
        .map_or_else(|| "#".to_owned(), |c| c.to_uppercase().collect())
}

/// One of eight tints, the same for a name wherever it shows.
fn tint(name: &str) -> u32 {
    name.to_lowercase().bytes().fold(0u32, |sum, b| {
        sum.wrapping_mul(31).wrapping_add(u32::from(b))
    }) % 8
}

fn row_of(scope_id: i64, id: &str, entry: &Entry, now: i64) -> CodeRowView {
    let otp = read_otp(link_of(entry)).ok();
    let (issuer, account) = names(entry, otp.as_ref());
    let shown = otp.as_ref().and_then(|o| otp_code(o, now).ok());
    let hotp = otp.as_ref().is_some_and(|o| o.kind == OtpKind::Hotp);
    CodeRowView {
        id: id.to_owned(),
        scope_id,
        initial: initial(&issuer),
        tint: tint(&issuer),
        code: shown.as_ref().map_or_else(String::new, |s| s.code.clone()),
        // An HOTP code after this one stays unseen until it is asked for.
        next_code: shown
            .as_ref()
            .and_then(|s| s.next.clone())
            .filter(|_| !hotp),
        hotp,
        period: otp.as_ref().map_or(30, |o| o.period),
        valid_until_ms: shown
            .as_ref()
            .and_then(|s| s.valid_until_ms)
            .map(|ms| ms as i64),
        digits: otp.as_ref().map_or(6, |o| u32::from(o.digits)),
        favorite: entry.get("favorite").and_then(Value::as_bool) == Some(true),
        broken: shown.is_none(),
        issuer,
        account,
    }
}

fn same_code(a: &OtpParams, b: &OtpParams) -> bool {
    a.secret == b.secret
        && a.kind == b.kind
        && a.issuer.to_lowercase() == b.issuer.to_lowercase()
        && a.account.to_lowercase() == b.account.to_lowercase()
}

/// How far the clock is off, said the way a person would.
fn clock_warning(offset_ms: i64) -> Option<String> {
    if offset_ms.abs() <= CLOCK_GAP_MS {
        return None;
    }
    let way = if offset_ms > 0 { "behind" } else { "ahead" };
    let seconds = (offset_ms.abs() + 500) / 1000;
    let amount = if seconds < 90 {
        format!("{seconds} seconds")
    } else {
        let minutes = (seconds + 30) / 60;
        if minutes < 90 {
            format!("{minutes} minutes")
        } else {
            format!("{} hours", (minutes + 30) / 60)
        }
    };
    Some(format!(
        "This phone's clock is {amount} {way}, so sites may refuse its codes. Set the time \
         automatically in the phone's settings."
    ))
}

/// The words for a failure. None of them says anything about a code or its key.
pub(crate) fn said(error: &SyncError) -> String {
    match error {
        SyncError::Offline => "Runova can't be reached. Check the connection and try again.",
        SyncError::SignedOut => "Sign in again to sync codes.",
        SyncError::ReadOnly | SyncError::Forbidden => "You can only view this team's codes.",
        SyncError::NeedsKey => "Type the passphrase first, so the code can be locked.",
        SyncError::TooLarge => "That is too large to sync.",
        SyncError::SameScope => "It is already there.",
        SyncError::NotFound => "That code isn't here any more.",
        SyncError::KeyChanged => {
            "This account already has a key. Type its passphrase or recovery phrase instead."
        }
        SyncError::Downgrade => {
            "Runova sent an older key than this phone knows, so it wasn't used."
        }
        SyncError::Key(runova_sync::keyring::KeyError::ShortPassphrase) => {
            "Use at least 12 characters. A few unrelated words work well."
        }
        SyncError::Key(runova_sync::keyring::KeyError::WeakPassphrase) => {
            "That passphrase is too easy to guess. Add more words or make it longer."
        }
        SyncError::Key(_) => "That passphrase or recovery phrase is not right.",
        _ => SYNC_FAILED,
    }
    .to_owned()
}

impl Runner {
    fn codes_slots(&self) -> Slots {
        Slots(self.deps.secure.clone())
    }

    /// The codes of the account in use, from the secure store, once.
    pub(crate) fn codes_load(&mut self) {
        if self.view.demo {
            if !self.codes.demo {
                if self.codes.loaded {
                    self.clear_codes();
                }
                self.codes.sync = demo::sample_codes();
                self.codes.demo = true;
                self.codes.loaded = true;
                self.codes.account = None;
            }
            return;
        }
        let Some(account) = self.active_account() else {
            return;
        };
        if self.codes.loaded && self.codes.account == Some(account) && !self.codes.demo {
            return;
        }
        if self.codes.loaded {
            // Another account's or the demo's: nothing of theirs, and no job of theirs, carries on.
            self.clear_codes();
        }
        self.codes.sync = store::load(&self.codes_slots(), account);
        self.codes.account = Some(account);
        self.codes.demo = false;
        self.codes.loaded = true;
    }

    /// The account is in use and online: its codes catch up.
    pub(crate) fn codes_account_started(&mut self) {
        self.codes_load();
        self.codes.started = !self.codes.demo && self.codes.loaded;
        self.codes_job(Job::Sync);
    }

    /// Forgets the codes held in memory, for another account. The secure store keeps them.
    pub(crate) fn clear_codes(&mut self) {
        self.codes_hide_key();
        if let Some(timer) = self.codes.rollover.take() {
            timer.abort();
        }
        let generation = self.codes.generation + 1;
        let live = self.codes.live.clone();
        live.store(generation, Ordering::SeqCst);
        self.codes = CodesState {
            generation,
            live,
            ..CodesState::default()
        };
        let on_show = self.view.codes.on_show;
        self.view.codes = CodesScreen {
            on_show,
            ..CodesScreen::default()
        };
    }

    /// The page came on screen, or a tick while it is.
    pub(crate) fn refresh_codes(&mut self) {
        self.codes_load();
        let stale = self
            .codes
            .last_synced_ms
            .is_none_or(|at| now_ms() - at >= SYNC_EVERY_MS);
        if stale && !self.codes.running {
            self.codes_job(Job::Sync);
        }
    }

    pub(crate) fn codes_shown(&mut self, on: bool) {
        self.view.codes.on_show = on;
        if on {
            self.codes_load();
        } else {
            self.codes_hide_key();
            self.view.codes.biometric = None;
            self.codes.pending = None;
        }
    }

    pub(crate) fn codes_backgrounded(&mut self) {
        self.codes.in_background = true;
        self.codes_hide_key();
        self.view.codes.biometric = None;
        self.codes.pending = None;
        // The new phrase stays in Recovery phrases; it leaves this screen with the app.
        if let Some(mut set_up) = self.view.codes.set_up.take() {
            set_up.phrase.iter_mut().for_each(Zeroize::zeroize);
        }
    }

    pub(crate) fn codes_foregrounded(&mut self) {
        self.codes.in_background = false;
        if self.view.codes.on_show {
            self.refresh_codes();
        }
    }

    /// Saves the state where it lives, unless it is the demo's.
    fn codes_keep(&self) {
        if self.codes.demo {
            return;
        }
        if let Some(account) = self.codes.account {
            store::save(&self.codes_slots(), account, &self.codes.sync);
        }
    }

    /// A change made here: done at once, kept, and sent at the next sync.
    fn codes_change(&mut self, op: Op) -> Result<(), SyncError> {
        op.apply(&mut self.codes.sync)?;
        if self.codes.running {
            self.codes.ops.push(op);
        }
        self.codes_keep();
        self.codes_job(Job::Sync);
        Ok(())
    }

    fn codes_job(&mut self, job: Job) {
        if self.codes.demo || !self.codes.loaded || !self.codes.started {
            // A sheet waiting on the job says why nothing happened.
            let said = said(&SyncError::Offline);
            match job {
                Job::Sync => {}
                Job::Unlock { .. } => {
                    if let Some(sheet) = self.view.codes.unlock.as_mut() {
                        sheet.busy = false;
                        sheet.error = Some(said);
                    }
                }
                Job::SetUp { .. } => {
                    if let Some(sheet) = self.view.codes.set_up.as_mut() {
                        sheet.busy = false;
                        sheet.error = Some(said);
                    }
                }
            }
            return;
        }
        if matches!(job, Job::Sync) && self.codes.jobs.iter().any(|j| matches!(j, Job::Sync)) {
            return;
        }
        self.codes.jobs.push_back(job);
        self.codes_next_job();
    }

    fn codes_next_job(&mut self) {
        if self.codes.running {
            return;
        }
        let Some(job) = self.codes.jobs.pop_front() else {
            return;
        };
        self.codes.running = true;
        let mut copy = self.codes.sync.clone();
        let generation = self.codes.generation;
        let wire = Wire {
            backend: self.deps.backend.clone(),
            live: self.codes.live.clone(),
            generation,
        };
        let done = self.done_tx.clone();
        tokio::spawn(async move {
            let outcome = match job {
                Job::Sync => Outcome::Synced(copy.sync(&wire).await),
                Job::Unlock { scope_id, text } => {
                    // A recovery phrase or an older recovery key first: it is cheap to try.
                    let by_phrase = copy.unlock(&wire, scope_id, Unlock::Recovery(&text)).await;
                    let result = match by_phrase {
                        Err(SyncError::Key(_)) => {
                            copy.unlock(&wire, scope_id, Unlock::Passphrase(&text))
                                .await
                        }
                        other => other,
                    };
                    Outcome::Unlocked(result)
                }
                Job::SetUp {
                    scope_id,
                    passphrase,
                } => {
                    let made = copy
                        .make_first_key(&wire, scope_id, &passphrase, KdfCost::DEFAULT)
                        .await;
                    drop(passphrase);
                    match made {
                        Err(error) => Outcome::SetUp(Err(error), None),
                        Ok(made) => {
                            // The phrase is kept before the key leaves: a lost answer or a closed
                            // app must never leave a key on the server whose phrase is nowhere.
                            let (kept_tx, kept_rx) = tokio::sync::oneshot::channel();
                            let phrase = made.recovery_phrase.clone();
                            let keep: crate::engine::Task = Box::new(move |runner: &mut Runner| {
                                if runner.codes.generation == generation {
                                    let id = runner.keep_made_phrase(
                                        phrase.as_str(),
                                        PHRASE_LABEL,
                                        PHRASE_PURPOSE,
                                    );
                                    let _ = kept_tx.send(id);
                                }
                            });
                            let _ = done.send(Done::Local(keep));
                            // Dropped unanswered: another account is in use, and the key stays here.
                            let Ok(kept) = kept_rx.await else {
                                return;
                            };
                            let stored = copy.store_first_key(&wire, scope_id, &made).await;
                            Outcome::SetUp(
                                stored.map(|()| made.recovery_phrase.clone()),
                                Some(kept),
                            )
                        }
                    }
                }
            };
            let task: crate::engine::Task = Box::new(move |runner: &mut Runner| {
                runner.codes_job_done(generation, copy, outcome)
            });
            let _ = done.send(Done::Local(task));
        });
    }

    fn codes_job_done(&mut self, generation: u64, mut copy: VaultSync, outcome: Outcome) {
        if generation != self.codes.generation {
            return;
        }
        self.codes.running = false;
        for op in std::mem::take(&mut self.codes.ops) {
            // Refused now only when the job made it moot, such as a code deleted elsewhere.
            let _ = op.apply(&mut copy);
        }
        self.codes.sync = copy;
        self.codes_keep();
        match outcome {
            Outcome::Synced(result) => self.codes_synced(result),
            Outcome::Unlocked(result) => {
                let unlock = &mut self.view.codes.unlock;
                match result {
                    Ok(()) => {
                        if let Some(sheet) = unlock.as_mut() {
                            sheet.busy = false;
                        }
                        *unlock = None;
                        self.codes_job(Job::Sync);
                    }
                    Err(error) => {
                        if let Some(sheet) = unlock.as_mut() {
                            sheet.busy = false;
                            sheet.error = Some(said(&error));
                        }
                    }
                }
            }
            Outcome::SetUp(result, kept) => self.codes_set_up_done(result, kept),
        }
        self.codes_next_job();
    }

    fn codes_synced(&mut self, result: Result<(), SyncError>) {
        match result {
            Ok(()) => {
                self.codes.last_synced_ms = Some(now_ms());
                self.codes.offline = false;
                self.codes.problem = None;
            }
            Err(SyncError::Offline) => self.codes.offline = true,
            Err(error) => {
                self.codes.offline = false;
                self.codes.problem = Some(match error {
                    SyncError::SignedOut | SyncError::Downgrade => said(&error),
                    _ => SYNC_FAILED.to_owned(),
                });
            }
        }
    }

    fn codes_set_up_done(
        &mut self,
        result: Result<Zeroizing<String>, SyncError>,
        kept: Option<String>,
    ) {
        match result {
            Ok(phrase) => {
                self.view.codes.set_up = Some(SetUpCodesView {
                    busy: false,
                    error: None,
                    phrase: phrase.split(' ').map(str::to_owned).collect(),
                });
                self.codes_job(Job::Sync);
            }
            Err(error) => {
                // Only when the server surely holds no key of ours is its phrase of no use. With no
                // answer at all it stays, since the key may have arrived.
                let refused = matches!(
                    error,
                    SyncError::KeyChanged | SyncError::Forbidden | SyncError::SignedOut
                );
                if let (true, Some(id)) = (refused, kept) {
                    self.forget_made_phrase(&id);
                }
                if let Some(sheet) = self.view.codes.set_up.as_mut() {
                    sheet.busy = false;
                    sheet.error = Some(said(&error));
                }
            }
        }
    }

    pub(crate) fn codes_hide_key(&mut self) {
        if let Some(timer) = self.codes.hide_key.take() {
            timer.abort();
        }
        if let Some(mut shown) = self.view.codes.revealed.take() {
            shown.key.zeroize();
            shown.link.zeroize();
        }
    }

    /// Works the page out again from the state. Runs before every publish, so codes are always
    /// those of the moment, and wakes the core at the next rollover while the page shows.
    pub(crate) fn draw_codes(&mut self) {
        if !self.view.codes.on_show {
            let screen = &mut self.view.codes;
            screen.loading = false;
            screen.groups.clear();
            screen.conflicts.clear();
            screen.adding = None;
            screen.detail = None;
            self.schedule_rollover(None);
            return;
        }
        if !self.codes.loaded {
            self.view.codes.loading = self.view.codes.on_show;
            return;
        }
        let now = now_ms();
        let search = self.view.codes.search.trim().to_lowercase();
        let sync = &self.codes.sync;
        let mut groups = Vec::new();
        let mut infos: Vec<_> = sync.scopes().cloned().collect();
        infos.sort_by_key(|i| (i.team_id.is_some(), i.name.to_lowercase()));
        for info in infos {
            let state = if sync.has_key(info.id) {
                CodeGroupState::Open
            } else if sync.has_no_key_yet(info.id) {
                CodeGroupState::NoKeyYet
            } else {
                CodeGroupState::NeedsKey
            };
            let mut rows: Vec<CodeRowView> = sync
                .entries(info.id)
                .map(|(id, entry)| row_of(info.id, id, entry, now))
                .filter(|row| {
                    search.is_empty()
                        || row.issuer.to_lowercase().contains(&search)
                        || row.account.to_lowercase().contains(&search)
                })
                .collect();
            rows.sort_by(|a, b| {
                b.favorite
                    .cmp(&a.favorite)
                    .then_with(|| a.issuer.to_lowercase().cmp(&b.issuer.to_lowercase()))
                    .then_with(|| a.account.to_lowercase().cmp(&b.account.to_lowercase()))
            });
            let team = info.team_id.is_some();
            // Every group shows, an empty team too, so one just unlocked does not vanish. A
            // search keeps only the groups it found something in.
            let shown = search.is_empty() || !rows.is_empty();
            if shown {
                groups.push(CodeGroupView {
                    scope_id: info.id,
                    name: if team {
                        info.name.clone()
                    } else {
                        PERSONAL.to_owned()
                    },
                    team,
                    can_write: info.can_write,
                    state,
                    waiting: sync.waiting_for_key(info.id) as u32,
                    rows,
                });
            }
        }
        let next = groups
            .iter()
            .flat_map(|g| g.rows.iter())
            .filter_map(|r| r.valid_until_ms)
            .min();
        let screen = &mut self.view.codes;
        screen.loading = false;
        screen.groups = groups;
        screen.offline = self.codes.offline;
        screen.sync_line = if self.codes.running && !self.codes.offline {
            "Syncing".to_owned()
        } else if self.codes.demo {
            "Sample codes. Nothing here is kept.".to_owned()
        } else if self.codes.offline {
            OFFLINE.to_owned()
        } else if let Some(problem) = &self.codes.problem {
            problem.clone()
        } else if let Some(at) = self.codes.last_synced_ms {
            let ago = now - at;
            if ago < 60_000 {
                "Synced just now".to_owned()
            } else {
                format!("Synced {}", ago_label(ago))
            }
        } else {
            String::new()
        };
        screen.clock_warning = sync.clock_offset_ms().and_then(clock_warning);
        screen.conflicts = sync
            .conflicts()
            .iter()
            .map(|c| {
                let held = sync
                    .entries(c.scope_id)
                    .find(|(id, _)| *id == c.item_id)
                    .map(|(_, e)| e)
                    .or(c.theirs.as_ref());
                let issuer = held.map_or_else(String::new, |e| {
                    names(e, read_otp(link_of(e)).ok().as_ref()).0
                });
                CodeConflictView {
                    scope_id: c.scope_id,
                    id: c.item_id.clone(),
                    issuer,
                    theirs_deleted: c.readable && c.theirs.is_none(),
                    readable: c.readable,
                }
            })
            .collect();
        self.draw_adding(now);
        self.draw_detail();
        self.schedule_rollover(next);
    }

    fn targets(&self) -> Vec<CodeTargetView> {
        let sync = &self.codes.sync;
        let mut targets: Vec<CodeTargetView> = sync
            .scopes()
            .filter(|i| i.can_write && sync.has_key(i.id))
            .map(|i| CodeTargetView {
                scope_id: i.id,
                name: if i.team_id.is_some() {
                    i.name.clone()
                } else {
                    PERSONAL.to_owned()
                },
                team: i.team_id.is_some(),
            })
            .collect();
        targets.sort_by_key(|t| (t.team, t.name.to_lowercase()));
        targets
    }

    fn draw_adding(&mut self, now: i64) {
        if self.codes.adding.is_empty() {
            self.view.codes.adding = None;
            return;
        }
        let targets = self.targets();
        let target = self
            .codes
            .target
            .filter(|t| targets.iter().any(|x| x.scope_id == *t));
        let held: Vec<OtpParams> = target
            .map(|t| {
                self.codes
                    .sync
                    .entries(t)
                    .filter_map(|(_, e)| read_otp(link_of(e)).ok())
                    .collect()
            })
            .unwrap_or_default();
        let items = self
            .codes
            .adding
            .iter()
            .map(|otp| AddCodeItem {
                issuer: otp.issuer.clone(),
                account: otp.account.clone(),
                code: otp_code(otp, now).map_or_else(|_| String::new(), |s| s.code),
                hotp: otp.kind == OtpKind::Hotp,
                duplicate: held.iter().any(|h| same_code(h, otp)),
            })
            .collect();
        self.view.codes.adding = Some(AddCodesView {
            items,
            skipped: self.codes.skipped,
            targets,
            target,
        });
    }

    fn draw_detail(&mut self) {
        let Some(at) = self.codes.detail.clone() else {
            self.view.codes.detail = None;
            return;
        };
        let sync = &self.codes.sync;
        let Some(entry) = sync
            .entries(at.scope_id)
            .find(|(id, _)| *id == at.id)
            .map(|(_, e)| e)
        else {
            self.codes.detail = None;
            self.view.codes.detail = None;
            return;
        };
        let otp = read_otp(link_of(entry)).ok();
        let (issuer, account) = names(entry, otp.as_ref());
        let info = sync.scopes().find(|i| i.id == at.scope_id);
        let can_edit = info.is_some_and(|i| i.can_write) && sync.has_key(at.scope_id);
        let move_to = if can_edit {
            self.targets()
                .into_iter()
                .filter(|t| t.scope_id != at.scope_id)
                .collect()
        } else {
            Vec::new()
        };
        self.view.codes.detail = Some(CodeDetailView {
            id: at.id.clone(),
            scope_id: at.scope_id,
            issuer,
            account,
            place: match info {
                Some(i) if i.team_id.is_some() => i.name.clone(),
                _ => PERSONAL.to_owned(),
            },
            hotp: otp.as_ref().is_some_and(|o| o.kind == OtpKind::Hotp),
            favorite: entry.get("favorite").and_then(Value::as_bool) == Some(true),
            can_edit,
            move_to,
            has_password: !text_of(entry, "password").is_empty(),
        });
    }

    /// Wakes the core when the first code on screen runs out, so the next one shows on time.
    fn schedule_rollover(&mut self, next: Option<i64>) {
        let wanted = next.filter(|_| self.view.codes.on_show && !self.codes.in_background);
        if wanted == self.codes.rollover_at
            && self
                .codes
                .rollover
                .as_ref()
                .is_some_and(|t| !t.is_finished())
        {
            return;
        }
        if let Some(timer) = self.codes.rollover.take() {
            timer.abort();
        }
        self.codes.rollover_at = wanted;
        let Some(at) = wanted else {
            return;
        };
        let done = self.done_tx.clone();
        let wait = Duration::from_millis((at - now_ms()).max(0) as u64 + 5);
        self.codes.rollover = Some(tokio::spawn(async move {
            tokio::time::sleep(wait).await;
            // Nothing to do: the publish that follows draws the new codes.
            let _ = done.send(Done::Local(Box::new(|_| {})));
        }));
    }
}
