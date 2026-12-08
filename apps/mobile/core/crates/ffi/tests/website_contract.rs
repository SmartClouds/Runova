//! Every call the phone makes to the website, against the website's own OpenAPI snapshot.
//!
//! The rest of the tests answer from fixtures written by hand, which once drifted from the
//! website without anyone seeing: the phone sent two Content-Type lines that the website refused
//! with a 415, and wanted cloud monitor ids as text when the website sends numbers. Here the
//! website is the snapshot its own tests keep in step with its code (see `common::website`): a
//! route, method, content type or field the website does not have fails, and every answer has
//! the website's real fields, once all filled in and once with all it may leave out left out.
//!
//! A website change that breaks the phone changes the snapshot and fails this test. A new call in
//! the phone that this test does not make fails it too, until it is added here.

mod common;

use common::website::{Fill, Website, serve, shape};
use common::{World, signed_in_against};
use runova_api::auth::{DeviceInfo, Session, StoredTokens, TokenStore};
use runova_api::http::ReqwestTransport;
use runova_ffi::backend::{Backend, LiveBackend, PhoneRegistration};
use runova_ffi::view::{MonitorSource, Section};
use serde_json::{Value, json};
use std::collections::BTreeSet;
use std::path::Path;
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct Tokens(Mutex<Option<StoredTokens>>);

impl TokenStore for Tokens {
    fn load(&self) -> Option<StoredTokens> {
        self.0.lock().unwrap().clone()
    }

    fn save(&self, tokens: &StoredTokens) {
        *self.0.lock().unwrap() = Some(tokens.clone());
    }

    fn clear(&self) {
        *self.0.lock().unwrap() = None;
    }
}

fn device() -> DeviceInfo {
    DeviceInfo {
        device_id: "0b7c3a52-61de-4f0e-9c1a-2f4b8d9e6a10".into(),
        name: "Pixel".into(),
        platform: "android".into(),
        app_version: "4.9.0".into(),
    }
}

fn problems_of(website: &Website) -> String {
    website.problems().join("\n")
}

/// Signing in, every way the phone can, through the core's own HTTP client.
async fn sign_in(website: &Arc<Website>, site: &str) -> Arc<Session> {
    let session = Arc::new(Session::new(
        site,
        Arc::new(ReqwestTransport::new().unwrap()),
        Arc::new(Tokens::default()),
        // The tokens are at their end at once, so the first use refreshes them.
        Box::new(|| 1_000),
    ));
    let device = device();
    let check = |what: &str, ok: bool| assert!(ok, "{what}:\n{}", problems_of(website));

    check(
        "the browser's code",
        session.complete_sign_in("code", "verifier").await.is_ok(),
    );
    check("the demo", session.start_demo(&device).await.is_ok());
    let challenge = session.begin_passkey_sign_in().await;
    check("a passkey challenge", challenge.is_ok());
    check(
        "a passkey",
        session
            .finish_passkey_sign_in(&challenge.unwrap().id, r#"{"id":"k"}"#, &device)
            .await
            .is_ok(),
    );
    let nonce = session.begin_provider_sign_in("google").await;
    check("a sign-in nonce", nonce.is_ok());
    check(
        "Google's ID token",
        session
            .finish_provider_sign_in(
                "google",
                &nonce.unwrap().nonce,
                "id-token",
                Some("apple-code"),
                Some("Sam"),
                &device,
            )
            .await
            .is_ok(),
    );
    let mut random = |n: usize| vec![7u8; n];
    let claim = session
        .claim_qr(
            "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            &device,
            &mut random,
        )
        .await;
    check("a QR claim", claim.is_ok());
    check(
        "a QR poll",
        session
            .poll_qr(
                "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
                &claim.unwrap().verifier,
            )
            .await
            .is_ok(),
    );
    check("a refresh", session.access_token().await.is_ok());
    session
}

/// What `LiveBackend` asks itself rather than through a screen.
async fn live_backend(website: &Arc<Website>, site: &str, session: Arc<Session>) {
    let backend = LiveBackend::new(site.to_owned(), session).unwrap();
    let registered = backend
        .register_phone(PhoneRegistration {
            device_id: device().device_id,
            name: "Runova app".into(),
            platform: "android".into(),
            identity_key: "aWRlbnRpdHk".into(),
        })
        .await;
    assert!(
        registered.is_ok(),
        "{registered:?}\n{}",
        problems_of(website)
    );
    let systems = backend.systems().await;
    assert!(systems.is_ok(), "{systems:?}\n{}", problems_of(website));
    assert!(
        !systems.unwrap().is_empty(),
        "the directory's computers were read"
    );
    // A change goes out with its headers as they are on the wire, one Content-Type line each.
    for (method, path, body) in [
        (
            "PATCH",
            "/api/v1/accounts/me",
            json!({"displayName": "Sam"}),
        ),
        (
            "PUT",
            "/api/v1/accounts/me/notification-preferences/deploys",
            json!({"enabled": false}),
        ),
        ("DELETE", "/api/v1/sessions/current", json!({})),
    ] {
        let sent = backend.send_json(method, path, body).await;
        assert!(
            sent.is_ok(),
            "{method} {path}: {sent:?}\n{}",
            problems_of(website)
        );
    }
}

async fn until_called(world: &World, website: &Website, method: &str, template: &str) {
    world
        .until(
            |_| website.was_called(method, template),
            &format!("{method} {template}\n{}", problems_of(website)),
        )
        .await;
}

async fn account(world: &World, website: &Website) {
    world.engine.open_section(Some(Section::Account));
    world
        .until(
            |v| {
                v.account.profile.is_some()
                    && !v.account.sessions.is_empty()
                    && !v.account.teams.is_empty()
                    && !v.account.invitations.is_empty()
                    && !v.account.activity.is_empty()
                    && v.encryption.as_ref().is_some_and(|e| !e.items.is_empty())
            },
            &format!("the account screen\n{}", problems_of(website)),
        )
        .await;
    let view = world.latest().unwrap();
    let team = view.account.teams[0].id;
    let session = view.account.sessions[0].id;
    let invitation = view.account.invitations[0].id;
    let item = view.encryption.as_ref().unwrap().items[0].clone();

    world.engine.account_set_name("Sam".into());
    until_called(world, website, "PATCH", "/api/v1/accounts/me").await;

    world.engine.account_end_session(session);
    world.until(|v| v.confirm.is_some(), "the question").await;
    world.engine.confirm();
    until_called(world, website, "DELETE", "/api/v1/sessions/{id}").await;

    world.engine.account_end_other_sessions();
    world
        .until(|v| v.account.step_up.is_some(), "the step-up")
        .await;
    world
        .engine
        .account_submit_step_up(Some("password".into()), None);
    until_called(world, website, "DELETE", "/api/v1/sessions").await;

    world.engine.set_encryption(item.item, !item.enabled);
    until_called(
        world,
        website,
        "PUT",
        "/api/v1/accounts/me/encryption-preferences/{item}",
    )
    .await;

    world.engine.account_accept_invitation(invitation);
    until_called(
        world,
        website,
        "POST",
        "/api/v1/invitations/{id}/acceptances",
    )
    .await;
    world.engine.account_decline_invitation(invitation);
    until_called(world, website, "DELETE", "/api/v1/invitations/{id}").await;

    world.engine.account_open_team(team);
    world
        .until(
            |v| {
                v.account
                    .team
                    .as_ref()
                    .is_some_and(|t| !t.members.is_empty() && !t.invitations.is_empty())
            },
            &format!("the team\n{}", problems_of(website)),
        )
        .await;
    let detail = world.latest().unwrap().account.team.unwrap();
    let member = detail.members[0].user_id;
    let invited = detail.invitations[0].id;

    world
        .engine
        .account_invite("kim@example.com".into(), "member".into());
    until_called(world, website, "POST", "/api/v1/teams/{id}/invitations").await;
    world.engine.account_cancel_invitation(invited);
    until_called(
        world,
        website,
        "DELETE",
        "/api/v1/teams/{id}/invitations/{invitationId}",
    )
    .await;

    world.engine.account_set_member_role(member, "admin".into());
    world
        .until(|v| v.account.step_up.is_some(), "the step-up")
        .await;
    world
        .engine
        .account_submit_step_up(None, Some("123456".into()));
    until_called(
        world,
        website,
        "PATCH",
        "/api/v1/teams/{id}/members/{userId}",
    )
    .await;

    world
        .until(
            |v| v.account.step_up.is_none() && !v.busy,
            "the role changed",
        )
        .await;
    world.engine.account_remove_member(member);
    world
        .until(|v| v.account.step_up.is_some(), "the step-up")
        .await;
    world
        .engine
        .account_submit_step_up(Some("password".into()), None);
    until_called(
        world,
        website,
        "DELETE",
        "/api/v1/teams/{id}/members/{userId}",
    )
    .await;
}

async fn notifications(world: &World, website: &Website) {
    world.engine.open_section(Some(Section::Notifications));
    world
        .until(
            |v| !v.notifications.items.is_empty() && !v.notifications.preferences.is_empty(),
            &format!("the inbox\n{}", problems_of(website)),
        )
        .await;
    let view = world.latest().unwrap();
    let item = view.notifications.items[0].id;
    let category = view.notifications.preferences[0].category.clone();

    world.engine.notification_open(item);
    until_called(world, website, "PATCH", "/api/v1/notifications/{id}").await;
    world.engine.notifications_mark_all_read();
    until_called(world, website, "POST", "/api/v1/notification-read-markers").await;
    world.engine.notification_set_enabled(category, false);
    until_called(
        world,
        website,
        "PUT",
        "/api/v1/accounts/me/notification-preferences/{category}",
    )
    .await;
    world.engine.register_push_token("push-token".into());
    until_called(
        world,
        website,
        "PUT",
        "/api/v1/accounts/me/push-devices/current",
    )
    .await;

    // The hub sends the same notification the list does.
    let mut live = website.sample_of("UserNotificationDto");
    live["id"] = json!(99);
    world.feed.notification(live);
    world
        .until(
            |v| v.notifications.items.iter().any(|i| i.id == 99),
            "the live notification",
        )
        .await;
}

async fn monitoring(world: &World, website: &Website) {
    world.engine.open_section(Some(Section::Monitoring));
    world
        .until(
            |v| !v.monitoring.cloud.is_empty(),
            &format!("the cloud monitors\n{}", problems_of(website)),
        )
        .await;
    let id = world.latest().unwrap().monitoring.cloud[0].id.clone();
    world
        .engine
        .monitor_set_paused(id, MonitorSource::Cloud, true);
    until_called(world, website, "PATCH", "/api/v1/cloud-monitors/{id}").await;
}

async fn sign_out(world: &World, website: &Website) {
    world.until(|v| !v.busy, "quiet").await;
    world.engine.sign_out_all();
    world.until(|v| v.confirm.is_some(), "the question").await;
    world.engine.confirm();
    until_called(world, website, "DELETE", "/api/v1/sessions/current").await;
}

async fn walk(fill: Fill) -> Arc<Website> {
    let website = Website::load(fill);
    // An Owner's team, so its invitations are listed and can be taken back.
    website.tweak("GET", "/api/v1/teams", |answer| {
        answer["items"][0]["role"] = json!("owner")
    });
    // An unread notification, so opening it marks it read.
    website.tweak("GET", "/api/v1/notifications", |answer| {
        answer["items"][0]["readAt"] = Value::Null
    });

    let site = serve(website.clone());
    let session = sign_in(&website, &site).await;
    live_backend(&website, &site, session).await;

    let world = signed_in_against(website.clone()).await;
    let email = website.sample_of("AccountDto")["email"].clone();
    world
        .until(
            |v| v.accounts.items.iter().any(|a| json!(a.email) == email),
            &format!("the account named at start\n{}", problems_of(&website)),
        )
        .await;
    account(&world, &website).await;
    notifications(&world, &website).await;
    monitoring(&world, &website).await;
    sign_out(&world, &website).await;

    assert_eq!(website.problems(), Vec::<String>::new());
    website
}

#[tokio::test(flavor = "multi_thread")]
async fn the_phone_reads_every_answer_with_every_field_filled_in() {
    let website = walk(Fill::Every).await;

    // Every website route the code names was called above.
    let called: BTreeSet<String> = website.called().iter().map(|(_, t)| shape(t)).collect();
    let named = routes_named_in_the_code();
    assert!(named.len() > 25, "found the routes in the code: {named:?}");
    let missed: Vec<_> = named.difference(&called).collect();
    assert!(
        missed.is_empty(),
        "the phone calls these website routes, and this test does not: {missed:?}"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn the_phone_reads_every_answer_with_all_it_may_leave_out_left_out() {
    walk(Fill::Least).await;
}

/// Every `/api/v1/...` string in the core's source, as a route shape.
fn routes_named_in_the_code() -> BTreeSet<String> {
    let crates = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let mut routes = BTreeSet::new();
    for folder in ["ffi/src", "api/src"] {
        let mut stack = vec![crates.join(folder)];
        while let Some(dir) = stack.pop() {
            for entry in std::fs::read_dir(&dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    stack.push(path);
                    continue;
                }
                if path.extension().is_none_or(|e| e != "rs") {
                    continue;
                }
                let text = std::fs::read_to_string(&path).unwrap();
                let route_at = |at: usize| -> String {
                    text[at..]
                        .chars()
                        .take_while(|c| !matches!(c, '"' | '?') && !c.is_whitespace())
                        .collect()
                };
                let mut consts = Vec::new();
                for (at, _) in text.match_indices("/api/v1/") {
                    // Only in a string: right after its quote or a `{site}` in a format string.
                    if !matches!(text[..at].chars().last(), Some('"' | '}')) {
                        continue;
                    }
                    let route = route_at(at);
                    // `const TEAMS: &str = "/api/v1/teams";`, for the format strings built on it.
                    let line = text[..at].rsplit('\n').next().unwrap_or_default();
                    if let Some(name) = line
                        .split_once("const ")
                        .and_then(|(_, rest)| rest.split_once(':'))
                        .map(|(name, _)| name.trim().to_owned())
                    {
                        consts.push((name, route.clone()));
                    }
                    routes.insert(shape(&route));
                }
                // `format!("{TEAMS}/{id}/members")`
                for (name, value) in consts {
                    let opening = format!("\"{{{name}}}");
                    for (at, _) in text.match_indices(&opening) {
                        let rest = route_at(at + opening.len());
                        routes.insert(shape(&format!("{value}{rest}")));
                    }
                }
            }
        }
    }
    routes
}
