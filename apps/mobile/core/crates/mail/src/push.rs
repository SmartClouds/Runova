//! Being told of new mail while the app is closed (E167). Only runovahq.com can wake the phone, so the
//! phone signs in there once, in the browser, and arranges for every mail account that its server may ask
//! for it. runovahq.com learns an opaque tag of the account, and the server learns an opaque id.

use crate::accounts::tag_of;
use crate::engine::{MailCore, Runner};
use crate::http::{ANSWER_TIMEOUT, ApiError, Http, Payload, read};
use crate::letters::MailError;
use crate::secure::SecureStore;
use crate::session::{Session, now_ms};
use crate::view::{PushAccountView, PushState, PushView};
use reqwest::Method;
use runova_api::auth::{
    self, AuthError, DeviceInfo, RUNOVA_MAIL, StoredTokens, TokenStore, begin_sign_in_of,
    read_callback_of,
};
use runova_api::http::ReqwestTransport;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use std::time::Duration;

const TOKENS: &str = "runova";
/// What the browser has to bring back. The phone may end the app while the browser is open.
const ASKED: &str = "runova-asked";
const LINKED: &str = "push";
const PHONE_TOKEN: &str = "push-token";
const DEVICE: &str = "device-id";
/// What is arranged is looked at again this often, in case somebody changed it elsewhere.
const CHECK_EVERY: i64 = 12 * 60 * 60 * 1000;
/// While the app is on the screen, what did not work is tried again after this.
const AGAIN: Duration = Duration::from_secs(60);

/// The sign-in to Runova, and which accounts listen.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Linked {
    email: String,
    /// The phone's push token that runovahq.com has.
    told: Option<String>,
    /// The subscription of each mail account.
    accounts: BTreeMap<String, String>,
    checked_at: i64,
}

#[derive(Serialize, Deserialize)]
struct Asked {
    verifier: String,
    state: String,
}

/// What the phone knows about being told of mail.
pub(crate) struct Push {
    runova: Runova,
    linked: Option<Linked>,
    token: Option<String>,
    is_busy: bool,
    /// Something changed while it was busy.
    wants: bool,
    problem: Option<String>,
    states: HashMap<String, (PushState, Option<String>)>,
}

impl Push {
    pub fn new(
        db: &crate::db::Db,
        http: Http,
        base: &str,
        secure: Arc<dyn SecureStore>,
    ) -> Option<Self> {
        let base = base.trim_end_matches('/').to_owned();
        let transport = Arc::new(ReqwestTransport::new().ok()?);
        let clock = || u64::try_from(now_ms() / 1000).unwrap_or(0);
        let session = auth::Session::new(&base, transport, Arc::new(Keep(secure)), Box::new(clock));
        Some(Self {
            runova: Runova {
                base,
                http,
                session: Arc::new(session.of(RUNOVA_MAIL)),
            },
            linked: db.setting(LINKED).ok().flatten(),
            token: db.setting(PHONE_TOKEN).ok().flatten(),
            is_busy: false,
            wants: false,
            problem: None,
            states: HashMap::new(),
        })
    }
}

/// The tokens of Runova, next to those of the mail accounts.
struct Keep(Arc<dyn SecureStore>);

#[derive(Serialize, Deserialize)]
struct Kept {
    access: String,
    refresh: String,
    expires_at: u64,
    session: i64,
}

impl TokenStore for Keep {
    fn load(&self) -> Option<StoredTokens> {
        let kept: Kept = serde_json::from_str(&self.0.get(TOKENS.to_owned())?).ok()?;
        Some(StoredTokens {
            access_token: kept.access,
            refresh_token: kept.refresh,
            expires_at: kept.expires_at,
            session_id: kept.session,
        })
    }

    fn save(&self, tokens: &StoredTokens) {
        let kept = Kept {
            access: tokens.access_token.clone(),
            refresh: tokens.refresh_token.clone(),
            expires_at: tokens.expires_at,
            session: tokens.session_id,
        };
        if let Ok(text) = serde_json::to_string(&kept) {
            self.0.set(TOKENS.to_owned(), text);
        }
    }

    fn clear(&self) {
        self.0.remove(TOKENS.to_owned());
    }
}

/// runovahq.com, as the phone's own sign-in reaches it.
#[derive(Clone)]
struct Runova {
    base: String,
    http: Http,
    session: Arc<auth::Session>,
}

impl Runova {
    async fn send(
        &self,
        token: &str,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<Vec<u8>, ApiError> {
        let url = format!("{}/api/v1{path}", self.base);
        let payload = body.map_or(Payload::None, Payload::Json);
        self.http
            .send(method, &url, Some(token), &payload, ANSWER_TIMEOUT)
            .await
            .map_err(|error| match error {
                ApiError::Refused(problem) if problem.status == 401 => ApiError::SignedOut,
                other => other,
            })
    }

    async fn call<T: DeserializeOwned>(
        &self,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<T, ApiError> {
        let token = self.session.access_token().await.map_err(|e| of_auth(&e))?;
        read(&self.send(&token, method, path, body).await?)
    }

    /// Best effort: the mail server forgets it too, and then nobody can use it.
    fn drop_subscription(&self, id: String) {
        let runova = self.clone();
        tokio::spawn(async move {
            let path = format!("/mail-subscriptions/{id}");
            let _ = runova.call::<()>(Method::DELETE, &path, None).await;
        });
    }
}

fn of_auth(error: &AuthError) -> ApiError {
    match error {
        AuthError::SignedOut => ApiError::SignedOut,
        _ => ApiError::Offline,
    }
}

#[derive(Deserialize)]
struct Me {
    email: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ForPhone {
    server_id: Option<String>,
    subscription_id: Option<String>,
}

#[derive(Deserialize)]
struct Subscription {
    id: String,
}

enum Trouble {
    /// The mail server is not connected to Runova, so it has no way to ask.
    NotConnected,
    Refused(String),
    Later,
    /// The phone's sign-in to Runova has ended.
    Over,
}

impl From<ApiError> for Trouble {
    fn from(error: ApiError) -> Self {
        match error {
            error if error.is("not-found") => Self::NotConnected,
            error if error.is_temporary() => Self::Later,
            error => Self::Refused(error.text()),
        }
    }
}

/// What runovahq.com said, where being signed out means that all of it is over.
fn from_runova(error: ApiError) -> Trouble {
    match error {
        ApiError::SignedOut => Trouble::Over,
        error => error.into(),
    }
}

/// Makes one account listen. `made` is its subscription, which is there even when the mail server could
/// not be told of it.
async fn listen(
    runova: &Runova,
    session: &Session,
    made: &mut Option<String>,
) -> Result<(), Trouble> {
    let there: ForPhone = session.get("/push").await?;
    let Some(server) = there.server_id else {
        return Err(Trouble::NotConnected);
    };
    let body = json!({ "serverId": server, "accountTag": tag_of(&session.account) });
    let Subscription { id } = runova
        .call(Method::POST, "/mail-subscriptions", Some(body))
        .await
        .map_err(from_runova)?;
    *made = Some(id.clone());
    if there.subscription_id.as_ref() != Some(&id) {
        let body = json!({ "id": id });
        session
            .call::<()>(Method::PUT, "/push/subscription", Some(body))
            .await?;
    }
    Ok(())
}

/// What came of arranging everything.
struct Arranged {
    told: Option<String>,
    /// The subscription of each account, and whether its mail server knows it.
    accounts: Vec<(String, Option<String>, Result<(), Trouble>)>,
    trouble: Option<Trouble>,
}

async fn arrange(
    runova: Runova,
    platform: String,
    token: Option<String>,
    accounts: Vec<(String, Arc<Session>)>,
) -> Arranged {
    let mut done = Arranged {
        told: None,
        accounts: Vec::new(),
        trouble: None,
    };
    if let Some(token) = token {
        let body = json!({ "platform": platform, "pushToken": token });
        let path = "/accounts/me/push-devices/current";
        match runova.call::<Value>(Method::PUT, path, Some(body)).await {
            Ok(_) => done.told = Some(token),
            Err(error) => {
                done.trouble = Some(from_runova(error));
                return done;
            }
        }
    }
    for (id, session) in accounts {
        let mut made = None;
        let answer = listen(&runova, &session, &mut made).await;
        if matches!(answer, Err(Trouble::Over)) {
            done.trouble = Some(Trouble::Over);
            return done;
        }
        done.accounts.push((id, made, answer));
    }
    done
}

impl Runner {
    fn save_push(&self) {
        let _ = self.db.set_setting(LINKED, &self.push.linked);
    }

    /// Makes whatever is missing: the phone's token at Runova, and a subscription for every account.
    pub fn settle_push(&mut self) {
        if self.push.is_busy {
            self.push.wants = true;
            return;
        }
        let Some(linked) = &self.push.linked else {
            return;
        };
        let is_old = !(0..CHECK_EVERY).contains(&(now_ms() - linked.checked_at));
        let token = self.push.token.clone();
        let token = token.filter(|token| is_old || linked.told.as_ref() != Some(token));
        let missing: Vec<String> = self
            .index
            .items
            .iter()
            .filter(|a| !a.is_signed_out && (is_old || !linked.accounts.contains_key(&a.id)))
            .map(|a| a.id.clone())
            .collect();
        if token.is_none() && missing.is_empty() {
            return;
        }
        let accounts = missing
            .into_iter()
            .filter_map(|id| self.session(&id).map(|session| (id, session)))
            .collect();
        self.push.is_busy = true;
        let runova = self.push.runova.clone();
        let platform = self.deps.platform.clone();
        self.work(
            arrange(runova, platform, token, accounts),
            Runner::push_arranged,
        );
    }

    fn push_arranged(&mut self, done: Arranged) {
        self.push.is_busy = false;
        let Some(linked) = &mut self.push.linked else {
            return;
        };
        let is_later = |answer: &Result<(), Trouble>| matches!(answer, Err(Trouble::Later));
        let tries_again = matches!(done.trouble, Some(Trouble::Later))
            || done.accounts.iter().any(|(_, _, answer)| is_later(answer));
        match done.trouble {
            Some(Trouble::Over) => {
                let text = "Your sign-in to Runova has ended. Turn notifications on again.";
                self.forget_push(Some(text.to_owned()));
                return;
            }
            Some(Trouble::Refused(text)) => self.push.problem = Some(text),
            Some(_) => {
                self.push.problem =
                    Some("Runova could not be reached. It is tried again.".to_owned());
            }
            None => {
                self.push.problem = None;
                linked.checked_at = now_ms();
            }
        }
        if done.told.is_some() {
            linked.told = done.told;
        }
        for (id, made, answer) in done.accounts {
            let Some(account) = self.index.get(&id) else {
                // Signed out while it was arranged.
                if let Some(subscription) = made {
                    self.push.runova.drop_subscription(subscription);
                }
                continue;
            };
            if account.is_signed_out {
                continue;
            }
            let state = match answer {
                Ok(()) => {
                    linked.accounts.extend(made.map(|made| (id.clone(), made)));
                    (PushState::On, None)
                }
                Err(Trouble::Refused(text)) => (PushState::Failed, Some(text)),
                Err(Trouble::NotConnected) => (PushState::NotConnected, None),
                // A subscription that worked before still does.
                Err(_) if linked.accounts.contains_key(&id) => (PushState::On, None),
                Err(_) => (PushState::Waiting, None),
            };
            if state.0 != PushState::On {
                linked.accounts.remove(&id);
            }
            self.push.states.insert(id, state);
        }
        self.save_push();
        if std::mem::take(&mut self.push.wants) {
            self.settle_push();
        } else if tries_again && self.is_awake {
            let round = self.round;
            self.later(AGAIN, move |runner| {
                if runner.round == round {
                    runner.settle_push();
                }
            });
        }
    }

    /// The mail server forgot the subscription with the sign-in before this one.
    pub fn has_new_session(&mut self, id: &str) {
        self.push.states.remove(id);
        if let Some(linked) = &mut self.push.linked {
            linked.accounts.remove(id);
            self.save_push();
        }
    }

    /// An account left the phone.
    pub fn stop_listening(&mut self, id: &str) {
        self.push.states.remove(id);
        let Some(linked) = &mut self.push.linked else {
            return;
        };
        if let Some(subscription) = linked.accounts.remove(id) {
            self.save_push();
            self.push.runova.drop_subscription(subscription);
        }
    }

    pub fn stop_push(&mut self) {
        self.forget_push(None);
    }

    /// Nobody is told any more. Best effort on both servers: the phone forgets it either way.
    fn forget_push(&mut self, problem: Option<String>) {
        let Some(linked) = self.push.linked.take() else {
            return;
        };
        self.push.problem = problem;
        self.push.wants = false;
        self.push.states.clear();
        self.save_push();
        self.deps.secure.remove(ASKED.to_owned());
        for id in linked.accounts.keys() {
            if let Some(session) = self.session(id) {
                tokio::spawn(async move {
                    let path = "/push/subscription";
                    let _ = session.call::<()>(Method::DELETE, path, None).await;
                });
            }
        }
        let runova = self.push.runova.clone();
        tokio::spawn(async move {
            let token = runova.session.access_token().await;
            runova.session.sign_out().await;
            if let Ok(token) = token {
                let path = "/sessions/current";
                let _ = runova.send(&token, Method::DELETE, path, None).await;
            }
        });
    }

    fn device_id(&self) -> String {
        if let Ok(Some(id)) = self.db.setting::<String>(DEVICE) {
            return id;
        }
        let id = crate::compose::new_id();
        let _ = self.db.set_setting(DEVICE, &id);
        id
    }

    fn ask_for_push(&mut self) -> String {
        let device = DeviceInfo {
            device_id: self.device_id(),
            name: self.deps.device_name.clone(),
            platform: self.deps.platform.clone(),
            app_version: self.deps.app_version.clone(),
        };
        let mut random = |length: usize| {
            let mut bytes = vec![0; length];
            let _ = getrandom::fill(&mut bytes);
            bytes
        };
        let base = &self.push.runova.base;
        let request = begin_sign_in_of(&RUNOVA_MAIL, base, &device, None, &mut random);
        let asked = Asked {
            verifier: request.verifier,
            state: request.state,
        };
        if let Ok(text) = serde_json::to_string(&asked) {
            self.deps.secure.set(ASKED.to_owned(), text);
        }
        self.push.problem = None;
        request.url
    }

    fn push_came_back(&mut self, url: &str) {
        let asked = self.deps.secure.get(ASKED.to_owned());
        let Some(asked) = asked.and_then(|text| serde_json::from_str::<Asked>(&text).ok()) else {
            return;
        };
        let code = match read_callback_of(&RUNOVA_MAIL, url, &asked.state) {
            Ok(code) => code,
            Err(AuthError::Declined) => {
                self.deps.secure.remove(ASKED.to_owned());
                return;
            }
            Err(_) => {
                let text = "That sign-in did not start in this app. Try again.";
                self.push.problem = Some(text.to_owned());
                return;
            }
        };
        self.deps.secure.remove(ASKED.to_owned());
        self.push.is_busy = true;
        let runova = self.push.runova.clone();
        self.work(
            async move {
                let signed = runova.session.complete_sign_in(&code, &asked.verifier);
                signed.await.map_err(|error| of_auth(&error))?;
                runova.call::<Me>(Method::GET, "/accounts/me", None).await
            },
            |runner, answer| {
                runner.push.is_busy = false;
                match answer {
                    Ok(me) => {
                        runner.push.problem = None;
                        runner.push.linked = Some(Linked {
                            email: me.email,
                            ..Linked::default()
                        });
                        runner.save_push();
                        runner.settle_push();
                    }
                    Err(error) => {
                        let text = if error.is_temporary() {
                            "Runova could not be reached. Check your connection and try again."
                        } else {
                            "Runova did not accept that sign-in. Try again."
                        };
                        runner.push.problem = Some(text.to_owned());
                    }
                }
            },
        );
    }

    pub fn push_view(&self) -> PushView {
        let linked = self.push.linked.as_ref();
        let state = |id: &String| match self.push.states.get(id) {
            Some(known) => known.clone(),
            None if linked.is_some_and(|l| l.accounts.contains_key(id)) => (PushState::On, None),
            None => (PushState::Waiting, None),
        };
        let accounts = self.index.items.iter().filter(|_| linked.is_some());
        PushView {
            is_on: linked.is_some(),
            email: linked.map(|l| l.email.clone()),
            is_busy: self.push.is_busy,
            problem: self.push.problem.clone(),
            has_token: self.push.token.is_some(),
            accounts: accounts
                .map(|account| {
                    let (state, problem) = state(&account.id);
                    PushAccountView {
                        account: account.id.clone(),
                        email: account.email.clone(),
                        state,
                        problem,
                    }
                })
                .collect(),
        }
    }
}

#[uniffi::export]
impl MailCore {
    /// The page to open in the phone's browser, where somebody signs in to Runova. It comes back
    /// to the app with `push_callback`.
    pub async fn push_link(&self) -> Result<String, MailError> {
        self.ask(Runner::ask_for_push).await
    }

    /// The link the browser came back with.
    pub fn push_callback(&self, url: String) {
        self.run(move |r| r.push_came_back(&url));
    }

    /// What Google or Apple call this phone. It may change at any time.
    pub fn push_token(&self, token: String) {
        self.run(move |r| {
            if r.push.token.as_ref() != Some(&token) {
                let _ = r.db.set_setting(PHONE_TOKEN, &token);
                r.push.token = Some(token);
            }
            r.settle_push();
        });
    }

    /// No notifications any more. The phone signs out of Runova.
    pub fn stop_push(&self) {
        self.run(Runner::stop_push);
    }
}
