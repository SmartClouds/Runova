//! Trading the code for tokens and keeping them fresh, against a recording fake of the server.

use async_trait::async_trait;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use runova_api::auth::{
    AuthError, DeviceInfo, QrPoll, RUNOVA_MAIL, Session, StoredTokens, TokenStore, is_demo_code,
    is_demo_token, read_qr_code,
};
use runova_api::http::{HttpError, HttpReply, HttpTransport};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Default)]
struct FakeHttp {
    replies: Mutex<VecDeque<Result<HttpReply, HttpError>>>,
    calls: Mutex<Vec<(String, Value)>>,
    delay: Mutex<Duration>,
}

impl FakeHttp {
    fn answer(&self, status: u16, body: Value) {
        self.replies.lock().unwrap().push_back(Ok(HttpReply {
            status,
            body: body.to_string(),
        }));
    }

    fn fail(&self) {
        self.replies
            .lock()
            .unwrap()
            .push_back(Err(HttpError("no network".into())));
    }

    fn calls(&self) -> Vec<(String, Value)> {
        self.calls.lock().unwrap().clone()
    }
}

#[async_trait]
impl HttpTransport for FakeHttp {
    async fn post_json(&self, url: &str, body: Value) -> Result<HttpReply, HttpError> {
        self.calls.lock().unwrap().push((url.to_owned(), body));
        let delay = *self.delay.lock().unwrap();
        if !delay.is_zero() {
            tokio::time::sleep(delay).await;
        }
        self.replies
            .lock()
            .unwrap()
            .pop_front()
            .expect("a queued reply")
    }
}

#[derive(Default)]
struct MemoryStore {
    tokens: Mutex<Option<StoredTokens>>,
    saves: Mutex<u32>,
}

impl TokenStore for MemoryStore {
    fn load(&self) -> Option<StoredTokens> {
        self.tokens.lock().unwrap().clone()
    }

    fn save(&self, tokens: &StoredTokens) {
        *self.tokens.lock().unwrap() = Some(tokens.clone());
        *self.saves.lock().unwrap() += 1;
    }

    fn clear(&self) {
        *self.tokens.lock().unwrap() = None;
    }
}

struct World {
    http: Arc<FakeHttp>,
    store: Arc<MemoryStore>,
    now: Arc<AtomicU64>,
    session: Arc<Session>,
}

fn world() -> World {
    let http = Arc::new(FakeHttp::default());
    let store = Arc::new(MemoryStore::default());
    let now = Arc::new(AtomicU64::new(1_000));
    let clock = now.clone();
    let session = Arc::new(Session::new(
        "https://runovahq.com",
        http.clone(),
        store.clone(),
        Box::new(move || clock.load(Ordering::SeqCst)),
    ));
    World {
        http,
        store,
        now,
        session,
    }
}

fn tokens_body(number: u32) -> Value {
    json!({
        "accessToken": format!("rd1.access-{number}"),
        "refreshToken": format!("rr1.refresh-{number}"),
        "expiresIn": 900,
        "sessionId": 44,
        "account": {"email": "sam@example.com"},
    })
}

async fn signed_in(world: &World) {
    world.http.answer(200, tokens_body(1));
    world
        .session
        .complete_sign_in("code", "verifier")
        .await
        .unwrap();
}

#[tokio::test]
async fn signing_in_posts_the_code_and_saves_the_tokens() {
    let world = world();

    signed_in(&world).await;

    let (url, body) = world.http.calls().remove(0);
    assert_eq!(url, "https://runovahq.com/api/v1/device-tokens");
    assert_eq!(body["grantType"], "authorization_code");
    assert_eq!(body["code"], "code");
    assert_eq!(body["codeVerifier"], "verifier");
    assert_eq!(body["redirectUri"], "com.runovahq.app:/auth/callback");
    assert_eq!(world.store.load().unwrap().refresh_token, "rr1.refresh-1");
    assert_eq!(world.session.access_token().await.unwrap(), "rd1.access-1");
    assert_eq!(world.http.calls().len(), 1);
}

#[tokio::test]
async fn a_refused_code_is_an_error_and_saves_nothing() {
    let world = world();
    world.http.answer(401, json!({"title": "no"}));

    let result = world.session.complete_sign_in("code", "verifier").await;

    assert_eq!(result, Err(AuthError::SignedOut));
    assert!(world.store.load().is_none());
}

#[tokio::test]
async fn a_token_about_to_expire_is_refreshed_and_the_new_pair_saved() {
    let world = world();
    signed_in(&world).await;
    world.now.fetch_add(860, Ordering::SeqCst);
    world.http.answer(200, tokens_body(2));

    let token = world.session.access_token().await.unwrap();

    assert_eq!(token, "rd1.access-2");
    let (_, body) = world.http.calls().remove(1);
    assert_eq!(body["grantType"], "refresh_token");
    assert_eq!(body["refreshToken"], "rr1.refresh-1");
    assert_eq!(world.store.load().unwrap().refresh_token, "rr1.refresh-2");
}

#[tokio::test]
async fn two_callers_at_once_share_one_refresh() {
    let world = world();
    signed_in(&world).await;
    world.now.fetch_add(900, Ordering::SeqCst);
    world.http.answer(200, tokens_body(2));
    *world.http.delay.lock().unwrap() = Duration::from_millis(30);

    let one = world.session.clone();
    let two = world.session.clone();
    let (a, b) = tokio::join!(
        tokio::spawn(async move { one.access_token().await }),
        tokio::spawn(async move { two.access_token().await }),
    );

    assert_eq!(a.unwrap().unwrap(), "rd1.access-2");
    assert_eq!(b.unwrap().unwrap(), "rd1.access-2");
    assert_eq!(world.http.calls().len(), 2);
}

#[tokio::test]
async fn a_lost_answer_keeps_the_tokens_and_the_retry_sends_the_same_one() {
    let world = world();
    signed_in(&world).await;
    world.now.fetch_add(900, Ordering::SeqCst);
    world.http.fail();
    world.http.answer(200, tokens_body(2));

    let first = world.session.access_token().await;
    let second = world.session.access_token().await;

    assert!(matches!(first, Err(AuthError::Network(_))));
    assert_eq!(world.store.load().unwrap().refresh_token, "rr1.refresh-2");
    assert_eq!(second.unwrap(), "rd1.access-2");
    let calls = world.http.calls();
    assert_eq!(calls[1].1["refreshToken"], "rr1.refresh-1");
    assert_eq!(calls[2].1["refreshToken"], "rr1.refresh-1");
}

#[tokio::test]
async fn a_refused_refresh_signs_out_and_clears_the_tokens() {
    let world = world();
    signed_in(&world).await;
    world.now.fetch_add(900, Ordering::SeqCst);
    world.http.answer(401, json!({"title": "no longer valid"}));

    assert_eq!(
        world.session.access_token().await,
        Err(AuthError::SignedOut)
    );
    assert!(world.store.load().is_none());
    assert_eq!(
        world.session.access_token().await,
        Err(AuthError::SignedOut)
    );
    assert_eq!(world.http.calls().len(), 2);
}

#[tokio::test]
async fn a_server_error_during_refresh_keeps_the_session() {
    let world = world();
    signed_in(&world).await;
    world.now.fetch_add(900, Ordering::SeqCst);
    world.http.answer(503, json!({}));

    let result = world.session.access_token().await;

    assert!(matches!(result, Err(AuthError::Network(_))));
    assert!(world.store.load().is_some());
}

#[tokio::test]
async fn tokens_saved_earlier_are_used_after_a_restart() {
    let world = world();
    world.store.save(&StoredTokens {
        access_token: "rd1.old".into(),
        refresh_token: "rr1.old".into(),
        expires_at: 5_000,
        session_id: 9,
    });

    assert!(world.session.is_signed_in().await);
    assert_eq!(world.session.access_token().await.unwrap(), "rd1.old");
    assert!(world.http.calls().is_empty());
}

#[tokio::test]
async fn signing_out_forgets_the_tokens() {
    let world = world();
    signed_in(&world).await;

    world.session.sign_out().await;

    assert!(!world.session.is_signed_in().await);
    assert!(world.store.load().is_none());
}

const QR_CODE: &str = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";

fn phone() -> DeviceInfo {
    DeviceInfo {
        device_id: "4b2c0c0e-1111-4222-8333-944444444444".into(),
        name: "Runova app".into(),
        platform: "android".into(),
        app_version: "3.4.0".into(),
    }
}

fn sevens(length: usize) -> Vec<u8> {
    vec![7; length]
}

#[test]
fn a_qr_code_is_read_only_when_it_is_ours() {
    assert_eq!(
        read_qr_code(&format!("rq1.{QR_CODE}")).as_deref(),
        Some(QR_CODE)
    );
    assert_eq!(
        read_qr_code(&format!("  rq1.{QR_CODE}\n")).as_deref(),
        Some(QR_CODE)
    );
    assert_eq!(read_qr_code(QR_CODE), None);
    assert_eq!(read_qr_code("rq1.short"), None);
    assert_eq!(read_qr_code(&format!("rq2.{QR_CODE}")), None);
    assert_eq!(read_qr_code("https://example.com/"), None);
    assert_eq!(read_qr_code(&format!("rq1.{}!", &QR_CODE[1..])), None);
}

#[tokio::test]
async fn claiming_a_qr_code_sends_a_challenge_for_a_kept_verifier() {
    let world = world();
    world.http.answer(
        200,
        json!({ "matchCode": "0420", "expiresAt": "2026-11-09T12:00:00Z" }),
    );

    let claim = world
        .session
        .claim_qr(QR_CODE, &phone(), &mut sevens)
        .await
        .expect("claimed");

    assert_eq!(claim.match_code, "0420");
    let (url, body) = world.http.calls().remove(0);
    assert_eq!(url, "https://runovahq.com/api/v1/qr-sign-in-claims");
    assert_eq!(body["code"], QR_CODE);
    assert_eq!(body["codeChallengeMethod"], "S256");
    assert_eq!(body["platform"], "android");
    assert_eq!(body["appVersion"], "3.4.0");
    assert_eq!(body["deviceId"], "4b2c0c0e-1111-4222-8333-944444444444");
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(claim.verifier.as_bytes()));
    assert_eq!(body["codeChallenge"], challenge.as_str());
}

#[tokio::test]
async fn a_refused_claim_is_signed_out_and_a_busy_server_is_not() {
    let world = world();
    world.http.answer(401, json!({}));
    world.http.answer(429, json!({}));

    assert_eq!(
        world
            .session
            .claim_qr(QR_CODE, &phone(), &mut sevens)
            .await
            .err(),
        Some(AuthError::SignedOut)
    );
    assert!(matches!(
        world
            .session
            .claim_qr(QR_CODE, &phone(), &mut sevens)
            .await
            .err(),
        Some(AuthError::Network(_))
    ));
}

#[tokio::test]
async fn polling_reads_each_answer() {
    let world = world();
    world
        .http
        .answer(200, json!({ "status": "waiting", "code": null }));
    world
        .http
        .answer(200, json!({ "status": "approved", "code": "one-time" }));
    world
        .http
        .answer(200, json!({ "status": "declined", "code": null }));
    world.http.answer(401, json!({}));

    assert_eq!(
        world.session.poll_qr(QR_CODE, "v").await,
        Ok(QrPoll::Waiting)
    );
    assert_eq!(
        world.session.poll_qr(QR_CODE, "v").await,
        Ok(QrPoll::Approved("one-time".into()))
    );
    assert_eq!(
        world.session.poll_qr(QR_CODE, "v").await,
        Ok(QrPoll::Declined)
    );
    assert_eq!(
        world.session.poll_qr(QR_CODE, "v").await,
        Err(AuthError::SignedOut)
    );

    let (url, body) = world.http.calls().remove(0);
    assert_eq!(url, "https://runovahq.com/api/v1/qr-sign-in-polls");
    assert_eq!(body, json!({ "code": QR_CODE, "codeVerifier": "v" }));
}

// Passkeys (E115): a challenge with no cookie, the platform's passkey prompt, the passkey grant.

#[tokio::test]
async fn a_passkey_sign_in_starts_with_a_sign_in_challenge_and_hands_the_options_on() {
    let world = world();
    world.http.answer(
        201,
        json!({
            "id": "challenge-1",
            "options": {"challenge": "AQID", "rpId": "runovahq.com", "userVerification": "required"},
            "expiresAt": "2026-11-19T10:05:00Z",
        }),
    );

    let challenge = world.session.begin_passkey_sign_in().await.unwrap();

    let (url, body) = world.http.calls().remove(0);
    assert_eq!(url, "https://runovahq.com/api/v1/passkey-challenges");
    assert_eq!(body, json!({"purpose": "sign-in"}));
    assert_eq!(challenge.id, "challenge-1");
    let options: Value = serde_json::from_str(&challenge.options_json).unwrap();
    assert_eq!(options["rpId"], "runovahq.com");
    assert_eq!(options["challenge"], "AQID");
}

#[tokio::test]
async fn the_passkey_answer_is_traded_for_tokens_with_the_phone_s_details() {
    let world = world();
    world.http.answer(200, tokens_body(1));
    let answer = r#"{"id":"AQI","rawId":"AQI","type":"public-key","response":{}}"#;

    world
        .session
        .finish_passkey_sign_in("challenge-1", answer, &phone())
        .await
        .unwrap();

    let (url, body) = world.http.calls().remove(0);
    assert_eq!(url, "https://runovahq.com/api/v1/device-tokens");
    assert_eq!(body["grantType"], "passkey");
    assert_eq!(body["challengeId"], "challenge-1");
    assert_eq!(body["credential"]["rawId"], "AQI");
    assert_eq!(body["platform"], "android");
    assert_eq!(body["appVersion"], "3.4.0");
    assert_eq!(body["deviceId"], "4b2c0c0e-1111-4222-8333-944444444444");
    assert_eq!(world.store.load().unwrap().refresh_token, "rr1.refresh-1");
    assert_eq!(world.session.access_token().await.unwrap(), "rd1.access-1");
}

#[tokio::test]
async fn a_passkey_the_site_refuses_saves_nothing() {
    let world = world();
    world.http.answer(401, json!({"title": "no"}));

    let result = world
        .session
        .finish_passkey_sign_in("challenge-1", r#"{"id":"AQI"}"#, &phone())
        .await;

    assert_eq!(result, Err(AuthError::PasskeyRefused));
    assert!(world.store.load().is_none());
}

#[tokio::test]
async fn an_answer_that_is_not_json_is_never_sent() {
    let world = world();

    let result = world
        .session
        .finish_passkey_sign_in("challenge-1", "not json", &phone())
        .await;

    assert_eq!(result, Err(AuthError::PasskeyRefused));
    assert!(world.http.calls().is_empty());
}

#[tokio::test]
async fn no_challenge_when_the_site_can_not_be_reached() {
    let world = world();
    world.http.fail();

    let result = world.session.begin_passkey_sign_in().await;

    assert!(matches!(result, Err(AuthError::Network(_))));
}

#[tokio::test]
async fn a_refused_challenge_is_a_network_error_with_its_status() {
    let world = world();
    world
        .http
        .answer(429, json!({"title": "Too many requests."}));

    let result = world.session.begin_passkey_sign_in().await;

    assert_eq!(result, Err(AuthError::Network("status 429".into())));
}

// Google's and Apple's own sheets (E117): a nonce for the provider, the sheet, the id_token grant.

fn problem(slug: &str) -> Value {
    json!({"type": format!("https://runovahq.com/problems/{slug}"), "title": "no", "detail": "no"})
}

#[tokio::test]
async fn a_provider_sign_in_starts_with_a_nonce_for_that_provider() {
    let world = world();
    world.http.answer(
        201,
        json!({"nonce": "nonce-1", "expiresAt": "2026-11-19T10:05:00Z", "clientId": "web.apps.googleusercontent.com"}),
    );

    let nonce = world
        .session
        .begin_provider_sign_in("google")
        .await
        .unwrap();

    let (url, body) = world.http.calls().remove(0);
    assert_eq!(url, "https://runovahq.com/api/v1/sign-in-nonces");
    assert_eq!(body, json!({"provider": "google"}));
    assert_eq!(nonce.nonce, "nonce-1");
    assert_eq!(
        nonce.client_id.as_deref(),
        Some("web.apps.googleusercontent.com")
    );
}

#[tokio::test]
async fn apple_s_nonce_comes_with_no_client_id() {
    let world = world();
    world.http.answer(
        201,
        json!({"nonce": "nonce-2", "expiresAt": "2026-11-19T10:05:00Z", "clientId": null}),
    );

    let nonce = world.session.begin_provider_sign_in("apple").await.unwrap();

    assert_eq!(nonce.client_id, None);
}

#[tokio::test]
async fn a_provider_the_site_has_off_is_said_so() {
    let world = world();
    world.http.answer(404, problem("not-found"));

    let result = world.session.begin_provider_sign_in("google").await;

    assert_eq!(result, Err(AuthError::ProviderOff));
}

#[tokio::test]
async fn the_id_token_is_traded_for_tokens_with_the_nonce_and_the_phone_s_details() {
    let world = world();
    world.http.answer(200, tokens_body(1));

    world
        .session
        .finish_provider_sign_in(
            "apple",
            "nonce-1",
            "eyJ.id.token",
            Some("apple-code"),
            Some("Sam Apple"),
            &phone(),
        )
        .await
        .unwrap();

    let (url, body) = world.http.calls().remove(0);
    assert_eq!(url, "https://runovahq.com/api/v1/device-tokens");
    assert_eq!(body["grantType"], "id_token");
    assert_eq!(body["provider"], "apple");
    assert_eq!(body["idToken"], "eyJ.id.token");
    assert_eq!(body["nonce"], "nonce-1");
    assert_eq!(body["authorizationCode"], "apple-code");
    assert_eq!(body["name"], "Sam Apple");
    assert_eq!(body["platform"], "android");
    assert_eq!(body["deviceId"], "4b2c0c0e-1111-4222-8333-944444444444");
    assert_eq!(world.store.load().unwrap().refresh_token, "rr1.refresh-1");
}

#[tokio::test]
async fn each_answer_of_the_id_token_grant_reads_as_its_own_error() {
    let cases = [
        (409, problem("conflict"), AuthError::LinkNeeded),
        (403, problem("email-unverified"), AuthError::EmailUnverified),
        (
            401,
            problem("two-factor-required"),
            AuthError::ContinueInBrowser,
        ),
        (401, problem("unauthorized"), AuthError::ProviderRefused),
        (
            400,
            problem("validation-failed"),
            AuthError::ProviderRefused,
        ),
    ];
    for (status, body, expected) in cases {
        let world = world();
        world.http.answer(status, body);

        let result = world
            .session
            .finish_provider_sign_in("google", "nonce-1", "eyJ", None, None, &phone())
            .await;

        assert_eq!(result, Err(expected));
        assert!(world.store.load().is_none());
    }
}

#[tokio::test]
async fn google_s_grant_sends_no_code_or_name() {
    let world = world();
    world.http.answer(200, tokens_body(1));

    world
        .session
        .finish_provider_sign_in("google", "nonce-1", "eyJ", None, None, &phone())
        .await
        .unwrap();

    let (_, body) = world.http.calls().remove(0);
    assert_eq!(body["authorizationCode"], Value::Null);
    assert_eq!(body["name"], Value::Null);
}

fn other_tokens() -> StoredTokens {
    StoredTokens {
        access_token: "rd1.other".into(),
        refresh_token: "rr1.other".into(),
        expires_at: 5_000,
        session_id: 71,
    }
}

#[tokio::test]
async fn reloading_reads_the_store_again_for_the_account_now_in_it() {
    let world = world();
    signed_in(&world).await;
    world.store.save(&other_tokens());

    world.session.reload().await;

    assert_eq!(world.session.access_token().await.unwrap(), "rd1.other");
    assert_eq!(world.session.session_id().await, Some(71));
}

#[tokio::test]
async fn reloading_an_empty_store_is_signed_out() {
    let world = world();
    signed_in(&world).await;
    world.store.clear();

    world.session.reload().await;

    assert!(!world.session.is_signed_in().await);
    assert_eq!(
        world.session.access_token().await,
        Err(AuthError::SignedOut)
    );
}

#[tokio::test]
async fn the_session_id_comes_from_the_tokens_held() {
    let world = world();
    assert_eq!(world.session.session_id().await, None);

    signed_in(&world).await;

    assert_eq!(world.session.session_id().await, Some(44));
}

#[tokio::test]
async fn a_sibling_signs_in_to_its_own_store_and_leaves_the_session_alone() {
    let world = world();
    signed_in(&world).await;
    let other = Arc::new(MemoryStore::default());
    let sibling = world.session.sibling(other.clone());
    world.http.answer(200, tokens_body(2));

    sibling
        .complete_sign_in("code-2", "verifier-2")
        .await
        .unwrap();

    assert_eq!(other.load().unwrap().access_token, "rd1.access-2");
    assert_eq!(world.store.load().unwrap().access_token, "rd1.access-1");
    assert_eq!(world.session.access_token().await.unwrap(), "rd1.access-1");
    assert_eq!(
        world.http.calls()[1].0,
        "https://runovahq.com/api/v1/device-tokens"
    );
}

#[tokio::test]
async fn a_sibling_keeps_time_with_the_session_s_clock() {
    let world = world();
    let other = Arc::new(MemoryStore::default());
    other.save(&StoredTokens {
        access_token: "rd1.old".into(),
        refresh_token: "rr1.old".into(),
        expires_at: 1_500,
        session_id: 3,
    });
    let sibling = world.session.sibling(other.clone());
    assert_eq!(sibling.access_token().await.unwrap(), "rd1.old");
    world.now.fetch_add(460, Ordering::SeqCst);
    world.http.answer(200, tokens_body(5));

    assert_eq!(sibling.access_token().await.unwrap(), "rd1.access-5");
    assert_eq!(other.load().unwrap().refresh_token, "rr1.refresh-5");
}

const SITE: &str = "https://runovahq.com";

#[test]
fn the_demo_code_is_this_site_s_demo_page_and_nothing_else() {
    assert!(is_demo_code("https://runovahq.com/demo", SITE));
    assert!(is_demo_code(
        "  https://runovahq.com/demo/
",
        SITE
    ));
    assert!(is_demo_code(
        "https://runovahq.com/demo",
        "https://runovahq.com/"
    ));
    assert!(!is_demo_code("https://staging.runovahq.com/demo", SITE));
    assert!(!is_demo_code("http://runovahq.com/demo", SITE));
    assert!(!is_demo_code("https://runovahq.com/demo/x", SITE));
    assert!(!is_demo_code("https://runovahq.com/demos", SITE));
    assert!(!is_demo_code("https://runovahq.com/demo?x=1", SITE));
    assert!(!is_demo_code(&format!("rq1.{QR_CODE}"), SITE));
    assert!(!is_demo_code("", SITE));
}

#[test]
fn a_demo_token_is_told_by_its_prefix() {
    assert!(is_demo_token("rdm1.abc"));
    assert!(!is_demo_token("rd1.abc"));
    assert!(!is_demo_token("rrm1.abc"));
    assert!(!is_demo_token(""));
}

fn demo_tokens_body(number: u32) -> Value {
    json!({
        "accessToken": format!("rdm1.access-{number}"),
        "refreshToken": format!("rrm1.refresh-{number}"),
        "expiresIn": 900,
        "sessionId": -1,
        "account": {"id": -1, "email": "demo@runovahq.com"},
    })
}

#[tokio::test]
async fn the_demo_sign_in_posts_the_demo_grant_with_the_phone_s_details() {
    let world = world();
    world.http.answer(200, demo_tokens_body(1));

    world.session.start_demo(&phone()).await.expect("signed in");

    let (url, body) = world.http.calls().remove(0);
    assert_eq!(url, "https://runovahq.com/api/v1/device-tokens");
    assert_eq!(body["grantType"], "demo");
    assert_eq!(body["platform"], "android");
    assert_eq!(body["appVersion"], "3.4.0");
    assert_eq!(body["deviceId"], "4b2c0c0e-1111-4222-8333-944444444444");
    assert_eq!(world.session.access_token().await.unwrap(), "rdm1.access-1");
    assert_eq!(world.session.session_id().await, Some(-1));
}

#[tokio::test]
async fn a_refused_demo_is_signed_out_and_saves_nothing() {
    let world = world();
    world.http.answer(401, json!({}));
    world.http.answer(503, json!({}));

    assert_eq!(
        world.session.start_demo(&phone()).await,
        Err(AuthError::SignedOut)
    );
    assert_eq!(
        world.session.start_demo(&phone()).await,
        Err(AuthError::Network("status 503".into()))
    );
    assert!(world.store.load().is_none());
}

#[tokio::test]
async fn the_demo_refreshes_like_any_session() {
    let world = world();
    world.http.answer(200, demo_tokens_body(1));
    world.session.start_demo(&phone()).await.unwrap();
    world.now.fetch_add(860, Ordering::SeqCst);
    world.http.answer(200, demo_tokens_body(2));

    assert_eq!(world.session.access_token().await.unwrap(), "rdm1.access-2");

    let (_, body) = world.http.calls().remove(1);
    assert_eq!(body["grantType"], "refresh_token");
    assert_eq!(body["refreshToken"], "rrm1.refresh-1");
}

#[tokio::test]
async fn another_app_trades_its_code_with_its_own_redirect() {
    let world = world();
    world.http.answer(200, tokens_body(1));
    let session = Session::new(
        "https://runovahq.com",
        world.http.clone(),
        world.store.clone(),
        Box::new(|| 0),
    )
    .of(RUNOVA_MAIL);

    session.complete_sign_in("code", "verifier").await.unwrap();

    let (_, body) = &world.http.calls()[0];
    assert_eq!(body["redirectUri"], "com.runovahq.mail:/auth/callback");
}
