//! What is new for a notification, and what its buttons do (E167). A push only says which account to look
//! at. The rest comes from the mail server, so nobody between the two sees a word of it.

use crate::accounts::{Index, Saved, initials, tag_of, tone};
use crate::acts::{Action, folder_of};
use crate::api::{Folder, Message, ThreadPage};
use crate::compose::Fate;
use crate::engine::{MailCore, Reach, Runner};
use crate::http::{ApiError, Http};
use crate::letters::MailError;
use crate::people::name_of;
use crate::secure::SecureStore;
use crate::session::Session;
use crate::sync::act_of;
use crate::{CoreError, db};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::runtime::Runtime;

const MARKS: &str = "news";
/// More than these at once are only counted.
const MOST: usize = 5;
const LOOK_AT: usize = 50;
/// The phone gives a button about this long to do its work.
const PATIENCE: Duration = Duration::from_secs(20);
const LOOK_EVERY: Duration = Duration::from_millis(50);

/// What was told of an account. Both processes of the iOS app write it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Mark {
    /// When the newest letter that somebody was told of, or saw, came in.
    told: i64,
    unread: u32,
}

type Marks = BTreeMap<String, Mark>;

fn read_marks(store: &dyn SecureStore) -> Marks {
    let text = store.get(MARKS.to_owned());
    text.and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn mark(store: &dyn SecureStore, change: impl FnOnce(&mut Marks)) -> Marks {
    let before = read_marks(store);
    let mut marks = before.clone();
    change(&mut marks);
    if marks == before {
        return marks;
    }
    // Once no account is left, nothing of them stays on the phone, not even an empty list.
    if marks.is_empty() {
        store.remove(MARKS.to_owned());
    } else if let Ok(text) = serde_json::to_string(&marks) {
        store.set(MARKS.to_owned(), text);
    }
    marks
}

/// The newest letter of a conversation that has something new.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct NewLetter {
    pub account: String,
    pub thread: String,
    pub message: String,
    /// Their name, or their address when they have none.
    pub sender: String,
    pub address: String,
    pub initials: String,
    pub tone: u32,
    pub subject: String,
    pub preview: String,
    /// When it came, in milliseconds since 1970.
    pub at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct News {
    pub account: String,
    pub email: String,
    /// There is no need to say whose mail it is.
    pub is_only_account: bool,
    /// The server was asked. Without its answer there is mail, and no more to say about it.
    pub has_answer: bool,
    /// The newest first.
    pub letters: Vec<NewLetter>,
    /// So many conversations more.
    pub more: u32,
    /// Unread letters in every inbox.
    pub badge: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ReplyState {
    Sent,
    /// It goes out by itself when there is a connection.
    Waiting,
    /// It is in the drafts, and only goes out when somebody sends it.
    Draft,
}

#[derive(Deserialize)]
struct Counted {
    folders: Vec<Folder>,
}

fn is_news(message: &Message, inbox: &str, told: i64) -> bool {
    !message.is_read
        && message.folder_id == inbox
        && message.send_state.is_none()
        && message.received_at > told
}

/// Asks the server what came since the last time. What was told once is not told again.
async fn look(
    store: &dyn SecureStore,
    session: &Session,
    of: &Saved,
    accounts: &[String],
) -> Result<News, ApiError> {
    let folders = session.get::<Counted>("/mail").await?.folders;
    let inbox = folders
        .iter()
        .find(|folder| folder.kind == "inbox")
        .ok_or(ApiError::NotUnderstood)?;
    let before = read_marks(store).get(&of.id).copied();
    let told = before.map_or(0, |mark| mark.told);
    let path = format!(
        "/mail/threads?folder={}&view=unread&limit={LOOK_AT}",
        inbox.id
    );
    let mut fresh = session.get::<ThreadPage>(&path).await?.items;
    fresh.retain(|thread| thread.received_at > told);
    let newest = fresh.iter().map(|t| t.received_at).fold(told, i64::max);
    if before.is_none() {
        // All of an old mailbox is no news.
        fresh.truncate(1);
    }
    let mut letters = Vec::new();
    let more = fresh.len().saturating_sub(MOST);
    for thread in fresh.iter().take(MOST) {
        let path = format!("/mail/threads/{}", thread.id);
        let messages = session.get::<Vec<Message>>(&path).await?;
        if let Some(one) = messages
            .iter()
            .rfind(|message| is_news(message, &inbox.id, told))
        {
            letters.push(NewLetter {
                account: of.id.clone(),
                thread: one.thread_id.clone(),
                message: one.id.clone(),
                sender: name_of(&one.from).to_owned(),
                address: one.from.address.clone(),
                initials: initials(
                    one.from.name.as_deref().unwrap_or_default(),
                    &one.from.address,
                ),
                tone: tone(&one.from.address),
                subject: one.subject.clone(),
                preview: one.snippet.clone(),
                at: one.received_at,
            });
        }
    }
    letters.sort_by_key(|letter| std::cmp::Reverse(letter.at));
    let marks = mark(store, |marks| {
        marks.insert(
            of.id.clone(),
            Mark {
                told: newest,
                unread: u32::try_from(inbox.unread).unwrap_or(0),
            },
        );
    });
    Ok(News {
        has_answer: true,
        letters,
        more: u32::try_from(more).unwrap_or(0),
        ..nothing(&marks, of, accounts)
    })
}

/// All there is to say without the server.
fn nothing(marks: &Marks, of: &Saved, accounts: &[String]) -> News {
    News {
        account: of.id.clone(),
        email: of.email.clone(),
        is_only_account: accounts.len() < 2,
        has_answer: false,
        letters: Vec::new(),
        more: 0,
        badge: accounts
            .iter()
            .filter_map(|id| marks.get(id))
            .map(|mark| mark.unread)
            .sum(),
    }
}

fn ids(index: &Index) -> Vec<String> {
    index
        .items
        .iter()
        .map(|account| account.id.clone())
        .collect()
}

fn tagged(index: &Index, tag: &str) -> Option<Saved> {
    let mut live = index.items.iter().filter(|a| !a.is_signed_out);
    live.find(|a| tag_of(&a.id) == tag).cloned()
}

impl Runner {
    fn is_looked_at(&self, id: &str) -> bool {
        self.is_awake && self.index.active.as_deref() == Some(id)
    }

    /// Whoever looks at the inbox needs no notification of what is in it. An account that was never
    /// looked at starts here, so its old mail is no news.
    pub fn have_seen(&mut self, id: &str) {
        let is_known = read_marks(&*self.deps.secure).contains_key(id);
        if is_known && !self.is_looked_at(id) {
            return;
        }
        let Some(key) = self.lane(id).map(|lane| lane.key) else {
            return;
        };
        let folders = self.db.folders(key).unwrap_or_default();
        let Some(inbox) = folder_of(&folders, "inbox") else {
            return;
        };
        let filter = db::Filter::Folder(inbox.to_owned());
        let newest = self.db.list(key, &filter, 1).unwrap_or_default();
        let newest = newest.first().map_or(0, |head| head.at);
        mark(&*self.deps.secure, |marks| {
            let mark = marks.entry(id.to_owned()).or_default();
            mark.told = mark.told.max(newest);
        });
    }

    /// What the badge adds up while the app is closed.
    pub fn keep_counts(&mut self) {
        let counts: Vec<(String, u32)> = ids(&self.index)
            .into_iter()
            .map(|id| {
                let unread = self.unread_in_inbox(&id);
                (id, unread)
            })
            .collect();
        mark(&*self.deps.secure, |marks| {
            marks.retain(|id, _| counts.iter().any(|(one, _)| one == id));
            for (id, unread) in counts {
                if let Some(mark) = marks.get_mut(&id) {
                    mark.unread = unread;
                }
            }
        });
    }
}

/// Everything in `messages` the action is about.
fn meant(action: Action, letter: &NewLetter, messages: &[Message]) -> Vec<String> {
    let folder = messages
        .iter()
        .find(|message| message.id == letter.message)
        .map(|message| message.folder_id.as_str());
    messages
        .iter()
        .filter(|message| match action {
            Action::Read => !message.is_read,
            _ => Some(message.folder_id.as_str()) == folder,
        })
        .map(|message| message.id.clone())
        .collect()
}

#[uniffi::export]
impl MailCore {
    /// What is new for the account a push is about, for the phone to show. None when the account is
    /// not on this phone. While somebody has the account open there are
    /// no letters in it, as they are on the screen already.
    pub async fn news(&self, tag: String) -> Option<News> {
        let _turn = self.telling.lock().await;
        let found = self
            .ask(move |runner| {
                let of = tagged(&runner.index, &tag)?;
                let session = runner.session(&of.id)?;
                Some((of, session, ids(&runner.index), runner.deps.secure.clone()))
            })
            .await
            .ok()??;
        let (of, session, accounts, store) = found;
        let id = of.id.clone();
        let (kept, about, others) = (store.clone(), of.clone(), accounts.clone());
        let answer = self
            .work(async move { look(&*store, &session, &of, &accounts).await })
            .await
            .ok()?;
        let mut news = answer.unwrap_or_else(|error| {
            self.refused(&about.id, &error);
            nothing(&read_marks(&*kept), &about, &others)
        });
        // So it is there when the app is opened.
        let is_open = self.ask(move |runner| {
            runner.look(&id);
            runner.is_looked_at(&id)
        });
        if is_open.await.unwrap_or_default() {
            news.letters.clear();
            news.more = 0;
        }
        Some(news)
    }

    /// Does what a button of a notification says, to the whole conversation. Without a connection it
    /// is done later.
    pub async fn act_on_news(&self, letter: NewLetter, action: Action) -> Result<(), MailError> {
        let account = letter.account.clone();
        let session = self
            .ask(move |runner| runner.session(&account))
            .await?
            .ok_or_else(MailError::gone)?;
        let about = letter.clone();
        let answer = self
            .work(async move {
                let path = format!("/mail/threads/{}", about.thread);
                let messages = session.get::<Vec<Message>>(&path).await?;
                let act = act_of(action.name(), &meant(action, &about, &messages), None, None);
                if act.message_ids.is_empty() {
                    return Ok(Value::Null);
                }
                let body = serde_json::to_value(&act).ok();
                session
                    .call::<Value>(Method::POST, "/mail/actions", body)
                    .await
            })
            .await?;
        match answer {
            Ok(_) => {}
            Err(error) if error.is_temporary() => {
                let act = act_of(
                    action.name(),
                    std::slice::from_ref(&letter.message),
                    None,
                    None,
                );
                let account = letter.account.clone();
                self.ask(move |runner| {
                    if let Some(key) = runner.lane(&account).map(|lane| lane.key) {
                        runner.put_act(key, &act);
                        let _ = runner.db.queue(key, &act);
                    }
                })
                .await?;
            }
            Err(error) => return Err(MailError::from(&error)),
        }
        self.run(move |runner| runner.look(&letter.account));
        Ok(())
    }

    /// Sends `text` as an answer to it, with everything an answer has.
    pub async fn reply_to_news(
        &self,
        letter: NewLetter,
        text: String,
    ) -> Result<ReplyState, MailError> {
        let account = letter.account.clone();
        let full = match self.letter_of(&account, &letter.message).await {
            Ok((full, _)) => full,
            Err(MailError::Refused { slug, .. }) if slug.is_empty() || slug == "unavailable" => {
                self.ask(move |runner| runner.draft_reply(&letter, &text))
                    .await?;
                return Ok(ReplyState::Draft);
            }
            Err(error) => return Err(error),
        };
        let of = account.clone();
        let id = self
            .ask(move |runner| runner.send_reply(&of, &full, &text))
            .await?
            .ok_or_else(MailError::gone)?;
        let _ = self.act_on_news(letter, Action::Read).await;
        let began = tokio::time::Instant::now();
        loop {
            let draft = id.clone();
            let is_last = began.elapsed() > PATIENCE;
            let fate = self.ask(move |runner| runner.fate_of(&draft, is_last));
            match fate.await? {
                Fate::Sent => return Ok(ReplyState::Sent),
                Fate::Refused(why) => return Err(MailError::new(&why)),
                Fate::Later => return Ok(ReplyState::Waiting),
                Fate::Going => {}
            }
            // Made in there too: a phone waits on a thread that has no clock of Tokio.
            self.work(async { tokio::time::sleep(LOOK_EVERY).await })
                .await?;
        }
    }
}

/// The same look for the notification extension of iOS. It opens no database: iOS ends an extension that
/// holds one open while it is put to sleep.
#[derive(uniffi::Object)]
pub struct MailNews {
    secure: Arc<dyn SecureStore>,
    http: Http,
    reach: Reach,
    telling: tokio::sync::Mutex<()>,
    runtime: Option<Runtime>,
}

impl Drop for MailNews {
    fn drop(&mut self) {
        if let Some(runtime) = self.runtime.take() {
            runtime.shutdown_background();
        }
    }
}

impl MailNews {
    pub fn start(secure: Arc<dyn SecureStore>, reach: Reach) -> Result<Arc<Self>, CoreError> {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(1)
            .enable_all()
            .build()
            .map_err(|_| CoreError::StartFailed)?;
        Ok(Arc::new(Self {
            secure,
            http: Http::new().ok_or(CoreError::StartFailed)?,
            reach,
            telling: tokio::sync::Mutex::new(()),
            runtime: Some(runtime),
        }))
    }
}

#[uniffi::export]
impl MailNews {
    #[uniffi::constructor]
    pub fn new(secure: Arc<dyn SecureStore>) -> Result<Arc<Self>, CoreError> {
        Self::start(secure, Arc::new(str::to_owned))
    }

    /// What `MailCore.news` says.
    pub async fn look(&self, tag: String) -> Option<News> {
        let _turn = self.telling.lock().await;
        let index = Index::read(&*self.secure);
        let of = tagged(&index, &tag)?;
        let session = Session::new(
            of.id.clone(),
            (self.reach)(&of.server),
            self.http.clone(),
            self.secure.clone(),
        );
        let (store, accounts) = (self.secure.clone(), ids(&index));
        self.runtime
            .as_ref()?
            .spawn(async move {
                let answer = look(&*store, &session, &of, &accounts).await;
                answer.unwrap_or_else(|_| nothing(&read_marks(&*store), &of, &accounts))
            })
            .await
            .ok()
    }
}
