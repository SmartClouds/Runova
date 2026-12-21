//! `LiveBackend` against a real HTTP server on this machine, so the request that goes on the wire
//! is the one checked, header lines and all. The rest of the tests use a fake backend and never
//! see them.

use async_trait::async_trait;
use runova_api::auth::{Session, StoredTokens, TokenStore};
use runova_api::http::{HttpError, HttpReply, HttpTransport};
use runova_ffi::backend::{Backend, LiveBackend};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

struct NoRefresh;

#[async_trait]
impl HttpTransport for NoRefresh {
    async fn post_json(&self, _url: &str, _body: Value) -> Result<HttpReply, HttpError> {
        Err(HttpError("not used".into()))
    }
}

struct FreshToken;

impl TokenStore for FreshToken {
    fn load(&self) -> Option<StoredTokens> {
        Some(StoredTokens {
            access_token: "rdt1.access".into(),
            refresh_token: "rrt1.refresh".into(),
            expires_at: u64::MAX / 2,
            session_id: 4,
        })
    }

    fn save(&self, _tokens: &StoredTokens) {}

    fn clear(&self) {}
}

/// One request as it arrived: the request line, every header line, and the body.
#[derive(Debug, Clone)]
struct Received {
    line: String,
    headers: Vec<(String, String)>,
    body: String,
}

impl Received {
    fn all(&self, name: &str) -> Vec<String> {
        self.headers
            .iter()
            .filter(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.clone())
            .collect()
    }
}

/// A server that answers every request with `answer` and keeps what it was sent.
async fn server(answer: &'static str) -> (String, Arc<Mutex<Vec<Received>>>) {
    answering("200 OK", "", answer.to_owned()).await
}

/// A server that answers every request with this status, these extra header lines and `answer`.
async fn answering(
    status: &'static str,
    extra: &'static str,
    answer: String,
) -> (String, Arc<Mutex<Vec<Received>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let site = format!("http://{}", listener.local_addr().unwrap());
    let received = Arc::new(Mutex::new(Vec::new()));
    let keep = received.clone();
    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            let keep = keep.clone();
            let answer = answer.clone();
            tokio::spawn(async move {
                let mut bytes = Vec::new();
                let mut chunk = [0u8; 4096];
                let head_end = loop {
                    let read = socket.read(&mut chunk).await.unwrap_or(0);
                    if read == 0 {
                        return;
                    }
                    bytes.extend_from_slice(&chunk[..read]);
                    if let Some(at) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                        break at;
                    }
                };
                let head = String::from_utf8_lossy(&bytes[..head_end]).into_owned();
                let mut lines = head.split("\r\n");
                let line = lines.next().unwrap_or_default().to_owned();
                let headers: Vec<(String, String)> = lines
                    .filter_map(|l| l.split_once(':'))
                    .map(|(k, v)| (k.trim().to_owned(), v.trim().to_owned()))
                    .collect();
                let length = headers
                    .iter()
                    .find(|(k, _)| k.eq_ignore_ascii_case("content-length"))
                    .and_then(|(_, v)| v.parse::<usize>().ok())
                    .unwrap_or(0);
                while bytes.len() < head_end + 4 + length {
                    let read = socket.read(&mut chunk).await.unwrap_or(0);
                    if read == 0 {
                        break;
                    }
                    bytes.extend_from_slice(&chunk[..read]);
                }
                let body = String::from_utf8_lossy(&bytes[head_end + 4..]).into_owned();
                keep.lock().unwrap().push(Received {
                    line,
                    headers,
                    body,
                });
                let reply = format!(
                    "HTTP/1.1 {status}\r\n{extra}content-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{answer}",
                    answer.len()
                );
                let _ = socket.write_all(reply.as_bytes()).await;
                let _ = socket.shutdown().await;
            });
        }
    });
    (site, received)
}

fn backend(site: &str) -> LiveBackend {
    let session = Arc::new(Session::new(
        site,
        Arc::new(NoRefresh),
        Arc::new(FreshToken),
        Box::new(|| 1_000),
    ));
    LiveBackend::new(site.to_owned(), session).unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_patch_goes_out_with_one_content_type_a_merge_patch() {
    let (site, received) = server("{}").await;

    backend(&site)
        .send_json(
            "PATCH",
            "/api/v1/accounts/me",
            json!({"displayName": "Sam"}),
        )
        .await
        .unwrap();

    let request = received.lock().unwrap()[0].clone();
    assert_eq!(request.line, "PATCH /api/v1/accounts/me HTTP/1.1");
    // Two Content-Type lines read as "application/json,application/merge-patch+json", which
    // the website's merge-patch routes do not match, so it answered 415.
    assert_eq!(
        request.all("content-type"),
        vec!["application/merge-patch+json"]
    );
    assert_eq!(request.all("authorization"), vec!["Bearer rdt1.access"]);
    assert_eq!(request.all("if-match"), vec!["*"]);
    assert_eq!(
        serde_json::from_str::<Value>(&request.body).unwrap(),
        json!({"displayName": "Sam"})
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn every_other_change_goes_out_with_one_content_type_json() {
    let (site, received) = server("{}").await;
    let backend = backend(&site);

    for method in ["POST", "PUT", "DELETE"] {
        backend
            .send_json(
                method,
                "/api/v1/notification-read-markers",
                json!({"before": null}),
            )
            .await
            .unwrap();
    }

    let requests = received.lock().unwrap().clone();
    assert_eq!(requests.len(), 3);
    for request in requests {
        // The website's JSON body binding refuses a request with two types with a 415.
        assert_eq!(
            request.all("content-type"),
            vec!["application/json"],
            "{}",
            request.line
        );
        assert_eq!(
            serde_json::from_str::<Value>(&request.body).unwrap(),
            json!({"before": null})
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_change_as_another_account_goes_out_with_one_content_type_too() {
    let (site, received) = server("{}").await;

    backend(&site)
        .send_json_as(
            "rdt1.other",
            "PUT",
            "/api/v1/accounts/me/push-devices/current",
            json!({"platform": "android"}),
        )
        .await
        .unwrap();

    let request = received.lock().unwrap()[0].clone();
    assert_eq!(request.all("content-type"), vec!["application/json"]);
    assert_eq!(request.all("authorization"), vec!["Bearer rdt1.other"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn an_exchange_gives_back_the_status_the_body_and_the_server_clock_as_they_came() {
    let (site, received) = answering(
        "409 Conflict",
        "date: Tue, 22 Dec 2026 10:00:00 GMT\r\n",
        r#"{"title":"This scope already has a key."}"#.to_owned(),
    )
    .await;

    let reply = backend(&site)
        .exchange(
            "PUT",
            "/api/v1/sync-scopes/7/keys/current",
            Some(r#"{"version":1}"#.to_owned()),
            1024,
        )
        .await
        .expect("an answer");

    assert_eq!(reply.status, 409);
    assert_eq!(reply.body, r#"{"title":"This scope already has a key."}"#);
    assert_eq!(reply.date_ms, Some(1_797_933_600_000));
    let request = received.lock().unwrap()[0].clone();
    assert_eq!(
        request.line,
        "PUT /api/v1/sync-scopes/7/keys/current HTTP/1.1"
    );
    assert_eq!(request.all("authorization"), vec!["Bearer rdt1.access"]);
    assert_eq!(request.all("content-type"), vec!["application/json"]);
    assert_eq!(request.body, r#"{"version":1}"#);
}

#[tokio::test(flavor = "multi_thread")]
async fn an_exchange_reads_no_more_of_an_answer_than_it_can_use() {
    let (site, _) = answering("200 OK", "", "x".repeat(5000)).await;

    let reply = backend(&site)
        .exchange("GET", "/api/v1/sync-scopes", None, 1000)
        .await
        .expect("an answer");

    // One byte over the limit, so the caller sees that it was too large.
    assert_eq!(reply.body.len(), 1001);
    assert_eq!(reply.date_ms, None);
}
