//! Being told of new mail: the phone's sign-in to Runova, and what it arranges with each mail server (E167).

mod common;

use common::site::{FakeSite, SERVER_ID};
use common::{App, FakeServer, KIM, PASSWORD, Phone, SAM, problem};
use runova_mail::accounts::tag_of;
use runova_mail::view::{PushState, SignInStep};
use serde_json::json;

const BACK: &str = "com.runovahq.mail:/auth/callback";

fn connected() -> FakeServer {
    let server = FakeServer::start();
    server.edit(|s| s.runova_id = Some(SERVER_ID.to_owned()));
    server
}

async fn with_mail(server: &FakeServer, site: &FakeSite, phone: Phone) -> App {
    let mut app = App::with_runova(server, &site.url, phone);
    app.sign_in("sam@example.com").await;
    app.core.resume();
    app
}

fn state_of(link: &str) -> String {
    let (_, rest) = link.split_once("&state=").unwrap();
    rest.split('&').next().unwrap().to_owned()
}

/// Signs in to Runova as somebody does in the browser, and waits until it is on.
async fn turn_on(app: &mut App) {
    let link = app.core.push_link().await.unwrap();
    app.core
        .push_callback(format!("{BACK}?code=good&state={}", state_of(&link)));
    app.until("that it is on", |v| v.push.is_on && !v.push.is_busy)
        .await;
}

async fn listening(app: &mut App) {
    app.until("that every account listens", |v| {
        v.push.accounts.iter().all(|a| a.state == PushState::On)
    })
    .await;
}

#[tokio::test]
async fn a_sign_in_makes_the_phone_listen_to_its_mail_server() {
    let (server, site) = (connected(), FakeSite::start());
    let mut app = with_mail(&server, &site, Phone::default()).await;
    assert!(!app.view().push.is_on);
    app.core.push_token("token-1".to_owned());

    let link = app.core.push_link().await.unwrap();
    assert!(link.starts_with(&format!(
        "{}/account/authorize?client_id=runova-mail&",
        site.url
    )));
    assert!(link.contains("device_name=Sam%27s%20phone"));
    turn_on(&mut app).await;
    listening(&mut app).await;

    let view = app.view().push;
    assert_eq!(view.email.as_deref(), Some("sam@runova.example"));
    assert_eq!(view.accounts[0].email, "sam@example.com");
    assert_eq!(view.problem, None);
    let seen = site.state.lock().unwrap();
    let (verifier, redirect) = seen.signed_in.clone().unwrap();
    assert!(verifier.len() >= 43);
    assert_eq!(redirect, BACK);
    let device = ("android".to_owned(), "token-1".to_owned());
    assert_eq!(seen.device, Some(device));
    let one = &seen.listening[0];
    assert_eq!(
        (one.tag.as_str(), one.tag.len()),
        (tag_of(SAM).as_str(), 22)
    );
    server.edit(|s| assert_eq!(s.listening[SAM], one.id));
    drop(seen);
    server.assert_understood();
    site.assert_understood();
}

#[tokio::test]
async fn a_link_that_did_not_start_here_signs_nobody_in() {
    let (server, site) = (connected(), FakeSite::start());
    let mut app = with_mail(&server, &site, Phone::default()).await;

    app.core.push_callback(format!("{BACK}?code=good&state=x"));
    let link = app.core.push_link().await.unwrap();
    app.core
        .push_callback(format!("{BACK}?code=good&state=someone-else"));
    app.until("what is wrong", |v| v.push.problem.is_some())
        .await;
    assert!(site.state.lock().unwrap().signed_in.is_none());

    // Somebody who says no in the browser is not told off.
    let link_again = app.core.push_link().await.unwrap();
    assert_ne!(state_of(&link), state_of(&link_again));
    let no = format!("{BACK}?error=access_denied&state={}", state_of(&link_again));
    app.core.push_callback(no);
    let view = app.until("nothing", |v| v.push.problem.is_none()).await;
    assert!(!view.push.is_on);
}

#[tokio::test]
async fn the_phone_may_end_the_app_while_the_browser_is_open() {
    let (server, site, phone) = (connected(), FakeSite::start(), Phone::default());
    let app = with_mail(&server, &site, phone.clone()).await;
    let link = app.core.push_link().await.unwrap();
    drop(app);

    let mut app = App::with_runova(&server, &site.url, phone);
    app.core
        .push_callback(format!("{BACK}?code=good&state={}", state_of(&link)));
    app.until("that it is on", |v| v.push.is_on).await;
}

#[tokio::test]
async fn a_code_that_is_refused_is_said() {
    let (server, site) = (connected(), FakeSite::start());
    let mut app = with_mail(&server, &site, Phone::default()).await;
    let link = app.core.push_link().await.unwrap();

    app.core
        .push_callback(format!("{BACK}?code=old&state={}", state_of(&link)));

    let view = app.until("why", |v| v.push.problem.is_some()).await;
    assert!(!view.push.is_on && !view.push.is_busy);
}

#[tokio::test]
async fn a_token_that_changes_is_told() {
    let (server, site) = (connected(), FakeSite::start());
    let mut app = with_mail(&server, &site, Phone::default()).await;
    turn_on(&mut app).await;
    assert!(!app.view().push.has_token);
    assert_eq!(site.state.lock().unwrap().device, None);

    for token in ["token-1", "token-2"] {
        app.core.push_token(token.to_owned());
        site.until(token, |s| s.device.as_ref().is_some_and(|d| d.1 == token))
            .await;
    }
    app.until("that it has one", |v| v.push.has_token).await;
}

#[tokio::test]
async fn an_account_that_comes_later_listens_too_and_stops_when_it_goes() {
    let (server, site) = (connected(), FakeSite::start());
    let mut app = with_mail(&server, &site, Phone::default()).await;
    turn_on(&mut app).await;
    listening(&mut app).await;

    app.core.start_sign_in();
    app.core.submit_email("kim@example.com".to_owned());
    app.step(SignInStep::Password).await;
    app.core.submit_password(PASSWORD.to_owned());
    site.until("Kim", |s| s.listening.iter().any(|l| l.tag == tag_of(KIM)))
        .await;

    app.core.sign_out(KIM.to_owned());
    site.until("that Kim is gone", |s| {
        s.listening.len() == 1 && s.listening[0].tag == tag_of(SAM)
    })
    .await;
    assert_eq!(app.view().push.accounts.len(), 1);
}

#[tokio::test]
async fn a_new_sign_in_at_the_mail_server_listens_again() {
    let (server, site) = (connected(), FakeSite::start());
    let mut app = with_mail(&server, &site, Phone::default()).await;
    turn_on(&mut app).await;
    listening(&mut app).await;
    server.edit(|s| {
        s.sessions.clear();
        s.listening.clear();
    });
    app.core.refresh();
    app.until("that it ended", |v| v.accounts[0].is_signed_out)
        .await;

    app.core.sign_in_again(SAM.to_owned());
    app.step(SignInStep::Password).await;
    app.core.submit_password(PASSWORD.to_owned());

    server
        .until("the subscription", |s| s.listening.contains_key(SAM))
        .await;
    assert_eq!(site.state.lock().unwrap().listening.len(), 1);
}

#[tokio::test]
async fn the_last_account_takes_the_sign_in_to_runova_along() {
    let (server, site) = (connected(), FakeSite::start());
    let mut app = with_mail(&server, &site, Phone::default()).await;
    turn_on(&mut app).await;

    app.core.sign_out(SAM.to_owned());

    app.until("that it is off", |v| !v.push.is_on).await;
    site.until("that the phone signed out", |s| s.is_revoked)
        .await;
}

#[tokio::test]
async fn a_server_that_is_not_connected_is_asked_again_later() {
    let (server, site) = (FakeServer::start(), FakeSite::start());
    let mut app = with_mail(&server, &site, Phone::default()).await;
    turn_on(&mut app).await;
    app.until("that the server is not connected", |v| {
        v.push.accounts[0].state == PushState::NotConnected
    })
    .await;
    assert!(site.state.lock().unwrap().listening.is_empty());

    server.edit(|s| s.runova_id = Some(SERVER_ID.to_owned()));
    app.core.pause();
    app.core.resume();
    listening(&mut app).await;
}

#[tokio::test]
async fn a_refusal_is_said_next_to_the_account() {
    let (server, site) = (connected(), FakeSite::start());
    let mut app = with_mail(&server, &site, Phone::default()).await;
    server.edit(|s| {
        s.trouble = Some(Box::new(|call| {
            let detail = "Only a phone gets notifications this way.";
            (call.template == "/api/v1/push/subscription")
                .then(|| problem(403, "forbidden", detail, json!({})))
        }));
    });
    turn_on(&mut app).await;
    let view = app
        .until("why", |v| v.push.accounts[0].state == PushState::Failed)
        .await;
    assert_eq!(
        view.push.accounts[0].problem.as_deref(),
        Some("Only a phone gets notifications this way.")
    );
}

#[tokio::test]
async fn what_is_arranged_stays_arranged() {
    let (server, site, phone) = (connected(), FakeSite::start(), Phone::default());
    let mut app = with_mail(&server, &site, phone.clone()).await;
    app.core.push_token("token-1".to_owned());
    turn_on(&mut app).await;
    listening(&mut app).await;
    site.until("the token", |s| s.device.is_some()).await;
    drop(app);
    site.state.lock().unwrap().calls.clear();

    let mut app = App::with_runova(&server, &site.url, phone);
    app.core.resume();
    app.core.push_token("token-1".to_owned());
    let view = app.until("that it is on", |v| v.push.is_on).await;
    assert_eq!(view.push.accounts[0].state, PushState::On);
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    assert_eq!(site.state.lock().unwrap().calls, Vec::<String>::new());
}

#[tokio::test]
async fn turning_it_off_leaves_nothing_behind() {
    let (server, site, phone) = (connected(), FakeSite::start(), Phone::default());
    let mut app = with_mail(&server, &site, phone.clone()).await;
    turn_on(&mut app).await;
    listening(&mut app).await;

    app.core.stop_push();

    app.until("that it is off", |v| !v.push.is_on).await;
    site.until("that the phone signed out", |s| s.is_revoked)
        .await;
    server
        .until("that nobody listens", |s| s.listening.is_empty())
        .await;
    let left = phone.vault.0.lock().unwrap();
    assert!(
        left.keys().all(|key| !key.contains("runova")),
        "{:?}",
        left.keys()
    );
}

#[tokio::test]
async fn a_sign_in_that_ended_on_the_website_is_said() {
    let (server, site) = (connected(), FakeSite::start());
    let mut app = with_mail(&server, &site, Phone::default()).await;
    turn_on(&mut app).await;
    listening(&mut app).await;
    site.state.lock().unwrap().is_revoked = true;

    app.core.push_token("token-9".to_owned());

    let view = app.until("that it is off", |v| !v.push.is_on).await;
    assert!(view.push.problem.unwrap().contains("ended"));
    server
        .until("that nobody listens", |s| s.listening.is_empty())
        .await;
}

#[tokio::test]
async fn a_website_that_does_not_answer_is_asked_again() {
    let (server, site) = (connected(), FakeSite::start());
    let mut app = with_mail(&server, &site, Phone::default()).await;
    turn_on(&mut app).await;
    listening(&mut app).await;
    let down = problem(503, "unavailable", "Not now.", json!({}));
    site.state.lock().unwrap().trouble = Some(down);

    app.core.push_token("token-2".to_owned());
    let view = app
        .until("what is wrong", |v| v.push.problem.is_some())
        .await;
    assert!(view.push.is_on);

    site.state.lock().unwrap().trouble = None;
    site.until("the token", |s| s.device.is_some()).await;
    app.until("that all is well", |v| v.push.problem.is_none())
        .await;
}
