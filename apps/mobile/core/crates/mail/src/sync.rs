//! Talking to the mail servers about mail. For each account one thing is under way at a time: first
//! what the person did, in the order they did it, then what changed on the server. So an answer that
//! was on its way can never undo a tap.

use crate::acts::{Effect, apply};
use crate::api::{Act, Changes, Identity, Letter, Message};
use crate::engine::Runner;
use crate::http::ApiError;
use crate::session::{Session, now_ms};
use reqwest::Method;
use runova_signalr::client::{HubClient, HubOptions};
use serde_json::Value;
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;
use tokio::task::AbortHandle;

/// The first page is small, so there is something to read at once.
const FIRST_PAGE: usize = 100;
const PAGE: usize = 500;

const PAUSES: [u64; 5] = [2, 5, 10, 30, 60];
/// Without the hub the app looks by itself, this often.
const LOOK_EVERY: Duration = Duration::from_secs(60);
/// What a server with a problem of its own could not do this many times is given up.
const MAX_TRIES: u32 = 6;
/// So many of the newest letters of the inbox are fetched before somebody opens them.
const AHEAD: usize = 30;
/// More conversations than this are read again with everything else.
const MAX_AGAIN: usize = 20;

/// What goes on with one account.
pub(crate) struct Lane {
    pub key: i64,
    pub identities: Vec<Identity>,
    /// The person's own addresses, in lower case.
    pub own: HashSet<String>,
    pub is_offline: bool,
    pub is_refreshing: bool,
    /// The server was asked at least once since the app came to the screen.
    pub has_looked: bool,
    busy: bool,
    wants: bool,
    tries: u32,
    /// Goes up with every wait, so only the last one counts.
    wait: u64,
    is_fetching: bool,
    /// Letters that could not be fetched ahead. They are fetched when somebody opens them.
    skipped: HashSet<String>,
    hub: Option<AbortHandle>,
    pub is_live: bool,
}

impl Drop for Lane {
    fn drop(&mut self) {
        self.leave_hub();
    }
}

impl Lane {
    fn leave_hub(&mut self) {
        if let Some(hub) = self.hub.take() {
            hub.abort();
        }
        self.is_live = false;
    }
}

fn own_addresses(email: &str, identities: &[Identity]) -> HashSet<String> {
    identities
        .iter()
        .map(|one| one.address.to_lowercase())
        .chain([email.to_lowercase()])
        .collect()
}

impl Runner {
    /// The lane of an account that is signed in or was.
    pub fn lane(&mut self, id: &str) -> Option<&mut Lane> {
        if !self.lanes.contains_key(id) {
            let email = self.index.get(id)?.email.clone();
            let key = self.db.account(id).ok()?;
            let saved = self.db.identities(key).unwrap_or_default();
            let identities: Vec<Identity> = serde_json::from_str(&saved).unwrap_or_default();
            self.lanes.insert(
                id.to_owned(),
                Lane {
                    key,
                    own: own_addresses(&email, &identities),
                    identities,
                    is_offline: false,
                    is_refreshing: false,
                    has_looked: false,
                    busy: false,
                    wants: false,
                    tries: 0,
                    wait: 0,
                    is_fetching: false,
                    skipped: HashSet::new(),
                    hub: None,
                    is_live: false,
                },
            );
        }
        self.lanes.get_mut(id)
    }

    /// The app is on the screen, or an account came to it: everything is looked at.
    pub fn wake(&mut self, id: &str) {
        let Some(lane) = self.lane(id) else {
            return;
        };
        (lane.tries, lane.wait) = (0, lane.wait + 1);
        lane.skipped.clear();
        self.look(id);
        self.read_identities(id);
        if self.is_awake {
            self.listen(id);
        }
        self.send_drafts(id);
    }

    pub fn fall_asleep(&mut self) {
        self.is_awake = false;
        self.round += 1;
        for lane in self.lanes.values_mut() {
            lane.leave_hub();
        }
    }

    /// Looks by itself while there is no hub to say when.
    pub fn keep_looking(&mut self) {
        let round = self.round;
        self.later(LOOK_EVERY, move |runner| {
            if runner.round != round || !runner.is_awake {
                return;
            }
            let quiet: Vec<String> = runner
                .lanes
                .iter()
                .filter(|(_, lane)| !lane.is_live)
                .map(|(id, _)| id.clone())
                .collect();
            for id in quiet {
                runner.look(&id);
            }
            runner.keep_looking();
        });
    }

    /// Asks the server what changed, after everything that comes first.
    pub fn look(&mut self, id: &str) {
        if let Some(lane) = self.lane(id) {
            lane.wants = true;
            self.pump(id);
        }
    }

    /// Does the next thing, unless one is under way.
    pub fn pump(&mut self, id: &str) {
        let Some(session) = self.session(id) else {
            return;
        };
        let Some(lane) = self.lane(id).filter(|lane| !lane.busy) else {
            return;
        };
        let (key, wants) = (lane.key, lane.wants);
        let next = self.db.queued(key).unwrap_or_default().into_iter().next();
        let account = id.to_owned();
        if let Some((seq, act)) = next {
            self.busy(id);
            let body = serde_json::to_value(&act).ok();
            self.work(
                async move {
                    session
                        .call::<Value>(Method::POST, "/mail/actions", body)
                        .await
                },
                move |runner, answer| runner.acted(&account, seq, &act, answer.map(|_| ())),
            );
        } else if wants {
            self.busy(id);
            if let Some(lane) = self.lane(id) {
                lane.wants = false;
            }
            let since = self
                .db
                .cursor(key)
                .map_or_else(|_| "0".to_owned(), |c| c.next);
            let limit = if since == "0" { FIRST_PAGE } else { PAGE };
            let from = since.clone();
            self.work(
                async move {
                    session
                        .get::<Changes>(&format!("/mail/changes?since={since}&limit={limit}"))
                        .await
                },
                move |runner, answer| runner.changed(&account, &from, answer),
            );
        } else {
            if let Some(lane) = self.lane(id) {
                lane.is_refreshing = false;
            }
            self.fetch_ahead(id);
        }
    }

    fn busy(&mut self, id: &str) {
        if let Some(lane) = self.lane(id) {
            lane.busy = true;
        }
    }

    /// The server answered, so whatever was wrong is over.
    fn went_well(&mut self, id: &str) {
        let Some(lane) = self.lane(id) else {
            return;
        };
        let was_offline = lane.is_offline;
        (lane.busy, lane.is_offline, lane.tries) = (false, false, 0);
        if was_offline {
            self.send_drafts(id);
        }
    }

    fn acted(&mut self, id: &str, seq: i64, act: &Act, answer: Result<(), ApiError>) {
        let tries = self.lane(id).map_or(0, |lane| lane.tries);
        let refusal = match answer {
            Ok(()) => None,
            Err(ApiError::Refused(problem)) if problem.status < 500 && problem.status != 429 => {
                Some(ApiError::Refused(problem))
            }
            Err(error @ ApiError::Refused(_)) if tries >= MAX_TRIES => Some(error),
            Err(error) => return self.stumble(id, &error),
        };
        let _ = self.db.unqueue(seq);
        self.went_well(id);
        if let Some(refusal) = refusal {
            self.complain(refusal.text());
            self.read_again(id, act);
        }
        if let Some(lane) = self.lane(id) {
            lane.wants = true;
        }
        self.pump(id);
    }

    /// Takes back what the phone showed and the server refused, by asking how it really is.
    fn read_again(&mut self, id: &str, act: &Act) {
        let Some(key) = self.lane(id).map(|lane| lane.key) else {
            return;
        };
        let threads: HashSet<String> = act
            .message_ids
            .iter()
            .filter_map(|one| self.db.message(key, one).ok().flatten())
            .map(|message| message.thread_id)
            .collect();
        if threads.is_empty() || threads.len() > MAX_AGAIN {
            let _ = self.db.start_over(key);
            return;
        }
        for thread in threads {
            self.read_thread(id, thread);
        }
    }

    /// Reads one conversation from the server, apart from everything else.
    pub fn read_thread(&mut self, id: &str, thread: String) {
        let Some(session) = self.session(id) else {
            return;
        };
        let account = id.to_owned();
        let path = format!("/mail/threads/{thread}");
        self.work(
            async move { session.get::<Vec<Message>>(&path).await },
            move |runner, answer| {
                let Some(key) = runner.lane(&account).map(|lane| lane.key) else {
                    return;
                };
                let problem = match answer {
                    Ok(messages) => {
                        let there: HashSet<&str> = messages.iter().map(|m| m.id.as_str()).collect();
                        let gone: Vec<String> = runner
                            .db
                            .thread(key, &thread)
                            .unwrap_or_default()
                            .into_iter()
                            .map(|m| m.id)
                            .filter(|one| !there.contains(one.as_str()))
                            .collect();
                        let _ = runner.db.delete(key, &gone);
                        let _ = runner.db.put_seen(key, &messages);
                        runner.over_it(&account);
                        None
                    }
                    Err(error) => Some(error.text()),
                };
                runner.thread_was_read(&account, &thread, problem);
            },
        );
    }

    fn changed(&mut self, id: &str, since: &str, answer: Result<Changes, ApiError>) {
        let Some(key) = self.lane(id).map(|lane| lane.key) else {
            return;
        };
        // Somebody signed out and in again meanwhile, and this is for what is no longer there.
        if self.db.cursor(key).is_ok_and(|now| now.next != since) {
            self.went_well(id);
            return self.look(id);
        }
        match answer {
            Ok(changes) => {
                if self.db.store(key, &changes).is_err() {
                    return self.stumble(id, &ApiError::NotUnderstood);
                }
                self.went_well(id);
                if let Some(lane) = self.lane(id) {
                    lane.has_looked = true;
                    lane.wants |= changes.more;
                }
                self.over_it(id);
                self.have_seen(id);
                self.mail_came(id);
            }
            Err(error) if error.is("resync-required") => {
                let _ = self.db.start_over(key);
                self.went_well(id);
                if let Some(lane) = self.lane(id) {
                    lane.wants = true;
                }
            }
            Err(error) => {
                if let Some(lane) = self.lane(id) {
                    lane.wants = true;
                }
                return self.stumble(id, &error);
            }
        }
        self.pump(id);
    }

    /// Mail came in, perhaps into the conversation somebody looks at.
    fn mail_came(&mut self, id: &str) {
        let Some(reader) = self.reader.as_ref().filter(|r| r.account == id) else {
            return;
        };
        let thread = reader.thread.clone();
        // One that could not be fetched was never here, and stays open to say why.
        let is_gone = self.reader_view().is_some_and(|view| {
            view.letters.is_empty() && !view.is_loading && view.problem.is_none()
        });
        if is_gone && self.reader.as_ref().is_some_and(|r| r.thread == thread) {
            self.reader = None;
        } else {
            self.read_what_is_open();
        }
    }

    /// Puts what the server does not have yet over what it said.
    fn over_it(&mut self, id: &str) {
        let Some(key) = self.lane(id).map(|lane| lane.key) else {
            return;
        };
        for (_, act) in self.db.queued(key).unwrap_or_default() {
            self.put_act(key, &act);
        }
        self.put_drafts(id);
    }

    /// Does something to the rows on the phone, and says which messages were in which folder before.
    pub fn put_act(&mut self, key: i64, act: &Act) -> Vec<(String, String)> {
        let folders = self.db.folders(key).unwrap_or_default();
        let (mut changed, mut gone, mut before) = (Vec::new(), Vec::new(), Vec::new());
        let mut places = Vec::new();
        for id in &act.message_ids {
            let Ok(Some(mut message)) = self.db.message(key, id) else {
                continue;
            };
            let mut previous = self.db.previous(key, id).unwrap_or_default();
            let was = (id.clone(), message.folder_id.clone());
            match apply(act, &mut message, &mut previous, &folders) {
                Effect::Same => continue,
                Effect::Gone => gone.push(id.clone()),
                Effect::Changed => {
                    places.push((id.clone(), previous));
                    changed.push(message);
                }
            }
            before.push(was);
        }
        let _ = self.db.put(key, &changed);
        let _ = self.db.delete(key, &gone);
        for (id, previous) in places {
            let _ = self.db.set_previous(key, &id, previous.as_deref());
        }
        before
    }

    /// Something went wrong that has nothing to do with what was asked. It is tried again later.
    fn stumble(&mut self, id: &str, error: &ApiError) {
        if *error == ApiError::SignedOut {
            return self.signed_out(id);
        }
        let Some(lane) = self.lane(id) else {
            return;
        };
        lane.busy = false;
        lane.is_refreshing = false;
        lane.is_offline = true;
        lane.wait += 1;
        let wait = lane.wait;
        let last = PAUSES.len() - 1;
        let pause = PAUSES[(lane.tries as usize).min(last)];
        lane.tries += 1;
        let account = id.to_owned();
        self.later(Duration::from_secs(pause), move |runner| {
            if runner.lane(&account).is_some_and(|lane| lane.wait == wait) {
                runner.pump(&account);
            }
        });
    }

    /// The server ended the sign-in. What is on the phone stays until somebody signs in or out.
    pub fn signed_out(&mut self, id: &str) {
        self.lanes.remove(id);
        self.update(id, |account| account.is_signed_out = true);
    }

    fn read_identities(&mut self, id: &str) {
        let Some(session) = self.session(id) else {
            return;
        };
        let account = id.to_owned();
        self.work(
            async move { session.get::<Vec<Identity>>("/mail/identities").await },
            move |runner, answer| {
                if let Ok(identities) = answer {
                    runner.have_identities(&account, identities);
                }
            },
        );
    }

    pub fn have_identities(&mut self, id: &str, identities: Vec<Identity>) {
        let Some(email) = self.index.get(id).map(|a| a.email.clone()) else {
            return;
        };
        let Some(lane) = self.lane(id) else {
            return;
        };
        lane.own = own_addresses(&email, &identities);
        lane.identities = identities;
        let (key, json) = (lane.key, serde_json::to_string(&lane.identities));
        if let Ok(json) = json {
            let _ = self.db.set_identities(key, &json);
        }
    }

    /// Fetches the newest letters before somebody asks, one after the other.
    fn fetch_ahead(&mut self, id: &str) {
        if !self.is_awake {
            return;
        }
        let Some(session) = self.session(id) else {
            return;
        };
        let Some(lane) = self
            .lane(id)
            .filter(|lane| !lane.is_fetching && !lane.is_offline)
        else {
            return;
        };
        let (key, skipped) = (lane.key, lane.skipped.clone());
        let folders = self.db.folders(key).unwrap_or_default();
        let missing = folders
            .iter()
            .find(|f| f.kind == "inbox")
            .and_then(|inbox| self.db.missing_letters(key, &inbox.id, AHEAD).ok())
            .unwrap_or_default();
        let Some(message) = missing.into_iter().find(|one| !skipped.contains(one)) else {
            return;
        };
        if let Some(lane) = self.lane(id) {
            lane.is_fetching = true;
        }
        let account = id.to_owned();
        let name = message.clone();
        self.work(
            async move { fetch_letter(&session, &name).await },
            move |runner, answer| {
                let Some(lane) = runner.lane(&account) else {
                    return;
                };
                lane.is_fetching = false;
                match answer {
                    Ok(letter) => {
                        let _ = runner.db.keep_letter(key, &letter, now_ms());
                    }
                    Err(ApiError::Refused(_) | ApiError::NotUnderstood) => {
                        lane.skipped.insert(message);
                    }
                    Err(_) => return,
                }
                runner.fetch_ahead(&account);
            },
        );
    }

    /// Hears from the server when something changes, for as long as the app is on the screen.
    fn listen(&mut self, id: &str) {
        let Some(session) = self.session(id) else {
            return;
        };
        let door = self.door.clone();
        let account = id.to_owned();
        let pace = self.deps.pace;
        let Some(lane) = self.lane(id).filter(|lane| lane.hub.is_none()) else {
            return;
        };
        let hub = tokio::spawn(async move {
            let mut tries = 0;
            loop {
                let is_live = |is_live: bool| {
                    let account = account.clone();
                    move |runner: &mut Runner| {
                        if let Some(lane) = runner.lanes.get_mut(&account) {
                            lane.is_live = is_live;
                            if is_live {
                                // Whatever happened before it was there.
                                runner.look(&account);
                            }
                        }
                    }
                };
                if let Ok(token) = session.token(None).await
                    && let Ok((_client, mut events)) =
                        HubClient::connect(&session.hub_url(), &token, HubOptions::default()).await
                {
                    tries = 0;
                    door.run(is_live(true));
                    while let Some(event) = events.recv().await {
                        if event.target == "MailChanged" {
                            let account = account.clone();
                            door.run(move |runner| runner.look(&account));
                        }
                    }
                    door.run(is_live(false));
                }
                let pause = Duration::from_secs(PAUSES[tries.min(PAUSES.len() - 1)]);
                tokio::time::sleep(pause.mul_f64(pace)).await;
                tries += 1;
            }
        });
        lane.hub = Some(hub.abort_handle());
    }
}

/// With its pictures from the internet in it. The phone leaves them out when it draws the letter, so
/// one copy does for both.
pub(crate) async fn fetch_letter(session: &Arc<Session>, id: &str) -> Result<Letter, ApiError> {
    session
        .get(&format!("/mail/messages/{id}?images=true"))
        .await
}

pub(crate) fn act_of(
    action: &str,
    ids: &[String],
    folder: Option<String>,
    label: Option<String>,
) -> Act {
    Act {
        action: action.to_owned(),
        message_ids: ids.to_vec(),
        folder_id: folder,
        label_id: label,
    }
}
