//! runovahq.com for the tests, as far as Runova Mail uses it: signing in, the phone's push token, and the
//! subscriptions. Every call is checked against the website's own OpenAPI snapshot.

use super::contract::{Call, Fill, Website, serve};
use super::problem;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};

pub const SERVER_ID: &str = "5e000000-0000-4000-8000-000000000001";
const ME: &str = "/api/v1/accounts/me";

#[derive(Clone, Debug, PartialEq)]
pub struct Listening {
    pub id: String,
    pub server: String,
    pub tag: String,
}

#[derive(Default)]
pub struct Site {
    /// Every request of the signed-in phone, as `PUT /api/v1/...`.
    pub calls: Vec<String>,
    /// The phone's push token and what it said it is.
    pub device: Option<(String, String)>,
    pub listening: Vec<Listening>,
    /// What the phone signed in with: the code's verifier and redirect.
    pub signed_in: Option<(String, String)>,
    pub is_revoked: bool,
    /// Answers everything with this.
    pub trouble: Option<(u16, Value)>,
    made: usize,
}

#[derive(Clone)]
pub struct FakeSite {
    pub url: String,
    pub state: Arc<Mutex<Site>>,
    api: Arc<Website>,
}

impl FakeSite {
    pub fn start() -> Self {
        let state = Arc::new(Mutex::new(Site::default()));
        let api = Website::load(Fill::Least);
        api.tweak("GET", ME, |me| me["email"] = json!("sam@runova.example"));
        let inside = state.clone();
        api.handle(move |call| answer(&mut inside.lock().unwrap(), call));
        Self {
            url: serve(api.clone()),
            state,
            api,
        }
    }

    pub fn assert_understood(&self) {
        assert_eq!(self.api.problems(), Vec::<String>::new());
    }

    pub async fn until(&self, what: &str, is_so: impl Fn(&mut Site) -> bool) {
        for _ in 0..1_000 {
            if is_so(&mut self.state.lock().unwrap()) {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        let calls = self.state.lock().unwrap().calls.clone();
        panic!("runovahq.com never saw: {what}. It saw {calls:#?}")
    }
}

fn answer(site: &mut Site, call: &Call) -> Option<(u16, Value)> {
    let text = |name: &str| {
        let body = call.body.as_ref();
        body.and_then(|b| b[name].as_str())
            .unwrap_or_default()
            .to_owned()
    };
    site.calls.push(format!("{} {}", call.method, call.target));
    if let Some(trouble) = &site.trouble {
        return Some(trouble.clone());
    }
    let refused = || problem(401, "unauthorized", "Sign in first.", json!({}));
    if call.template == "/api/v1/device-tokens" {
        let is_fine = match text("grantType").as_str() {
            "authorization_code" => text("code") == "good",
            _ => !site.is_revoked,
        };
        if !is_fine {
            return Some(refused());
        }
        if text("grantType") == "authorization_code" {
            site.signed_in = Some((text("codeVerifier"), text("redirectUri")));
            site.is_revoked = false;
        }
        // The rest of it is the website's own sample.
        return None;
    }
    if call.authorization.as_deref() != Some("Bearer text") || site.is_revoked {
        return Some(refused());
    }
    match (call.method.as_str(), call.template.as_str()) {
        ("PUT", "/api/v1/accounts/me/push-devices/current") => {
            site.device = Some((text("platform"), text("pushToken")));
            None
        }
        ("POST", "/api/v1/mail-subscriptions") => {
            let (server, tag) = (text("serverId"), text("accountTag"));
            if server != SERVER_ID {
                let detail = "That mail server is not registered with Runova.";
                return Some(problem(404, "not-found", detail, json!({})));
            }
            let there = site.listening.iter().find(|one| one.tag == tag).cloned();
            let one = there.unwrap_or_else(|| {
                site.made += 1;
                let one = Listening {
                    id: format!("5b000000-0000-4000-8000-{:012}", site.made),
                    server: server.clone(),
                    tag,
                };
                site.listening.push(one.clone());
                one
            });
            Some((200, json!({ "id": one.id, "serverId": server })))
        }
        ("DELETE", "/api/v1/mail-subscriptions/{id}") => {
            let id = call.target.rsplit('/').next()?.to_owned();
            site.listening.retain(|one| one.id != id);
            Some((204, Value::Null))
        }
        ("DELETE", "/api/v1/sessions/current") => {
            site.is_revoked = true;
            site.listening.clear();
            site.device = None;
            Some((204, Value::Null))
        }
        _ => None,
    }
}
