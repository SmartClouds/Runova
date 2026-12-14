//! A mail server for the tests: real HTTP on this computer, checked call by call against the mail
//! server's own OpenAPI snapshot, with accounts and sessions that behave as the real ones do.
#![allow(dead_code)]

#[path = "../../../ffi/tests/common/website.rs"]
pub mod contract;
mod front;
pub mod mailbox;
pub mod site;

use contract::{Call, Fill, Website, serve};
use mailbox::Mailbox;
use runova_mail::engine::{Dependencies, MailCore};
use runova_mail::secure::SecureStore;
use runova_mail::view::{MailListener, MailView, SignInStep};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::{broadcast, watch};

const SNAPSHOT: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../../../mail/server/tests/Runova.Mail.Tests/Snapshots/openapi-v1.json"
);

pub const SAM: &str = "11111111-0000-4000-8000-000000000001";
pub const KIM: &str = "22222222-0000-4000-8000-000000000002";
pub const PASSWORD: &str = "correct horse battery";

#[derive(Default)]
pub struct Vault(pub Mutex<HashMap<String, String>>);

impl SecureStore for Vault {
    fn get(&self, key: String) -> Option<String> {
        self.0.lock().unwrap().get(&key).cloned()
    }

    fn set(&self, key: String, value: String) {
        self.0.lock().unwrap().insert(key, value);
    }

    fn remove(&self, key: String) {
        self.0.lock().unwrap().remove(&key);
    }
}

pub struct Person {
    pub id: String,
    pub email: String,
    pub name: String,
    pub password: String,
    pub code: Option<String>,
    pub must_change: bool,
}

impl Person {
    pub fn new(id: &str, email: &str, name: &str) -> Self {
        Self {
            id: id.to_owned(),
            email: email.to_owned(),
            name: name.to_owned(),
            password: PASSWORD.to_owned(),
            code: None,
            must_change: false,
        }
    }
}

pub struct Signed {
    pub person: String,
    pub access: String,
    pub refresh: String,
    /// The token before that one still works for 30 seconds.
    pub before: String,
}

type Trouble = Box<dyn Fn(&Call) -> Option<(u16, Value)> + Send>;

#[derive(Default)]
pub struct State {
    pub people: Vec<Person>,
    pub sessions: Vec<Signed>,
    pub issued: usize,
    pub refreshes: usize,
    pub setup_required: bool,
    /// What runovahq.com calls this server, once it is connected.
    pub runova_id: Option<String>,
    /// The subscription of each person's phone.
    pub listening: HashMap<String, String>,
    pub mail: HashMap<String, Mailbox>,
    /// Every call that was answered, as `GET /api/v1/mail/changes?since=0&limit=100`.
    pub calls: Vec<String>,
    /// The server is there, and cannot do anything.
    pub is_down: bool,
    /// Asked before everything else, to refuse something.
    pub trouble: Option<Trouble>,
}

impl State {
    fn account(&self, id: &str) -> Value {
        let person = self.people.iter().find(|p| p.id == id).unwrap();
        json!({
            "id": person.id, "email": person.email, "displayName": person.name, "role": "user",
            "mustChangePassword": person.must_change, "twoFactorEnabled": person.code.is_some(),
            "createdAt": 1_700_000_000_000_i64,
        })
    }

    fn issue(&mut self, person: &str, at: Option<usize>) -> Value {
        self.issued += 1;
        let signed = Signed {
            person: person.to_owned(),
            access: format!("access-{}", self.issued),
            refresh: format!("refresh-{}", self.issued),
            before: match at {
                Some(at) => self.sessions[at].refresh.clone(),
                None => String::new(),
            },
        };
        let answer = json!({
            "accessToken": signed.access, "refreshToken": signed.refresh,
            "expiresAt": now_ms() + 900_000, "account": self.account(person),
        });
        match at {
            Some(at) => self.sessions[at] = signed,
            None => self.sessions.push(signed),
        }
        answer
    }

    pub fn sam(&mut self) -> &mut Mailbox {
        self.mail.get_mut(SAM).unwrap()
    }

    pub fn kim(&mut self) -> &mut Mailbox {
        self.mail.get_mut(KIM).unwrap()
    }

    fn revisions(&self) -> i64 {
        self.mail.values().map(|mailbox| mailbox.revision).sum()
    }

    /// Every access token stops working, as it does after 15 minutes.
    pub fn expire(&mut self) {
        for signed in &mut self.sessions {
            signed.access = "over".to_owned();
        }
    }
}

pub fn now_ms() -> i64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
    since.as_millis() as i64
}

/// A refusal as the mail server writes it, with `more` next to its usual members.
pub fn problem(status: u16, slug: &str, detail: &str, more: Value) -> (u16, Value) {
    let mut body = json!({
        "type": format!("https://runovahq.com/problems/{slug}"),
        "title": slug, "status": status, "detail": detail,
    });
    for (name, value) in more.as_object().into_iter().flatten() {
        body[name] = value.clone();
    }
    (status, body)
}

fn invalid(field: &str, detail: &str) -> (u16, Value) {
    let more = json!({ "errors": { field: [detail] } });
    problem(400, "validation-failed", detail, more)
}

#[derive(Clone)]
pub struct FakeServer {
    pub url: String,
    pub state: Arc<Mutex<State>>,
    pub api: Arc<Website>,
    news: broadcast::Sender<i64>,
}

impl FakeServer {
    pub fn start() -> Self {
        let state = Arc::new(Mutex::new(State {
            people: vec![
                Person::new(SAM, "sam@example.com", "Sam Reed"),
                Person::new(KIM, "kim@example.com", "kim@example.com"),
            ],
            mail: HashMap::from([
                (SAM.to_owned(), Mailbox::new("sam@example.com")),
                (KIM.to_owned(), Mailbox::new("kim@example.com")),
            ]),
            ..State::default()
        }));
        let api = Website::load_from(SNAPSHOT, Fill::Least);
        let (news, _) = broadcast::channel(64);
        let (inside, out) = (state.clone(), news.clone());
        api.handle(move |call| {
            let mut state = inside.lock().unwrap();
            let before = state.revisions();
            state.calls.push(format!("{} {}", call.method, call.target));
            let reply = answer(&mut state, call);
            if state.revisions() != before {
                let _ = out.send(state.revisions());
            }
            reply
        });
        Self {
            url: front::open(serve(api.clone()), news.clone()),
            state,
            api,
            news,
        }
    }

    /// Changes something on the server, as another device would. The hub tells about it.
    pub fn edit<T>(&self, change: impl FnOnce(&mut State) -> T) -> T {
        let mut state = self.state.lock().unwrap();
        let before = state.revisions();
        let done = change(&mut state);
        if state.revisions() != before {
            let _ = self.news.send(state.revisions());
        }
        done
    }

    /// The same without a word from the hub.
    pub fn edit_quietly<T>(&self, change: impl FnOnce(&mut State) -> T) -> T {
        change(&mut self.state.lock().unwrap())
    }

    /// Waits until something is so on the server.
    pub async fn until(&self, what: &str, is_so: impl Fn(&mut State) -> bool) {
        for _ in 0..1_000 {
            if is_so(&mut self.state.lock().unwrap()) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        let calls = self.state.lock().unwrap().calls.clone();
        panic!("the server never saw: {what}. It saw {calls:#?}")
    }

    pub fn count(&self, start: &str) -> usize {
        let state = self.state.lock().unwrap();
        state.calls.iter().filter(|c| c.starts_with(start)).count()
    }

    /// Nothing the app sent was something the real server would not understand.
    pub fn assert_understood(&self) {
        assert_eq!(self.api.problems(), Vec::<String>::new());
    }
}

fn answer(state: &mut State, call: &Call) -> Option<(u16, Value)> {
    let text = |name: &str| {
        let body = call.body.as_ref();
        body.and_then(|b| b[name].as_str())
            .unwrap_or_default()
            .to_owned()
    };
    let signed = state
        .sessions
        .iter()
        .position(|s| call.authorization.as_deref() == Some(&format!("Bearer {}", s.access)));
    if state.is_down {
        return Some(problem(503, "unavailable", "Not now.", json!({})));
    }
    if let Some(refusal) = state.trouble.as_ref().and_then(|trouble| trouble(call)) {
        return Some(refusal);
    }
    let route = (call.method.as_str(), call.template.as_str());
    let reply = match route {
        ("GET", "/api/v1/health") => {
            let required = state.setup_required;
            (
                200,
                json!({ "status": "ok", "version": "4.9.0", "setupRequired": required }),
            )
        }
        ("POST", "/api/v1/auth/tokens") => sign_in(state, &text),
        ("POST", "/api/v1/auth/refresh") => {
            state.refreshes += 1;
            let offered = text("refreshToken");
            match state
                .sessions
                .iter()
                .position(|s| s.refresh == offered || s.before == offered)
            {
                Some(at) => {
                    let person = state.sessions[at].person.clone();
                    (200, state.issue(&person, Some(at)))
                }
                None => problem(401, "unauthorized", "This sign-in has ended.", json!({})),
            }
        }
        _ if signed.is_none() => problem(401, "unauthorized", "Sign in first.", json!({})),
        ("GET", "/api/v1/me") => (200, state.account(&state.sessions[signed?].person)),
        ("POST", "/api/v1/auth/sign-out") => {
            state.sessions.remove(signed?);
            (204, Value::Null)
        }
        ("PUT", "/api/v1/me/password") => {
            let id = state.sessions[signed?].person.clone();
            let person = state.people.iter_mut().find(|p| p.id == id)?;
            if person.password != text("currentPassword") {
                invalid("currentPassword", "That is not your current password.")
            } else if text("newPassword").len() < 12 {
                invalid("newPassword", "Use at least 12 characters.")
            } else {
                person.password = text("newPassword");
                person.must_change = false;
                (200, state.account(&id))
            }
        }
        ("PATCH", "/api/v1/me") => {
            let id = state.sessions[signed?].person.clone();
            state.people.iter_mut().find(|p| p.id == id)?.name = text("displayName");
            (200, state.account(&id))
        }
        ("GET", "/api/v1/push") => {
            let person = &state.sessions[signed?].person;
            let id = state.listening.get(person);
            (
                200,
                json!({ "serverId": state.runova_id, "subscriptionId": id }),
            )
        }
        ("PUT", "/api/v1/push/subscription") => {
            let person = state.sessions[signed?].person.clone();
            state.listening.insert(person, text("id"));
            (204, Value::Null)
        }
        ("DELETE", "/api/v1/push/subscription") => {
            let person = state.sessions[signed?].person.clone();
            state.listening.remove(&person);
            (204, Value::Null)
        }
        _ => {
            let id = state.sessions[signed?].person.clone();
            return state.mail.get_mut(&id)?.answer(call);
        }
    };
    Some(reply)
}

fn sign_in(state: &mut State, text: &dyn Fn(&str) -> String) -> (u16, Value) {
    let refused = || {
        let detail = "Check the email address and password and try again.";
        problem(401, "invalid-credentials", detail, json!({}))
    };
    let (email, password) = (text("email").to_lowercase(), text("password"));
    let found = state
        .people
        .iter()
        .find(|p| p.email == email && p.password == password)
        .map(|p| (p.id.clone(), p.code.clone()));
    let Some((id, code)) = found else {
        return refused();
    };
    if let Some(code) = code {
        let (typed, recovery) = (text("code"), text("recoveryCode"));
        if typed.is_empty() && recovery.is_empty() {
            let detail = "Enter the code from your authenticator app.";
            return problem(401, "two-factor-required", detail, json!({}));
        }
        if typed != code && recovery != "rescue-me-1" {
            return refused();
        }
    }
    (200, state.issue(&id, None))
}

struct Screen(watch::Sender<Option<MailView>>);

impl MailListener for Screen {
    fn on_view(&self, view: MailView) {
        self.0.send_replace(Some(view));
    }

    fn written_date(&self, at: i64) -> String {
        format!("the day {at}")
    }
}

/// What is on the phone and stays over a restart of the app.
#[derive(Clone)]
pub struct Phone {
    pub vault: Arc<Vault>,
    pub data: Arc<Folder>,
}

impl Default for Phone {
    fn default() -> Self {
        let name = format!("runova-mail-{}-{:?}", now_ms(), std::thread::current().id());
        let path = std::env::temp_dir().join(name.replace(['(', ')'], "-"));
        std::fs::create_dir_all(&path).unwrap();
        Self {
            vault: Arc::default(),
            data: Arc::new(Folder(path)),
        }
    }
}

/// A folder that goes when nobody needs it any more.
pub struct Folder(pub PathBuf);

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub struct App {
    pub core: Arc<MailCore>,
    pub vault: Arc<Vault>,
    pub phone: Phone,
    views: watch::Receiver<Option<MailView>>,
}

impl App {
    pub fn start(server: &FakeServer) -> Self {
        Self::on(server, Phone::default())
    }

    /// The app as it starts on a phone that holds something already.
    pub fn on(server: &FakeServer, phone: Phone) -> Self {
        // Nobody is there, so a test that does not ask for Runova finds out when the app does.
        Self::with_runova(server, "http://127.0.0.1:9", phone)
    }

    pub fn with_runova(server: &FakeServer, runova: &str, phone: Phone) -> Self {
        Self::among(&[("mail.example.com", server)], runova, phone)
    }

    /// The app where each of these names leads to its server. Every other name leads nowhere.
    pub fn among(servers: &[(&str, &FakeServer)], runova: &str, phone: Phone) -> Self {
        let (sender, views) = watch::channel(None);
        let known: HashMap<String, String> = servers
            .iter()
            .map(|(name, server)| (format!("https://{name}"), server.url.clone()))
            .collect();
        let core = MailCore::start(Dependencies {
            platform: "android".to_owned(),
            app_version: "4.9.0".to_owned(),
            device_name: "Sam's phone".to_owned(),
            data: phone.data.0.clone(),
            pace: 0.02,
            runova: runova.to_owned(),
            secure: phone.vault.clone(),
            listener: Arc::new(Screen(sender)),
            reach: Arc::new(move |address| {
                let nowhere = || "http://127.0.0.1:9".to_owned();
                known.get(address).cloned().unwrap_or_else(nowhere)
            }),
        })
        .unwrap();
        Self {
            core,
            vault: phone.vault.clone(),
            phone,
            views,
        }
    }

    /// The app with one account, as it looks when everything there is has been read.
    pub async fn signed_in(server: &FakeServer) -> Self {
        let mut app = Self::start(server);
        app.sign_in("sam@example.com").await;
        app.core.resume();
        app.until("everything", |v| {
            v.mailbox
                .as_ref()
                .is_some_and(|m| !m.is_catching_up && !m.is_offline)
        })
        .await;
        app
    }

    pub fn view(&self) -> MailView {
        self.views.borrow().clone().unwrap()
    }

    /// The first view that is so, within a few seconds.
    pub async fn until(&mut self, what: &str, is_so: impl Fn(&MailView) -> bool) -> MailView {
        let wait = self.views.wait_for(|v| v.as_ref().is_some_and(&is_so));
        if let Ok(Ok(view)) = tokio::time::timeout(Duration::from_secs(10), wait).await {
            return view.clone().unwrap();
        }
        let last = self.views.borrow().clone();
        panic!("the app never showed: {what}. It shows {last:#?}")
    }

    /// Waits for a step of the sign-in that asks for something.
    pub async fn step(&mut self, step: SignInStep) -> MailView {
        self.until(&format!("{step:?}"), |v| {
            v.sign_in
                .as_ref()
                .is_some_and(|s| s.step == step && !s.busy)
        })
        .await
    }

    pub async fn sign_in(&mut self, email: &str) -> MailView {
        self.core.start_sign_in();
        self.core.submit_email(email.to_owned());
        self.step(SignInStep::Password).await;
        self.core.submit_password(PASSWORD.to_owned());
        self.until("the account", |v| {
            v.sign_in.is_none() && v.accounts.iter().any(|a| a.email == email && a.is_active)
        })
        .await
    }
}
