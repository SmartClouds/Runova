//! What the person does on the Codes page.

use super::view::*;
use super::{Job, Op, Pending, REVEAL_FOR, link_of, names, now_ms, said};
use crate::engine::{Done, Engine, Runner};
use crate::view::BiometricRequestView;
use runova_crypto::handshake::os_random;
use runova_otp::{
    Algorithm, OtpKind, OtpParams, is_otp_migration, read_otp, read_otp_migration, write_otp_link,
};
use runova_sync::strength::passphrase_problem;
use runova_sync::vault::Entry;
use serde_json::{Value, json};
use zeroize::Zeroizing;

const NOT_A_CODE: &str = "That isn't a sign-in code.";
const BAD_LINK: &str = "That sign-in code can't be read.";
const BAD_EXPORT: &str =
    "That export code can't be read. Export the codes again and scan the new one.";
const BAD_KEY: &str = "That key can't be read. Check it and try again.";
const LOCKED: &str = "Your codes are locked on this phone. Type the passphrase first.";
const NOT_CONFIRMED: &str = "Couldn't confirm it's you, so nothing was done.";
const NO_NAME: &str = "Give the code a name.";
const NOT_SAME: &str = "The two passphrases are not the same.";
const TITLE_CHARS: usize = 200;

/// A change to one code, made to whichever copy of it is current when it is done: a change
/// done again after a sync then keeps what the sync brought, such as a new key from a computer.
#[derive(Clone)]
pub(super) enum Edit {
    Rename {
        issuer: String,
        account: String,
    },
    Favorite(bool),
    /// An HOTP counter, which only goes up.
    Counter(u64),
}

impl Edit {
    pub(super) fn apply(&self, entry: &mut Entry) {
        match self {
            Edit::Rename { issuer, account } => {
                if let Ok(mut otp) = read_otp(link_of(entry)) {
                    otp.issuer = first_chars(issuer, TITLE_CHARS);
                    otp.account = first_chars(account, TITLE_CHARS);
                    entry.insert("totpSecret".into(), json!(write_otp_link(&otp)));
                }
                entry.insert("title".into(), json!(first_chars(issuer, TITLE_CHARS)));
                entry.insert("username".into(), json!(account));
            }
            Edit::Favorite(on) => {
                entry.insert("favorite".into(), Value::Bool(*on));
            }
            Edit::Counter(counter) => {
                if let Ok(mut otp) = read_otp(link_of(entry))
                    && otp.kind == OtpKind::Hotp
                {
                    otp.counter = otp.counter.max(*counter);
                    entry.insert("totpSecret".into(), json!(write_otp_link(&otp)));
                }
            }
        }
        entry.insert("updatedAt".into(), json!(now_ms()));
    }
}

/// An id like the desktop's, which the server takes: 32 hex digits in the usual groups.
fn new_id() -> String {
    let hex: String = os_random(16).iter().map(|b| format!("{b:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    )
}

fn first_chars(text: &str, count: usize) -> String {
    text.chars().take(count).collect()
}

/// A new login entry that holds only a code, as the desktop writes one.
fn new_entry(otp: &OtpParams) -> Entry {
    let now = now_ms();
    let title = [otp.issuer.trim(), otp.account.trim()]
        .into_iter()
        .find(|t| !t.is_empty())
        .unwrap_or("Sign-in code");
    let value = json!({
        "id": new_id(),
        "type": "login",
        "title": first_chars(title, TITLE_CHARS),
        "tags": [],
        "favorite": false,
        "notes": "",
        "createdAt": now,
        "updatedAt": now,
        "username": otp.account,
        "password": "",
        "urls": [],
        "totpSecret": write_otp_link(otp),
        "passwordUpdatedAt": null,
    });
    value.as_object().cloned().unwrap_or_default()
}

fn algorithm(name: &str) -> Option<Algorithm> {
    match name.to_ascii_uppercase().replace('-', "").as_str() {
        "SHA1" => Some(Algorithm::Sha1),
        "SHA256" => Some(Algorithm::Sha256),
        "SHA512" => Some(Algorithm::Sha512),
        _ => None,
    }
}

fn grouped_key(secret: &str) -> String {
    secret
        .as_bytes()
        .chunks(4)
        .map(|c| String::from_utf8_lossy(c).into_owned())
        .collect::<Vec<_>>()
        .join(" ")
}

impl Runner {
    fn codes_clear_lines(&mut self) {
        self.view.codes.error = None;
        self.view.codes.notice = None;
    }

    fn held_entry(&self, scope_id: i64, id: &str) -> Option<Entry> {
        self.codes
            .sync
            .entries(scope_id)
            .find(|(held, _)| *held == id)
            .map(|(_, e)| e.clone())
    }

    /// Changes one entry, or says why it can't be.
    fn codes_edit(&mut self, scope_id: i64, id: &str, edit: Edit) {
        if self.held_entry(scope_id, id).is_none() {
            return;
        }
        if let Err(error) = self.codes_change(Op::Edit(scope_id, id.to_owned(), edit)) {
            self.view.codes.error = Some(said(&error));
        }
    }

    fn codes_start_adding(&mut self, codes: Vec<OtpParams>, skipped: u32) {
        let targets = self.targets();
        if targets.is_empty() {
            self.view.codes.error = Some(LOCKED.to_owned());
            return;
        }
        let keep = self
            .codes
            .target
            .filter(|t| targets.iter().any(|x| x.scope_id == *t));
        self.codes.target = keep.or(Some(targets[0].scope_id));
        self.codes.adding = codes;
        self.codes.skipped = skipped;
    }

    fn codes_read(&mut self, text: &str) {
        let text = text.trim();
        if is_otp_migration(text) {
            match read_otp_migration(text) {
                Ok(read) if !read.entries.is_empty() => {
                    self.codes_start_adding(read.entries, read.skipped as u32)
                }
                _ => self.view.codes.error = Some(BAD_EXPORT.to_owned()),
            }
            return;
        }
        // A bare key is typed, never scanned: a QR code of any other kind is not a code.
        if !text
            .get(..10)
            .is_some_and(|scheme| scheme.eq_ignore_ascii_case("otpauth://"))
        {
            self.view.codes.error = Some(NOT_A_CODE.to_owned());
            return;
        }
        match read_otp(text) {
            Ok(otp) => self.codes_start_adding(vec![otp], 0),
            Err(_) => self.view.codes.error = Some(BAD_LINK.to_owned()),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn codes_type(
        &mut self,
        issuer: String,
        account: String,
        key: &str,
        hotp: bool,
        digits: u32,
        period: u32,
        algorithm_name: &str,
    ) {
        let read = || -> Option<OtpParams> {
            let bare = read_otp(key).ok()?;
            let typed = OtpParams {
                kind: if hotp { OtpKind::Hotp } else { OtpKind::Totp },
                issuer: issuer.trim().to_owned(),
                account: account.trim().to_owned(),
                secret: bare.secret.clone(),
                algorithm: algorithm(algorithm_name)?,
                digits: u8::try_from(digits).ok()?,
                period: if hotp { 30 } else { period },
                counter: 0,
            };
            // Read back through the link, so every bound a scanned code meets applies here too.
            read_otp(&write_otp_link(&typed)).ok()
        };
        match read() {
            Some(otp) => self.codes_start_adding(vec![otp], 0),
            None => self.view.codes.error = Some(BAD_KEY.to_owned()),
        }
    }

    fn codes_save_adding(&mut self) {
        let Some(target) = self.codes.target else {
            return;
        };
        let codes = std::mem::take(&mut self.codes.adding);
        let held: Vec<OtpParams> = self
            .codes
            .sync
            .entries(target)
            .filter_map(|(_, e)| read_otp(link_of(e)).ok())
            .collect();
        let mut saved = 0;
        for otp in &codes {
            if held.iter().any(|h| super::same_code(h, otp)) {
                continue;
            }
            match self.codes_change(Op::Save(target, new_entry(otp))) {
                Ok(()) => saved += 1,
                Err(error) => {
                    self.view.codes.error = Some(said(&error));
                    break;
                }
            }
        }
        self.codes.skipped = 0;
        self.view.codes.notice = Some(match saved {
            0 => "Already saved.".to_owned(),
            1 => "Code saved.".to_owned(),
            n => format!("{n} codes saved."),
        });
    }

    fn codes_rename(&mut self, scope_id: i64, id: &str, issuer: String, account: String) {
        let issuer = issuer.trim().to_owned();
        let account = account.trim().to_owned();
        if issuer.is_empty() {
            self.view.codes.error = Some(NO_NAME.to_owned());
            return;
        }
        self.codes_edit(scope_id, id, Edit::Rename { issuer, account });
    }

    /// The next HOTP code: the counter goes up and is kept before the code shows.
    fn codes_next(&mut self, scope_id: i64, id: &str) {
        let Some(entry) = self.held_entry(scope_id, id) else {
            return;
        };
        let Ok(otp) = read_otp(link_of(&entry)) else {
            return;
        };
        if otp.kind != OtpKind::Hotp {
            return;
        }
        let Some(counter) = otp.counter.checked_add(1) else {
            return;
        };
        self.codes_edit(scope_id, id, Edit::Counter(counter));
    }

    fn codes_ask_check(&mut self, pending: Pending, reason: &str) {
        self.biometric_serial = self.biometric_serial.wrapping_add(1);
        self.view.codes.biometric = Some(BiometricRequestView {
            id: self.biometric_serial,
            reason: reason.to_owned(),
        });
        self.codes.pending = Some(pending);
    }

    /// True when the answer was for this page, so the other checks leave it alone.
    pub(crate) fn codes_biometric_result(&mut self, id: u64, confirmed: bool) -> bool {
        if self.view.codes.biometric.as_ref().map(|b| b.id) != Some(id) {
            return false;
        }
        self.view.codes.biometric = None;
        let Some(pending) = self.codes.pending.take() else {
            return true;
        };
        if !confirmed {
            self.view.codes.error = Some(NOT_CONFIRMED.to_owned());
            return true;
        }
        match pending {
            Pending::Reveal(at) => self.codes_reveal(at),
            Pending::Delete(at) => {
                if self.held_entry(at.scope_id, &at.id).is_some() {
                    self.view.codes.confirm_delete = Some(at);
                }
            }
        }
        true
    }

    fn codes_reveal(&mut self, at: CodeRef) {
        let Some(entry) = self.held_entry(at.scope_id, &at.id) else {
            return;
        };
        let Ok(otp) = read_otp(link_of(&entry)) else {
            self.view.codes.error = Some(BAD_KEY.to_owned());
            return;
        };
        let (issuer, account) = names(&entry, Some(&otp));
        self.codes_hide_key();
        self.view.codes.revealed = Some(RevealedCodeKeyView {
            id: at.id,
            scope_id: at.scope_id,
            issuer,
            account,
            key: grouped_key(&otp.secret),
            link: write_otp_link(&otp),
        });
        let done = self.done_tx.clone();
        self.codes.hide_key = Some(tokio::spawn(async move {
            tokio::time::sleep(REVEAL_FOR).await;
            let _ = done.send(Done::Local(Box::new(Runner::codes_hide_key)));
        }));
    }

    fn codes_delete_answer(&mut self, yes: bool) {
        let Some(at) = self.view.codes.confirm_delete.take() else {
            return;
        };
        if !yes {
            return;
        }
        if self
            .view
            .codes
            .revealed
            .as_ref()
            .is_some_and(|r| r.id == at.id)
        {
            self.codes_hide_key();
        }
        match self.codes_change(Op::Delete(at.scope_id, at.id.clone())) {
            Ok(()) => {
                if self.codes.detail.as_ref() == Some(&at) {
                    self.codes.detail = None;
                }
                self.view.codes.notice = Some("Deleted.".to_owned());
            }
            Err(error) => self.view.codes.error = Some(said(&error)),
        }
    }

    fn codes_ask_unlock(&mut self, scope_id: i64) {
        let Some(info) = self.codes.sync.scopes().find(|i| i.id == scope_id) else {
            return;
        };
        let team = info.team_id.is_some();
        self.view.codes.unlock = Some(UnlockCodesView {
            scope_id,
            name: if team {
                info.name.clone()
            } else {
                super::PERSONAL.to_owned()
            },
            team,
            busy: false,
            error: None,
        });
    }

    fn codes_unlock(&mut self, text: Zeroizing<String>) {
        let Some(sheet) = self.view.codes.unlock.as_mut() else {
            return;
        };
        if sheet.busy || text.trim().is_empty() {
            return;
        }
        sheet.busy = true;
        sheet.error = None;
        let scope_id = sheet.scope_id;
        self.codes_job(Job::Unlock { scope_id, text });
    }

    fn codes_set_up(&mut self, passphrase: Zeroizing<String>, again: Zeroizing<String>) {
        let scope_id = self
            .codes
            .sync
            .scopes()
            .find(|i| i.team_id.is_none())
            .map(|i| i.id);
        let Some(sheet) = self.view.codes.set_up.as_mut() else {
            return;
        };
        if sheet.busy {
            return;
        }
        sheet.error = if let Some(problem) = passphrase_problem(&passphrase) {
            Some(problem.message().to_owned())
        } else if passphrase != again {
            Some(NOT_SAME.to_owned())
        } else {
            None
        };
        let Some(scope_id) = scope_id.filter(|_| sheet.error.is_none()) else {
            return;
        };
        sheet.busy = true;
        self.codes_job(Job::SetUp {
            scope_id,
            passphrase,
        });
    }

    pub(crate) fn codes_act(&mut self, intent: CodesIntent) {
        self.codes_load();
        self.codes_clear_lines();
        match intent {
            CodesIntent::Search { text } => self.view.codes.search = text,
            CodesIntent::Copied { .. } => {
                self.view.codes.notice = Some("Code copied.".to_owned());
            }
            CodesIntent::Read { text } => self.codes_read(&Zeroizing::new(text)),
            CodesIntent::Type {
                issuer,
                account,
                key,
                hotp,
                digits,
                period,
                algorithm,
            } => {
                let key = Zeroizing::new(key);
                self.codes_type(issuer, account, &key, hotp, digits, period, &algorithm);
            }
            CodesIntent::ChooseTarget { scope_id } => self.codes.target = Some(scope_id),
            CodesIntent::SaveAdding => self.codes_save_adding(),
            CodesIntent::CancelAdding => {
                self.codes.adding.clear();
                self.codes.skipped = 0;
            }
            CodesIntent::Open { scope_id, id } => {
                self.codes.detail = Some(CodeRef { scope_id, id });
            }
            CodesIntent::CloseDetail => {
                self.codes.detail = None;
                self.codes_hide_key();
            }
            CodesIntent::Rename {
                scope_id,
                id,
                issuer,
                account,
            } => self.codes_rename(scope_id, &id, issuer, account),
            CodesIntent::Favorite { scope_id, id, on } => {
                self.codes_edit(scope_id, &id, Edit::Favorite(on));
            }
            CodesIntent::Move { scope_id, id, to } => {
                self.codes_hide_key();
                match self.codes_change(Op::Move(scope_id, to, id.clone())) {
                    Ok(()) => {
                        self.codes.detail = Some(CodeRef { scope_id: to, id });
                        self.view.codes.notice = Some("Moved.".to_owned());
                    }
                    Err(error) => self.view.codes.error = Some(said(&error)),
                }
            }
            CodesIntent::Reveal { scope_id, id } => {
                if self.held_entry(scope_id, &id).is_some() {
                    self.codes_ask_check(
                        Pending::Reveal(CodeRef { scope_id, id }),
                        "Show the key of this code",
                    );
                }
            }
            CodesIntent::HideKey => self.codes_hide_key(),
            CodesIntent::Delete { scope_id, id } => {
                let writable = self
                    .codes
                    .sync
                    .scopes()
                    .any(|i| i.id == scope_id && i.can_write);
                if !writable {
                    self.view.codes.error = Some(said(&runova_sync::client::SyncError::ReadOnly));
                } else if self.held_entry(scope_id, &id).is_some() {
                    self.codes_ask_check(
                        Pending::Delete(CodeRef { scope_id, id }),
                        "Delete this code",
                    );
                }
            }
            CodesIntent::DeleteAnswer { yes } => self.codes_delete_answer(yes),
            CodesIntent::Next { scope_id, id } => self.codes_next(scope_id, &id),
            CodesIntent::KeepMine { scope_id, id } => {
                if let Err(error) = self.codes_change(Op::KeepMine(scope_id, id)) {
                    self.view.codes.error = Some(said(&error));
                }
            }
            CodesIntent::TakeTheirs { scope_id, id } => {
                if let Err(error) = self.codes_change(Op::TakeTheirs(scope_id, id)) {
                    self.view.codes.error = Some(said(&error));
                }
            }
            CodesIntent::AskUnlock { scope_id } => self.codes_ask_unlock(scope_id),
            CodesIntent::Unlock { text } => self.codes_unlock(Zeroizing::new(text)),
            CodesIntent::CancelUnlock => self.view.codes.unlock = None,
            CodesIntent::AskSetUp => {
                self.view.codes.set_up = Some(SetUpCodesView::default());
            }
            CodesIntent::SetUp { passphrase, again } => {
                self.codes_set_up(Zeroizing::new(passphrase), Zeroizing::new(again));
            }
            CodesIntent::SetUpDone | CodesIntent::CancelSetUp => {
                if let Some(mut sheet) = self.view.codes.set_up.take() {
                    sheet.phrase.iter_mut().for_each(zeroize::Zeroize::zeroize);
                }
            }
            CodesIntent::Sync => self.codes_job(Job::Sync),
        }
    }
}

#[uniffi::export]
impl Engine {
    /// Everything done on the Codes page (E183).
    pub fn codes(&self, intent: CodesIntent) {
        self.run(move |r| r.codes_act(intent));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_id_is_one_the_server_takes() {
        let id = new_id();
        assert_eq!(id.len(), 36);
        assert!(id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'));
        assert_ne!(id, new_id());
    }

    #[test]
    fn a_key_shows_in_groups_of_four() {
        assert_eq!(grouped_key("JBSWY3DPEHPK3PXP"), "JBSW Y3DP EHPK 3PXP");
        assert_eq!(grouped_key("ABCDEF"), "ABCD EF");
    }

    #[test]
    fn a_new_entry_is_a_login_with_a_code_and_no_password() {
        let otp = read_otp("otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&issuer=Example")
            .unwrap();
        let entry = new_entry(&otp);
        assert_eq!(entry["type"], "login");
        assert_eq!(entry["title"], "Example");
        assert_eq!(entry["password"], "");
        assert!(entry.get("lastUsedAt").is_none() && entry.get("syncTeamId").is_none());
        assert_eq!(
            read_otp(entry["totpSecret"].as_str().unwrap()).unwrap(),
            otp
        );
    }
}
