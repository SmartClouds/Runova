//! Signing in to a mail server, and the accounts on the phone (E163).

mod common;

use common::{App, FakeServer, PASSWORD, Phone, SAM, Vault};
use runova_mail::http::Http;
use runova_mail::secure::SecureStore;
use runova_mail::session::Session;
use runova_mail::view::{MailView, SignInStep, SignInView};
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::Duration;

fn step(view: &MailView) -> &SignInView {
    view.sign_in.as_ref().expect("the app is signing in")
}

fn complains(view: &MailView) -> bool {
    view.sign_in.as_ref().is_some_and(|s| s.problem.is_some())
}

fn complaint(view: &MailView) -> &str {
    step(view).problem.as_deref().unwrap()
}

async fn at_the_password(app: &mut App) {
    app.core.submit_email("sam@example.com".to_owned());
    app.step(SignInStep::Password).await;
}

#[tokio::test]
async fn a_new_phone_asks_for_an_email_address() {
    let server = FakeServer::start();
    let mut app = App::start(&server);

    let view = app.step(SignInStep::Email).await;

    assert!(view.accounts.is_empty());
    assert!(!step(&view).can_cancel, "there is nothing to go back to");
}

#[tokio::test]
async fn the_server_is_found_from_the_email_address() {
    let server = FakeServer::start();
    let mut app = App::start(&server);

    app.core.submit_email("  Sam@Example.com ".to_owned());
    let view = app.step(SignInStep::Password).await;

    assert_eq!(step(&view).email, "Sam@Example.com");
    assert_eq!(step(&view).server, "mail.example.com");
    server.assert_understood();
}

#[tokio::test]
async fn signing_in_keeps_the_account_and_never_shows_its_tokens() {
    let server = FakeServer::start();
    let mut app = App::start(&server);

    let view = app.sign_in("sam@example.com").await;

    let account = &view.accounts[0];
    assert_eq!(account.id, SAM);
    assert_eq!(account.name, "Sam Reed");
    assert_eq!(account.server, "mail.example.com");
    assert_eq!(account.initials, "SR");
    assert!(!account.is_signed_out);
    assert!(!format!("{view:?}").contains("refresh-"));
    server.assert_understood();

    // The same phone after a restart.
    let mut again = App::on(&server, app.phone.clone());
    let view = again.until("the account", |v| !v.accounts.is_empty()).await;
    assert!(view.sign_in.is_none());
}

#[tokio::test]
async fn what_is_wrong_is_said_where_it_is_wrong() {
    let server = FakeServer::start();
    let mut app = App::start(&server);

    app.core.submit_email("sam".to_owned());
    let view = app.until("a complaint", complains).await;
    assert_eq!(step(&view).step, SignInStep::Email);

    at_the_password(&mut app).await;
    app.core.submit_password("not it".to_owned());
    let view = app.until("a refusal", complains).await;
    assert_eq!(step(&view).step, SignInStep::Password);
    assert_eq!(
        complaint(&view),
        "That email address or password is not right."
    );
    assert!(!step(&view).busy);
}

#[tokio::test]
async fn a_domain_without_a_server_asks_where_it_is() {
    let server = FakeServer::start();
    let mut app = App::start(&server);

    app.core.submit_email("sam@elsewhere.org".to_owned());
    let view = app.step(SignInStep::Server).await;
    assert!(
        step(&view).problem.is_none(),
        "it was not the person's mistake"
    );

    app.core.submit_server("nothing".to_owned());
    let view = app.until("a complaint", complains).await;
    assert!(complaint(&view).contains("mail.example.com"));

    app.core.submit_server("http://nowhere.org".to_owned());
    app.until("another one", |v| {
        complains(v) && complaint(v).contains("nowhere.org")
    })
    .await;

    app.core
        .submit_server("https://mail.example.com/mail/inbox".to_owned());
    let view = app.step(SignInStep::Password).await;
    assert_eq!(step(&view).server, "mail.example.com");
}

#[tokio::test]
async fn a_page_that_is_no_mail_server_is_not_taken_for_one() {
    let server = FakeServer::start();
    server
        .api
        .handle(|_| Some((404, json!("not what anybody expects"))));
    let mut app = App::start(&server);

    app.core.submit_email("sam@example.com".to_owned());
    app.step(SignInStep::Server).await;
    app.core.submit_server("mail.example.com".to_owned());
    let view = app.until("a complaint", complains).await;

    assert_eq!(
        complaint(&view),
        "There is no Runova Mail server at mail.example.com."
    );
}

#[tokio::test]
async fn a_server_nobody_set_up_says_so() {
    let server = FakeServer::start();
    server.edit(|s| s.setup_required = true);
    let mut app = App::start(&server);

    app.core.submit_email("sam@example.com".to_owned());
    let view = app.until("a complaint", complains).await;

    assert!(complaint(&view).contains("not set up"));
}

#[tokio::test]
async fn two_factor_asks_for_a_code_and_takes_a_recovery_code_too() {
    let server = FakeServer::start();
    server.edit(|s| s.people[0].code = Some("123456".to_owned()));

    for right in ["123 456", "rescue-me-1"] {
        let mut app = App::start(&server);
        at_the_password(&mut app).await;
        app.core.submit_password(PASSWORD.to_owned());
        let view = app.step(SignInStep::Code).await;
        assert!(step(&view).problem.is_none());

        app.core.submit_code("000000".to_owned());
        let view = app.until("a refusal", complains).await;
        assert_eq!(step(&view).step, SignInStep::Code);
        assert!(complaint(&view).contains("code"));

        app.core.submit_code(right.to_owned());
        app.until("the account", |v| v.sign_in.is_none()).await;
    }
    server.assert_understood();
}

#[tokio::test]
async fn a_password_somebody_else_chose_is_replaced_first() {
    let server = FakeServer::start();
    server.edit(|s| s.people[0].must_change = true);
    let mut app = App::start(&server);
    at_the_password(&mut app).await;

    app.core.submit_password(PASSWORD.to_owned());
    let view = app.step(SignInStep::NewPassword).await;
    assert!(view.accounts.is_empty());
    assert!(
        app.vault.0.lock().unwrap().is_empty(),
        "nothing is kept until it is done"
    );

    app.core.submit_new_password("short".to_owned());
    let view = app.until("a refusal", complains).await;
    assert_eq!(complaint(&view), "Use at least 12 characters.");

    app.core
        .submit_new_password("a longer one for me".to_owned());
    app.until("the account", |v| v.sign_in.is_none()).await;
    server.assert_understood();
}

#[tokio::test]
async fn too_many_tries_say_until_when() {
    let server = FakeServer::start();
    let mut app = App::start(&server);
    at_the_password(&mut app).await;

    server.api.handle(|call| {
        (call.template == "/api/v1/auth/tokens").then(|| {
            let until = common::now_ms() + 5 * 60_000 - 1_000;
            let more = json!({ "retryAt": until });
            common::problem(423, "sign-in-blocked", "Wait a while.", more)
        })
    });
    app.core.submit_password(PASSWORD.to_owned());
    let view = app.until("a refusal", complains).await;

    assert_eq!(
        complaint(&view),
        "Too many wrong tries. Try again in 5 minutes."
    );
}

#[tokio::test]
async fn several_accounts_and_one_in_use() {
    let server = FakeServer::start();
    let mut app = App::start(&server);
    app.sign_in("sam@example.com").await;

    app.core.start_sign_in();
    let view = app.step(SignInStep::Email).await;
    assert!(step(&view).can_cancel);
    app.core.cancel_sign_in();
    app.until("no sign-in", |v| v.sign_in.is_none()).await;

    let view = app.sign_in("kim@example.com").await;
    assert_eq!(view.accounts.len(), 2);
    assert_eq!(view.accounts.iter().filter(|a| a.is_active).count(), 1);
    assert_eq!(view.accounts[1].initials, "K");

    app.core.switch_account(SAM.to_owned());
    app.until("Sam", |v| v.accounts[0].is_active).await;

    // Signing in to one that is there already replaces its sign-in and adds nothing.
    let view = app.sign_in("kim@example.com").await;
    assert_eq!(view.accounts.len(), 2);
    has_sessions(&server, 2).await;
    server.assert_understood();
}

/// Whoever runs another server knows the ids of their own people, and maybe of somebody on this one.
/// An account stays with the server it came from, with its tokens and what waits to be sent (E168).
#[tokio::test]
async fn another_server_cannot_take_an_account_over() {
    let (server, stranger) = (FakeServer::start(), FakeServer::start());
    stranger.edit(|s| s.people[0].email = "sam@evil.example".to_owned());
    let names = [
        ("mail.example.com", &server),
        ("mail.evil.example", &stranger),
    ];
    let mut app = App::among(&names, "http://127.0.0.1:9", Phone::default());
    app.sign_in("sam@example.com").await;
    let tokens = format!("tokens:{SAM}");
    let kept = app.vault.get(tokens.clone());

    app.core.start_sign_in();
    app.core.submit_email("sam@evil.example".to_owned());
    app.step(SignInStep::Password).await;
    app.core.submit_password(PASSWORD.to_owned());
    let view = app.until("a refusal", complains).await;

    assert_eq!(
        complaint(&view),
        "This account is on your phone already, from mail.example.com. Sign out of it there first."
    );
    assert_eq!(view.accounts.len(), 1);
    assert_eq!(view.accounts[0].server, "mail.example.com");
    assert_eq!(app.vault.get(tokens), kept);
    // It never saw a token of the other one, and the sign-in it gave is not kept there either.
    has_sessions(&stranger, 0).await;
    has_sessions(&server, 1).await;
}

async fn has_sessions(server: &FakeServer, count: usize) {
    for _ in 0..200 {
        if server.state.lock().unwrap().sessions.len() == count {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("the server never had {count} sessions");
}

#[tokio::test]
async fn signing_out_ends_the_session_and_leaves_nothing_behind() {
    let server = FakeServer::start();
    let mut app = App::start(&server);
    app.sign_in("sam@example.com").await;
    // The inbox was looked at, so the phone keeps a note of what was seen in it. That note has to
    // go too.
    for _ in 0..200 {
        if app.vault.0.lock().unwrap().contains_key("news") {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(app.vault.0.lock().unwrap().contains_key("news"));

    app.core.sign_out(SAM.to_owned());
    let view = app.step(SignInStep::Email).await;

    assert!(view.accounts.is_empty());
    assert!(app.vault.0.lock().unwrap().is_empty());
    has_sessions(&server, 0).await;
    server.assert_understood();
}

#[tokio::test]
async fn going_back_keeps_the_address_and_forgets_the_password() {
    let server = FakeServer::start();
    server.edit(|s| s.people[0].code = Some("123456".to_owned()));
    let mut app = App::start(&server);
    at_the_password(&mut app).await;
    app.core.submit_password(PASSWORD.to_owned());
    app.step(SignInStep::Code).await;

    app.core.back();
    app.step(SignInStep::Password).await;
    app.core.back();
    let view = app.step(SignInStep::Email).await;

    assert_eq!(step(&view).email, "sam@example.com");
}

#[tokio::test]
async fn an_account_whose_sign_in_ended_asks_for_its_password() {
    let server = FakeServer::start();
    let mut app = App::start(&server);
    app.sign_in("sam@example.com").await;
    server.edit(|s| {
        s.people[0].name = "Sam R. Reed".to_owned();
    });
    app.core.resume();
    app.until("the new name", |v| v.accounts[0].name == "Sam R. Reed")
        .await;

    server.edit(|s| s.sessions.clear());
    app.core.resume();
    app.until("it is over", |v| v.accounts[0].is_signed_out)
        .await;
    app.core.sign_in_again(SAM.to_owned());
    let view = app.step(SignInStep::Password).await;
    assert_eq!(step(&view).email, "sam@example.com");
    assert_eq!(step(&view).server, "mail.example.com");

    app.core.submit_password(PASSWORD.to_owned());
    let view = app.until("the account", |v| v.sign_in.is_none()).await;
    assert_eq!(view.accounts.len(), 1);
    assert!(!view.accounts[0].is_signed_out);
    server.assert_understood();
}

/// The vault of a phone that signed in, after the app on it was closed. Only the test uses the tokens.
async fn signed_in_vault(server: &FakeServer) -> Arc<Vault> {
    App::signed_in(server).await.vault.clone()
}

fn session(server: &FakeServer, vault: &Arc<Vault>) -> Arc<Session> {
    Arc::new(Session::new(
        SAM.to_owned(),
        server.url.clone(),
        Http::new().unwrap(),
        vault.clone(),
    ))
}

#[tokio::test]
async fn calls_at_once_share_one_refresh() {
    let server = FakeServer::start();
    let vault = signed_in_vault(&server).await;
    let session = session(&server, &vault);
    server.edit(common::State::expire);

    let calls = (0..5).map(|_| {
        let session = session.clone();
        tokio::spawn(async move { session.get::<Value>("/me").await })
    });
    for call in calls.collect::<Vec<_>>() {
        assert_eq!(call.await.unwrap().unwrap()["email"], "sam@example.com");
    }

    assert_eq!(server.state.lock().unwrap().refreshes, 1);
}

#[tokio::test]
async fn a_session_the_server_ended_is_over_for_good() {
    let server = FakeServer::start();
    let vault = signed_in_vault(&server).await;
    let session = session(&server, &vault);
    server.edit(|s| s.sessions.clear());

    let error = session.get::<Value>("/me").await.unwrap_err();

    assert_eq!(error, runova_mail::http::ApiError::SignedOut);
    assert!(
        !vault
            .0
            .lock()
            .unwrap()
            .contains_key(&format!("tokens:{SAM}"))
    );
}

#[tokio::test]
async fn a_refresh_by_the_other_process_is_taken_over() {
    let server = FakeServer::start();
    let vault = signed_in_vault(&server).await;
    let (first, second) = (session(&server, &vault), session(&server, &vault));
    server.edit(common::State::expire);

    // Two processes do not wait for each other. Both end up with a good token.
    let (a, b) = tokio::join!(first.get::<Value>("/me"), second.get::<Value>("/me"));

    assert!(a.is_ok() || b.is_ok());
    assert!(second.get::<Value>("/me").await.is_ok());
    assert!(first.get::<Value>("/me").await.is_ok());
}
