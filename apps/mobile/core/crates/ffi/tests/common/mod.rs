//! A whole app against a scripted computer. The handshake and management protocol are real; only
//! the server and the network are stood in for.
#![allow(dead_code)]

pub mod cloudflare;
pub mod sync_server;
pub mod website;

use async_trait::async_trait;
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use runova_api::auth::Session;
use runova_api::http::{HttpError, HttpReply, HttpTransport};
use runova_crypto::handshake::{Identity, Mode, base64url, derive_password_secret, os_random};
use runova_ffi::backend::{
    Backend, BackendError, FileDownload, FileUpload, PhoneRegistration, RawReply, Refusal,
    SystemEntry,
};
use runova_ffi::demo::DemoSwitch;
use runova_ffi::demo::boards::BoardServer;
use runova_ffi::engine::{Dependencies, Engine, HubConnector};
use runova_ffi::notifications::{FeedConnector, FeedEvent};
use runova_ffi::secure::{AccountTokens, SecureStore};
use runova_ffi::view::{AppView, AuthState, ConnectionPhase, ViewListener};
use runova_link::opener::{Direct, Relay};
use runova_link::secure::ControllerConfig;
use runova_link::secure::{HostConfig, LinkEvent, SecureLink};
use runova_link::testing::{MemoryTransport, memory_pair};
use runova_link::transport::TransportClosed;
use runova_link::transport::{Fingerprints, LinkTransport};
use runova_protocol::file::BIN_FILE_CHUNK;
use runova_protocol::manage::{ManageMessage, encode_stream, parse_message};
use runova_protocol::remote::{ControlMessage, parse_control};
use runova_protocol::send::{SendMessage, parse_send_message};
use runova_session::connect::{DirectLink, Transports};
use runova_session::hub::IncomingRequest;
use runova_session::hub::{
    AccessMode, ConnectResult, HostInfo, HostKind, HubEvent, HubPort, Intent, RelayTicket,
};
use runova_transfer::receiver::{ReceiveOutcome, ReceiveState, receive_batch_with};
use runova_transfer::sender::{SendOutcome, SendPlan, send_batch};
use runova_transfer::source::PathOpener;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, watch};

pub const PHONE_SEED: [u8; 32] = [2; 32];
const HOST_SEED: [u8; 32] = [1; 32];
/// The background agent has a key of its own.
const AGENT_SEED: [u8; 32] = [3; 32];

#[derive(Default)]
pub struct MemoryStore(pub Mutex<HashMap<String, String>>);

impl SecureStore for MemoryStore {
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

#[derive(Default)]
pub struct Views(pub Mutex<Vec<AppView>>);

impl ViewListener for Views {
    fn on_view(&self, view: AppView) {
        self.0.lock().unwrap().push(view);
    }
}

struct OneToken;

#[async_trait]
impl HttpTransport for OneToken {
    async fn post_json(&self, _url: &str, _body: Value) -> Result<HttpReply, HttpError> {
        Err(HttpError("not used".into()))
    }
}

/// The website, answering from a table and remembering what was changed.
#[derive(Default)]
pub struct FakeBackend {
    rest: Mutex<HashMap<String, Value>>,
    changes: Mutex<Vec<(String, String, Value)>>,
    unattended: AtomicBool,
    /// The website can not be reached, as on a phone with no network.
    pub down: AtomicBool,
    /// More computers in the directory, after Sam's desk.
    pub extra: Mutex<Vec<SystemEntry>>,
    /// Answers what the table does not, as the website's OpenAPI snapshot says it would, and
    /// checks every call against it.
    pub website: Mutex<Option<Arc<website::Website>>>,
    /// The website's boards, for tests of them (E144).
    pub boards: Mutex<Option<BoardServer>>,
    /// Every request made to the boards.
    pub asked: Mutex<Vec<(String, String, Option<Value>)>>,
    /// The end-to-end sync routes, for the Codes page (E183).
    pub sync: Mutex<Option<Arc<sync_server::SyncServer>>>,
}

impl FakeBackend {
    pub fn answer(&self, path: &str, value: Value) {
        self.rest.lock().unwrap().insert(path.to_owned(), value);
    }

    /// The next change to this path is turned down.
    pub fn refuse(&self, path: &str) {
        self.rest.lock().unwrap().remove(path);
    }

    pub fn sent(&self) -> Vec<(String, String, Value)> {
        self.changes.lock().unwrap().clone()
    }
}

#[async_trait]
impl Backend for FakeBackend {
    async fn register_phone(&self, _phone: PhoneRegistration) -> Result<i64, BackendError> {
        Ok(77)
    }

    async fn systems(&self) -> Result<Vec<SystemEntry>, BackendError> {
        if self.down.load(Ordering::SeqCst) {
            return Err(BackendError::Failed(
                "error sending request for url (https://runovahq.test/api/v1/remote-devices)"
                    .into(),
            ));
        }
        Ok(vec![SystemEntry {
            id: 5,
            remote_id: "111222333".into(),
            name: "Sam's desk".into(),
            platform: "windows".into(),
            kind: "app".into(),
            online: true,
            own: true,
            unattended: self.unattended.load(Ordering::SeqCst),
            features: Some(vec!["receive-files".into()]),
        }]
        .into_iter()
        .chain(self.extra.lock().unwrap().iter().cloned())
        .collect())
    }

    async fn get_json(&self, path: &str) -> Result<Value, BackendError> {
        if let Some(value) = self.rest.lock().unwrap().get(path).cloned() {
            return Ok(value);
        }
        // A query that holds the time (`?from=...`) can not be known ahead, so the path answers it.
        if let Some((bare, _)) = path.split_once('?')
            && let Some(value) = self.rest.lock().unwrap().get(bare).cloned()
        {
            return Ok(value);
        }
        let website = self.website.lock().unwrap().clone();
        match website {
            Some(website) => website
                .call("GET", path, None, &[])
                .map(|(_, answer)| answer)
                .map_err(BackendError::Failed),
            None => Err(BackendError::Failed(format!("nothing at {path}"))),
        }
    }

    async fn ask(
        &self,
        method: &str,
        path: &str,
        body: Option<Value>,
        if_match: Option<&str>,
    ) -> Result<Value, Refusal> {
        let call = (method.to_owned(), path.to_owned(), body.clone());
        self.asked.lock().unwrap().push(call);
        if let Some(boards) = self.boards.lock().unwrap().as_mut()
            && BoardServer::knows(path)
        {
            return boards.ask(method, path, body, if_match);
        }
        let answer = match (method, body) {
            ("GET", _) => self.get_json(path).await,
            (_, body) => {
                self.send_json(method, path, body.unwrap_or(Value::Null))
                    .await
            }
        };
        answer.map_err(|error| Refusal::Problem {
            status: 0,
            text: error.to_string(),
        })
    }

    async fn upload(&self, method: &str, path: &str, file: FileUpload) -> Result<Value, Refusal> {
        if let Some(boards) = self.boards.lock().unwrap().as_mut() {
            return boards.upload(method, path, file);
        }
        let website = self.website.lock().unwrap().clone();
        let website = website.ok_or_else(Refusal::offline)?;
        website
            .call(
                method,
                path,
                Some(&json!(file.name)),
                &["multipart/form-data".to_owned()],
            )
            .map(|(_, answer)| answer)
            .map_err(|text| Refusal::Problem { status: 0, text })
    }

    async fn download(&self, path: &str) -> Result<FileDownload, Refusal> {
        if let Some(boards) = self.boards.lock().unwrap().as_ref() {
            return boards.download(path);
        }
        let website = self.website.lock().unwrap().clone();
        let website = website.ok_or_else(Refusal::offline)?;
        website
            .call("GET", path, None, &[])
            .map(|_| FileDownload {
                name: Some("a.bin".to_owned()),
                bytes: vec![1, 2, 3],
            })
            .map_err(|text| Refusal::Problem { status: 0, text })
    }

    async fn exchange(
        &self,
        method: &str,
        path: &str,
        body: Option<String>,
        _max_bytes: usize,
    ) -> Result<RawReply, Refusal> {
        let server = self.sync.lock().unwrap().clone();
        match server {
            Some(server) if !self.down.load(Ordering::SeqCst) => {
                server.exchange(method, path, body).await
            }
            _ => Err(Refusal::offline()),
        }
    }

    async fn send_json(
        &self,
        method: &str,
        path: &str,
        body: Value,
    ) -> Result<Value, BackendError> {
        self.changes
            .lock()
            .unwrap()
            .push((method.to_owned(), path.to_owned(), body.clone()));
        let website = self.website.lock().unwrap().clone();
        match website {
            Some(website) if !self.rest.lock().unwrap().contains_key(path) => {
                let sent = [runova_ffi::backend::content_type(method).to_owned()];
                website
                    .call(method, path, Some(&body), &sent)
                    .map(|(_, answer)| answer)
                    .map_err(BackendError::Failed)
            }
            _ => self.get_json(path).await,
        }
    }
}

struct FakeHub {
    events: mpsc::Sender<HubEvent>,
    computer: Arc<Computer>,
}

#[async_trait]
impl HubPort for FakeHub {
    async fn request_connect(
        &self,
        _: &str,
        _: i64,
        intent: Intent,
        mode: AccessMode,
    ) -> Result<ConnectResult, String> {
        self.computer.intents.lock().unwrap().push((intent, mode));
        let agent = self.computer.agent.load(Ordering::SeqCst);
        let accepted =
            mode == AccessMode::Password || !self.computer.declines.load(Ordering::SeqCst);
        let answers =
            mode == AccessMode::Password || !self.computer.keeps_ringing.load(Ordering::SeqCst);
        if answers {
            self.events
                .send(HubEvent::Resolved {
                    session_id: "s1".into(),
                    accepted,
                    reason: None,
                })
                .await
                .map_err(|e| e.to_string())?;
        }
        if answers && agent && accepted {
            // The agent has no WebRTC, and says so straight away.
            self.events
                .send(HubEvent::Signal {
                    session_id: "s1".into(),
                    payload: "{\"k\":\"relay\"}".into(),
                })
                .await
                .map_err(|e| e.to_string())?;
        }
        let seed = if agent { AGENT_SEED } else { HOST_SEED };
        Ok(ConnectResult {
            status: "ringing".into(),
            session_id: Some("s1".into()),
            host: Some(HostInfo {
                name: "Sam's desk".into(),
                identity_key: base64url(&Identity::from_seed(seed).public_key()),
                kind: if agent {
                    HostKind::Agent
                } else {
                    HostKind::App
                },
            }),
        })
    }

    async fn signal(&self, _: &str, _: &str) {}

    async fn relay_ticket(&self, _: &str) -> Result<RelayTicket, String> {
        Ok(RelayTicket {
            path: "/relay/remote/s1".into(),
            ticket: "t".into(),
        })
    }

    async fn end(&self, session_id: &str) {
        self.computer
            .ended
            .lock()
            .unwrap()
            .push(session_id.to_owned());
    }

    async fn respond(&self, session_id: &str, accept: bool) {
        self.computer
            .responses
            .lock()
            .unwrap()
            .push((session_id.to_owned(), accept));
    }

    async fn go_online(&self, device_id: i64, features: &[String]) -> Result<(), String> {
        self.computer
            .went_online
            .lock()
            .unwrap()
            .push((device_id, features.to_vec()));
        Ok(())
    }
}

/// The notifications hub, pushing whatever a test asks.
#[derive(Default)]
pub struct FakeFeed {
    sender: Mutex<Option<mpsc::Sender<FeedEvent>>>,
}

impl FakeFeed {
    fn send(&self, event: FeedEvent) {
        let sender = self.sender.lock().unwrap().clone().expect("connected");
        sender.try_send(event).ok();
    }

    pub fn notification(&self, value: Value) {
        self.send(FeedEvent::Notification(value));
    }

    /// Says that a board changed, as the hub does (E144).
    pub fn board_changed(&self, value: Value) {
        self.send(FeedEvent::BoardChanged(value));
    }

    pub fn monitor_changed(&self) {
        self.send(FeedEvent::MonitorChanged);
    }
}

#[async_trait]
impl FeedConnector for FakeFeed {
    async fn connect(&self, _token: String) -> Result<mpsc::Receiver<FeedEvent>, String> {
        let (sender, queue) = mpsc::channel(32);
        *self.sender.lock().unwrap() = Some(sender);
        Ok(queue)
    }
}

struct FakeConnector(Arc<Computer>);

#[async_trait]
impl HubConnector for FakeConnector {
    async fn connect(
        &self,
        _token: String,
    ) -> Result<(Arc<dyn HubPort>, mpsc::Receiver<HubEvent>), String> {
        let (events, receiver) = mpsc::channel(8);
        *self.0.hub_events.lock().unwrap() = Some(events.clone());
        let hub = FakeHub {
            events,
            computer: self.0.clone(),
        };
        Ok((Arc::new(hub), receiver))
    }
}

struct MemoryDirect(Mutex<Option<MemoryTransport>>);

#[async_trait]
impl Direct for MemoryDirect {
    async fn connect(&self) -> Result<(Box<dyn LinkTransport>, Fingerprints), String> {
        let transport = self.0.lock().unwrap().take();
        let Some(transport) = transport else {
            return std::future::pending().await;
        };
        Ok((
            Box::new(transport),
            Fingerprints {
                local: "sha-256 AA".into(),
                remote: "sha-256 BB".into(),
            },
        ))
    }

    async fn cancel(&self) {}
}

#[async_trait]
impl DirectLink for MemoryDirect {
    async fn deliver_signal(&self, _payload: String) {}
}

struct MemoryTransports(Arc<Computer>);

struct MemoryRelay(Mutex<Option<MemoryTransport>>);

#[async_trait]
impl Relay for MemoryRelay {
    async fn connect(&self) -> Result<Box<dyn LinkTransport>, String> {
        let transport = self.0.lock().unwrap().take();
        transport
            .map(|t| Box::new(t) as Box<dyn LinkTransport>)
            .ok_or_else(|| "relay used twice".to_owned())
    }
}

impl Transports for MemoryTransports {
    fn direct(&self, _signals: mpsc::Sender<String>) -> Arc<dyn DirectLink> {
        if self.0.agent.load(Ordering::SeqCst) {
            // An agent can only be reached through the relay.
            return Arc::new(MemoryDirect(Mutex::new(None)));
        }
        let (phone, host) = memory_pair();
        self.0.clone().serve(host, false);
        Arc::new(MemoryDirect(Mutex::new(Some(phone))))
    }

    fn relay(&self, _ticket: RelayTicket) -> Box<dyn Relay + Send> {
        let (phone, host) = memory_pair();
        // A computer sending to the phone meets it on the relay as the controller (E114).
        let sending = self.0.to_phone.lock().unwrap().take();
        match sending {
            Some((session, send)) => self.0.clone().send_to_phone(host, session, send),
            None => self.0.clone().serve(host, true),
        }
        Box::new(MemoryRelay(Mutex::new(Some(phone))))
    }
}

type Answer = Result<Value, (String, String)>;

/// What a scripted computer's remote-control side sends.
enum ControlPush {
    Binary(Vec<u8>),
    Text(String),
    Hangup,
}

enum Push {
    Event(u64, Value),
    Bytes(u64, Vec<u8>),
    End(u64, Option<(String, String)>),
    /// An answer that was held back.
    Late(u64, Value),
}

/// Answers calls from its table and remembers everything a phone asked for.
#[derive(Default)]
pub struct Computer {
    answers: Mutex<HashMap<String, Answer>>,
    /// Methods that are heard and never answered, as when the connection drops on the way back.
    silent: Mutex<HashSet<String>>,
    /// Calls heard while silent, by method, to be answered later.
    unanswered: Mutex<Vec<(String, u64)>>,
    pub calls: Mutex<Vec<(String, Option<Value>)>>,
    subscriptions: Mutex<HashMap<String, u64>>,
    pub unsubscribed: Mutex<Vec<u64>>,
    push: Mutex<Option<mpsc::UnboundedSender<Push>>>,
    /// Every intent and mode a connection asked for, in order.
    pub intents: Mutex<Vec<(Intent, AccessMode)>>,
    /// Only the background agent is answering, over the relay and with its own key.
    pub agent: AtomicBool,
    /// Says no to requests that ask the person at the computer.
    pub declines: AtomicBool,
    /// No one at the computer answers requests that ask them.
    pub keeps_ringing: AtomicBool,
    /// The unattended-access password, for password connections.
    pub password: Mutex<Option<String>>,
    /// Everything the remote-control side was sent.
    pub control_received: Mutex<Vec<ControlMessage>>,
    control_push: Mutex<Option<mpsc::UnboundedSender<ControlPush>>>,
    /// What the hub pushes to the phone, for tests that play the website.
    pub hub_events: Mutex<Option<mpsc::Sender<HubEvent>>>,
    /// Every session the phone ended on the hub.
    pub ended: Mutex<Vec<String>>,
    /// Where the computer saves files sent to it.
    pub inbox: Mutex<Option<PathBuf>>,
    /// The person at the computer says no to files.
    pub declines_files: AtomicBool,
    /// The next send link goes away after this many chunk frames, as a dropped network would.
    pub cut_after_frames: Mutex<Option<usize>>,
    /// Every chunk frame a send link brought, over all of them.
    pub chunk_frames: AtomicUsize,
    /// What each send link ended in, in order.
    pub send_outcomes: Mutex<Vec<ReceiveOutcome>>,
    /// Every offer the computer heard.
    pub offers: Mutex<Vec<SendMessage>>,
    receive_state: Mutex<ReceiveState>,
    /// Every answer the phone gave a request for it, in order.
    pub responses: Mutex<Vec<(String, bool)>>,
    /// Every time the phone went online, and what it said it takes.
    pub went_online: Mutex<Vec<(i64, Vec<String>)>>,
    /// The send the computer makes on the next relay link to the phone, and its session.
    to_phone: Mutex<Option<(String, ToPhone)>>,
    /// What each send to the phone ended in, in order.
    pub phone_outcomes: Mutex<Vec<SendOutcome>>,
}

/// A send the scripted computer makes to the phone.
pub struct ToPhone {
    pub plan: SendPlan,
    pub sources: PathOpener,
    /// The link goes away after this many frames, as a dropped network would.
    pub cut_after: Option<usize>,
}

/// A transport that goes away after a number of frames.
struct Cutting {
    inner: Option<MemoryTransport>,
    left: Option<usize>,
}

#[async_trait]
impl LinkTransport for Cutting {
    async fn send(&mut self, frame: Vec<u8>) -> Result<(), TransportClosed> {
        if self.left == Some(0) {
            self.inner = None;
            return Err(TransportClosed);
        }
        if let Some(left) = self.left.as_mut() {
            *left -= 1;
        }
        self.inner
            .as_mut()
            .ok_or(TransportClosed)?
            .send(frame)
            .await
    }

    async fn recv(&mut self) -> Option<Vec<u8>> {
        self.inner.as_mut()?.recv().await
    }

    async fn close(&mut self) {
        if let Some(inner) = self.inner.as_mut() {
            inner.close().await;
        }
        self.inner = None;
    }
}

impl Computer {
    pub fn answer(&self, method: &str, value: Value) {
        self.silent.lock().unwrap().remove(method);
        self.answers
            .lock()
            .unwrap()
            .insert(method.to_owned(), Ok(value));
    }

    pub fn refuse(&self, method: &str, code: &str, message: &str) {
        self.answers.lock().unwrap().insert(
            method.to_owned(),
            Err((code.to_owned(), message.to_owned())),
        );
    }

    pub fn keep_silent_on(&self, method: &str) {
        self.silent.lock().unwrap().insert(method.to_owned());
    }

    /// Answers now what was heard while silent on this method.
    pub fn answer_late(&self, method: &str, value: Value) {
        self.silent.lock().unwrap().remove(method);
        let calls = std::mem::take(&mut *self.unanswered.lock().unwrap());
        for (heard, id) in calls {
            if heard == method {
                self.send(Push::Late(id, value.clone()));
            }
        }
    }

    /// The same, but only for the first of them, and it stays as silent as it was.
    pub fn answer_first_late(&self, method: &str, value: Value) {
        let mut calls = self.unanswered.lock().unwrap();
        let first = calls.iter().position(|(heard, _)| heard == method);
        let (_, id) = calls.remove(first.expect("heard while silent"));
        self.send(Push::Late(id, value));
    }

    pub fn params_of(&self, method: &str) -> Vec<Option<Value>> {
        self.calls
            .lock()
            .unwrap()
            .iter()
            .filter(|(m, _)| m == method)
            .map(|(_, p)| p.clone())
            .collect()
    }

    pub fn subscription(&self, method: &str) -> Option<u64> {
        self.subscriptions.lock().unwrap().get(method).copied()
    }

    fn send(&self, push: Push) {
        self.push
            .lock()
            .unwrap()
            .as_ref()
            .expect("connected")
            .send(push)
            .ok();
    }

    pub fn event(&self, method: &str, value: Value) {
        let id = self.subscription(method).expect("subscribed");
        self.send(Push::Event(id, value));
    }

    pub fn bytes(&self, method: &str, bytes: &[u8]) {
        let id = self.subscription(method).expect("subscribed");
        self.send(Push::Bytes(id, bytes.to_vec()));
    }

    pub fn end(&self, method: &str) {
        let id = self.subscription(method).expect("subscribed");
        self.send(Push::End(id, None));
    }

    pub fn end_with(&self, method: &str, code: &str, message: &str) {
        let id = self.subscription(method).expect("subscribed");
        self.send(Push::End(id, Some((code.to_owned(), message.to_owned()))));
    }

    /// Sends a screen tile, as the host's control connection would.
    pub fn control_tile(&self, x: u16, y: u16, w: u16, h: u16, jpeg: &[u8]) {
        let mut frame = vec![0x01u8, 0, 0, 0, 1];
        for value in [x, y, w, h] {
            frame.extend_from_slice(&value.to_be_bytes());
        }
        frame.extend_from_slice(jpeg);
        self.control(ControlPush::Binary(frame));
    }

    pub fn control_text(&self, text: &str) {
        self.control(ControlPush::Text(text.to_owned()));
    }

    pub fn hang_up_control(&self) {
        self.control(ControlPush::Hangup);
    }

    fn control(&self, push: ControlPush) {
        self.control_push
            .lock()
            .unwrap()
            .as_ref()
            .expect("a remote-control connection")
            .send(push)
            .ok();
    }

    /// Serves one remote-control connection: the same protocol the desktop or agent speaks.
    fn serve_control(self: Arc<Self>, transport: MemoryTransport, sealed: bool, mode: AccessMode) {
        let (push, mut pushes) = mpsc::unbounded_channel();
        *self.control_push.lock().unwrap() = Some(push);
        let agent = self.agent.load(Ordering::SeqCst);
        let seed = if agent { AGENT_SEED } else { HOST_SEED };
        let secret = (mode == AccessMode::Password).then(|| {
            let key = base64url(&Identity::from_seed(seed).public_key());
            derive_password_secret(
                self.password
                    .lock()
                    .unwrap()
                    .as_deref()
                    .expect("a password"),
                &key,
            )
            .expect("the password secret")
        });
        tokio::spawn(async move {
            let phone = Identity::from_seed(PHONE_SEED).public_key();
            let host_mode = if secret.is_some() {
                Mode::Password
            } else {
                Mode::Ask
            };
            let Ok(mut link) = SecureLink::as_host(
                Box::new(transport),
                HostConfig {
                    session_id: "s1".into(),
                    mode: host_mode,
                    identity: Identity::from_seed(seed),
                    expected_controller_key: phone,
                    password_secret: secret,
                    local_fingerprint: if sealed {
                        String::new()
                    } else {
                        "sha-256 BB".into()
                    },
                    remote_fingerprint: if sealed {
                        String::new()
                    } else {
                        "sha-256 AA".into()
                    },
                },
                sealed,
                &mut os_random,
            )
            .await
            else {
                return;
            };
            loop {
                tokio::select! {
                    event = link.next() => {
                        let Ok(LinkEvent::Text(text)) = event else { break };
                        let Some(message) = parse_control(&text) else { continue };
                        let said_hello = matches!(message, ControlMessage::Hello { .. });
                        self.control_received.lock().unwrap().push(message);
                        if said_hello {
                            let ok = r#"{"t":"auth-ok","deviceName":"Sam's desk","screen":{"width":1280,"height":720}}"#;
                            let _ = link.send_text(ok).await;
                        }
                    }
                    Some(push) = pushes.recv() => {
                        match push {
                            ControlPush::Binary(frame) => {
                                let _ = link.send_binary(&frame).await;
                            }
                            ControlPush::Text(text) => {
                                let _ = link.send_text(&text).await;
                            }
                            ControlPush::Hangup => {
                                link.close().await;
                                break;
                            }
                        }
                    }
                }
            }
        });
    }

    /// Asks the phone to take `send`, as Sam's desk dialing it through the hub would.
    pub fn ask_phone(&self, session_id: &str, intent: &str, send: Option<ToPhone>) {
        *self.to_phone.lock().unwrap() = send.map(|send| (session_id.to_owned(), send));
        let request = IncomingRequest {
            session_id: session_id.to_owned(),
            intent: intent.to_owned(),
            relation: "own".to_owned(),
            mode: "ask".to_owned(),
            person: "Sam".to_owned(),
            device_name: Some("Sam's desk".to_owned()),
            platform: Some("windows".to_owned()),
            remote_id: Some("111222333".to_owned()),
            identity_key: Some(base64url(&Identity::from_seed(HOST_SEED).public_key())),
        };
        let events = self.hub_events.lock().unwrap().clone().expect("a hub");
        events
            .try_send(HubEvent::Incoming(request))
            .expect("room for the request");
    }

    fn send_to_phone(self: Arc<Self>, transport: MemoryTransport, session: String, send: ToPhone) {
        tokio::spawn(async move {
            let cutting = Cutting {
                inner: Some(transport),
                left: send.cut_after,
            };
            let Ok(mut link) = SecureLink::as_controller(
                Box::new(cutting),
                ControllerConfig {
                    session_id: session,
                    mode: Mode::Ask,
                    identity: Identity::from_seed(HOST_SEED),
                    expected_host_key: Identity::from_seed(PHONE_SEED).public_key(),
                    password_secret: None,
                    local_fingerprint: String::new(),
                    remote_fingerprint: String::new(),
                },
                true,
                &mut os_random,
            )
            .await
            else {
                return;
            };
            let (keep, stop) = watch::channel(false);
            let mut finished = std::collections::HashSet::new();
            let outcome = send_batch(
                &mut link,
                &send.plan,
                &send.sources,
                &mut finished,
                &|_| {},
                stop,
            )
            .await;
            drop(keep);
            link.close().await;
            self.phone_outcomes.lock().unwrap().push(outcome);
        });
    }

    pub fn save_to(&self, folder: &Path) {
        *self.inbox.lock().unwrap() = Some(folder.to_path_buf());
    }

    /// Takes files as the desktop does: the offer, the person's answer, then each file checked.
    fn serve_send(self: Arc<Self>, transport: MemoryTransport, sealed: bool) {
        tokio::spawn(async move {
            let phone = Identity::from_seed(PHONE_SEED).public_key();
            let fingerprint = |value: &str| {
                if sealed {
                    String::new()
                } else {
                    value.to_owned()
                }
            };
            let Ok(mut link) = SecureLink::as_host(
                Box::new(transport),
                HostConfig {
                    session_id: "s1".into(),
                    mode: Mode::Ask,
                    identity: Identity::from_seed(HOST_SEED),
                    expected_controller_key: phone,
                    password_secret: None,
                    local_fingerprint: fingerprint("sha-256 BB"),
                    remote_fingerprint: fingerprint("sha-256 AA"),
                },
                sealed,
                &mut os_random,
            )
            .await
            else {
                return;
            };
            let offer = loop {
                match link.next().await {
                    Ok(LinkEvent::Text(text)) => {
                        if let Some(offer @ SendMessage::SendOffer { .. }) =
                            parse_send_message(&text)
                        {
                            break offer;
                        }
                    }
                    Ok(LinkEvent::Binary(_)) => {}
                    Err(_) => return,
                }
            };
            self.offers.lock().unwrap().push(offer.clone());
            let folder = self
                .inbox
                .lock()
                .unwrap()
                .clone()
                .expect("a folder to save to");
            let mut state = std::mem::take(&mut *self.receive_state.lock().unwrap());
            let cut = self.cut_after_frames.lock().unwrap().take();
            let accept = !self.declines_files.load(Ordering::SeqCst);
            let (keep, stop) = watch::channel(false);
            let mut frames = 0;
            let counted = &self.chunk_frames;
            let outcome = receive_batch_with(
                &mut link,
                &offer,
                &folder,
                accept,
                &mut state,
                stop,
                |frame| {
                    if frame.first() == Some(&BIN_FILE_CHUNK) {
                        frames += 1;
                        counted.fetch_add(1, Ordering::SeqCst);
                    }
                    cut.is_none_or(|cut| frames <= cut)
                },
            )
            .await;
            drop(keep);
            *self.receive_state.lock().unwrap() = state;
            self.send_outcomes.lock().unwrap().push(outcome);
            link.close().await;
        });
    }

    fn serve(self: Arc<Self>, transport: MemoryTransport, sealed: bool) {
        let last = *self.intents.lock().unwrap().last().expect("a request");
        if last.0 == Intent::Control {
            self.serve_control(transport, sealed, last.1);
            return;
        }
        if last.0 == Intent::Send {
            self.serve_send(transport, sealed);
            return;
        }
        let (push, mut pushes) = mpsc::unbounded_channel();
        *self.push.lock().unwrap() = Some(push);
        tokio::spawn(async move {
            let phone = Identity::from_seed(PHONE_SEED).public_key();
            let mut link = SecureLink::as_host(
                Box::new(transport),
                HostConfig {
                    session_id: "s1".into(),
                    mode: Mode::Ask,
                    identity: Identity::from_seed(HOST_SEED),
                    expected_controller_key: phone,
                    password_secret: None,
                    local_fingerprint: "sha-256 BB".into(),
                    remote_fingerprint: "sha-256 AA".into(),
                },
                false,
                &mut os_random,
            )
            .await
            .expect("the handshake");
            let ready = ManageMessage::ManageReady {
                v: 1,
                device_name: "Sam's desk".into(),
                scopes: vec!["core".into(), "terminal".into(), "git".into()],
            };
            link.send_text(&serde_json::to_string(&ready).unwrap())
                .await
                .unwrap();
            loop {
                tokio::select! {
                    event = link.next() => {
                        let Ok(LinkEvent::Text(text)) = event else { break };
                        self.on_message(&mut link, &text).await;
                    }
                    Some(push) = pushes.recv() => {
                        match push {
                            Push::Event(id, v) => {
                                let m = ManageMessage::RpcEvent { id, v };
                                link.send_text(&serde_json::to_string(&m).unwrap()).await.unwrap();
                            }
                            Push::Bytes(id, bytes) => {
                                link.send_binary(&encode_stream(id as u32, &bytes)).await.unwrap();
                            }
                            Push::Late(id, v) => {
                                let m = ManageMessage::RpcResult { id, ok: true, v: Some(v), code: None, message: None };
                                link.send_text(&serde_json::to_string(&m).unwrap()).await.unwrap();
                            }
                            Push::End(id, why) => {
                                let (code, message) = why.unzip();
                                let m = ManageMessage::RpcEnd { id, code, message };
                                link.send_text(&serde_json::to_string(&m).unwrap()).await.unwrap();
                            }
                        }
                    }
                }
            }
        });
    }

    async fn on_message(&self, link: &mut SecureLink, text: &str) {
        match parse_message(text) {
            Some(ManageMessage::RpcCall { id, m, p }) => {
                self.calls.lock().unwrap().push((m.clone(), p));
                if self.silent.lock().unwrap().contains(&m) {
                    self.unanswered.lock().unwrap().push((m, id));
                    return;
                }
                let answer = self
                    .answers
                    .lock()
                    .unwrap()
                    .get(&m)
                    .cloned()
                    .unwrap_or(Ok(json!([])));
                let reply = match answer {
                    Ok(value) => ManageMessage::RpcResult {
                        id,
                        ok: true,
                        v: Some(value),
                        code: None,
                        message: None,
                    },
                    Err((code, message)) => ManageMessage::RpcResult {
                        id,
                        ok: false,
                        v: None,
                        code: Some(code),
                        message: Some(message),
                    },
                };
                let _ = link
                    .send_text(&serde_json::to_string(&reply).unwrap())
                    .await;
            }
            Some(ManageMessage::RpcSub { id, m, p }) => {
                self.calls.lock().unwrap().push((m.clone(), p));
                self.subscriptions.lock().unwrap().insert(m, id);
            }
            Some(ManageMessage::RpcUnsub { id }) => self.unsubscribed.lock().unwrap().push(id),
            _ => {}
        }
    }
}

pub struct World {
    pub store: Arc<MemoryStore>,
    pub views: Arc<Views>,
    pub computer: Arc<Computer>,
    pub backend: Arc<FakeBackend>,
    pub feed: Arc<FakeFeed>,
    pub engine: Engine,
}

impl World {
    pub fn latest(&self) -> Option<AppView> {
        self.views.0.lock().unwrap().last().cloned()
    }

    pub async fn until(&self, check: impl Fn(&AppView) -> bool, label: &str) -> AppView {
        for _ in 0..800 {
            if let Some(view) = self.latest()
                && check(&view)
            {
                return view;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!(
            "timed out waiting for {label}; last view: {:?}",
            self.latest()
        );
    }
}

/// An app signed in and looking at its computers, connected to none of them.
pub async fn signed_in() -> World {
    signed_in_to(false).await
}

/// The same, with a computer that takes its unattended-access password.
pub async fn signed_in_to_unattended() -> World {
    signed_in_to(true).await
}

async fn signed_in_to(unattended: bool) -> World {
    start_signed_in(signed_in_store(), unattended).await
}

/// A store holding a signed-in phone, for tests that add to it before the app starts.
pub fn signed_in_store() -> Arc<MemoryStore> {
    let store = Arc::new(MemoryStore::default());
    store.set(
        "identity-seed".to_owned(),
        URL_SAFE_NO_PAD.encode(PHONE_SEED),
    );
    store.set(
        "tokens".to_owned(),
        json!({
            "access_token": "rd1.a",
            "refresh_token": "rr1.a",
            "expires_at": 4_000_000_000u64,
            "session_id": 4,
        })
        .to_string(),
    );
    store
}

/// Starts the app over `store`, as a cold start would, and waits for the computers.
pub async fn start_signed_in(store: Arc<MemoryStore>, unattended: bool) -> World {
    start_with(store, unattended, None, None).await
}

/// The account all Codes tests are signed in as.
pub const CODES_ACCOUNT: i64 = 11;

/// An app signed in as account 11, whose website has these sync scopes (E183).
pub async fn signed_in_with_codes(server: Arc<sync_server::SyncServer>) -> World {
    start_with_codes(signed_in_store(), server).await
}

/// The same over `store`, as a cold start would.
pub async fn start_with_codes(
    store: Arc<MemoryStore>,
    server: Arc<sync_server::SyncServer>,
) -> World {
    start_with(store, false, None, Some(server)).await
}

/// An app signed in to a website that answers from its OpenAPI snapshot, from the first call on.
pub async fn signed_in_against(website: Arc<website::Website>) -> World {
    start_with(signed_in_store(), false, Some(website), None).await
}

async fn start_with(
    store: Arc<MemoryStore>,
    unattended: bool,
    website: Option<Arc<website::Website>>,
    codes: Option<Arc<sync_server::SyncServer>>,
) -> World {
    let computer = Arc::new(Computer::default());
    let backend = Arc::new(FakeBackend::default());
    *backend.website.lock().unwrap() = website;
    if let Some(codes) = codes {
        backend.answer(
            "/api/v1/accounts/me",
            json!({ "id": CODES_ACCOUNT, "email": "erin@example.com" }),
        );
        *backend.sync.lock().unwrap() = Some(codes);
    }
    backend.unattended.store(unattended, Ordering::SeqCst);
    let world = launch(store, computer, backend);
    world
        .until(
            |v| v.auth == AuthState::SignedIn && !v.systems.is_empty(),
            "the computers",
        )
        .await;
    world
}

/// The app opened again after the phone ended it: the same phone, computer and website, and
/// nothing left of what was in memory.
pub fn opened_again(world: &World) -> World {
    launch(
        world.store.clone(),
        world.computer.clone(),
        world.backend.clone(),
    )
}

fn launch(store: Arc<MemoryStore>, computer: Arc<Computer>, backend: Arc<FakeBackend>) -> World {
    let views = Arc::new(Views::default());
    let feed = Arc::new(FakeFeed::default());
    let tokens = AccountTokens::new(store.clone());
    let session = Arc::new(Session::new(
        "https://runovahq.test",
        Arc::new(OneToken),
        tokens.clone(),
        Box::new(|| 1_000),
    ));
    let kept = store.clone();
    // Every test goes through the demo switch, so a real account is shown to reach the live side.
    let switch = DemoSwitch::new(
        Arc::new(FakeConnector(computer.clone())),
        feed.clone(),
        Arc::new(MemoryTransports(computer.clone())),
        store.clone(),
    );
    let engine = Engine::start(Dependencies {
        site: "https://runovahq.test".into(),
        platform: "android".into(),
        app_version: "1.0.0".into(),
        secure: store,
        listener: views.clone(),
        session,
        tokens,
        backend: switch.backend(backend.clone()),
        feed: switch.clone(),
        hub: switch.clone(),
        transports: switch,
        refresh_every: Duration::from_millis(20),
    });
    World {
        store: kept,
        views,
        computer,
        backend,
        feed,
        engine,
    }
}

/// An app already signed in and connected to the scripted computer.
pub async fn connected() -> World {
    let world = signed_in().await;
    world.engine.connect(5);
    world
        .until(
            |v| {
                v.connection
                    .as_ref()
                    .is_some_and(|c| c.phase == ConnectionPhase::Connected)
            },
            "connected",
        )
        .await;
    world
}

/// The website's token endpoint as the demo sees it: every demo grant gets a demo pair.
#[derive(Default)]
pub struct DemoGrants {
    pub bodies: Mutex<Vec<Value>>,
}

#[async_trait]
impl HttpTransport for DemoGrants {
    async fn post_json(&self, _url: &str, body: Value) -> Result<HttpReply, HttpError> {
        self.bodies.lock().unwrap().push(body);
        Ok(HttpReply {
            status: 200,
            body: json!({
                "accessToken": "rdm1.demo",
                "refreshToken": "rrm1.demo",
                "expiresIn": 900,
                "sessionId": -1,
                "account": {"id": -1, "email": "demo@runovahq.com"},
            })
            .to_string(),
        })
    }
}

pub struct DemoWorld {
    pub world: World,
    pub grants: Arc<DemoGrants>,
}

/// An app signed out, with the live hub, feed and links faked so a test can see they are unused.
pub async fn demo_world() -> DemoWorld {
    let store = Arc::new(MemoryStore::default());
    store.set(
        "identity-seed".to_owned(),
        URL_SAFE_NO_PAD.encode(PHONE_SEED),
    );
    let views = Arc::new(Views::default());
    let computer = Arc::new(Computer::default());
    let backend = Arc::new(FakeBackend::default());
    let feed = Arc::new(FakeFeed::default());
    let grants = Arc::new(DemoGrants::default());
    let tokens = AccountTokens::new(store.clone());
    let session = Arc::new(Session::new(
        "https://runovahq.test",
        grants.clone(),
        tokens.clone(),
        Box::new(|| 1_000),
    ));
    let switch = DemoSwitch::new(
        Arc::new(FakeConnector(computer.clone())),
        feed.clone(),
        Arc::new(MemoryTransports(computer.clone())),
        store.clone(),
    );
    let engine = Engine::start(Dependencies {
        site: "https://runovahq.test".into(),
        platform: "android".into(),
        app_version: "1.0.0".into(),
        secure: store.clone(),
        listener: views.clone(),
        session,
        tokens,
        backend: switch.backend(backend.clone()),
        feed: switch.clone(),
        hub: switch.clone(),
        transports: switch,
        refresh_every: Duration::from_millis(20),
    });
    let world = World {
        store,
        views,
        computer,
        backend,
        feed,
        engine,
    };
    world
        .until(|v| v.auth == AuthState::SignedOut, "signed out")
        .await;
    DemoWorld { world, grants }
}

/// The demo, signed in and looking at its computers.
pub async fn in_demo() -> DemoWorld {
    let demo = demo_world().await;
    demo.world
        .engine
        .scan_sign_in("https://runovahq.test/demo".into());
    demo.world
        .until(
            |v| v.auth == AuthState::SignedIn && v.demo && !v.systems.is_empty(),
            "the demo",
        )
        .await;
    demo
}

/// The demo, connected to its computer.
pub async fn connected_demo() -> DemoWorld {
    let demo = in_demo().await;
    demo.world.engine.connect(5);
    demo.world
        .until(
            |v| {
                v.connection
                    .as_ref()
                    .is_some_and(|c| c.phase == ConnectionPhase::Connected)
            },
            "connected to the demo computer",
        )
        .await;
    demo
}

/// What a computer sends about its teams, which the desktop's own tests write (E170).
pub fn team_example(name: &str) -> Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../../../packages/protocol/test-vectors/teams-v1.json"
    );
    let all: Value = serde_json::from_str(&std::fs::read_to_string(path).expect("teams-v1.json"))
        .expect("the shared examples");
    all[name].clone()
}
