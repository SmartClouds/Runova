//! The app's one state machine. Commands from the screens and finished work arrive in one queue,
//! and after each of them the screens get a new view when anything in it is different.

use crate::CoreError;
use crate::accounts::{Index, Saved, Tokens, initials, load_tokens, remove_tokens, tone};
use crate::acts::Action;
use crate::compose::{Composer, Fate};
use crate::db::Db;
use crate::find::name_of;
use crate::http::{ApiError, Http, Payload};
use crate::letters::MailError;
use crate::mailbox::{Made, Notice, PAGE, Place, Reader, ThreadRef};
use crate::push::Push;
use crate::search::Search;
use crate::secure::SecureStore;
use crate::session::{Account, Session};
use crate::settings::Preferences;
use crate::sign_in::SignIn;
use crate::sync::Lane;
use crate::view::{AccountView, MailListener, MailView, MailboxView, PlaceKind};
use reqwest::Method;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tokio::runtime::Runtime;
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};
use tokio::sync::oneshot;

/// Two workers: enough for a phone, and small on memory.
const WORKERS: usize = 2;
/// Signing out never waits longer than this for the server.
const GOODBYE: Duration = Duration::from_secs(10);
const RUNOVA: &str = "https://runovahq.com";

pub type Reach = Arc<dyn Fn(&str) -> String + Send + Sync>;

pub struct Dependencies {
    /// `android` or `ios`.
    pub platform: String,
    pub app_version: String,
    /// The phone as its person knows it, for the list of sign-ins.
    pub device_name: String,
    /// Where the mail, its files and what is being written are kept.
    pub data: PathBuf,
    /// How long a pause takes, where 1 is as long as it says. A test has no time to wait.
    pub pace: f64,
    /// The website that wakes the phone.
    pub runova: String,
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

    pub db: Db,
    pub lanes: HashMap<String, Lane>,
    /// The app is on the screen.
    pub is_awake: bool,
    /// Goes up when the app comes or goes, so what waited before that does not go on.
    pub round: u64,
    pub preferences: Preferences,

    pub place: Place,
    pub limit: usize,
    pub is_unread_only: bool,
    /// The list as it was drawn last, and what it was drawn from.
    pub drawn: Option<(Made, MailboxView)>,
    pub reader: Option<Reader>,
    pub search: Option<Search>,
    pub searches: u64,
    pub notice: Option<Notice>,
    pub notices: u64,

    pub composer: Option<Composer>,
    /// Drafts the server has something to do for right now.
    pub posting: HashSet<String>,
    /// Drafts that go out as soon as they can.
    pub waiting: HashSet<String>,
    /// Letters that go out as soon as it is too late to take them back.
    pub leaving: HashSet<String>,
    /// Drafts to open again when the server is done with them.
    pub reopen: HashSet<String>,
    pub drafts_tries: usize,
    /// What became of the answers from a notification, which nobody sees a screen for.
    pub fates: HashMap<String, Fate>,

    pub push: Push,
}

impl Runner {
    fn new(deps: Dependencies, http: Http, door: Door, db: Db, push: Push) -> Self {
        let index = Index::read(&*deps.secure);
        Self {
            sign_in: index.items.is_empty().then(SignIn::default),
            deps,
            http,
            door,
            index,
            sessions: HashMap::new(),
            shown: None,
            preferences: Preferences::read(&db),
            db,
            lanes: HashMap::new(),
            is_awake: false,
            round: 0,
            place: Place::of(PlaceKind::Inbox),
            limit: PAGE,
            is_unread_only: false,
            drawn: None,
            reader: None,
            search: None,
            searches: 0,
            notice: None,
            notices: 0,
            composer: None,
            posting: HashSet::new(),
            waiting: HashSet::new(),
            leaving: HashSet::new(),
            reopen: HashSet::new(),
            drafts_tries: 0,
            fates: HashMap::new(),
            push,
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

    /// Does `task` after a while.
    pub fn later(&self, pause: Duration, task: impl FnOnce(&mut Runner) + Send + 'static) {
        self.work(
            tokio::time::sleep(pause.mul_f64(self.deps.pace)),
            move |runner, ()| task(runner),
        );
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

    /// The app came to the screen. Every account is asked whether it is still signed in, what its
    /// name is now, and what changed.
    fn resume(&mut self) {
        self.is_awake = true;
        self.round += 1;
        self.keep_looking();
        let accounts: Vec<String> = self.index.items.iter().map(|a| a.id.clone()).collect();
        for id in accounts {
            self.wake(&id);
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
                    Err(ApiError::SignedOut) => runner.signed_out(&id),
                    // It stays as it is until somebody answers.
                    Err(_) => {}
                },
            );
        }
        self.read_what_is_open();
        self.settle_push();
    }

    /// The app left the screen, and may be stopped at any moment.
    fn pause(&mut self) {
        self.save_open();
        self.keep_counts();
        self.fall_asleep();
    }

    pub fn update(&mut self, id: &str, change: impl FnOnce(&mut Saved)) {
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
            self.open_place("inbox");
            self.have_seen(id);
        }
    }

    fn sign_out(&mut self, id: &str) {
        let Some(server) = self.index.get(id).map(|a| a.server.clone()) else {
            return;
        };
        if let Some(tokens) = load_tokens(&*self.deps.secure, id) {
            self.say_goodbye(&server, tokens);
        }
        self.stop_listening(id);
        remove_tokens(&*self.deps.secure, id);
        self.forget_mail_of(id);
        self.sessions.remove(id);
        self.index.remove(id);
        self.save_accounts();
        self.keep_counts();
        if self.index.items.is_empty() {
            self.stop_push();
            self.sign_in = Some(SignIn::default());
        }
    }

    /// Nothing of an account stays on the phone after it signed out.
    fn forget_mail_of(&mut self, id: &str) {
        if self.composer.as_ref().is_some_and(|c| c.account == id) {
            self.composer = None;
        }
        self.forget_drafts(id);
        if let Some(key) = self.lane(id).map(|lane| lane.key) {
            let _ = self.db.forget(key);
        }
        self.lanes.remove(id);
        if self.index.active.as_deref() == Some(id) {
            self.open_place("inbox");
        }
        self.reader.take_if(|reader| reader.account == id);
        self.notice = None;
        let files = self.files_of(id);
        tokio::task::spawn_blocking(move || {
            let _ = std::fs::remove_dir_all(files);
        });
    }

    fn account_view(&mut self, account: &Saved) -> AccountView {
        AccountView {
            unread: self.unread_in_inbox(&account.id),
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

    fn view(&mut self) -> MailView {
        let accounts = self.index.items.clone();
        MailView {
            accounts: accounts.iter().map(|a| self.account_view(a)).collect(),
            // In this order: the open conversation knows its neighbours from the list.
            mailbox: self.mailbox_view(),
            search: self.search_view(),
            reader: self.reader_view(),
            composer: self.composer_view(),
            notice: self.notice_view(),
            preferences: self.preferences.view(),
            push: self.push_view(),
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
    /// Held while somebody looks for news, so two pushes never tell the same letter.
    pub(crate) telling: tokio::sync::Mutex<()>,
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
        std::fs::create_dir_all(&deps.data).map_err(|_| CoreError::StartFailed)?;
        let db = Db::open(&deps.data.join("mail.db")).map_err(|_| CoreError::StartFailed)?;
        let push = Push::new(&db, http.clone(), &deps.runova, deps.secure.clone())
            .ok_or(CoreError::StartFailed)?;
        let (sender, mut queue) = unbounded_channel::<Task>();
        let door = Door(sender);
        let mut runner = Runner::new(deps, http, door.clone(), db, push);
        runtime.spawn(async move {
            runner.tidy_files();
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
            telling: tokio::sync::Mutex::new(()),
            runtime: Some(runtime),
        }))
    }

    pub(crate) fn run(&self, task: impl FnOnce(&mut Runner) + Send + 'static) {
        self.door.run(task);
    }

    /// Asks the state machine something.
    pub(crate) async fn ask<T: Send + 'static>(
        &self,
        question: impl FnOnce(&mut Runner) -> T + Send + 'static,
    ) -> Result<T, MailError> {
        let (sender, answer) = oneshot::channel();
        self.run(move |runner| {
            // Whoever asked may be gone, as a screen that was closed.
            let _ = sender.send(question(runner));
        });
        answer.await.map_err(|_| MailError::gone())
    }

    /// Does `work` on the core's own threads, whoever waits for it.
    pub(crate) async fn work<T: Send + 'static>(
        &self,
        work: impl Future<Output = T> + Send + 'static,
    ) -> Result<T, MailError> {
        let runtime = self.runtime.as_ref().ok_or_else(MailError::gone)?;
        runtime.spawn(work).await.map_err(|_| MailError::gone())
    }
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct MailConfig {
    pub platform: String,
    pub app_version: String,
    pub device_name: String,
    /// A folder of the app's own, which no backup takes along.
    pub data_dir: String,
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
            data: config.data_dir.into(),
            pace: 1.0,
            runova: RUNOVA.to_owned(),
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

    /// The app left the screen.
    pub fn pause(&self) {
        self.run(Runner::pause);
    }

    // Lists

    /// Opens a place of the account in use, by its id in the view.
    pub fn open_place(&self, place: String) {
        self.run(move |r| r.open_place(&place));
    }

    pub fn show_unread_only(&self, is_on: bool) {
        self.run(move |r| r.show_unread_only(is_on));
    }

    /// The end of the list came into sight.
    pub fn load_more(&self) {
        self.run(Runner::load_more);
    }

    /// Somebody pulled the list down.
    pub fn refresh(&self) {
        self.run(Runner::refresh);
    }

    /// Looks for `text` in all the mail of the account in use. An empty one only opens the search.
    pub fn search(&self, text: String) {
        self.run(move |r| r.search(&text));
    }

    pub fn close_search(&self) {
        self.run(Runner::close_search);
    }

    // Conversations

    pub fn open_thread(&self, at: ThreadRef) {
        self.run(move |r| r.open_thread(&at));
    }

    pub fn close_thread(&self) {
        self.run(|r| r.reader = None);
    }

    /// Shows what of the conversation is in spam or the trash too.
    pub fn show_elsewhere(&self) {
        self.run(Runner::show_elsewhere);
    }

    /// Does something to conversations of the open list. `folder` is where Move goes to, and
    /// `label` what Label and Unlabel are about.
    pub fn act(
        &self,
        action: Action,
        threads: Vec<ThreadRef>,
        folder: Option<String>,
        label: Option<String>,
    ) {
        self.run(move |r| r.act(action, &threads, folder.as_deref(), label.as_deref()));
    }

    /// Does something to one letter of a conversation.
    pub fn act_on_letter(&self, account: String, message: String, action: Action) {
        self.run(move |r| r.act_on_letter(&account, &message, action));
    }

    /// Takes back what the notice is about.
    pub fn undo(&self) {
        self.run(Runner::undo);
    }

    /// The notice was there long enough.
    pub fn dismiss_notice(&self, id: u64) {
        self.run(move |r| r.dismiss_notice(id));
    }
}
