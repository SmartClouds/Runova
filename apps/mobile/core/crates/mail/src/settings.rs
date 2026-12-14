//! What somebody can set: how the app behaves on this phone, and their account, folders, labels,
//! senders and rules on the server.

use crate::api::{Folder, Identity, Label, Mailbox};
use crate::engine::{MailCore, Runner};
use crate::http::ApiError;
use crate::letters::MailError;
use crate::rich::{self, RichText};
use crate::session::{Account, Session};
use crate::view::{IdentityView, PreferencesView};
use reqwest::Method;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::future::Future;
use std::sync::Arc;

const PREFERENCES: &str = "preferences";
const MAX_SENDERS: usize = 500;
const MAX_UNDO_SECONDS: u32 = 60;

/// How the app behaves on this phone, for every account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct Preferences {
    /// How long a letter can be taken back after Send.
    pub undo_seconds: u32,
    /// Pictures from the internet tell their sender that and when a letter was read.
    loads_pictures: bool,
    /// Senders whose pictures may always load, in lower case.
    pictures_from: Vec<String>,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            undo_seconds: 10,
            loads_pictures: false,
            pictures_from: Vec::new(),
        }
    }
}

impl Preferences {
    pub fn read(db: &crate::db::Db) -> Self {
        db.setting(PREFERENCES).ok().flatten().unwrap_or_default()
    }

    pub fn may_load_pictures(&self, sender: &str) -> bool {
        self.loads_pictures || self.pictures_from.contains(&sender.to_lowercase())
    }

    pub fn view(&self) -> PreferencesView {
        PreferencesView {
            undo_seconds: self.undo_seconds,
            loads_pictures: self.loads_pictures,
            pictures_from: self.pictures_from.clone(),
        }
    }
}

impl Runner {
    fn prefer(&mut self, change: impl FnOnce(&mut Preferences)) {
        change(&mut self.preferences);
        let _ = self.db.set_setting(PREFERENCES, &self.preferences);
    }
}

pub(crate) fn identity_view(identity: &Identity) -> IdentityView {
    let (signature, kept) = rich::read(&identity.signature);
    IdentityView {
        id: identity.address_id.clone(),
        address: identity.address.clone(),
        name: identity.name.clone(),
        is_default: identity.is_default,
        signature,
        has_kept: !kept.trim().is_empty(),
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Profile {
    pub email: String,
    pub name: String,
    pub has_two_factor: bool,
    pub used_bytes: i64,
    pub quota_bytes: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Me {
    email: String,
    display_name: String,
    two_factor_enabled: bool,
}

/// A sign-in of this account, here or on another device.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct SignedIn {
    pub id: String,
    /// `web`, `android`, `ios` or `desktop`.
    pub client: String,
    pub name: String,
    pub created_at: i64,
    pub last_seen_at: i64,
    /// This phone.
    pub current: bool,
}

/// What an authenticator app needs. Shown once.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, uniffi::Record)]
pub struct TwoFactorKey {
    pub key: String,
    /// What the QR code holds. An authenticator on the same phone opens it too.
    pub uri: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecoveryCodes {
    recovery_codes: Vec<String>,
}

/// An address or a whole domain that always comes in, or never.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, uniffi::Record)]
pub struct Sender {
    pub id: String,
    pub sender: String,
    pub allow: bool,
}

/// What is done with new mail before anybody sees it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    /// Empty for one that is new.
    #[serde(skip_serializing)]
    pub id: String,
    pub name: String,
    pub from_contains: Option<String>,
    pub to_contains: Option<String>,
    pub subject_contains: Option<String>,
    pub has_attachment: Option<bool>,
    pub move_to_folder_id: Option<String>,
    pub add_label_id: Option<String>,
    pub mark_read: bool,
    pub star: bool,
}

impl Rule {
    /// What was left empty does not matter, and an empty text would fit everything.
    fn tidy(mut self) -> Self {
        for text in [
            &mut self.from_contains,
            &mut self.to_contains,
            &mut self.subject_contains,
        ] {
            *text = text
                .take()
                .map(|t| t.trim().to_owned())
                .filter(|t| !t.is_empty());
        }
        self.name = self.name.trim().to_owned();
        self
    }
}

impl MailCore {
    /// Asks the server of an account something, next to everything else.
    async fn with<T, F>(
        &self,
        account: &str,
        work: impl FnOnce(Arc<Session>) -> F + Send + 'static,
    ) -> Result<T, MailError>
    where
        T: Send + 'static,
        F: Future<Output = Result<T, ApiError>> + Send + 'static,
    {
        let id = account.to_owned();
        let session = self.ask(move |runner| runner.session(&id)).await?;
        let Some(session) = session else {
            return Err(MailError::from(&ApiError::SignedOut));
        };
        self.work(work(session))
            .await?
            .map_err(|error| self.refused(account, &error))
    }

    async fn call<T: DeserializeOwned + Send + 'static>(
        &self,
        account: &str,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<T, MailError> {
        let path = path.to_owned();
        self.with(account, move |session| async move {
            session.call(method, &path, body).await
        })
        .await
    }

    /// One that changes the mailbox. The phone looks at what came of it right after.
    async fn change<T: DeserializeOwned + Send + 'static>(
        &self,
        account: &str,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<T, MailError> {
        let answer = self.call(account, method, path, body).await;
        let id = account.to_owned();
        self.run(move |runner| runner.look(&id));
        answer
    }

    async fn have_me(&self, account: &str, me: Account) {
        let id = account.to_owned();
        self.run(move |runner| {
            runner.update(&id, |saved| {
                saved.name = me.display_name;
                saved.email = me.email;
            });
        });
    }
}

#[uniffi::export]
impl MailCore {
    // On this phone

    pub fn set_undo_seconds(&self, seconds: u32) {
        self.run(move |r| r.prefer(|p| p.undo_seconds = seconds.min(MAX_UNDO_SECONDS)));
    }

    pub fn set_loads_pictures(&self, is_on: bool) {
        self.run(move |r| r.prefer(|p| p.loads_pictures = is_on));
    }

    /// Loads the pictures of one sender from now on, or asks again.
    pub fn set_pictures_from(&self, sender: String, is_on: bool) {
        let sender = sender.trim().to_lowercase();
        self.run(move |r| {
            r.prefer(|p| {
                p.pictures_from.retain(|one| *one != sender);
                if is_on {
                    p.pictures_from.push(sender);
                }
                let too_many = p.pictures_from.len().saturating_sub(MAX_SENDERS);
                p.pictures_from.drain(..too_many);
            });
        });
    }

    // The account

    pub async fn profile(&self, account: String) -> Result<Profile, MailError> {
        self.with(&account, |session| async move {
            let me: Me = session.get("/me").await?;
            let mailbox: Mailbox = session.get("/mail").await?;
            Ok(Profile {
                email: me.email,
                name: me.display_name,
                has_two_factor: me.two_factor_enabled,
                used_bytes: mailbox.used_bytes,
                quota_bytes: mailbox.quota_bytes,
            })
        })
        .await
    }

    pub async fn set_name(&self, account: String, name: String) -> Result<(), MailError> {
        let body = json!({ "displayName": name.trim() });
        let me = self
            .call(&account, Method::PATCH, "/me", Some(body))
            .await?;
        self.have_me(&account, me).await;
        Ok(())
    }

    /// The other sign-ins of the account end with it.
    pub async fn change_password(
        &self,
        account: String,
        current: String,
        new: String,
    ) -> Result<(), MailError> {
        let body = json!({ "currentPassword": current, "newPassword": new });
        let me = self
            .call(&account, Method::PUT, "/me/password", Some(body))
            .await?;
        self.have_me(&account, me).await;
        Ok(())
    }

    /// Proves who is there, for what is refused with `step-up-required`. `code` is from the
    /// authenticator app, or one of the recovery codes.
    pub async fn step_up(
        &self,
        account: String,
        password: String,
        code: String,
    ) -> Result<(), MailError> {
        let (code, recovery) = crate::sign_in::code_or_recovery(&code);
        let body = json!({ "password": password, "code": code, "recoveryCode": recovery });
        self.call(&account, Method::POST, "/auth/step-up", Some(body))
            .await
    }

    pub async fn start_two_factor(&self, account: String) -> Result<TwoFactorKey, MailError> {
        self.call(&account, Method::POST, "/me/two-factor", None)
            .await
    }

    /// Turns it on, and gives the recovery codes, which are shown only now.
    pub async fn confirm_two_factor(
        &self,
        account: String,
        code: String,
    ) -> Result<Vec<String>, MailError> {
        let digits: String = code.chars().filter(char::is_ascii_digit).collect();
        let body = json!({ "code": digits });
        let codes: RecoveryCodes = self
            .call(&account, Method::PUT, "/me/two-factor", Some(body))
            .await?;
        Ok(codes.recovery_codes)
    }

    pub async fn stop_two_factor(&self, account: String) -> Result<(), MailError> {
        self.call(&account, Method::DELETE, "/me/two-factor", None)
            .await
    }

    pub async fn sign_ins(&self, account: String) -> Result<Vec<SignedIn>, MailError> {
        self.call(&account, Method::GET, "/me/sessions", None).await
    }

    pub async fn end_sign_in(&self, account: String, id: String) -> Result<(), MailError> {
        let path = format!("/me/sessions/{id}");
        self.call(&account, Method::DELETE, &path, None).await
    }

    /// Ends every sign-in but this one.
    pub async fn end_other_sign_ins(&self, account: String) -> Result<(), MailError> {
        self.call(&account, Method::DELETE, "/me/sessions", None)
            .await
    }

    // Writing

    /// The addresses the account writes from, with their signatures.
    pub async fn identities(&self, account: String) -> Result<Vec<IdentityView>, MailError> {
        let found: Vec<Identity> = self
            .call(&account, Method::GET, "/mail/identities", None)
            .await?;
        let views = found.iter().map(identity_view).collect();
        self.run(move |runner| runner.have_identities(&account, found));
        Ok(views)
    }

    /// `keeps_rest` keeps what of the signature this phone cannot show as text.
    pub async fn set_identity(
        &self,
        account: String,
        id: String,
        name: String,
        signature: RichText,
        keeps_rest: bool,
        is_default: bool,
    ) -> Result<Vec<IdentityView>, MailError> {
        let (of, one) = (account.clone(), id.clone());
        let before = self
            .ask(move |runner| {
                let lane = runner.lane(&of)?;
                let found = lane.identities.iter().find(|i| i.address_id == one)?;
                Some(found.signature.clone())
            })
            .await?
            .unwrap_or_default();
        let (text, kept) = rich::split(&before);
        // Written anew only when it changed, so nothing another program put there is lost.
        let text = match rich::read(&text).0 == signature {
            true => text,
            false if signature.is_blank() => String::new(),
            false => rich::write_html(&signature),
        };
        let kept = if keeps_rest { kept } else { String::new() };
        let body = json!({
            "name": name.trim(), "signature": text + &kept, "isDefault": is_default,
        });
        let path = format!("/mail/identities/{id}");
        let _: Identity = self.call(&account, Method::PUT, &path, Some(body)).await?;
        self.identities(account).await
    }

    // Folders and labels

    pub async fn add_folder(
        &self,
        account: String,
        name: String,
        parent: Option<String>,
    ) -> Result<(), MailError> {
        let body = json!({ "name": name.trim(), "parentId": parent });
        let _: Folder = self
            .change(&account, Method::POST, "/mail/folders", Some(body))
            .await?;
        Ok(())
    }

    pub async fn rename_folder(
        &self,
        account: String,
        id: String,
        name: String,
    ) -> Result<(), MailError> {
        let (path, body) = (
            format!("/mail/folders/{id}"),
            json!({ "name": name.trim() }),
        );
        let _: Folder = self
            .change(&account, Method::PATCH, &path, Some(body))
            .await?;
        Ok(())
    }

    /// Its mail, and that of the folders in it, goes to the trash.
    pub async fn delete_folder(&self, account: String, id: String) -> Result<(), MailError> {
        let path = format!("/mail/folders/{id}");
        self.change(&account, Method::DELETE, &path, None).await
    }

    /// Deletes everything in spam or the trash for good.
    pub async fn empty_folder(&self, account: String, kind: String) -> Result<(), MailError> {
        let of = account.clone();
        let folder = self
            .ask(move |runner| {
                let key = runner.lane(&of)?.key;
                let folders = runner.db.folders(key).ok()?;
                crate::acts::folder_of(&folders, &kind).map(str::to_owned)
            })
            .await?
            .ok_or_else(MailError::gone)?;
        let path = format!("/mail/folders/{folder}/empty");
        let _: Value = self.change(&account, Method::POST, &path, None).await?;
        Ok(())
    }

    /// `id` is empty for a new one.
    pub async fn save_label(
        &self,
        account: String,
        id: String,
        name: String,
        color: String,
    ) -> Result<(), MailError> {
        let body = json!({ "name": name.trim(), "color": color });
        let (method, path) = if id.is_empty() {
            (Method::POST, "/mail/labels".to_owned())
        } else {
            (Method::PATCH, format!("/mail/labels/{id}"))
        };
        let _: Label = self.change(&account, method, &path, Some(body)).await?;
        Ok(())
    }

    pub async fn delete_label(&self, account: String, id: String) -> Result<(), MailError> {
        let path = format!("/mail/labels/{id}");
        self.change(&account, Method::DELETE, &path, None).await
    }

    // What comes in

    pub async fn senders(&self, account: String) -> Result<Vec<Sender>, MailError> {
        self.call(&account, Method::GET, "/mail/senders", None)
            .await
    }

    /// Always lets mail of an address or a domain in, or sends it to spam.
    pub async fn save_sender(
        &self,
        account: String,
        sender: String,
        allow: bool,
    ) -> Result<(), MailError> {
        let body = json!({ "sender": sender.trim(), "allow": allow });
        let _: Sender = self
            .call(&account, Method::POST, "/mail/senders", Some(body))
            .await?;
        Ok(())
    }

    pub async fn delete_sender(&self, account: String, id: String) -> Result<(), MailError> {
        let path = format!("/mail/senders/{id}");
        self.call(&account, Method::DELETE, &path, None).await
    }

    pub async fn rules(&self, account: String) -> Result<Vec<Rule>, MailError> {
        self.call(&account, Method::GET, "/mail/rules", None).await
    }

    pub async fn save_rule(&self, account: String, rule: Rule) -> Result<(), MailError> {
        let rule = rule.tidy();
        let (method, path) = if rule.id.is_empty() {
            (Method::POST, "/mail/rules".to_owned())
        } else {
            (Method::PUT, format!("/mail/rules/{}", rule.id))
        };
        let body = serde_json::to_value(&rule).ok();
        let _: Rule = self.call(&account, method, &path, body).await?;
        Ok(())
    }

    pub async fn delete_rule(&self, account: String, id: String) -> Result<(), MailError> {
        let path = format!("/mail/rules/{id}");
        self.call(&account, Method::DELETE, &path, None).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    #[test]
    fn pictures_load_for_whom_they_may() {
        let mut preferences = Preferences::default();
        assert!(!preferences.may_load_pictures("kim@x.org"));
        preferences.pictures_from.push("kim@x.org".to_owned());
        assert!(preferences.may_load_pictures("Kim@X.org"));
        assert!(!preferences.may_load_pictures("lee@x.org"));
        preferences.loads_pictures = true;
        assert!(preferences.may_load_pictures("lee@x.org"));
    }

    #[test]
    fn what_was_set_stays_and_what_is_new_has_its_usual_value() {
        let db = Db::in_memory().unwrap();
        assert_eq!(Preferences::read(&db), Preferences::default());

        db.set_setting(PREFERENCES, &json!({ "undo_seconds": 30 }))
            .unwrap();

        let read = Preferences::read(&db);
        assert_eq!(read.undo_seconds, 30);
        assert!(!read.loads_pictures);
    }

    #[test]
    fn an_empty_condition_is_none() {
        let rule = Rule {
            id: String::new(),
            name: " Trips ".to_owned(),
            from_contains: Some("  ".to_owned()),
            to_contains: None,
            subject_contains: Some(" ticket ".to_owned()),
            has_attachment: None,
            move_to_folder_id: None,
            add_label_id: None,
            mark_read: false,
            star: true,
        }
        .tidy();

        assert_eq!(rule.name, "Trips");
        assert_eq!(rule.from_contains, None);
        assert_eq!(rule.subject_contains.as_deref(), Some("ticket"));
        assert!(serde_json::to_value(&rule).unwrap().get("id").is_none());
    }
}
