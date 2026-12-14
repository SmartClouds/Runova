//! A mail server for the tests: real HTTP on this computer, checked call by call against the mail
//! server's own OpenAPI snapshot, with accounts and sessions that behave as the real ones do.
#![allow(dead_code)]

#[path = "../../../ffi/tests/common/website.rs"]
pub mod contract;

use contract::{Call, Fill, Website, serve};
use runova_mail::engine::{Dependencies, MailCore};
use runova_mail::secure::SecureStore;
use runova_mail::view::{MailListener, MailView, SignInStep};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::watch;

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
}

#[derive(Default)]
pub struct State {
    pub people: Vec<Person>,
    pub sessions: Vec<Signed>,
    pub issued: usize,
    pub refreshes: usize,
    pub setup_required: bool,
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
}

impl FakeServer {
    pub fn start() -> Self {
        let state = Arc::new(Mutex::new(State {
            people: vec![
                Person::new(SAM, "sam@example.com", "Sam Reed"),
                Person::new(KIM, "kim@example.com", "kim@example.com"),
            ],
            ..State::default()
        }));
        let api = Website::load_from(SNAPSHOT, Fill::Least);
        let inside = state.clone();
        api.handle(move |call| answer(&mut inside.lock().unwrap(), call));
        Self {
            url: serve(api.clone()),
            state,
            api,
        }
    }

    pub fn edit(&self, change: impl FnOnce(&mut State)) {
        change(&mut self.state.lock().unwrap());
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
            match state.sessions.iter().position(|s| s.refresh == offered) {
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
        _ => return None,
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
}

pub struct App {
    pub core: Arc<MailCore>,
    pub vault: Arc<Vault>,
    views: watch::Receiver<Option<MailView>>,
}

impl App {
    pub fn start(server: &FakeServer) -> Self {
        Self::with(server, Arc::default())
    }

    /// The app as it starts on a phone that holds `vault` already.
    pub fn with(server: &FakeServer, vault: Arc<Vault>) -> Self {
        let (sender, views) = watch::channel(None);
        let url = server.url.clone();
        let core = MailCore::start(Dependencies {
            platform: "android".to_owned(),
            app_version: "4.9.0".to_owned(),
            device_name: "Sam's phone".to_owned(),
            secure: vault.clone(),
            listener: Arc::new(Screen(sender)),
            // mail.example.com is the server of the test. Every other name leads nowhere.
            reach: Arc::new(move |address| match address {
                "https://mail.example.com" => url.clone(),
                _ => "http://127.0.0.1:9".to_owned(),
            }),
        })
        .unwrap();
        Self { core, vault, views }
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
