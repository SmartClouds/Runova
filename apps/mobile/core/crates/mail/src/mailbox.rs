//! The places, the list that is open, and the conversation that is open.

use crate::accounts::{initials, tone};
use crate::acts::{Action, MAX_IDS, can_in, folder_of, is_away, kind_of};
use crate::api::{Act, Folder, Label, Message, Person, send_state};
use crate::compose::LocalDraft;
use crate::db::{Filter, Head};
use crate::engine::Runner;
use crate::people::{name_of, short_name, view_of, who_is_in};
use crate::sync::act_of;
use crate::view::{
    Can, CardView, Going, LabelView, MailboxView, NoticeView, PlaceKind, PlaceView, ReaderView,
    RowView,
};
use std::collections::{HashMap, HashSet};

/// Rows of a list that are read at a time.
pub const PAGE: usize = 50;
pub const NOTICE_SECONDS: u32 = 7;

const BUILT_IN: [(PlaceKind, &str, &str); 6] = [
    (PlaceKind::Inbox, "inbox", "Inbox"),
    (PlaceKind::Drafts, "drafts", "Drafts"),
    (PlaceKind::Sent, "sent", "Sent"),
    (PlaceKind::Archive, "archive", "Archive"),
    (PlaceKind::Spam, "spam", "Spam"),
    (PlaceKind::Trash, "trash", "Trash"),
];

/// What a list shows. A folder or a label has an id, the others are there once.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Place {
    pub kind: PlaceKind,
    pub id: String,
}

impl Place {
    pub fn of(kind: PlaceKind) -> Self {
        Self {
            kind,
            id: String::new(),
        }
    }

    fn slug(&self) -> String {
        match self.kind {
            PlaceKind::Inboxes => "inboxes".to_owned(),
            PlaceKind::Starred => "starred".to_owned(),
            PlaceKind::All => "all".to_owned(),
            PlaceKind::Folder => format!("f-{}", self.id),
            PlaceKind::Label => format!("l-{}", self.id),
            kind => built_in(kind).unwrap_or_default().to_owned(),
        }
    }

    fn parse(slug: &str) -> Option<Self> {
        let with = |kind, id: &str| Self {
            kind,
            id: id.to_owned(),
        };
        if let Some((kind, _, _)) = BUILT_IN.iter().find(|(_, name, _)| *name == slug) {
            return Some(Self::of(*kind));
        }
        match slug {
            "inboxes" => Some(Self::of(PlaceKind::Inboxes)),
            "starred" => Some(Self::of(PlaceKind::Starred)),
            "all" => Some(Self::of(PlaceKind::All)),
            _ => match slug.split_at_checked(2) {
                Some(("f-", id)) => Some(with(PlaceKind::Folder, id)),
                Some(("l-", id)) => Some(with(PlaceKind::Label, id)),
                _ => None,
            },
        }
    }

    /// The folder it is, where it is one.
    fn folder(&self, folders: &[Folder]) -> Option<String> {
        match self.kind {
            PlaceKind::Folder => Some(self.id.clone()),
            PlaceKind::Inboxes => folder_of(folders, "inbox").map(str::to_owned),
            kind => folder_of(folders, built_in(kind)?).map(str::to_owned),
        }
    }

    fn filter(&self, folders: &[Folder], is_unread_only: bool) -> Option<Filter> {
        match self.kind {
            PlaceKind::Starred => Some(Filter::Starred),
            PlaceKind::All => Some(Filter::All),
            PlaceKind::Label => Some(Filter::Label(self.id.clone())),
            _ => self.folder(folders).map(|id| {
                if is_unread_only {
                    Filter::Unread(id)
                } else {
                    Filter::Folder(id)
                }
            }),
        }
    }
}

fn built_in(kind: PlaceKind) -> Option<&'static str> {
    BUILT_IN
        .iter()
        .find(|(one, _, _)| *one == kind)
        .map(|(_, name, _)| *name)
}

/// The conversation that is open.
#[derive(Debug, Clone)]
pub(crate) struct Reader {
    pub account: String,
    pub thread: String,
    /// The folder it is looked at in, when that is spam or the trash.
    away: Option<String>,
    can: Can,
    /// What is open from the start.
    opens: HashSet<String>,
    shows_elsewhere: bool,
    is_loading: bool,
    problem: Option<String>,
}

impl Reader {
    /// What of a conversation is shown. Looking into the trash is about what is in there, and
    /// everywhere else that is left out.
    fn shown<'a>(&self, all: &'a [Message], folders: &[Folder]) -> Vec<&'a Message> {
        let is_here = |message: &Message| match &self.away {
            Some(folder) => message.folder_id == *folder,
            None => !is_away(kind_of(folders, &message.folder_id)),
        };
        let shows_all = self.shows_elsewhere || !all.iter().any(is_here);
        all.iter()
            .filter(|message| shows_all || is_here(message))
            .collect()
    }

    /// Opens the newest one that is not a draft.
    fn look_at(&mut self, messages: &[Message], folders: &[Folder]) {
        let newest = self
            .shown(messages, folders)
            .into_iter()
            .rfind(|m| !m.is_open_draft())
            .map(|m| m.id.clone());
        self.opens.extend(newest);
    }
}

pub(crate) struct Notice {
    pub id: u64,
    pub text: String,
    pub is_problem: bool,
    pub undo: Option<Undo>,
    pub seconds: u32,
}

pub(crate) enum Undo {
    /// Puts exactly the messages back that were moved, to where each of them was.
    Acts(Vec<(String, Act)>),
    /// Takes a letter back that was sent.
    Send { account: String, draft: String },
    /// Puts a draft back that only the phone had.
    Draft {
        account: String,
        id: String,
        draft: Box<LocalDraft>,
    },
}

/// A conversation somebody chose in a list.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ThreadRef {
    pub account: String,
    pub thread: String,
}

/// What a view was made of. The same again makes the same view.
#[derive(PartialEq, Eq, Clone)]
pub(crate) struct Made {
    changes: u64,
    account: String,
    place: Place,
    limit: usize,
    is_unread_only: bool,
    several: bool,
    offline: usize,
}

/// What every row of one account is drawn with.
pub(crate) struct Frame {
    pub account: String,
    pub key: i64,
    pub folders: Vec<Folder>,
    pub labels: Vec<Label>,
    pub own: HashSet<String>,
    /// Whose mail it is, where several accounts are in one list.
    pub of: Option<String>,
}

// What somebody does.
impl Runner {
    pub fn open_place(&mut self, slug: &str) {
        let Some(place) = Place::parse(slug) else {
            return;
        };
        self.place = place;
        self.limit = PAGE;
        self.is_unread_only = false;
        self.reader = None;
        self.search = None;
    }

    pub fn show_unread_only(&mut self, is_on: bool) {
        self.is_unread_only = is_on;
        self.limit = PAGE;
    }

    pub fn load_more(&mut self) {
        match &mut self.search {
            Some(search) => search.limit += PAGE,
            None => self.limit += PAGE,
        }
    }

    pub fn refresh(&mut self) {
        for id in self.shown_accounts() {
            if self.session(&id).is_none() {
                continue;
            }
            if let Some(lane) = self.lane(&id) {
                lane.is_refreshing = true;
            }
            self.look(&id);
        }
    }

    /// The accounts the open list is made of.
    fn shown_accounts(&self) -> Vec<String> {
        if self.place.kind == PlaceKind::Inboxes {
            return self.index.items.iter().map(|a| a.id.clone()).collect();
        }
        self.index.active.iter().cloned().collect()
    }

    pub fn open_thread(&mut self, at: &ThreadRef) {
        let Some(frame) = self.frame(&at.account) else {
            return;
        };
        let (here, can) = match self.search {
            Some(_) => (None, can_in(PlaceKind::All)),
            None => (self.place.folder(&frame.folders), can_in(self.place.kind)),
        };
        let messages = self.db.thread(frame.key, &at.thread).unwrap_or_default();
        let is_loading = messages.is_empty();
        let mut reader = Reader {
            account: at.account.clone(),
            thread: at.thread.clone(),
            can,
            away: here.filter(|id| is_away(kind_of(&frame.folders, id))),
            opens: HashSet::new(),
            shows_elsewhere: false,
            is_loading,
            problem: None,
        };
        reader.look_at(&messages, &frame.folders);
        self.reader = Some(reader);
        if is_loading {
            self.read_thread(&at.account, at.thread.clone());
        }
        self.read_what_is_open();
    }

    /// The server answered about a conversation.
    pub fn thread_was_read(&mut self, account: &str, thread: &str, problem: Option<String>) {
        let Some(frame) = self.frame(account) else {
            return;
        };
        let messages = self.db.thread(frame.key, thread).unwrap_or_default();
        let open = self
            .reader
            .as_mut()
            .filter(|r| r.account == account && r.thread == thread && r.is_loading);
        if let Some(reader) = open {
            reader.is_loading = false;
            reader.problem = problem;
            reader.look_at(&messages, &frame.folders);
            self.read_what_is_open();
        }
    }

    pub fn show_elsewhere(&mut self) {
        if let Some(reader) = &mut self.reader {
            reader.shows_elsewhere = true;
        }
    }

    /// Opening a conversation is reading it, and so is looking at it while more comes in.
    pub fn read_what_is_open(&mut self) {
        if !self.is_awake {
            return;
        }
        let Some((account, thread)) = self
            .reader
            .as_ref()
            .map(|r| (r.account.clone(), r.thread.clone()))
        else {
            return;
        };
        let Some(frame) = self.frame(&account) else {
            return;
        };
        let messages = self.db.thread(frame.key, &thread).unwrap_or_default();
        let Some(reader) = &mut self.reader else {
            return;
        };
        let unread: Vec<String> = reader
            .shown(&messages, &frame.folders)
            .into_iter()
            .filter(|m| !m.is_read)
            .map(|m| m.id.clone())
            .collect();
        reader.opens.extend(unread.iter().cloned());
        self.act_on(&account, Action::Read, &unread, None, None);
    }

    /// Does something to whole conversations, as far as it makes sense where they are looked at.
    pub fn act(
        &mut self,
        action: Action,
        threads: &[ThreadRef],
        folder: Option<&str>,
        label: Option<&str>,
    ) {
        let mut by_account: Vec<(String, Vec<String>)> = Vec::new();
        for one in threads {
            match by_account.iter_mut().find(|(id, _)| *id == one.account) {
                Some((_, all)) => all.push(one.thread.clone()),
                None => by_account.push((one.account.clone(), vec![one.thread.clone()])),
            }
        }
        let mut undo = Vec::new();
        let mut is_done = false;
        for (account, chosen) in by_account {
            let Some(frame) = self.frame(&account) else {
                continue;
            };
            let ids = self.ids_of(&frame, action, &chosen);
            let (changed, back) = self.act_on(&account, action, &ids, folder, label);
            is_done |= changed;
            undo.extend(back.into_iter().map(|act| (account.clone(), act)));
        }
        let is_open = self.reader.as_ref().is_some_and(|reader| {
            threads
                .iter()
                .any(|t| t.thread == reader.thread && t.account == reader.account)
        });
        if is_open && action.closes() {
            self.reader = None;
        }
        if is_done {
            self.say_done(action, threads.len(), "conversation", undo);
        }
    }

    /// The messages of conversations that an action means in the open place.
    fn ids_of(&self, frame: &Frame, action: Action, threads: &[String]) -> Vec<String> {
        let place = match self.search {
            Some(_) => None,
            None => self.place.folder(&frame.folders),
        };
        let kind = place
            .as_deref()
            .and_then(|id| kind_of(&frame.folders, id))
            .map(str::to_owned);
        let kind = kind.as_deref();
        let only = place.filter(|_| {
            action.is_for_folder()
                || is_away(kind)
                // A draft is thrown away alone, and not with the conversation it answers.
                || (action == Action::Trash && kind == Some("drafts"))
        });
        let sent = folder_of(&frame.folders, "sent");
        let is_meant = |message: &Message| match &only {
            Some(folder) => message.folder_id == *folder,
            None => {
                let here = message.folder_id.as_str();
                is_away(kind_of(&frame.folders, here)) == action.is_for_away()
                    && !(action.spares_sent() && Some(here) == sent)
            }
        };
        threads
            .iter()
            .flat_map(|thread| self.db.thread(frame.key, thread).unwrap_or_default())
            .filter(is_meant)
            .map(|message| message.id)
            .collect()
    }

    pub fn act_on_letter(&mut self, account: &str, id: &str, action: Action) {
        let ids = [id.to_owned()];
        let (is_done, undo) = self.act_on(account, action, &ids, None, None);
        if !is_done {
            return;
        }
        let undo = undo.into_iter().map(|a| (account.to_owned(), a)).collect();
        self.say_done(action, 1, "message", undo);
        // The last one of a conversation takes the conversation with it.
        let is_over = self.reader_view().is_some_and(|reader| {
            reader.letters.is_empty()
                || (action.closes() && reader.letters.iter().any(|l| l.id == id))
        });
        if is_over || action == Action::Unread {
            self.reader = None;
        }
    }

    /// Does something to messages: on the phone now, and on the server when it can. Says whether
    /// anything is different, and what would take it back.
    fn act_on(
        &mut self,
        account: &str,
        action: Action,
        ids: &[String],
        folder: Option<&str>,
        label: Option<&str>,
    ) -> (bool, Vec<Act>) {
        let Some(key) = self.lane(account).map(|lane| lane.key) else {
            return (false, Vec::new());
        };
        let folders = self.db.folders(key).unwrap_or_default();
        let folder = folder.filter(|_| action == Action::Move);
        let label = label.filter(|_| matches!(action, Action::Label | Action::Unlabel));
        let mut before = Vec::new();
        for part in ids.chunks(MAX_IDS) {
            let act = act_of(
                action.name(),
                part,
                folder.map(str::to_owned),
                label.map(str::to_owned),
            );
            let changed = self.put_act(key, &act);
            let moved: Vec<String> = changed.iter().map(|(id, _)| id.clone()).collect();
            let message_ids = self.known_to_server(account, action, moved);
            if !message_ids.is_empty() {
                let _ = self.db.queue(key, &Act { message_ids, ..act });
            }
            before.extend(changed);
        }
        if before.is_empty() {
            return (false, Vec::new());
        }
        self.pump(account);
        (true, undo_of(action, &before, &folders))
    }

    fn say_done(&mut self, action: Action, many: usize, what: &str, undo: Vec<(String, Act)>) {
        let Some(done) = action.done() else {
            return;
        };
        let text = match (many, what) {
            (1, "conversation") => format!("Conversation {done}."),
            (1, _) => format!("Message {done}."),
            _ => format!("{many} {what}s {done}."),
        };
        let undo = (!undo.is_empty()).then_some(Undo::Acts(undo));
        self.say(text, undo, NOTICE_SECONDS);
    }

    pub fn say(&mut self, text: String, undo: Option<Undo>, seconds: u32) {
        self.notices += 1;
        self.notice = Some(Notice {
            id: self.notices,
            text,
            is_problem: false,
            undo,
            seconds,
        });
    }

    pub fn complain(&mut self, text: String) {
        self.say(text, None, NOTICE_SECONDS);
        if let Some(notice) = &mut self.notice {
            notice.is_problem = true;
        }
    }

    pub fn undo(&mut self) {
        match self.notice.take().and_then(|notice| notice.undo) {
            Some(Undo::Acts(acts)) => {
                for (account, act) in acts {
                    if let Some(key) = self.lane(&account).map(|lane| lane.key) {
                        self.put_act(key, &act);
                        let _ = self.db.queue(key, &act);
                        self.pump(&account);
                    }
                }
            }
            Some(Undo::Send { account, draft }) => self.take_back(&account, &draft),
            Some(Undo::Draft { account, id, draft }) => self.bring_back(&account, &id, *draft),
            None => {}
        }
    }

    pub fn dismiss_notice(&mut self, id: u64) {
        if self.notice.as_ref().is_some_and(|n| n.id == id) {
            self.notice = None;
        }
    }
}

// What the screens get.
impl Runner {
    pub fn frame(&mut self, account: &str) -> Option<Frame> {
        let email = self.index.get(account)?.email.clone();
        let several = self.index.items.len() > 1 && self.place.kind == PlaceKind::Inboxes;
        let lane = self.lane(account)?;
        let (key, own) = (lane.key, lane.own.clone());
        Some(Frame {
            account: account.to_owned(),
            key,
            own,
            folders: self.db.folders(key).unwrap_or_default(),
            labels: self.db.labels(key).unwrap_or_default(),
            of: several.then_some(email),
        })
    }

    pub fn unread_in_inbox(&mut self, account: &str) -> u32 {
        let Some(frame) = self.frame(account) else {
            return 0;
        };
        let counts = self.counts(&frame);
        folder_of(&frame.folders, "inbox")
            .and_then(|id| counts.get(id).copied())
            .unwrap_or(0)
    }

    /// Unread messages by folder. Until everything was read once, the server's own numbers.
    fn counts(&self, frame: &Frame) -> HashMap<String, u32> {
        let is_whole = self.db.cursor(frame.key).is_ok_and(|c| c.is_whole);
        let here = self.db.unread(frame.key).unwrap_or_default();
        frame
            .folders
            .iter()
            .map(|folder| {
                let count = if is_whole {
                    here.get(&folder.id).copied().unwrap_or(0)
                } else {
                    folder.unread
                };
                (folder.id.clone(), u32::try_from(count).unwrap_or(0))
            })
            .collect()
    }

    pub fn mailbox_view(&mut self) -> Option<MailboxView> {
        let account = self.index.active.clone()?;
        let frame = self.frame(&account)?;
        // A folder or label that was deleted, here or on another device.
        let is_there = match self.place.kind {
            PlaceKind::Folder => kind_of(&frame.folders, &self.place.id).is_some(),
            PlaceKind::Label => frame.labels.iter().any(|l| l.id == self.place.id),
            PlaceKind::Inboxes => self.index.items.len() > 1,
            _ => true,
        };
        if !is_there {
            self.place = Place::of(PlaceKind::Inbox);
            self.limit = PAGE;
        }
        let made = Made {
            changes: self.db.changes(),
            account,
            place: self.place.clone(),
            limit: self.limit,
            is_unread_only: self.is_unread_only,
            several: self.index.items.len() > 1,
            offline: self.lanes.values().filter(|lane| lane.is_offline).count(),
        };
        let mut view = match self.drawn.take() {
            Some((of, view)) if of == made => view,
            _ => self.draw_mailbox(&frame),
        };
        let shown = self.shown_accounts();
        let lanes: Vec<_> = shown.iter().filter_map(|id| self.lanes.get(id)).collect();
        let is_whole = lanes
            .iter()
            .all(|lane| self.db.cursor(lane.key).is_ok_and(|c| c.is_whole));
        view.is_offline = !lanes.is_empty() && lanes.iter().all(|lane| lane.is_offline);
        view.is_refreshing = lanes.iter().any(|lane| lane.is_refreshing);
        view.is_catching_up = !is_whole && !view.is_offline;
        view.is_loading = view.rows.is_empty() && view.is_catching_up;
        self.drawn = Some((made, view.clone()));
        Some(view)
    }

    fn draw_mailbox(&mut self, frame: &Frame) -> MailboxView {
        let counts = self.counts(frame);
        let mut rows = Vec::new();
        let mut has_more = false;
        for account in self.shown_accounts() {
            let Some(frame) = self.frame(&account) else {
                continue;
            };
            let Some(filter) = self.place.filter(&frame.folders, self.is_unread_only) else {
                continue;
            };
            let mut heads = self
                .db
                .list(frame.key, &filter, self.limit + 1)
                .unwrap_or_default();
            has_more |= heads.len() > self.limit;
            heads.truncate(self.limit);
            rows.extend(self.rows(&frame, &heads, self.place.kind));
        }
        if self.place.kind == PlaceKind::Inboxes {
            rows.sort_by_key(|row| std::cmp::Reverse(row.at));
            has_more |= rows.len() > self.limit;
            rows.truncate(self.limit);
        }
        let places = self.places(frame, &counts);
        let labels: Vec<LabelView> = frame
            .labels
            .iter()
            .map(|label| self.label_view(label))
            .collect();
        let title = match self.place.kind {
            PlaceKind::Label => labels.iter().find(|l| l.is_active).map(|l| l.name.clone()),
            _ => places.iter().find(|p| p.is_active).map(|p| p.title.clone()),
        };
        MailboxView {
            place: self.place.slug(),
            kind: self.place.kind,
            title: title.unwrap_or_default(),
            places,
            labels,
            rows,
            has_more,
            is_unread_only: self.is_unread_only,
            can: can_in(self.place.kind),
            is_loading: false,
            is_refreshing: false,
            is_offline: false,
            is_catching_up: false,
        }
    }

    fn label_view(&self, label: &Label) -> LabelView {
        let place = Place {
            kind: PlaceKind::Label,
            id: label.id.clone(),
        };
        LabelView {
            id: label.id.clone(),
            name: label.name.clone(),
            color: label.color.clone(),
            is_active: self.place == place,
            place: place.slug(),
        }
    }

    fn place_view(&self, place: &Place, title: &str, count: u32) -> PlaceView {
        PlaceView {
            id: place.slug(),
            kind: place.kind,
            title: title.to_owned(),
            depth: 0,
            count,
            is_active: self.place == *place,
            move_to: None,
        }
    }

    fn places(&self, frame: &Frame, counts: &HashMap<String, u32>) -> Vec<PlaceView> {
        let at = |kind, title, count| self.place_view(&Place::of(kind), title, count);
        let mut all = Vec::new();
        if self.index.items.len() > 1 {
            all.push(at(PlaceKind::Inboxes, "All inboxes", 0));
        }
        for (kind, name, title) in BUILT_IN {
            let id = folder_of(&frame.folders, name);
            let unread = id.and_then(|id| counts.get(id).copied()).unwrap_or(0);
            let count = match (kind, id) {
                (PlaceKind::Inbox | PlaceKind::Spam, _) => unread,
                (PlaceKind::Drafts, Some(id)) => {
                    let total = self.db.total(frame.key, id).unwrap_or(0);
                    u32::try_from(total).unwrap_or(0)
                }
                _ => 0,
            };
            let takes_mail = matches!(kind, PlaceKind::Inbox | PlaceKind::Archive);
            all.push(PlaceView {
                move_to: id.filter(|_| takes_mail).map(str::to_owned),
                ..at(kind, title, count)
            });
            if kind == PlaceKind::Inbox {
                all.push(at(PlaceKind::Starred, "Starred", 0));
            }
        }
        all.push(at(PlaceKind::All, "All mail", 0));
        self.own_folders(frame, counts, None, 0, &mut all);
        all
    }

    /// The folders somebody made, each below the one it is in.
    fn own_folders(
        &self,
        frame: &Frame,
        counts: &HashMap<String, u32>,
        parent: Option<&str>,
        depth: u32,
        all: &mut Vec<PlaceView>,
    ) {
        // The server has two levels. One that had a circle in it would never end.
        if depth > 2 {
            return;
        }
        let mut inside: Vec<&Folder> = frame
            .folders
            .iter()
            .filter(|f| f.kind == "custom" && f.parent_id.as_deref() == parent)
            .collect();
        inside.sort_by_key(|f| f.name.to_lowercase());
        for folder in inside {
            let place = Place {
                kind: PlaceKind::Folder,
                id: folder.id.clone(),
            };
            let count = counts.get(&folder.id).copied().unwrap_or(0);
            all.push(PlaceView {
                depth,
                move_to: Some(folder.id.clone()),
                ..self.place_view(&place, &folder.name, count)
            });
            self.own_folders(frame, counts, Some(&folder.id), depth + 1, all);
        }
    }

    pub fn labels_of<'a>(
        &self,
        frame: &Frame,
        ids: impl Iterator<Item = &'a String>,
    ) -> Vec<LabelView> {
        let ids: HashSet<&String> = ids.collect();
        frame
            .labels
            .iter()
            .filter(|label| ids.contains(&label.id))
            .map(|label| self.label_view(label))
            .collect()
    }

    pub fn rows(&self, frame: &Frame, heads: &[Head], kind: PlaceKind) -> Vec<RowView> {
        heads
            .iter()
            .filter_map(|head| {
                let messages = self.db.thread(frame.key, &head.thread).ok()?;
                let row = self.row(frame, &messages, kind)?;
                // The time it is sorted by, which an answer of one's own does not change.
                Some(RowView { at: head.at, ..row })
            })
            .collect()
    }

    pub fn row(&self, frame: &Frame, all: &[Message], kind: PlaceKind) -> Option<RowView> {
        // Looking into the trash shows what is in the trash, and not the rest of the conversation.
        let away = match kind {
            PlaceKind::Spam => Some("spam"),
            PlaceKind::Trash => Some("trash"),
            _ => None,
        };
        let messages: Vec<&Message> = all
            .iter()
            .filter(|m| {
                let here = kind_of(&frame.folders, &m.folder_id);
                match away {
                    Some(_) => here == away,
                    None => !is_away(here),
                }
            })
            .collect();
        // What somebody is still writing is not the latest news of a conversation.
        let newest = messages
            .iter()
            .rfind(|m| !m.is_waiting())
            .or(messages.last())?;
        let is_written = matches!(kind, PlaceKind::Sent | PlaceKind::Drafts);
        let (who, face) = if is_written {
            (written_to(&newest.to), newest.to.first())
        } else {
            let mut people: Vec<Person> = Vec::new();
            for message in &messages {
                if people.iter().all(|p| p.address != message.from.address) {
                    people.push(message.from.clone());
                }
            }
            let other = messages
                .iter()
                .map(|m| &m.from)
                .find(|p| !frame.own.contains(&p.address.to_lowercase()));
            (who_is_in(&people, &frame.own), other)
        };
        let face = face.unwrap_or(&newest.from);
        let draft = if kind == PlaceKind::Drafts {
            messages.iter().rfind(|m| m.is_open_draft())
        } else if messages.iter().all(|m| m.is_open_draft()) {
            messages.last()
        } else {
            None
        };
        Some(RowView {
            account: frame.account.clone(),
            thread: newest.thread_id.clone(),
            who,
            initials: initials(face.name.as_deref().unwrap_or_default(), &face.address),
            tone: tone(&face.address),
            subject: newest.subject.clone(),
            snippet: newest.snippet.clone(),
            at: newest.received_at,
            count: u32::try_from(messages.len()).unwrap_or(u32::MAX),
            is_unread: messages.iter().any(|m| !m.is_read),
            is_starred: messages.iter().any(|m| m.is_starred),
            has_files: messages.iter().any(|m| m.has_attachments),
            going: messages.iter().rev().find_map(|m| self.going(frame, m)),
            labels: self.labels_of(frame, messages.iter().flat_map(|m| &m.label_ids)),
            draft: draft.map(|m| m.id.clone()),
            of: frame.of.clone(),
        })
    }

    fn going(&self, frame: &Frame, message: &Message) -> Option<Going> {
        if self.waiting.contains(&message.id) {
            let is_offline = self.lanes.get(&frame.account).is_some_and(|l| l.is_offline);
            return Some(if is_offline {
                Going::Waiting
            } else {
                Going::Sending
            });
        }
        match message.state()? {
            send_state::DRAFT => Some(Going::Draft),
            // Those few seconds are nothing somebody chose a time for.
            send_state::SCHEDULED if self.leaving.contains(&message.id) => Some(Going::Sending),
            send_state::SCHEDULED => Some(Going::Scheduled),
            send_state::SENDING => Some(Going::Sending),
            send_state::FAILED => Some(Going::Failed),
            _ => None,
        }
    }

    pub fn reader_view(&mut self) -> Option<ReaderView> {
        let reader = self.reader.clone()?;
        let frame = self.frame(&reader.account)?;
        let all = self
            .db
            .thread(frame.key, &reader.thread)
            .unwrap_or_default();
        let shown = reader.shown(&all, &frame.folders);
        let rows = match (&self.search, &self.drawn) {
            (None, Some((_, view))) => view.rows.as_slice(),
            _ => &[],
        };
        let at = rows
            .iter()
            .position(|r| r.thread == reader.thread && r.account == reader.account);
        let next_to = |at: Option<usize>| {
            at.and_then(|at| rows.get(at))
                .filter(|row| row.draft.is_none() && row.account == reader.account)
                .map(|row| row.thread.clone())
        };
        let answerable = shown.iter().rfind(|m| !m.is_open_draft());
        Some(ReaderView {
            account: reader.account.clone(),
            thread: reader.thread.clone(),
            subject: shown.first().map(|m| m.subject.clone()).unwrap_or_default(),
            labels: self.labels_of(&frame, shown.iter().flat_map(|m| &m.label_ids)),
            is_starred: shown.iter().any(|m| m.is_starred),
            elsewhere: u32::try_from(all.len() - shown.len()).unwrap_or(0),
            answers: answerable.map(|m| m.id.clone()),
            can: reader.can,
            is_loading: reader.is_loading,
            problem: reader.problem.clone(),
            newer: next_to(at.and_then(|at| at.checked_sub(1))),
            older: next_to(at.map(|at| at + 1)),
            letters: shown
                .iter()
                .map(|m| CardView {
                    id: m.id.clone(),
                    from: view_of(&m.from, &frame.own),
                    to: names(&m.to, &frame.own),
                    snippet: m.snippet.clone(),
                    at: m.received_at,
                    is_read: m.is_read,
                    is_starred: m.is_starred,
                    going: self.going(&frame, m),
                    send_at: m.send_at,
                    problem: m.send_problem.clone(),
                    has_files: m.has_attachments,
                    opens: reader.opens.contains(&m.id),
                })
                .collect(),
        })
    }

    pub fn notice_view(&self) -> Option<NoticeView> {
        self.notice.as_ref().map(|notice| NoticeView {
            id: notice.id,
            text: notice.text.clone(),
            can_undo: notice.undo.is_some(),
            is_problem: notice.is_problem,
            seconds: notice.seconds,
        })
    }
}

fn written_to(people: &[Person]) -> String {
    match people {
        [] => "To nobody yet".to_owned(),
        [only] => format!("To {}", name_of(only)),
        many => {
            let names: Vec<&str> = many.iter().map(short_name).collect();
            format!("To {}", names.join(", "))
        }
    }
}

fn names(people: &[Person], own: &HashSet<String>) -> String {
    let names: Vec<&str> = people
        .iter()
        .map(|p| {
            if own.contains(&p.address.to_lowercase()) {
                "me"
            } else {
                short_name(p)
            }
        })
        .collect();
    names.join(", ")
}

/// What takes a move back, for exactly the messages that were moved.
fn undo_of(action: Action, before: &[(String, String)], folders: &[Folder]) -> Vec<Act> {
    let all = || before.iter().map(|(id, _)| id.clone()).collect::<Vec<_>>();
    match action {
        Action::Trash => vec![act_of("restore", &all(), None, None)],
        Action::Spam => vec![act_of("notSpam", &all(), None, None)],
        Action::Archive | Action::Move | Action::NotSpam | Action::Restore => {
            let mut groups: Vec<(&String, Vec<String>)> = Vec::new();
            for (id, folder) in before {
                // Nothing is ever moved into these, also not back.
                if matches!(kind_of(folders, folder), Some("sent" | "drafts")) {
                    continue;
                }
                match groups.iter_mut().find(|(one, _)| *one == folder) {
                    Some((_, ids)) => ids.push(id.clone()),
                    None => groups.push((folder, vec![id.clone()])),
                }
            }
            groups
                .iter()
                .map(|(folder, ids)| act_of("move", ids, Some((*folder).clone()), None))
                .collect()
        }
        _ => Vec::new(),
    }
}
