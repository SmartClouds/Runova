//! The app's one state machine. Commands from the screens and finished work arrive in one queue,
//! and after each of them the screens get a new view when anything in it is different.

use crate::CoreError;
use crate::accounts::{Index, Saved, Tokens, initials, load_tokens, remove_tokens, tone};
use crate::find::name_of;
use crate::http::{ApiError, Http, Payload};
use crate::secure::SecureStore;
use crate::session::{Account, Session};
use crate::sign_in::SignIn;
use crate::view::{AccountView, MailListener, MailView};
use reqwest::Method;
use std::collections::HashMap;
use std::future::Future;
use std::sync::Arc;
use std::time::Duration;
use tokio::runtime::Runtime;
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};

/// Two workers: enough for a phone, and small on memory.
const WORKERS: usize = 2;
/// Signing out never waits longer than this for the server.
const GOODBYE: Duration = Duration::from_secs(10);

pub type Reach = Arc<dyn Fn(&str) -> String + Send + Sync>;

pub struct Dependencies {
    /// `android` or `ios`.
    pub platform: String,
    pub app_version: String,
    /// The phone as its person knows it, for the list of sign-ins.
    pub device_name: String,
    pub secure: Arc<dyn SecureStore>,
    pub listener: Arc<dyn MailListener>,
    /// Where to really connect for a server's address. The same address, except in a test.
    pub reach: Reach,
}

pub(crate) type Task = Box<dyn FnOnce(&mut Runner) + Send>;

/// A way into the state machine, for work that finished.
#[derive(Clone)]
pub(crate) struct Door(UnboundedSender<Task>);

impl Door {
    pub fn run(&self, task: impl FnOnce(&mut Runner) + Send + 'static) {
        // Closed only when the app is, and then there is nobody to tell.
        let _ = self.0.send(Box::new(task));
    }
}

pub(crate) struct Runner {
    pub deps: Dependencies,
    pub http: Http,
    pub door: Door,
    pub index: Index,
    pub sign_in: Option<SignIn>,
    sessions: HashMap<String, Arc<Session>>,
    shown: Option<MailView>,
}

impl Runner {
    fn new(deps: Dependencies, http: Http, door: Door) -> Self {
        let index = Index::read(&*deps.secure);
        Self {
            sign_in: index.items.is_empty().then(SignIn::default),
            deps,
            http,
            door,
            index,
            sessions: HashMap::new(),
            shown: None,
        }
    }

    /// Does `work` next to the state machine, and `then` in it.
    pub fn work<T: Send + 'static>(
        &self,
        work: impl Future<Output = T> + Send + 'static,
        then: impl FnOnce(&mut Runner, T) + Send + 'static,
    ) {
        let door = self.door.clone();
        tokio::spawn(async move {
            let done = work.await;
            door.run(move |runner| then(runner, done));
        });
    }

    pub fn session(&mut self, id: &str) -> Option<Arc<Session>> {
        let account = self.index.get(id).filter(|a| !a.is_signed_out)?;
        if let Some(there) = self.sessions.get(id) {
            return Some(there.clone());
        }
        let session = Arc::new(Session::new(
            account.id.clone(),
            (self.deps.reach)(&account.server),
            self.http.clone(),
            self.deps.secure.clone(),
        ));
        self.sessions.insert(id.to_owned(), session.clone());
        Some(session)
    }

    pub fn save_accounts(&self) {
        self.index.write(&*self.deps.secure);
    }

    /// Asks about every account, when the app comes to the screen: whether it is still signed in,
    /// and what its name is now.
    fn resume(&mut self) {
        let accounts: Vec<String> = self.index.items.iter().map(|a| a.id.clone()).collect();
        for id in accounts {
            let Some(session) = self.session(&id) else {
                continue;
            };
            self.work(
                async move { session.get::<Account>("/me").await },
                move |runner, answer| match answer {
                    Ok(now) => runner.update(&id, |account| {
                        account.name = now.display_name;
                        account.email = now.email;
                    }),
                    Err(ApiError::SignedOut) => runner.update(&id, |a| a.is_signed_out = true),
                    // It stays as it is until somebody answers.
                    Err(_) => {}
                },
            );
        }
    }

    fn update(&mut self, id: &str, change: impl FnOnce(&mut Saved)) {
        if let Some(account) = self.index.get_mut(id) {
            let before = account.clone();
            change(account);
            if *account != before {
                self.save_accounts();
            }
        }
    }

    /// Tells the server that a sign-in is over. Best effort: the phone forgets it either way.
    pub fn say_goodbye(&self, server: &str, tokens: Tokens) {
        let url = format!("{}/api/v1/auth/sign-out", (self.deps.reach)(server));
        let http = self.http.clone();
        tokio::spawn(async move {
            let _ = http
                .send(
                    Method::POST,
                    &url,
                    Some(&tokens.access),
                    &Payload::None,
                    GOODBYE,
                )
                .await;
        });
    }

    fn switch_account(&mut self, id: &str) {
        if self.index.get(id).is_some() {
            self.index.active = Some(id.to_owned());
            self.save_accounts();
        }
    }

    fn sign_out(&mut self, id: &str) {
        let Some(server) = self.index.get(id).map(|a| a.server.clone()) else {
            return;
        };
        if let Some(tokens) = load_tokens(&*self.deps.secure, id) {
            self.say_goodbye(&server, tokens);
        }
        remove_tokens(&*self.deps.secure, id);
        self.sessions.remove(id);
        self.index.remove(id);
        self.save_accounts();
        if self.index.items.is_empty() {
            self.sign_in = Some(SignIn::default());
        }
    }

    fn account_view(&self, account: &Saved) -> AccountView {
        AccountView {
            id: account.id.clone(),
            email: account.email.clone(),
            name: account.name.clone(),
            server: name_of(&account.server).to_owned(),
            initials: initials(&account.name, &account.email),
            tone: tone(&account.email),
            is_active: self.index.active.as_ref() == Some(&account.id),
            is_signed_out: account.is_signed_out,
        }
    }

    fn view(&self) -> MailView {
        MailView {
            accounts: self
                .index
                .items
                .iter()
                .map(|a| self.account_view(a))
                .collect(),
            sign_in: self
                .sign_in
                .as_ref()
                .map(|s| s.view(!self.index.items.is_empty())),
        }
    }

    fn show(&mut self) {
        let view = self.view();
        if self.shown.as_ref() != Some(&view) {
            self.deps.listener.on_view(view.clone());
            self.shown = Some(view);
        }
    }
}

/// What native code holds for as long as the app runs.
#[derive(uniffi::Object)]
pub struct MailCore {
    door: Door,
    /// Only empty once it is on its way out.
    runtime: Option<Runtime>,
}

impl Drop for MailCore {
    fn drop(&mut self) {
        // Whoever lets go of it last may be in the middle of something that must not wait.
        if let Some(runtime) = self.runtime.take() {
            runtime.shutdown_background();
        }
    }
}

impl MailCore {
    pub fn start(deps: Dependencies) -> Result<Arc<Self>, CoreError> {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(WORKERS)
            .enable_all()
            .build()
            .map_err(|_| CoreError::StartFailed)?;
        let http = Http::new().ok_or(CoreError::StartFailed)?;
        let (sender, mut queue) = unbounded_channel::<Task>();
        let door = Door(sender);
        let mut runner = Runner::new(deps, http, door.clone());
        runtime.spawn(async move {
            runner.show();
            while let Some(task) = queue.recv().await {
                task(&mut runner);
                // What piled up meanwhile is drawn once.
                while let Ok(task) = queue.try_recv() {
                    task(&mut runner);
                }
                runner.show();
            }
        });
        Ok(Arc::new(Self {
            door,
            runtime: Some(runtime),
        }))
    }

    fn run(&self, task: impl FnOnce(&mut Runner) + Send + 'static) {
        self.door.run(task);
    }
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct MailConfig {
    pub platform: String,
    pub app_version: String,
    pub device_name: String,
}

#[uniffi::export]
impl MailCore {
    #[uniffi::constructor]
    pub fn new(
        config: MailConfig,
        secure: Arc<dyn SecureStore>,
        listener: Arc<dyn MailListener>,
    ) -> Result<Arc<Self>, CoreError> {
        Self::start(Dependencies {
            platform: config.platform,
            app_version: config.app_version,
            device_name: config.device_name,
            secure,
            listener,
            reach: Arc::new(str::to_owned),
        })
    }

    /// Opens the sign-in, to add an account.
    pub fn start_sign_in(&self) {
        self.run(|r| r.sign_in = Some(SignIn::default()));
    }

    /// Opens the sign-in at the password, for an account whose sign-in ended.
    pub fn sign_in_again(&self, account: String) {
        self.run(move |r| r.sign_in_again(&account));
    }

    pub fn cancel_sign_in(&self) {
        self.run(|r| {
            if !r.index.items.is_empty() {
                r.sign_in = None;
            }
        });
    }

    /// One step back in the sign-in.
    pub fn back(&self) {
        self.run(Runner::sign_in_back);
    }

    pub fn submit_email(&self, email: String) {
        self.run(move |r| r.submit_email(&email));
    }

    pub fn submit_server(&self, address: String) {
        self.run(move |r| r.submit_server(&address));
    }

    pub fn submit_password(&self, password: String) {
        self.run(move |r| r.submit_password(password));
    }

    pub fn submit_code(&self, code: String) {
        self.run(move |r| r.submit_code(&code));
    }

    pub fn submit_new_password(&self, password: String) {
        self.run(move |r| r.submit_new_password(&password));
    }

    pub fn switch_account(&self, account: String) {
        self.run(move |r| r.switch_account(&account));
    }

    pub fn sign_out(&self, account: String) {
        self.run(move |r| r.sign_out(&account));
    }

    /// The app came to the screen.
    pub fn resume(&self) {
        self.run(Runner::resume);
    }
}
