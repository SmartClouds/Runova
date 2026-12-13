//! The object native code holds. It owns the small runtime everything runs on.

use crate::backend::LiveBackend;
use crate::demo::DemoSwitch;
use crate::engine::{AppLifecycle, Dependencies, Engine, HubConnector};
use crate::notifications::{FeedConnector, FeedEvent};
use crate::secure::{AccountTokens, SecureStore};
use crate::view::{Section, ViewListener};
use crate::{CoreError, SignInLink};
use async_trait::async_trait;
use runova_api::auth::Session;
use runova_api::http::ReqwestTransport;
use runova_session::hub::{HubEvent, HubPort, RemoteHub, read_event};
use runova_session::live::LiveTransports;
use runova_signalr::client::{HubClient, HubOptions, hub_url};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::runtime::Runtime;
use tokio::sync::mpsc;

const HUB_EVENTS: usize = 256;
/// Two workers: enough for a phone, and small on memory.
const WORKERS: usize = 2;
const REFRESH_EVERY: Duration = Duration::from_secs(4);

#[derive(Debug, Clone, uniffi::Record)]
pub struct CoreConfig {
    pub site: String,
    pub platform: String,
    pub app_version: String,
}

struct LiveHub {
    site: String,
}

#[async_trait]
impl HubConnector for LiveHub {
    async fn connect(
        &self,
        token: String,
    ) -> Result<(Arc<dyn HubPort>, mpsc::Receiver<HubEvent>), String> {
        let url = hub_url(&self.site, "/hubs/remote");
        let (client, mut raw) = HubClient::connect(&url, &token, HubOptions::default())
            .await
            .map_err(|e| e.to_string())?;
        let (events, queue) = mpsc::channel(HUB_EVENTS);
        tokio::spawn(async move {
            while let Some(event) = raw.recv().await {
                if let Some(event) = read_event(&event)
                    && events.send(event).await.is_err()
                {
                    break;
                }
            }
        });
        Ok((Arc::new(RemoteHub(client)), queue))
    }
}

struct LiveFeed {
    site: String,
}

#[async_trait]
impl FeedConnector for LiveFeed {
    async fn connect(&self, token: String) -> Result<mpsc::Receiver<FeedEvent>, String> {
        let url = hub_url(&self.site, "/hubs/notifications");
        let (client, mut raw) = HubClient::connect(&url, &token, HubOptions::default())
            .await
            .map_err(|e| e.to_string())?;
        let (events, queue) = mpsc::channel(HUB_EVENTS);
        tokio::spawn(async move {
            // Owning the client here keeps the connection up for as long as anyone is listening.
            let _client = client;
            while let Some(event) = raw.recv().await {
                let mapped = match event.target.as_str() {
                    "NotificationCreated" => event
                        .arguments
                        .into_iter()
                        .next()
                        .map(FeedEvent::Notification),
                    "BoardChanged" => event
                        .arguments
                        .into_iter()
                        .next()
                        .map(FeedEvent::BoardChanged),
                    "CloudMonitorUpdated" | "CloudMonitorsChanged" => {
                        Some(FeedEvent::MonitorChanged)
                    }
                    _ => None,
                };
                if let Some(mapped) = mapped
                    && events.send(mapped).await.is_err()
                {
                    break;
                }
            }
        });
        Ok(queue)
    }
}

#[derive(uniffi::Object)]
pub struct RunovaCore {
    runtime: Runtime,
    engine: Engine,
}

#[uniffi::export]
impl RunovaCore {
    #[uniffi::constructor]
    pub fn new(
        config: CoreConfig,
        secure: Arc<dyn SecureStore>,
        listener: Arc<dyn ViewListener>,
    ) -> Result<Arc<Self>, CoreError> {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(WORKERS)
            .enable_all()
            .build()
            .map_err(|_| CoreError::StartFailed)?;
        let http = ReqwestTransport::new().map_err(|_| CoreError::StartFailed)?;
        let tokens = AccountTokens::new(secure.clone());
        let session = Arc::new(Session::new(
            &config.site,
            Arc::new(http),
            tokens.clone(),
            Box::new(|| {
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map_or(0, |d| d.as_secs())
            }),
        ));
        let backend = LiveBackend::new(config.site.clone(), session.clone())
            .map_err(|_| CoreError::StartFailed)?;
        // The demo account gets the computer inside the app instead of the live hub, feed and links.
        let switch = DemoSwitch::new(
            Arc::new(LiveHub {
                site: config.site.clone(),
            }),
            Arc::new(LiveFeed {
                site: config.site.clone(),
            }),
            Arc::new(LiveTransports {
                site: config.site.clone(),
            }),
            secure.clone(),
        );
        let engine = {
            let _inside = runtime.enter();
            Engine::start(Dependencies {
                site: config.site.clone(),
                platform: config.platform,
                app_version: config.app_version,
                tokens,
                secure,
                listener,
                session,
                backend: switch.backend(Arc::new(backend)),
                feed: switch.clone(),
                hub: switch.clone(),
                transports: switch,
                refresh_every: REFRESH_EVERY,
            })
        };
        Ok(Arc::new(Self { runtime, engine }))
    }

    pub fn begin_sign_in(&self, device_name: String) -> SignInLink {
        let _inside = self.runtime.enter();
        let request = self.engine.begin_sign_in(device_name);
        SignInLink {
            url: request.url,
            verifier: request.verifier,
            state: request.state,
        }
    }

    /// The browser sign-in, going straight to `provider` on the website (E117).
    pub fn begin_sign_in_with_provider(&self, device_name: String, provider: String) -> SignInLink {
        let _inside = self.runtime.enter();
        let request = self
            .engine
            .begin_sign_in_with_provider(device_name, provider);
        SignInLink {
            url: request.url,
            verifier: request.verifier,
            state: request.state,
        }
    }

    pub fn finish_sign_in(&self, url: String) {
        self.engine.finish_sign_in(url);
    }

    pub fn refresh(&self) {
        self.engine.refresh();
    }

    pub fn connect(&self, system_id: i64) {
        self.engine.connect(system_id);
    }

    pub fn disconnect(&self) {
        self.engine.disconnect();
    }

    pub fn lifecycle(&self, change: AppLifecycle) {
        self.engine.lifecycle(change);
    }

    pub fn sign_out(&self) {
        self.engine.sign_out();
    }

    /// The rest of what screens can ask for, grouped by feature.
    pub fn engine(&self) -> Arc<Engine> {
        Arc::new(self.engine.clone())
    }

    pub fn open_section(&self, section: Option<Section>) {
        self.engine.open_section(section);
    }

    pub fn select_project(&self, project_id: Option<String>) {
        self.engine.select_project(project_id);
    }

    pub fn load_terminals(&self) {
        self.engine.load_terminals();
    }

    pub fn open_terminal(&self, session_id: String) {
        self.engine.open_terminal(session_id);
    }

    pub fn close_terminal(&self) {
        self.engine.close_terminal();
    }

    pub fn terminal_input(&self, data: String) {
        self.engine.terminal_input(data);
    }

    pub fn terminal_scroll(&self, lines: i32) {
        self.engine.terminal_scroll(lines);
    }

    pub fn load_terminal_processes(&self, session_id: String) {
        self.engine.load_terminal_processes(session_id);
    }
}
