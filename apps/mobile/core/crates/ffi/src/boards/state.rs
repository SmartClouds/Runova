//! What the app knows of boards, how it is read from the server and kept up to date.

use super::draw::{self, Ink};
use super::form::{Draft, rule_view};
use super::logic::{BoardFilter, in_order};
use super::model::{
    Activity, Assigned, Card, Changes, Comment, Content, Detail, Hit, Items, List, Page, Rule,
    RuleRun, Share, Summary, Template,
};
use super::new_card::NewCards;
use super::store::{OpenDetail, Overlay, merge};
use super::time::Clock;
use super::view::*;
use super::{calendar::LaneBy, calendar::TimelineScale, rules};
use crate::backend::Refusal;
use crate::demo::boards::{DEMO_USER, demo_boards};
use crate::engine::{Done, Engine, Runner};
use jiff::Timestamp;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Arc, Mutex};

const API: &str = "/api/v1";
const UNREADABLE: &str = "Runova sent something this version of the app can't read.";
/// What others do comes over the hub, so this only catches up on anything missed.
const CATCH_UP_EVERY_TICKS: u32 = 15;
pub(crate) const COMMENTS_A_PAGE: u32 = 20;
const HISTORY_A_PAGE: u32 = 30;
pub(crate) const FOUND_A_PAGE: u32 = 30;

#[derive(Deserialize)]
pub(crate) struct Team {
    pub id: i64,
    pub name: String,
    pub role: String,
}

#[derive(Default)]
pub(crate) struct SearchState {
    pub query: String,
    /// Counts searches, so an answer to an old one is thrown away.
    pub serial: u64,
    pub busy: bool,
    pub hits: Vec<Hit>,
    pub total: Option<u32>,
    pub page: u32,
}

#[derive(Default)]
pub(crate) struct History {
    pub loading: bool,
    pub entries: Vec<Activity>,
    pub total: u32,
    pub page: u32,
}

impl History {
    fn view(&self, here: bool, clock: &Clock) -> HistoryView {
        HistoryView {
            loading: self.loading,
            entries: draw::history(&self.entries, here, clock),
            more: (self.entries.len() as u32) < self.total,
        }
    }
}

#[derive(Default)]
pub(crate) struct OpenBoard {
    pub id: i64,
    pub content: Overlay<Content>,
    pub loading: bool,
    pub problem: Option<String>,
    /// Only here for a card that was opened from elsewhere, and goes with it.
    pub behind: bool,
    reading: bool,
    again: bool,
    pub kind: BoardViewKind,
    pub filter: BoardFilter,
    pub sort: String,
    pub down: bool,
    /// Any day of the month on show, and the day that was tapped.
    pub month: Option<i32>,
    pub picked: Option<i32>,
    pub by: LaneBy,
    pub scale: TimelineScale,
    pub panel: Option<BoardPanel>,
    pub history: History,
    pub archive_loading: bool,
    pub archived_lists: Vec<List>,
    pub archived_cards: Vec<Card>,
    pub rules_loading: bool,
    pub rules: Vec<Rule>,
    pub draft: Option<Draft>,
    pub runs_of: Option<i64>,
    pub runs: Vec<RuleRun>,
    pub share_loading: bool,
    pub share: Option<Share>,
}

#[derive(Default)]
pub(crate) struct OpenCard {
    pub id: i64,
    pub detail: Overlay<OpenDetail>,
    pub problem: Option<String>,
    pub pages: u32,
    pub conflict: Option<TextConflictView>,
    pub uploading: Option<String>,
    pub history: Option<History>,
}

#[derive(Default)]
pub(crate) struct BoardsState {
    pub zone: String,
    pub place: BoardsPlace,
    pub loading: bool,
    pub problem: Option<String>,
    pub busy: u32,
    pub boards: Option<Vec<Summary>>,
    /// Orders the website has not confirmed, drawn over whatever list comes in meanwhile.
    pub orders: VecDeque<Vec<i64>>,
    pub closed: Option<Vec<Summary>>,
    pub teams: Option<Vec<Team>>,
    pub templates: Vec<Template>,
    pub work: Option<Assigned>,
    pub search: SearchState,
    pub emails: Option<String>,
    pub board: Option<OpenBoard>,
    pub card: Option<OpenCard>,
    pub new_cards: NewCards,
    pub target: Option<(i64, Vec<List>)>,
    pub found: Vec<Hit>,
    pub found_serial: u64,
    pub file: Option<BoardFileView>,
    pub notes: Option<Vec<String>>,
    /// Ids for rows made here, until the server gives them theirs. They count down from -1.
    local: i64,
}

impl BoardsState {
    pub fn clock(&self) -> Clock {
        Clock::new(Timestamp::now(), &self.zone)
    }

    pub fn local_id(&mut self) -> i64 {
        self.local -= 1;
        self.local
    }

    pub fn content(&self) -> Option<&Content> {
        self.board.as_ref()?.content.shown()
    }

    pub fn detail(&self) -> Option<&Detail> {
        Some(&self.card.as_ref()?.detail.shown()?.detail)
    }

    /// The card as it is drawn, from the open card or the open board.
    pub fn card_row(&self, id: i64) -> Option<&Card> {
        self.detail()
            .map(|detail| &detail.card)
            .filter(|card| card.id == id)
            .or_else(|| self.content()?.cards.iter().find(|card| card.id == id))
    }
}

// ---- Pictures

/// Picture bytes live here, not in the view, which is copied to native code on every change.
#[derive(Default)]
pub(crate) struct Pictures {
    bytes: HashMap<String, Vec<u8>>,
    order: VecDeque<String>,
    size: usize,
    asked: HashSet<String>,
    /// The last file that was fetched, until it is taken.
    file: Option<Vec<u8>>,
}

pub(crate) type SharedPictures = Arc<Mutex<Pictures>>;

const MOST_PICTURE_BYTES: usize = 24 * 1024 * 1024;

impl Pictures {
    fn keep(&mut self, key: String, bytes: Vec<u8>) {
        self.size += bytes.len();
        if let Some(old) = self.bytes.insert(key.clone(), bytes) {
            self.size -= old.len();
        } else {
            self.order.push_back(key);
        }
        while self.size > MOST_PICTURE_BYTES && self.order.len() > 1 {
            if let Some(oldest) = self.order.pop_front()
                && let Some(old) = self.bytes.remove(&oldest)
            {
                self.size -= old.len();
                self.asked.remove(&oldest);
            }
        }
    }

    pub fn put_file(&mut self, bytes: Vec<u8>) {
        self.file = Some(bytes);
    }

    pub fn clear(&mut self) {
        *self = Self::default();
    }
}

fn picture_path(key: &str) -> Option<String> {
    if let Some(id) = key.strip_prefix("file-") {
        return Some(format!("{API}/card-attachments/{id}/previews"));
    }
    let (board, _) = key.strip_prefix("background-")?.split_once('-')?;
    Some(format!("{API}/boards/{board}/backgrounds/current"))
}

// ---- Asking

/// A request, without the part of its path that all of them share.
pub(crate) struct Call {
    method: &'static str,
    path: String,
    body: Option<Value>,
    if_match: Option<String>,
}

impl Call {
    fn new(method: &'static str, path: impl Into<String>, body: Option<Value>) -> Self {
        Self {
            method,
            path: path.into(),
            body,
            if_match: None,
        }
    }

    pub fn get(path: impl Into<String>) -> Self {
        Self::new("GET", path, None)
    }

    pub fn post(path: impl Into<String>, body: Value) -> Self {
        Self::new("POST", path, Some(body))
    }

    /// A POST that says everything with its path.
    pub fn press(path: impl Into<String>) -> Self {
        Self::new("POST", path, None)
    }

    pub fn patch(path: impl Into<String>, body: Value) -> Self {
        Self::new("PATCH", path, Some(body))
    }

    pub fn put(path: impl Into<String>, body: Value) -> Self {
        Self::new("PUT", path, Some(body))
    }

    /// On or off, as `PUT` and `DELETE` of one thing.
    pub fn switch(path: impl Into<String>, on: bool) -> Self {
        Self::new(if on { "PUT" } else { "DELETE" }, path, None)
    }

    pub fn delete(path: impl Into<String>) -> Self {
        Self::new("DELETE", path, None)
    }

    pub fn made_to(mut self, version: &str) -> Self {
        self.if_match = Some(format!("\"{version}\""));
        self
    }
}

pub(crate) fn read<T: DeserializeOwned>(value: Value) -> Result<T, Refusal> {
    serde_json::from_value(value).map_err(|_| Refusal::Problem {
        status: 0,
        text: UNREADABLE.to_owned(),
    })
}

fn text_of(refusal: Refusal) -> (u16, String) {
    match refusal {
        Refusal::SignedOut => (401, String::new()),
        Refusal::Problem { status, text } => (status, text),
    }
}

pub(crate) fn escaped(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        match byte {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(char::from(byte));
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

impl Runner {
    /// Asks the website, and goes on with the answer unless another account took over meanwhile.
    pub(crate) fn boards_ask(
        &mut self,
        call: Call,
        then: impl FnOnce(&mut Runner, Result<Value, Refusal>) + Send + 'static,
    ) {
        let backend = self.deps_backend();
        let done = self.done_tx.clone();
        let generation = self.accounts.generation;
        tokio::spawn(async move {
            let outcome = backend
                .ask(
                    call.method,
                    &format!("{API}{}", call.path),
                    call.body,
                    call.if_match.as_deref(),
                )
                .await;
            let _ = done.send(Done::Local(Box::new(move |runner: &mut Runner| {
                runner.boards_answered(generation, outcome, then);
            })));
        });
    }

    pub(crate) fn boards_answered<T>(
        &mut self,
        generation: u64,
        outcome: Result<T, Refusal>,
        then: impl FnOnce(&mut Runner, Result<T, Refusal>),
    ) {
        if self.accounts.generation != generation {
            return;
        }
        if matches!(outcome, Err(Refusal::SignedOut)) {
            self.on_signed_out();
            return;
        }
        then(self, outcome);
        self.draw_boards();
    }

    /// Reads something, and shows a refusal as the app's error line.
    pub(crate) fn boards_read<T: DeserializeOwned + Send + 'static>(
        &mut self,
        path: impl Into<String>,
        then: impl FnOnce(&mut Runner, Option<T>) + Send + 'static,
    ) {
        self.boards_ask(Call::get(path), move |runner, outcome| {
            match outcome.and_then(read::<T>) {
                Ok(value) => then(runner, Some(value)),
                Err(refusal) => {
                    runner.view.error = Some(text_of(refusal).1);
                    then(runner, None);
                }
            }
        });
    }

    // ---- Opening and catching up

    pub(crate) fn refresh_boards(&mut self) {
        let first = self.boards.boards.is_none() && !self.boards.loading;
        let due = self.ticks.is_multiple_of(CATCH_UP_EVERY_TICKS);
        self.ticks = self.ticks.wrapping_add(1);
        if first {
            self.load_home();
        } else if due {
            self.boards_catch_up();
        }
    }

    /// Reads again what is on show, after a time without the hub.
    pub(crate) fn boards_catch_up(&mut self) {
        if self.boards.board.is_some() {
            self.read_changes();
        } else if self.boards.boards.is_some() {
            self.load_home();
        }
    }

    /// The hub: a board is at a revision, and maybe the list of boards changed too.
    pub(crate) fn on_board_changed(&mut self, event: &Value) {
        let home = event["home"].as_bool().unwrap_or(false);
        let revision = event["revision"].as_i64();
        let open = self.boards.board.as_ref().filter(|board| {
            Some(board.id) == event["boardId"].as_i64()
                && board.content.settled().map(|all| all.board.revision) < revision
        });
        if open.is_some() {
            self.read_changes();
        }
        if home && self.boards.boards.is_some() {
            self.load_home();
        }
        if self.boards.work.is_some() && self.boards.place == BoardsPlace::Work {
            self.load_work();
        }
    }

    pub(crate) fn load_home(&mut self) {
        self.boards.loading = true;
        self.boards_ask(Call::get("/boards"), |runner, outcome| {
            runner.boards.loading = false;
            match outcome.and_then(read::<Items<Summary>>) {
                Ok(all) => {
                    runner.boards.problem = None;
                    runner.boards.boards = Some(all.items);
                }
                Err(refusal) => runner.boards.problem = Some(text_of(refusal).1),
            }
        });
        self.boards_ask(Call::get("/teams"), |runner, outcome| {
            if let Ok(all) = outcome.and_then(read::<Items<Team>>) {
                runner.boards.teams = Some(all.items);
            }
        });
        self.draw_boards();
    }

    pub(crate) fn load_work(&mut self) {
        self.boards_read("/accounts/me/assignments", |runner, work| {
            if let Some(work) = work {
                runner.boards.work = Some(work);
            }
        });
    }

    pub(crate) fn search_cards(&mut self, page: u32) {
        let search = &mut self.boards.search;
        search.serial += 1;
        let serial = search.serial;
        let query = search.query.trim().to_owned();
        if query.is_empty() {
            search.busy = false;
            search.hits.clear();
            search.total = None;
            return;
        }
        search.busy = true;
        let path = format!(
            "/cards?q={}&page={page}&pageSize={FOUND_A_PAGE}",
            escaped(&query)
        );
        self.boards_read(path, move |runner, found: Option<Page<Hit>>| {
            let search = &mut runner.boards.search;
            if search.serial != serial {
                return;
            }
            search.busy = false;
            if let Some(found) = found {
                if page == 1 {
                    search.hits.clear();
                }
                search.hits.extend(found.items);
                search.total = Some(found.total_items);
                search.page = page;
            }
        });
    }

    pub(crate) fn open_board(&mut self, id: i64, behind: bool) {
        self.boards.board = Some(OpenBoard {
            id,
            behind,
            sort: "board".to_owned(),
            ..OpenBoard::default()
        });
        self.read_board();
        if self.boards.boards.is_none() {
            // Where a card can be moved to.
            self.load_home();
        }
        if !behind {
            self.boards_ask(Call::press(format!("/boards/{id}/visits")), |_, _| {});
        }
    }

    pub(crate) fn read_board(&mut self) {
        let Some(board) = self.boards.board.as_mut() else {
            return;
        };
        board.loading = true;
        board.problem = None;
        let id = board.id;
        self.boards_ask(
            Call::get(format!("/boards/{id}")),
            move |runner, outcome| {
                let Some(board) = runner.boards.board.as_mut().filter(|b| b.id == id) else {
                    return;
                };
                board.loading = false;
                match outcome.and_then(read::<Content>) {
                    Ok(content) => board.content.replace(content),
                    Err(refusal) => runner.board_lost(refusal),
                }
            },
        );
    }

    /// A board that is open stays open through a bad connection, but not when it is gone.
    fn board_lost(&mut self, refusal: Refusal) {
        let (status, text) = text_of(refusal);
        let Some(board) = self.boards.board.as_mut() else {
            return;
        };
        if status == 404 {
            board.content = Overlay::default();
            board.problem = Some(
                "There is no board here for you. It was deleted, or it is private and you are not on it."
                    .to_owned(),
            );
            if let Some(card) = self.boards.card.as_mut() {
                card.detail = Overlay::default();
                card.problem = Some("This card is gone.".to_owned());
            }
        } else if board.content.settled().is_none() {
            board.problem = Some(text);
        }
    }

    /// Reads what changed. Asked again while it reads, it reads once more after.
    pub(crate) fn read_changes(&mut self) {
        let Some(board) = self.boards.board.as_mut() else {
            return;
        };
        let Some(since) = board.content.settled().map(|all| all.board.revision) else {
            if !board.loading {
                self.read_board();
            }
            return;
        };
        if board.reading {
            board.again = true;
            return;
        }
        board.reading = true;
        let id = board.id;
        let call = Call::get(format!("/boards/{id}/changes?since={since}"));
        self.boards_ask(call, move |runner, outcome| {
            let Some(board) = runner.boards.board.as_mut().filter(|b| b.id == id) else {
                return;
            };
            board.reading = false;
            let again = std::mem::take(&mut board.again);
            match outcome.and_then(read::<Changes>) {
                Ok(changes) if changes.reload => runner.read_board(),
                Ok(changes) => {
                    board.content.update(|content| merge(content, changes));
                    runner.card_after_changes();
                    if again {
                        runner.read_changes();
                    }
                }
                Err(refusal) => runner.board_lost(refusal),
            }
        });
    }

    /// The open card is read again when the board knows a later one of it.
    fn card_after_changes(&mut self) {
        let Some(known) = self.boards.card.as_ref().and_then(|card| {
            let detail = &card.detail.settled()?.detail;
            Some((card.id, detail.card.revision))
        }) else {
            return;
        };
        let content = self
            .boards
            .board
            .as_ref()
            .and_then(|board| board.content.settled());
        let now = content.and_then(|all| all.cards.iter().find(|card| card.id == known.0));
        // One that is not on the board any more is archived, moved or gone, which its own answer says.
        if now.is_none_or(|card| card.revision > known.1) {
            self.read_card();
        }
    }

    pub(crate) fn open_card(&mut self, id: i64) {
        if id < 0 {
            return;
        }
        self.boards.card = Some(OpenCard {
            id,
            pages: 1,
            ..OpenCard::default()
        });
        self.boards.found.clear();
        self.read_card();
    }

    pub(crate) fn read_card(&mut self) {
        let Some((id, pages)) = self.boards.card.as_ref().map(|card| (card.id, card.pages)) else {
            return;
        };
        let call = Call::get(format!("/cards/{id}"));
        self.boards_ask(call, move |runner, outcome| {
            let Some(card) = runner.boards.card.as_mut().filter(|card| card.id == id) else {
                return;
            };
            match outcome.and_then(read::<Detail>) {
                Ok(detail) => {
                    card.problem = None;
                    let board_id = detail.card.board_id;
                    runner.put_detail(detail);
                    // Opened from a search or a message, it brings its board along.
                    if runner.boards.board.as_ref().map(|board| board.id) != Some(board_id) {
                        runner.open_board(board_id, true);
                    }
                }
                Err(refusal) => {
                    let (status, text) = text_of(refusal);
                    if status == 404 {
                        card.detail = Overlay::default();
                        card.problem = Some("This card is gone.".to_owned());
                    } else if card.detail.settled().is_none() {
                        card.problem = Some(text);
                    }
                }
            }
        });
        self.read_comments(1, (COMMENTS_A_PAGE * pages).min(100));
    }

    /// Puts in what was read of the open card. Answers can cross: the later one stays.
    pub(crate) fn put_detail(&mut self, detail: Detail) {
        let Some(card) = self.boards.card.as_mut() else {
            return;
        };
        if card.id != detail.card.id {
            return;
        }
        match card.detail.settled() {
            None => card.detail.replace(OpenDetail {
                detail,
                ..OpenDetail::default()
            }),
            Some(known) if known.detail.card.revision > detail.card.revision => {}
            Some(_) => card.detail.update(|open| open.detail = detail),
        }
    }

    pub(crate) fn read_comments(&mut self, page: u32, size: u32) {
        let Some(id) = self.boards.card.as_ref().map(|card| card.id) else {
            return;
        };
        let call = Call::get(format!("/cards/{id}/comments?page={page}&pageSize={size}"));
        self.boards_ask(call, move |runner, outcome| {
            let Some(card) = runner.boards.card.as_mut().filter(|card| card.id == id) else {
                return;
            };
            let Ok(read) = outcome.and_then(read::<Page<Comment>>) else {
                return;
            };
            let apply = move |open: &mut OpenDetail| {
                if page == 1 {
                    open.comments = read.items;
                } else {
                    for comment in read.items {
                        super::store::upsert(&mut open.comments, comment);
                    }
                }
                open.total_comments = read.total_items;
            };
            if card.detail.settled().is_some() {
                card.detail.update(apply);
            } else {
                // The comments were faster than the card. They wait for it.
                let wait = Done::Local(Box::new(move |runner: &mut Runner| {
                    if let Some(card) = runner.boards.card.as_mut().filter(|card| card.id == id) {
                        card.detail.update(apply);
                        runner.draw_boards();
                    }
                }));
                let done = runner.done_tx.clone();
                tokio::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(150)).await;
                    let _ = done.send(wait);
                });
            }
        });
    }

    pub(crate) fn read_history(&mut self, of_card: bool) {
        let (path, id, page) = if of_card {
            let Some(card) = self.boards.card.as_mut() else {
                return;
            };
            let id = card.id;
            let history = card.history.get_or_insert_default();
            history.loading = true;
            (format!("/cards/{id}/activities"), id, history.page + 1)
        } else {
            let Some(board) = self.boards.board.as_mut() else {
                return;
            };
            board.history.loading = true;
            let page = board.history.page + 1;
            (format!("/boards/{}/activities", board.id), board.id, page)
        };
        let path = format!("{path}?page={page}&pageSize={HISTORY_A_PAGE}");
        self.boards_read(path, move |runner, read: Option<Page<Activity>>| {
            let history = if of_card {
                let card = runner.boards.card.as_mut().filter(|card| card.id == id);
                card.and_then(|card| card.history.as_mut())
            } else {
                let board = runner.boards.board.as_mut().filter(|board| board.id == id);
                board.map(|board| &mut board.history)
            };
            let Some(history) = history else {
                return;
            };
            history.loading = false;
            if let Some(read) = read {
                history.entries.extend(read.items);
                history.total = read.total_items;
                history.page = page;
            }
        });
    }

    /// What a message about a board names: `card-12`.
    pub(crate) fn open_card_target(&mut self, target: &str) {
        let id = target.strip_prefix("card-").and_then(|id| id.parse().ok());
        if let Some(id) = id {
            self.open_card(id);
            self.draw_boards();
        }
    }

    /// Another account takes over, or nobody does.
    pub(crate) fn clear_boards(&mut self) {
        self.boards = BoardsState {
            zone: std::mem::take(&mut self.boards.zone),
            ..BoardsState::default()
        };
        self.view.boards = BoardsScreen::default();
        self.pictures.lock().expect("pictures").clear();
    }

    pub(crate) fn leave_card(&mut self) {
        self.boards.card = None;
        self.boards.found.clear();
        if self.boards.board.as_ref().is_some_and(|b| b.behind) {
            self.boards.board = None;
        }
    }

    // ---- Drawing

    pub(crate) fn draw_boards(&mut self) {
        let me = self.active_account().unwrap_or(0);
        let mut screen = std::mem::take(&mut self.view.boards);
        draw_screen(&self.boards, &self.boards.clock(), me, &mut screen);
        self.want_pictures(&mut screen);
        self.view.boards = screen;
    }

    /// Says which of the pictures on show are here, and asks for the others.
    fn want_pictures(&mut self, screen: &mut BoardsScreen) {
        let mut wanted: Vec<String> = Vec::new();
        let mut want = |key: &Option<String>| {
            if let Some(key) = key
                && !wanted.contains(key)
            {
                wanted.push(key.clone());
            }
        };
        for tile in screen.sections.iter().flat_map(|section| &section.boards) {
            want(&tile.picture);
        }
        if let Some(board) = &screen.board {
            want(&board.picture);
            for card in board.lists.iter().flat_map(|list| &list.cards) {
                want(&card.picture);
            }
        }
        if let Some(card) = &screen.card {
            want(&card.tile.as_ref().and_then(|tile| tile.picture.clone()));
            for file in &card.attachments {
                want(&file.picture);
            }
        }
        let mut missing = Vec::new();
        {
            let mut pictures = self.pictures.lock().expect("pictures");
            for key in &wanted {
                if !pictures.bytes.contains_key(key) && pictures.asked.insert(key.clone()) {
                    missing.push(key.clone());
                }
            }
            wanted.retain(|key| pictures.bytes.contains_key(key));
        }
        screen.pictures = wanted;
        for key in missing {
            let Some(path) = picture_path(&key) else {
                continue;
            };
            let backend = self.deps_backend();
            let done = self.done_tx.clone();
            let pictures = self.pictures.clone();
            let generation = self.accounts.generation;
            tokio::spawn(async move {
                // One that does not come is left out: the card says everything without it.
                let Ok(file) = backend.download(&path).await else {
                    return;
                };
                let _ = done.send(Done::Local(Box::new(move |runner: &mut Runner| {
                    if runner.accounts.generation == generation {
                        pictures.lock().expect("pictures").keep(key, file.bytes);
                        runner.draw_boards();
                    }
                })));
            });
        }
    }
}

/// Everything the screens show, from what is known. Only the pictures are left to the runner.
fn draw_screen(state: &BoardsState, clock: &Clock, me: i64, screen: &mut BoardsScreen) {
    if screen.colors.is_empty() {
        draw::fixed(screen);
    }
    screen.place = state.place;
    screen.loading = state.loading && state.boards.is_none();
    screen.problem = state.problem.clone().filter(|_| state.boards.is_none());
    screen.busy = state.busy > 0;
    let mut boards = state.boards.clone().unwrap_or_default();
    for order in &state.orders {
        draw::arrange(&mut boards, order);
    }
    screen.sections = draw::home(&boards);
    screen.closed = state
        .closed
        .as_ref()
        .map(|boards| boards.iter().map(draw::board_tile).collect());
    let teams = state.teams.as_deref().unwrap_or_default();
    screen.has_teams = !teams.is_empty() || state.teams.is_none();
    screen.teams = teams
        .iter()
        .filter(|team| team.role != "viewer")
        .map(|team| BoardTeamView {
            id: team.id,
            name: team.name.clone(),
        })
        .collect();
    screen.templates = state.templates.iter().map(draw::template).collect();
    screen.work = state.work.as_ref().map(|work| draw::work(work, clock));
    let hits = |hits: &[Hit]| hits.iter().map(|hit| draw::hit(hit, clock)).collect();
    let search = &state.search;
    screen.search = CardSearchView {
        query: search.query.clone(),
        busy: search.busy,
        total_label: search.total.map(|total| match total {
            0 => "No cards found".to_owned(),
            total => draw::plural(total, "card"),
        }),
        rows: hits(&search.hits),
        more: search
            .total
            .is_some_and(|total| (search.hits.len() as u32) < total),
        hints: draw::search_hints(&search.query),
    };
    screen.emails = state.emails.clone();
    screen.found = hits(&state.found);
    screen.file = state.file.clone();
    screen.import_notes = state.notes.clone();
    screen.move_target = state
        .target
        .as_ref()
        .map(|(board_id, lists)| MoveTargetView {
            board_id: *board_id,
            lists: in_order(lists)
                .into_iter()
                .map(|list| ChoiceView {
                    color: list.color.clone(),
                    ..draw::choice(list.id, &list.name)
                })
                .collect(),
        });
    screen.board = state
        .board
        .as_ref()
        .filter(|board| !board.behind)
        .and_then(|board| board_view(board, clock));
    if let Some(board) = screen.board.as_mut() {
        state.new_cards.draw(board);
    }
    let open = state.board.as_ref().filter(|board| !board.behind);
    screen.board_loading = open.is_some_and(|board| board.loading && screen.board.is_none());
    screen.board_problem = open.and_then(|board| board.problem.clone());
    screen.card_board = state
        .board
        .as_ref()
        .filter(|board| board.behind && state.card.is_some())
        .and_then(|board| board_view(board, clock));
    screen.card = state.card.as_ref().map(|card| {
        let content = state.board.as_ref().and_then(|board| {
            let of_card = card.detail.shown()?.detail.card.board_id;
            board.content.shown().filter(|all| all.board.id == of_card)
        });
        let mut view = card_view(card, content, me, clock);
        view.uploading = view.uploading.or_else(|| state.new_cards.going_to(card.id));
        view
    });
}

fn board_view(open: &OpenBoard, clock: &Clock) -> Option<BoardView> {
    let content = open.content.shown()?;
    let board = &content.board;
    let shown = draw::shown(content, &open.filter, clock);
    let ink = Ink::new(content, clock);
    let kind = open.kind;
    let count = super::logic::filter_count(&open.filter);
    let today = clock.today();
    let when = |wanted: BoardViewKind| kind == wanted;
    Some(BoardView {
        id: board.id,
        name: board.name.clone(),
        description: board.description.clone().unwrap_or_default(),
        team: board.team_name.clone(),
        background: board.background.clone(),
        picture: draw::background_key(board),
        private: board.visibility == "private",
        template: board.is_template,
        closed: board.closed_at.is_some(),
        starred: board.starred,
        watching: board.watching,
        shared: board.shared,
        can_write: draw::can_write(board),
        can_manage: draw::can_manage(board),
        kind,
        filter: open.filter.clone(),
        filter_count: count,
        shown_label: (count > 0).then(|| {
            format!(
                "{} of {}",
                shown.len(),
                draw::plural(content.cards.len() as u32, "card")
            )
        }),
        // Every view needs the lists: to move a card, and to add one.
        lists: ink.lists(if when(BoardViewKind::Board) {
            &shown
        } else {
            &[]
        }),
        new_card_files: Vec::new(),
        returned_card: None,
        labels: ink.label_views(),
        people: content.people.iter().map(draw::board_person).collect(),
        fields: ink.fields(),
        buttons: if draw::can_write(board) {
            draw::buttons(&content.buttons, false)
        } else {
            Vec::new()
        },
        table: when(BoardViewKind::Table).then(|| ink.table(&shown, &open.sort, open.down)),
        calendar: when(BoardViewKind::Calendar).then(|| {
            let picked = open.picked.unwrap_or(today);
            ink.calendar(&shown, open.month.unwrap_or(today), picked)
        }),
        timeline: when(BoardViewKind::Timeline).then(|| ink.timeline(&shown, open.by, open.scale)),
        dashboard: when(BoardViewKind::Dashboard).then(|| ink.dashboard(&shown)),
        panel: open.panel,
        history: open.history.view(false, clock),
        archive: BoardArchiveView {
            loading: open.archive_loading,
            lists: open
                .archived_lists
                .iter()
                .map(|list| draw::choice(list.id, &list.name))
                .collect(),
            cards: open
                .archived_cards
                .iter()
                .map(|card| ink.tile(card))
                .collect(),
        },
        rules: BoardRulesView {
            loading: open.rules_loading,
            rules: open
                .rules
                .iter()
                .map(|rule| rule_view(rule, content, clock))
                .collect(),
            ready: if open.panel == Some(BoardPanel::Rules) && draw::can_manage(board) {
                rules::ready_rules(content, &clock.zone_name())
                    .into_iter()
                    .map(|ready| ReadyRuleView {
                        sentence: rules::rule_text(&ready.rule, content),
                        name: ready.name,
                    })
                    .collect()
            } else {
                Vec::new()
            },
            editor: open.draft.as_ref().map(|draft| draft.view(content)),
            runs_of: open.runs_of,
            runs: open.runs.iter().map(|run| run_view(run, clock)).collect(),
        },
        share: BoardShareView {
            loading: open.share_loading,
            on: board.shared,
            url: open.share.as_ref().and_then(|share| share.url.clone()),
            detail: open.share.as_ref().map_or(String::new(), |share| {
                let by = share.created_by_name.as_deref().unwrap_or("someone");
                format!("Turned on by {by}, {}", clock.ago(&share.created_at))
            }),
        },
    })
}

fn run_view(run: &RuleRun, clock: &Clock) -> RuleRunView {
    let text = match (&run.problem, &run.card_title) {
        (Some(problem), _) => problem.clone(),
        (None, Some(title)) => format!("On \"{title}\""),
        (None, None) => format!("On {}", draw::plural(run.cards, "card")),
    };
    RuleRunView {
        text: match &run.actor_name {
            Some(name) => format!("{text}, set off by {name}"),
            None => text,
        },
        when: clock.ago(&run.at),
        failed: run.problem.is_some(),
    }
}

fn card_view(open: &OpenCard, content: Option<&Content>, me: i64, clock: &Clock) -> CardView {
    let mut view = CardView {
        id: open.id,
        board_id: 0,
        loading: open.problem.is_none(),
        problem: open.problem.clone(),
        tile: None,
        about: String::new(),
        list_id: 0,
        archived: false,
        can_write: false,
        description: String::new(),
        blocks: Vec::new(),
        dates: CardDatesView::default(),
        location: String::new(),
        fields: Vec::new(),
        checklists: Vec::new(),
        attachments: Vec::new(),
        relations: Vec::new(),
        comments: Vec::new(),
        more_comments: false,
        voted: false,
        watching: false,
        on_it: false,
        buttons: Vec::new(),
        history: open.history.as_ref().map(|all| all.view(true, clock)),
        conflict: open.conflict.clone(),
        uploading: open.uploading.clone(),
    };
    if let (Some(detail), Some(content)) = (open.detail.shown(), content) {
        view.loading = false;
        Ink::new(content, clock).card(detail, me, &mut view);
    }
    view
}

/// Which screen of the demo's boards to draw.
#[derive(Debug, Clone, uniffi::Record)]
pub struct BoardSample {
    pub place: BoardsPlace,
    /// The first board, in this view.
    pub board: Option<BoardViewKind>,
    pub panel: Option<BoardPanel>,
    /// The rule editor over it.
    pub editor: bool,
    /// The card with the most on it.
    pub card: bool,
}

/// The demo's boards on one fixed day, for the screenshot tests of both phones to draw alike.
#[uniffi::export]
pub fn demo_boards_sample(sample: BoardSample) -> BoardsScreen {
    let at: Timestamp = "2026-12-13T13:30:00Z"
        .parse()
        .unwrap_or(Timestamp::UNIX_EPOCH);
    let clock = Clock::new(at, "UTC");
    let mut server = demo_boards(at);
    let me = DEMO_USER;
    let mut ask = |path: &str| server.ask("GET", path, None, None).unwrap_or(Value::Null);
    let home: Option<Items<Summary>> = read(ask("/boards")).ok();
    let boards = home.map(|home| home.items).unwrap_or_default();
    let first = boards
        .iter()
        .find(|board| board.starred)
        .map_or(0, |b| b.id);
    let mut state = BoardsState {
        place: sample.place,
        teams: Some(vec![Team {
            id: -21,
            name: "Northwind".to_owned(),
            role: "owner".to_owned(),
        }]),
        templates: read::<Items<Template>>(ask("/board-templates"))
            .map(|found| found.items)
            .unwrap_or_default(),
        work: read(ask("/accounts/me/assignments")).ok(),
        boards: Some(boards),
        ..BoardsState::default()
    };
    if sample.place == BoardsPlace::Search {
        let found = read::<Page<Hit>>(ask("/cards?q=the%20is:open&page=1")).ok();
        state.search.query = "the is:open ".to_owned();
        state.search.total = found.as_ref().map(|found| found.total_items);
        state.search.hits = found.map(|found| found.items).unwrap_or_default();
    }
    let content: Option<Content> = read(ask(&format!("/boards/{first}"))).ok();
    let card = content.as_ref().and_then(|content| {
        let cards = content.cards.iter();
        cards
            .max_by_key(|card| card.checklist_items)
            .map(|card| card.id)
    });
    if let Some(content) = content
        && (sample.board.is_some() || sample.card)
    {
        let mut open = OpenBoard {
            id: first,
            behind: sample.board.is_none(),
            kind: sample.board.unwrap_or_default(),
            sort: "due".to_owned(),
            panel: sample.panel,
            draft: sample.editor.then(|| Draft::new(&content, "UTC")),
            ..OpenBoard::default()
        };
        open.content.replace(content);
        if let Ok(found) = read::<Page<Activity>>(ask(&format!("/boards/{first}/activities"))) {
            open.history.entries = found.items;
        }
        if let Ok(found) = read::<Items<Rule>>(ask(&format!("/boards/{first}/rules"))) {
            open.rules = found.items;
        }
        state.board = Some(open);
    }
    if let Some(id) = card.filter(|_| sample.card) {
        let mut open = OpenCard {
            id,
            pages: 1,
            ..OpenCard::default()
        };
        if let Ok(detail) = read::<Detail>(ask(&format!("/cards/{id}"))) {
            let comments = read::<Page<Comment>>(ask(&format!("/cards/{id}/comments")));
            let comments = comments.map(|found| found.items).unwrap_or_default();
            open.detail.replace(OpenDetail {
                detail,
                total_comments: comments.len() as u32,
                comments,
            });
        }
        state.card = Some(open);
    }
    let mut screen = BoardsScreen::default();
    draw_screen(&state, &clock, me, &mut screen);
    screen
}

#[uniffi::export]
impl Engine {
    /// Where the phone is, as `Europe/Berlin`. Called at the start and whenever it changes.
    pub fn set_time_zone(&self, name: String) {
        self.run(move |runner| {
            if runner.boards.zone != name {
                runner.boards.zone = name;
                runner.draw_boards();
            }
        });
    }

    /// The bytes of a picture whose key is in `BoardsScreen::pictures`.
    pub fn board_picture(&self, key: String) -> Option<Vec<u8>> {
        let pictures = self.pictures.lock().expect("pictures");
        pictures.bytes.get(&key).cloned()
    }

    /// The file in `BoardsScreen::file`, once.
    pub fn take_board_file(&self) -> Option<Vec<u8>> {
        self.pictures.lock().expect("pictures").file.take()
    }
}
