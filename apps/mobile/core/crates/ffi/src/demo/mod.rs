//! The demo (E119). The website hands out demo tokens, and while the account in use has one, this
//! switch puts a hub, a notification feed and links of its own in place of the live ones. They lead
//! to a computer inside the app that answers every screen with made-up data and keeps nothing.

pub(crate) mod answers;
pub mod boards;
mod host;
mod hub;

use crate::backend::{
    Backend, BackendError, FileDownload, FileUpload, PhoneRegistration, RawReply, Refusal,
    SystemEntry,
};
use crate::engine::HubConnector;
use crate::notifications::{FeedConnector, FeedEvent};
use crate::secure::{SecureStore, identity_seed};
use async_trait::async_trait;
use boards::{BoardServer, demo_boards};
use host::DemoHost;
use hub::{DemoHub, Waiting};
use runova_api::auth::is_demo_token;
use runova_crypto::handshake::Identity;
use runova_link::opener::Relay;
use runova_session::connect::{DirectLink, Transports};
use runova_session::hub::{HostKind, HubEvent, HubPort, RelayTicket};
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc;

pub use answers::answered_methods;

/// The demo computer's desktop, shown on the remote screen.
pub const DEMO_SCREEN: &[u8] = include_bytes!("screen.jpg");

/// The live hub, feed and links for real accounts, and the demo's own for the demo account.
pub struct DemoSwitch {
    live_hub: Arc<dyn HubConnector>,
    live_feed: Arc<dyn FeedConnector>,
    live_transports: Arc<dyn Transports>,
    secure: Arc<dyn SecureStore>,
    /// Set by the last hub connection: whether the account in use is the demo.
    active: AtomicBool,
    host: Arc<DemoHost>,
    /// Connections the demo hub has rung, waiting for their link.
    waiting: Arc<Mutex<Vec<Waiting>>>,
    /// Kept so the demo's feed stays open. Only the demo's boards have anything to say.
    feed: Mutex<Option<mpsc::Sender<FeedEvent>>>,
    boards: Mutex<Option<BoardServer>>,
}

impl DemoSwitch {
    pub fn new(
        live_hub: Arc<dyn HubConnector>,
        live_feed: Arc<dyn FeedConnector>,
        live_transports: Arc<dyn Transports>,
        secure: Arc<dyn SecureStore>,
    ) -> Arc<Self> {
        Arc::new(Self {
            live_hub,
            live_feed,
            live_transports,
            secure,
            active: AtomicBool::new(false),
            host: Arc::new(DemoHost::new()),
            waiting: Arc::default(),
            feed: Mutex::new(None),
            boards: Mutex::new(None),
        })
    }

    fn in_demo(&self) -> bool {
        self.active.load(Ordering::SeqCst)
    }

    /// The website for real accounts, with the boards of the demo in front of it for the demo one.
    pub fn backend(self: &Arc<Self>, live: Arc<dyn Backend>) -> Arc<dyn Backend> {
        Arc::new(DemoBackend {
            switch: self.clone(),
            live,
        })
    }

    /// Answers with the demo's boards when the demo is on and they are asked.
    fn on_boards<T>(&self, path: &str, answer: impl FnOnce(&mut BoardServer) -> T) -> Option<T> {
        if !self.in_demo() || !BoardServer::knows(path) {
            return None;
        }
        let mut boards = self.boards.lock().unwrap();
        let server = boards.get_or_insert_with(|| demo_boards(jiff::Timestamp::now()));
        let answer = answer(server);
        if let Some(feed) = self.feed.lock().unwrap().as_ref() {
            for event in server.take_events() {
                // One that does not fit is caught up on by the next.
                let _ = feed.try_send(FeedEvent::BoardChanged(event));
            }
        }
        Some(answer)
    }

    /// The phone's own key, which the demo computer holds the handshake to.
    fn phone_key(&self) -> [u8; 32] {
        Identity::from_seed(identity_seed(self.secure.as_ref())).public_key()
    }
}

#[async_trait]
impl HubConnector for DemoSwitch {
    async fn connect(
        &self,
        token: String,
    ) -> Result<(Arc<dyn HubPort>, mpsc::Receiver<HubEvent>), String> {
        let demo = is_demo_token(&token);
        self.active.store(demo, Ordering::SeqCst);
        // A demo starts over each time it is opened.
        *self.boards.lock().unwrap() = None;
        if !demo {
            self.waiting.lock().unwrap().clear();
            return self.live_hub.connect(token).await;
        }
        let (hub, events) = DemoHub::start(self.waiting.clone());
        Ok((Arc::new(hub), events))
    }
}

#[async_trait]
impl FeedConnector for DemoSwitch {
    async fn connect(&self, token: String) -> Result<mpsc::Receiver<FeedEvent>, String> {
        if !is_demo_token(&token) {
            return self.live_feed.connect(token).await;
        }
        let (sender, queue) = mpsc::channel(64);
        *self.feed.lock().unwrap() = Some(sender);
        Ok(queue)
    }
}

impl Transports for DemoSwitch {
    fn direct(&self, signals: mpsc::Sender<String>) -> Arc<dyn DirectLink> {
        if !self.in_demo() {
            return self.live_transports.direct(signals);
        }
        // A computer only the relay reaches stays waiting for it.
        let waiting = {
            let mut waiting = self.waiting.lock().unwrap();
            match waiting.first() {
                Some(first) if first.kind == HostKind::App => Some(waiting.remove(0)),
                _ => None,
            }
        };
        self.host.direct(waiting, self.phone_key())
    }

    fn relay(&self, ticket: RelayTicket) -> Box<dyn Relay + Send> {
        if !self.in_demo() {
            return self.live_transports.relay(ticket);
        }
        let waiting = {
            let mut waiting = self.waiting.lock().unwrap();
            let at = waiting
                .iter()
                .position(|w| ticket.path.ends_with(&format!("/{}", w.session_id)));
            at.map(|at| waiting.remove(at))
        };
        self.host.relay(waiting, self.phone_key())
    }
}

struct DemoBackend {
    switch: Arc<DemoSwitch>,
    live: Arc<dyn Backend>,
}

#[async_trait]
impl Backend for DemoBackend {
    async fn register_phone(&self, phone: PhoneRegistration) -> Result<i64, BackendError> {
        self.live.register_phone(phone).await
    }

    async fn systems(&self) -> Result<Vec<SystemEntry>, BackendError> {
        self.live.systems().await
    }

    async fn get_json(&self, path: &str) -> Result<Value, BackendError> {
        self.live.get_json(path).await
    }

    async fn send_json(
        &self,
        method: &str,
        path: &str,
        body: Value,
    ) -> Result<Value, BackendError> {
        self.live.send_json(method, path, body).await
    }

    async fn send_json_as(
        &self,
        token: &str,
        method: &str,
        path: &str,
        body: Value,
    ) -> Result<Value, BackendError> {
        self.live.send_json_as(token, method, path, body).await
    }

    async fn ask(
        &self,
        method: &str,
        path: &str,
        body: Option<Value>,
        if_match: Option<&str>,
    ) -> Result<Value, Refusal> {
        let copy = body.clone();
        match self
            .switch
            .on_boards(path, |boards| boards.ask(method, path, copy, if_match))
        {
            Some(answer) => answer,
            None => self.live.ask(method, path, body, if_match).await,
        }
    }

    async fn upload(&self, method: &str, path: &str, file: FileUpload) -> Result<Value, Refusal> {
        if self.switch.in_demo() && BoardServer::knows(path) {
            let answer = self
                .switch
                .on_boards(path, |boards| boards.upload(method, path, file));
            return answer.unwrap_or_else(|| Err(Refusal::offline()));
        }
        self.live.upload(method, path, file).await
    }

    async fn download(&self, path: &str) -> Result<FileDownload, Refusal> {
        match self.switch.on_boards(path, |boards| boards.download(path)) {
            Some(answer) => answer,
            None => self.live.download(path).await,
        }
    }

    async fn exchange(
        &self,
        method: &str,
        path: &str,
        body: Option<String>,
        max_bytes: usize,
    ) -> Result<RawReply, Refusal> {
        // The demo's codes are made up and never synced: nothing of it reaches a real server.
        if self.switch.in_demo() {
            return Err(Refusal::offline());
        }
        self.live.exchange(method, path, body, max_bytes).await
    }
}
