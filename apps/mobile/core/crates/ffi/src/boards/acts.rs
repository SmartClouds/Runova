//! What a person does with boards, as requests: drawn at once where that can be, and undone with the
//! server's reason when it says no.

use super::calendar::moved_to;
use super::form::Draft;
use super::logic::{self, position_at};
use super::model::{
    Attachment, Card, Checklist, Comment, Content, Detail, FILE_BYTES, Field, FieldValue, Hit,
    Import, Item, Items, Label, List, Page, Person, Place, Reaction, Rule, RuleRun, Share, Summary,
    Template,
};
use super::rules;
use super::state::{COMMENTS_A_PAGE, Call, FOUND_A_PAGE, escaped, read};
use super::store::{OpenDetail, drop_field, drop_label, drop_list, put_card, put_list, upsert};
use super::view::*;
use crate::backend::{FileUpload, Refusal};
use crate::engine::{Done, Engine, Runner};
use crate::ops::asking;
use jiff::Timestamp;
use serde_json::{Map, Value, json};
use std::sync::Arc;

fn now() -> String {
    super::time::iso(Timestamp::now())
}

impl PutAt {
    fn place(self) -> Place {
        match self {
            Self::Top => Place::TOP,
            Self::Bottom => Place::default(),
            Self::After { id } => Place::after(id),
        }
    }
}

/// A body with a place in it, when it says one.
fn with_place(mut body: Value, place: Place) -> Value {
    if let (Some(body), Ok(Value::Object(place))) =
        (body.as_object_mut(), serde_json::to_value(place))
    {
        body.extend(place);
    }
    body
}

fn toggle(ids: &mut Vec<i64>, id: i64, on: bool) {
    ids.retain(|each| *each != id);
    if on {
        ids.push(id);
    }
}

fn blank(text: &str) -> Option<&str> {
    Some(text.trim()).filter(|text| !text.is_empty())
}

impl Runner {
    fn refused(&mut self, refusal: Refusal) {
        if let Refusal::Problem { text, .. } = refusal {
            self.view.error = Some(text);
        }
    }

    /// For a thing the person waits for: nothing is drawn before the answer.
    fn boards_wait(&mut self, call: Call, then: impl FnOnce(&mut Runner, Value) + Send + 'static) {
        self.boards.busy += 1;
        self.boards_ask(call, |runner, outcome| {
            runner.boards.busy = runner.boards.busy.saturating_sub(1);
            match outcome {
                Ok(value) => then(runner, value),
                Err(refusal) => runner.refused(refusal),
            }
        });
    }

    fn ask_first(
        &mut self,
        title: &str,
        detail: &str,
        action: &str,
        then: impl FnOnce(&mut Runner) + Send + 'static,
    ) {
        self.ask(asking(title, detail.to_owned(), action), move |runner| {
            then(runner);
            runner.draw_boards();
        });
    }

    /// Without the hub nobody says that our own change came through, so it is read.
    fn after_change(&mut self) {
        if self.feed_events.is_none() {
            self.read_changes();
        }
    }

    /// Changes the open board, and puts in what the server made of it.
    fn change_board(
        &mut self,
        call: Call,
        change: impl Fn(&mut Content) + Send + 'static,
        settle: impl FnOnce(&mut Content, Value) + Send + 'static,
    ) {
        let Some(board) = self.boards.board.as_mut() else {
            return;
        };
        let id = board.id;
        let drawn = board.content.begin(Box::new(change));
        self.boards_ask(call, move |runner, outcome| {
            let Some(board) = runner.boards.board.as_mut().filter(|b| b.id == id) else {
                return;
            };
            match outcome {
                Ok(value) => {
                    board.content.taken(drawn, |content| settle(content, value));
                    runner.after_change();
                }
                Err(refusal) => {
                    board.content.refused(drawn);
                    runner.refused(refusal);
                }
            }
        });
    }

    /// Changes a card wherever it is drawn: on the board, and when it is the open one.
    fn change_card(
        &mut self,
        id: i64,
        call: Call,
        change: impl Fn(&mut Card) + Send + Sync + 'static,
    ) {
        if id < 0 {
            return;
        }
        let change = Arc::new(change);
        let on_board = self.boards.board.as_mut().map(|board| {
            let change = change.clone();
            let drawn = board.content.begin(Box::new(move |content| {
                for card in content.cards.iter_mut().filter(|card| card.id == id) {
                    change(card);
                }
            }));
            (board.id, drawn)
        });
        let open = self.boards.card.as_mut().filter(|card| card.id == id);
        let on_card = open.map(|card| {
            card.detail
                .begin(Box::new(move |open| change(&mut open.detail.card)))
        });
        self.boards_ask(call, move |runner, outcome| {
            let board = runner
                .boards
                .board
                .as_mut()
                .filter(|board| on_board.is_some_and(|(of, _)| of == board.id));
            let drawn = on_board.map(|(_, drawn)| drawn);
            match outcome {
                Ok(value) => {
                    let detail: Option<Detail> = serde_json::from_value(value.clone())
                        .ok()
                        .filter(|detail: &Detail| detail.card.id == id);
                    let card = detail
                        .as_ref()
                        .map(|detail| detail.card.clone())
                        .or_else(|| read::<Card>(value).ok().filter(|card| card.id == id));
                    if let (Some(board), Some(drawn)) = (board, drawn) {
                        let card = card.clone();
                        board.content.taken(drawn, |content| {
                            if let Some(card) = card {
                                put_card(content, card);
                            }
                        });
                    }
                    let open = runner.boards.card.as_mut().filter(|card| card.id == id);
                    if let (Some(open), Some(drawn)) = (open, on_card) {
                        open.detail.taken(drawn, |all| match (detail, card) {
                            (Some(detail), _) => all.detail = detail,
                            (None, Some(card)) => all.detail.card = card,
                            (None, None) => {}
                        });
                    }
                    runner.after_change();
                }
                Err(refusal) => {
                    if let (Some(board), Some(drawn)) = (board, drawn) {
                        board.content.refused(drawn);
                    }
                    let open = runner.boards.card.as_mut().filter(|card| card.id == id);
                    if let (Some(open), Some(drawn)) = (open, on_card) {
                        open.detail.refused(drawn);
                    }
                    runner.refused(refusal);
                }
            }
        });
    }

    /// Changes what only the open card shows: its checklists, files, links and comments.
    fn change_detail(
        &mut self,
        call: Call,
        change: impl Fn(&mut OpenDetail) + Send + 'static,
        settle: impl FnOnce(&mut OpenDetail, Value) + Send + 'static,
    ) {
        let Some(card) = self.boards.card.as_mut() else {
            return;
        };
        let id = card.id;
        let drawn = card.detail.begin(Box::new(change));
        self.boards_ask(call, move |runner, outcome| {
            let Some(card) = runner.boards.card.as_mut().filter(|card| card.id == id) else {
                return;
            };
            match outcome {
                Ok(value) => {
                    card.detail.taken(drawn, |open| settle(open, value));
                    runner.after_change();
                }
                Err(refusal) => {
                    card.detail.refused(drawn);
                    runner.refused(refusal);
                }
            }
        });
    }

    /// The open card's id and whether there is one that can be written on.
    fn on_card(&self) -> Option<i64> {
        self.boards.detail().map(|detail| detail.card.id)
    }

    fn board_id(&self) -> Option<i64> {
        self.boards.content().map(|content| content.board.id)
    }

    pub(crate) fn boards_act(&mut self, intent: BoardIntent) {
        self.view.error = None;
        self.home_act(intent);
        self.draw_boards();
    }

    // ---- Home, work and search

    fn home_act(&mut self, intent: BoardIntent) {
        match intent {
            BoardIntent::Open { place } => {
                self.boards.place = place;
                match place {
                    BoardsPlace::Home => self.load_home(),
                    BoardsPlace::Work => self.load_work(),
                    BoardsPlace::Search => {}
                }
            }
            BoardIntent::Reload => {
                if self.boards.board.is_some() {
                    self.read_board();
                } else {
                    match self.boards.place {
                        BoardsPlace::Home => self.load_home(),
                        BoardsPlace::Work => self.load_work(),
                        BoardsPlace::Search => self.search_cards(1),
                    }
                }
            }
            BoardIntent::OpenBoard { id } => {
                self.boards.card = None;
                self.open_board(id, false);
            }
            BoardIntent::LeaveBoard => {
                self.boards.board = None;
                self.boards.card = None;
                self.load_home();
            }
            BoardIntent::LoadTemplates => {
                self.boards_read(
                    "/board-templates",
                    |runner, found: Option<Items<Template>>| {
                        runner.boards.templates = found.map_or(Vec::new(), |found| found.items);
                    },
                );
            }
            BoardIntent::LoadClosed => {
                self.boards_read(
                    "/boards?state=closed",
                    |runner, found: Option<Items<Summary>>| {
                        runner.boards.closed = found.map(|found| found.items);
                    },
                );
            }
            BoardIntent::CreateBoard {
                team_id,
                name,
                private,
                background,
                template,
            } => {
                let mut body = json!({
                    "teamId": team_id,
                    "name": name.trim(),
                    "visibility": if private { "private" } else { "team" },
                    "background": background,
                });
                match template {
                    Some(key) => body["template"] = json!(key),
                    None => body["lists"] = json!(["To do", "Doing", "Done"]),
                }
                self.boards_wait(Call::post("/boards", body), Self::made_board);
            }
            BoardIntent::StarBoard { id, on } => {
                self.mark_board(id, move |board| board.starred = on);
                let call = Call::switch(format!("/boards/{id}/stars/current"), on);
                self.boards_ask(call, move |runner, outcome| {
                    if let Err(refusal) = outcome {
                        runner.mark_board(id, move |board| board.starred = !on);
                        runner.refused(refusal);
                    }
                });
            }
            BoardIntent::ArrangeBoards { ids } => {
                self.boards.orders.push_back(ids);
                if self.boards.orders.len() == 1 {
                    self.send_order();
                }
            }
            BoardIntent::ClaimBoard { id } => self.ask_first(
                "Take over this board?",
                "You become its admin and can read it. The people on it can see that you did.",
                "Take over",
                move |runner| {
                    let call = Call::press(format!("/boards/{id}/claims"));
                    runner.boards_wait(call, Self::made_board);
                },
            ),
            BoardIntent::ReopenBoard { id } => {
                let call = Call::patch(format!("/boards/{id}"), json!({ "closed": false }));
                self.boards_wait(call, Self::made_board);
            }
            BoardIntent::DeleteBoard { id } => self.ask_first(
                "Delete this board?",
                "Its lists, cards, comments and files go with it. This can't be undone.",
                "Delete the board",
                move |runner| {
                    runner.boards_wait(Call::delete(format!("/boards/{id}")), move |runner, _| {
                        if let Some(closed) = runner.boards.closed.as_mut() {
                            closed.retain(|board| board.id != id);
                        }
                        if runner.boards.board.as_ref().is_some_and(|b| b.id == id) {
                            runner.boards.board = None;
                        }
                        runner.load_home();
                    });
                },
            ),
            BoardIntent::LoadEmails => {
                self.boards_read(
                    "/accounts/me/board-preferences",
                    |runner, all: Option<Value>| {
                        let emails = all.and_then(|all| all["emails"].as_str().map(str::to_owned));
                        runner.boards.emails = emails;
                    },
                );
            }
            BoardIntent::SetEmails { choice } => {
                let before = self.boards.emails.replace(choice.clone());
                let call = Call::put(
                    "/accounts/me/board-preferences",
                    json!({ "emails": choice }),
                );
                self.boards_ask(call, move |runner, outcome| {
                    if let Err(refusal) = outcome {
                        runner.boards.emails = before;
                        runner.refused(refusal);
                    }
                });
            }
            BoardIntent::DismissImportNotes => self.boards.notes = None,
            BoardIntent::Search { query } => {
                self.boards.search.query = query;
                // A moment for the next letter, and then only the last search is sent.
                self.boards.search.serial += 1;
                let serial = self.boards.search.serial;
                let done = self.done_tx.clone();
                tokio::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                    let _ = done.send(Done::Local(Box::new(move |runner: &mut Runner| {
                        if runner.boards.search.serial == serial {
                            runner.search_cards(1);
                            runner.draw_boards();
                        }
                    })));
                });
            }
            BoardIntent::SearchHint { insert } => {
                let query = &self.boards.search.query;
                self.boards.search.query = if logic::has_operator(query, &insert) {
                    logic::remove_operator(query, &insert)
                } else {
                    logic::add_operator(query, &insert)
                };
                if !insert.ends_with(':') {
                    self.search_cards(1);
                }
            }
            BoardIntent::SearchMore => {
                if !self.boards.search.busy {
                    self.search_cards(self.boards.search.page + 1);
                }
            }
            other => self.board_act(other),
        }
    }

    /// Opens a board that was just made, taken over or opened again.
    fn made_board(&mut self, value: Value) {
        match read::<Summary>(value) {
            Ok(board) => {
                if let Some(closed) = self.boards.closed.as_mut() {
                    closed.retain(|each| each.id != board.id);
                }
                self.boards.card = None;
                self.open_board(board.id, false);
                self.load_home();
            }
            Err(refusal) => self.refused(refusal),
        }
    }

    /// One after another, so the last one a person made is the last one the website hears.
    fn send_order(&mut self) {
        let Some(ids) = self.boards.orders.front().cloned() else {
            return;
        };
        let call = Call::put("/accounts/me/board-order", json!({ "boardIds": ids }));
        self.boards_ask(call, move |runner, outcome| {
            runner.boards.orders.pop_front();
            match outcome {
                Ok(_) => {
                    if let Some(boards) = runner.boards.boards.as_mut() {
                        super::draw::arrange(boards, &ids);
                    }
                }
                Err(refusal) => runner.refused(refusal),
            }
            runner.send_order();
        });
    }

    fn mark_board(&mut self, id: i64, mark: impl Fn(&mut Summary)) {
        let home = self.boards.boards.iter_mut().flatten();
        for board in home.filter(|board| board.id == id) {
            mark(board);
        }
        if let Some(open) = self.boards.board.as_mut().filter(|open| open.id == id) {
            open.content.update(|content| mark(&mut content.board));
        }
    }

    // ---- The board

    fn board_act(&mut self, intent: BoardIntent) {
        let Some(id) = self.boards.board.as_ref().map(|board| board.id) else {
            return self.card_act(intent);
        };
        let today = self.boards.clock().today();
        let Some(open) = self.boards.board.as_mut() else {
            return;
        };
        match intent {
            BoardIntent::ShowView { kind } => open.kind = kind,
            BoardIntent::Filter { filter } => open.filter = filter,
            BoardIntent::SortTable { by } => {
                open.down = open.sort == by && !open.down;
                open.sort = by;
            }
            BoardIntent::ShowMonth { by } => {
                let date = super::time::date_of(open.month.unwrap_or(today));
                let (first, next) = super::time::month_days(date.year(), date.month());
                open.month = Some(if by < 0 { first - 1 } else { next });
            }
            BoardIntent::ShowToday => {
                open.month = None;
                open.picked = None;
            }
            BoardIntent::PickDay { day } => open.picked = Some(day),
            BoardIntent::ShowLanes { by, scale } => {
                open.by = by;
                open.scale = scale;
            }
            BoardIntent::ShowPanel { panel } => self.show_panel(panel),
            BoardIntent::MoreHistory => self.read_history(false),
            BoardIntent::EditBoard { name, description } => self.patch_board(
                json!({ "name": name.trim(), "description": blank(&description) }),
                move |board| {
                    board.name = name.trim().to_owned();
                    board.description = blank(&description).map(str::to_owned);
                },
            ),
            BoardIntent::SetBackground { name } => {
                let has_picture = open
                    .content
                    .shown()
                    .is_some_and(|all| all.board.background_file_id.is_some());
                let body = json!({ "background": name });
                if has_picture {
                    self.remove_picture(id);
                }
                self.patch_board(body, move |board| board.background = name.clone());
            }
            BoardIntent::RemovePicture => self.remove_picture(id),
            BoardIntent::SetPrivate { on } => {
                let visibility = if on { "private" } else { "team" };
                self.patch_board(json!({ "visibility": visibility }), move |board| {
                    board.visibility = visibility.to_owned();
                });
            }
            BoardIntent::SetTemplate { on } => {
                self.patch_board(json!({ "isTemplate": on }), move |board| {
                    board.is_template = on;
                });
            }
            BoardIntent::WatchBoard { on } => self.change_board(
                Call::switch(format!("/boards/{id}/watches/current"), on),
                move |content| content.board.watching = on,
                |_, _| {},
            ),
            BoardIntent::CloseBoard => self.ask_first(
                "Close this board?",
                "Nobody can change it any more. You find it under Closed boards, to open it again or delete it.",
                "Close it",
                move |runner| {
                    let call = Call::patch(format!("/boards/{id}"), json!({ "closed": true }));
                    runner.boards_wait(call, |runner, _| {
                        runner.boards.board = None;
                        runner.boards.card = None;
                        runner.boards.closed = None;
                        runner.load_home();
                    });
                },
            ),
            BoardIntent::CopyBoard {
                name,
                team_id,
                cards,
            } => {
                let body = json!({ "name": name.trim(), "teamId": team_id, "cards": cards });
                self.boards_wait(
                    Call::post(format!("/boards/{id}/copies"), body),
                    Self::made_board,
                );
            }
            BoardIntent::SetMember { user_id, role } => self.set_member(id, user_id, role),
            BoardIntent::PressBoardButton { id: rule } => self.press(rule, None),
            BoardIntent::ShareBoard { on } => {
                let call = Call::switch(format!("/boards/{id}/shares/current"), on);
                self.boards_wait(call, move |runner, value| {
                    let Some(open) = runner.boards.board.as_mut() else {
                        return;
                    };
                    open.content.update(|content| content.board.shared = on);
                    open.share = read::<Share>(value).ok().filter(|_| on);
                });
            }
            BoardIntent::ExportBoard { csv } => {
                let name = open
                    .content
                    .shown()
                    .map_or("board".to_owned(), |content| content.board.name.clone());
                let (format, mime) = if csv {
                    ("csv", "text/csv")
                } else {
                    ("json", "application/json")
                };
                self.fetch_file(
                    format!("/boards/{id}/exports/{format}"),
                    format!("{name}.{format}"),
                    mime,
                );
            }
            other => self.list_act(other),
        }
    }

    fn show_panel(&mut self, panel: Option<BoardPanel>) {
        let Some(open) = self.boards.board.as_mut() else {
            return;
        };
        let id = open.id;
        open.panel = panel;
        open.draft = None;
        match panel {
            Some(BoardPanel::Activity) => {
                open.history = Default::default();
                self.read_history(false);
            }
            Some(BoardPanel::Archive) => self.load_archive(),
            Some(BoardPanel::Rules) => self.load_board_rules(),
            Some(BoardPanel::Share) => {
                open.share = None;
                if !open.content.shown().is_some_and(|all| all.board.shared) {
                    return;
                }
                open.share_loading = true;
                let call = Call::get(format!("/boards/{id}/shares/current"));
                self.boards_ask(call, |runner, outcome| {
                    if let Some(open) = runner.boards.board.as_mut() {
                        open.share_loading = false;
                        open.share = outcome.and_then(read::<Share>).ok();
                    }
                });
            }
            None => {}
        }
    }

    fn load_archive(&mut self) {
        let Some(open) = self.boards.board.as_mut() else {
            return;
        };
        let id = open.id;
        open.archive_loading = true;
        self.boards_read(
            format!("/boards/{id}/archived-lists"),
            |runner, found: Option<Items<List>>| {
                if let Some(open) = runner.boards.board.as_mut() {
                    open.archived_lists = found.map_or(Vec::new(), |found| found.items);
                }
            },
        );
        self.boards_read(
            format!("/boards/{id}/archived-cards?page=1&pageSize=100"),
            |runner, found: Option<Page<Card>>| {
                if let Some(open) = runner.boards.board.as_mut() {
                    open.archive_loading = false;
                    open.archived_cards = found.map_or(Vec::new(), |found| found.items);
                }
            },
        );
    }

    fn load_board_rules(&mut self) {
        let Some(open) = self.boards.board.as_mut() else {
            return;
        };
        let id = open.id;
        open.rules_loading = true;
        self.boards_read(
            format!("/boards/{id}/rules"),
            |runner, found: Option<Items<Rule>>| {
                if let Some(open) = runner.boards.board.as_mut() {
                    open.rules_loading = false;
                    open.rules = found.map_or(Vec::new(), |found| found.items);
                }
            },
        );
    }

    fn patch_board(&mut self, body: Value, change: impl Fn(&mut Summary) + Send + 'static) {
        let Some(id) = self.board_id() else {
            return;
        };
        self.change_board(
            Call::patch(format!("/boards/{id}"), body),
            move |content| change(&mut content.board),
            |content, value| {
                if let Ok(board) = read::<Summary>(value) {
                    content.board = board;
                }
            },
        );
    }

    fn remove_picture(&mut self, id: i64) {
        self.change_board(
            Call::delete(format!("/boards/{id}/backgrounds/current")),
            |content| content.board.background_file_id = None,
            |_, _| {},
        );
    }

    fn set_member(&mut self, id: i64, user_id: i64, role: Option<String>) {
        let me = self.active_account() == Some(user_id);
        let path = format!("/boards/{id}/members/{user_id}");
        let call = match &role {
            Some(role) => Call::put(path, json!({ "role": role })),
            None => Call::delete(path),
        };
        self.change_board(
            call,
            move |content| {
                for person in &mut content.people {
                    if person.user_id == user_id {
                        person.board_role.clone_from(&role);
                    }
                }
            },
            |content, value| {
                if let Ok(person) = read::<Person>(value) {
                    let all = &mut content.people;
                    match all.iter_mut().find(|each| each.user_id == person.user_id) {
                        Some(old) => *old = person,
                        None if person.user_id != 0 => all.push(person),
                        None => {}
                    }
                }
            },
        );
        if me {
            // What they may do may have changed with it.
            self.read_changes();
        }
    }

    /// Presses a button a rule made. What it does comes as changes.
    fn press(&mut self, rule: i64, card: Option<i64>) {
        let body = card.map_or(json!({}), |id| json!({ "cardId": id }));
        let call = Call::post(format!("/board-rules/{rule}/runs"), body);
        self.boards_wait(call, |runner, value| {
            let run = read::<RuleRun>(value).unwrap_or_default();
            match run.problem {
                Some(problem) => runner.view.error = Some(problem),
                None => runner.read_changes(),
            }
        });
    }

    // ---- Lists, labels and fields

    fn list_act(&mut self, intent: BoardIntent) {
        let Some(board_id) = self.boards.board.as_ref().map(|board| board.id) else {
            return;
        };
        match intent {
            BoardIntent::AddList { name } => {
                let Some(name) = blank(&name).map(str::to_owned) else {
                    return;
                };
                let local = self.boards.local_id();
                let call = Call::post(
                    format!("/boards/{board_id}/lists"),
                    json!({ "name": name.clone() }),
                );
                self.change_board(
                    call,
                    move |content| {
                        let position = position_at(&content.lists, Place::default(), None);
                        content.lists.push(List {
                            id: local,
                            board_id,
                            name: name.clone(),
                            position,
                            ..List::default()
                        });
                    },
                    move |content, value| {
                        content.lists.retain(|list| list.id != local);
                        if let Ok(list) = read::<List>(value) {
                            put_list(content, list);
                        }
                    },
                );
            }
            BoardIntent::EditList {
                id,
                name,
                color,
                wip_limit,
            } => {
                let body = json!({ "name": name.trim(), "color": color, "wipLimit": wip_limit });
                self.change_list(id, body, move |list| {
                    list.name = name.trim().to_owned();
                    list.color.clone_from(&color);
                    list.wip_limit = wip_limit;
                });
            }
            BoardIntent::MoveList { id, to } => {
                let place = to.place();
                self.change_board(
                    Call::post(
                        format!("/board-lists/{id}/moves"),
                        with_place(json!({}), place),
                    ),
                    move |content| {
                        let position = position_at(&content.lists, place, Some(id));
                        for list in content.lists.iter_mut().filter(|list| list.id == id) {
                            list.position = position;
                        }
                    },
                    settle_list,
                );
            }
            BoardIntent::MoveListToBoard { id, board_id } => self.change_board(
                Call::post(
                    format!("/board-lists/{id}/moves"),
                    json!({ "boardId": board_id }),
                ),
                move |content| drop_list(content, id),
                |_, _| {},
            ),
            BoardIntent::CopyList { id } => {
                let call = Call::post(format!("/board-lists/{id}/copies"), json!({}));
                self.boards_wait(call, |runner, _| runner.read_changes());
            }
            BoardIntent::SortList { id, by } => {
                let call = Call::post(format!("/board-lists/{id}/sorts"), json!({ "by": by }));
                self.boards_wait(call, |runner, _| runner.read_changes());
            }
            BoardIntent::MoveAllCards { id, to_list } => {
                let call = Call::post(
                    format!("/board-lists/{id}/card-moves"),
                    json!({ "toListId": to_list }),
                );
                self.boards_wait(call, |runner, _| runner.read_changes());
            }
            BoardIntent::ArchiveAllCards { id } => self.ask_first(
                "Archive every card in this list?",
                "You can bring them back one by one from the archive.",
                "Archive them",
                move |runner| {
                    runner.change_board(
                        Call::press(format!("/board-lists/{id}/card-archives")),
                        move |content| content.cards.retain(|card| card.list_id != id),
                        |_, _| {},
                    );
                },
            ),
            BoardIntent::ArchiveList { id, on: true } => self.change_board(
                Call::patch(format!("/board-lists/{id}"), json!({ "archived": true })),
                move |content| drop_list(content, id),
                |_, _| {},
            ),
            BoardIntent::ArchiveList { id, on: false } => {
                let call = Call::patch(format!("/board-lists/{id}"), json!({ "archived": false }));
                self.boards_wait(call, move |runner, _| {
                    if let Some(open) = runner.boards.board.as_mut() {
                        open.archived_lists.retain(|list| list.id != id);
                    }
                    runner.read_changes();
                });
            }
            BoardIntent::DeleteList { id } => self.ask_first(
                "Delete this list?",
                "Its cards go with it. This can't be undone.",
                "Delete the list",
                move |runner| {
                    let call = Call::delete(format!("/board-lists/{id}"));
                    runner.boards_wait(call, move |runner, _| {
                        if let Some(open) = runner.boards.board.as_mut() {
                            open.archived_lists.retain(|list| list.id != id);
                        }
                    });
                },
            ),
            BoardIntent::AddLabel { name, color } => self.change_board(
                Call::post(
                    format!("/boards/{board_id}/labels"),
                    json!({ "name": name.trim(), "color": color }),
                ),
                |_| {},
                |content, value| {
                    if let Ok(label) = read::<Label>(value) {
                        upsert(&mut content.labels, label);
                    }
                },
            ),
            BoardIntent::EditLabel { id, name, color } => self.change_board(
                Call::patch(
                    format!("/board-labels/{id}"),
                    json!({ "name": name.trim(), "color": color.clone() }),
                ),
                move |content| {
                    for label in content.labels.iter_mut().filter(|label| label.id == id) {
                        label.name = name.trim().to_owned();
                        label.color.clone_from(&color);
                    }
                },
                |content, value| {
                    if let Ok(label) = read::<Label>(value) {
                        upsert(&mut content.labels, label);
                    }
                },
            ),
            BoardIntent::DeleteLabel { id } => self.ask_first(
                "Delete this label?",
                "It comes off every card that has it.",
                "Delete the label",
                move |runner| {
                    runner.change_board(
                        Call::delete(format!("/board-labels/{id}")),
                        move |content| drop_label(content, id),
                        |_, _| {},
                    );
                },
            ),
            BoardIntent::AddField {
                name,
                kind,
                options,
                on_card,
            } => {
                let mut body = json!({ "name": name.trim(), "type": kind, "onCard": on_card });
                if kind == "select" {
                    let options = options.iter().filter_map(|name| blank(name));
                    body["options"] = options.map(|name| json!({ "name": name })).collect();
                }
                self.change_board(
                    Call::post(format!("/boards/{board_id}/fields"), body),
                    |_| {},
                    settle_field,
                );
            }
            BoardIntent::EditField {
                id,
                name,
                options,
                on_card,
            } => {
                let mut body = json!({ "name": name.trim(), "onCard": on_card });
                if !options.is_empty() {
                    body["options"] = options
                        .iter()
                        .filter(|option| blank(&option.label).is_some())
                        .map(|option| {
                            let mut each = json!({
                                "name": option.label.trim(),
                                "color": option.color,
                            });
                            // Without its id a choice is a new one, and cards lose the old.
                            if !option.value.is_empty() {
                                each["id"] = json!(option.value);
                            }
                            each
                        })
                        .collect();
                }
                self.change_board(
                    Call::patch(format!("/board-fields/{id}"), body),
                    move |content| {
                        for field in content.fields.iter_mut().filter(|field| field.id == id) {
                            field.name = name.trim().to_owned();
                            field.on_card = on_card;
                        }
                    },
                    settle_field,
                );
            }
            BoardIntent::DeleteField { id } => self.ask_first(
                "Delete this field?",
                "What the cards say in it is gone with it.",
                "Delete the field",
                move |runner| {
                    runner.change_board(
                        Call::delete(format!("/board-fields/{id}")),
                        move |content| drop_field(content, id),
                        |_, _| {},
                    );
                },
            ),
            other => self.rule_act(board_id, other),
        }
    }

    fn change_list(&mut self, id: i64, body: Value, change: impl Fn(&mut List) + Send + 'static) {
        self.change_board(
            Call::patch(format!("/board-lists/{id}"), body),
            move |content| {
                for list in content.lists.iter_mut().filter(|list| list.id == id) {
                    change(list);
                }
            },
            settle_list,
        );
    }

    // ---- Rules

    fn rule_act(&mut self, board_id: i64, intent: BoardIntent) {
        let zone = self.boards.clock().zone_name();
        let Some(open) = self.boards.board.as_mut() else {
            return;
        };
        let Some(content) = open.content.shown() else {
            // A card can be opened before its board is here.
            return self.card_act(intent);
        };
        match intent {
            BoardIntent::StartRule { ready } => {
                let picked = ready.and_then(|at| {
                    rules::ready_rules(content, &zone)
                        .into_iter()
                        .nth(at as usize)
                });
                open.draft = Some(match picked {
                    Some(ready) => Draft {
                        name: ready.name,
                        rule: ready.rule,
                        ..Draft::default()
                    },
                    None => Draft::new(content, &zone),
                });
            }
            BoardIntent::EditRule { id } => {
                open.draft = open.rules.iter().find(|rule| rule.id == id).map(Draft::of);
            }
            BoardIntent::CancelRule => open.draft = None,
            BoardIntent::SaveRule => self.save_rule(board_id),
            BoardIntent::EnableRule { id, on } => {
                for rule in open.rules.iter_mut().filter(|rule| rule.id == id) {
                    rule.enabled = on;
                }
                let call = Call::patch(format!("/board-rules/{id}"), json!({ "enabled": on }));
                self.boards_ask(call, |runner, outcome| {
                    if let Err(refusal) = outcome {
                        runner.refused(refusal);
                    }
                    runner.load_board_rules();
                });
            }
            BoardIntent::DeleteRule { id } => self.ask_first(
                "Delete this rule?",
                "It stops running at once. What it did stays as it is.",
                "Delete the rule",
                move |runner| {
                    let call = Call::delete(format!("/board-rules/{id}"));
                    runner.boards_wait(call, |runner, _| runner.load_board_rules());
                },
            ),
            BoardIntent::ShowRuns { id } => {
                open.runs_of = id;
                open.runs.clear();
                if let Some(id) = id {
                    self.boards_read(
                        format!("/board-rules/{id}/runs?page=1&pageSize=50"),
                        move |runner, found: Option<Page<RuleRun>>| {
                            let open = runner.boards.board.as_mut();
                            if let Some(open) = open.filter(|open| open.runs_of == Some(id)) {
                                open.runs = found.map_or(Vec::new(), |found| found.items);
                            }
                        },
                    );
                }
            }
            other => {
                let Some(draft) = open.draft.as_mut() else {
                    return self.card_act(other);
                };
                draft.refused = None;
                match other {
                    BoardIntent::NameRule { name } => draft.name = name,
                    BoardIntent::PickRuleKind { role, index, kind } => {
                        draft.pick(role, index, &kind, content, &zone);
                    }
                    BoardIntent::AddRulePart { role } => draft.add(role, content, &zone),
                    BoardIntent::RemoveRulePart { role, index } => draft.remove(role, index),
                    BoardIntent::SetRuleField {
                        role,
                        index,
                        key,
                        value,
                    } => draft.set(role, index, &key, &value),
                    BoardIntent::TurnCondition { index, not } => draft.turn(index, not),
                    other => self.card_act(other),
                }
            }
        }
    }

    fn save_rule(&mut self, board_id: i64) {
        let Some(draft) = self
            .boards
            .board
            .as_mut()
            .and_then(|open| open.draft.as_mut())
        else {
            return;
        };
        draft.tried = true;
        let Ok(body) = draft.body() else {
            return;
        };
        draft.saving = true;
        let call = match draft.id {
            Some(id) => Call::patch(format!("/board-rules/{id}"), body),
            None => Call::post(format!("/boards/{board_id}/rules"), body),
        };
        self.boards_ask(call, |runner, outcome| {
            let Some(open) = runner.boards.board.as_mut() else {
                return;
            };
            match outcome {
                Ok(_) => {
                    open.draft = None;
                    runner.load_board_rules();
                    // A button it made is on the board.
                    runner.read_changes();
                }
                Err(Refusal::Problem { text, .. }) => {
                    if let Some(draft) = open.draft.as_mut() {
                        draft.saving = false;
                        draft.refused = Some(text);
                    }
                }
                Err(Refusal::SignedOut) => {}
            }
        });
    }

    // ---- Cards

    fn card_act(&mut self, intent: BoardIntent) {
        match intent {
            BoardIntent::AddCard {
                list_id,
                title,
                top,
            } => self.add_card(list_id, &title, top),
            BoardIntent::OpenCard { id } => self.open_card(id),
            BoardIntent::LeaveCard => self.leave_card(),
            BoardIntent::CompleteCard { id, done } => {
                if let Some(work) = self.boards.work.as_mut() {
                    work.cards.retain(|hit| hit.card.id != id || !done);
                }
                let at = now();
                let body = json!({ "completed": done });
                self.change_card(id, Call::patch(format!("/cards/{id}"), body), move |card| {
                    card.completed_at = done.then(|| at.clone());
                });
            }
            BoardIntent::MoveCard { id, list_id, to } => self.move_card(id, list_id, to.place()),
            BoardIntent::PutOnDay { id, day } => {
                let clock = self.boards.clock();
                let change = self
                    .boards
                    .card_row(id)
                    .and_then(|card| moved_to(card, day, &clock));
                let Some(change) = change else {
                    return;
                };
                let body = serde_json::to_value(&change).unwrap_or_default();
                self.change_card(id, Call::patch(format!("/cards/{id}"), body), move |card| {
                    if change.start_at.is_some() {
                        card.start_at.clone_from(&change.start_at);
                    }
                    if change.due_at.is_some() {
                        card.due_at.clone_from(&change.due_at);
                    }
                });
            }
            BoardIntent::ArchiveCard { id, on } => self.archive_card(id, on),
            BoardIntent::DeleteCard { id } => self.ask_first(
                "Delete this card?",
                "Its checklists, comments and files go with it. This can't be undone.",
                "Delete the card",
                move |runner| {
                    runner.boards_wait(Call::delete(format!("/cards/{id}")), move |runner, _| {
                        if let Some(open) = runner.boards.board.as_mut() {
                            open.archived_cards.retain(|card| card.id != id);
                        }
                        if runner
                            .boards
                            .card
                            .as_ref()
                            .is_some_and(|card| card.id == id)
                        {
                            runner.leave_card();
                        }
                    });
                },
            ),
            BoardIntent::CopyCard { id, title, list_id } => {
                let body = json!({ "listId": list_id, "title": blank(&title) });
                let call = Call::post(format!("/cards/{id}/copies"), body);
                self.boards_wait(call, |runner, value| {
                    if let (Ok(card), Some(open)) =
                        (read::<Card>(value), runner.boards.board.as_mut())
                    {
                        open.content.update(|content| put_card(content, card));
                        runner.view.notice = Some("The copy is on the board.".to_owned());
                    }
                });
            }
            BoardIntent::LabelCard { id, label_id, on } => {
                let call = Call::switch(format!("/cards/{id}/labels/{label_id}"), on);
                self.change_card(id, call, move |card| {
                    toggle(&mut card.label_ids, label_id, on)
                });
            }
            BoardIntent::AssignCard { id, user_id, on } => {
                let call = Call::switch(format!("/cards/{id}/members/{user_id}"), on);
                self.change_card(id, call, move |card| {
                    toggle(&mut card.member_ids, user_id, on)
                });
            }
            BoardIntent::LoadTarget { board_id } => {
                self.boards.target = None;
                self.boards_read(
                    format!("/boards/{board_id}"),
                    move |runner, found: Option<Content>| {
                        runner.boards.target = found.map(|content| {
                            let lists = content.lists.into_iter();
                            let open = lists.filter(|list| list.archived_at.is_none());
                            (board_id, open.collect())
                        });
                    },
                );
            }
            BoardIntent::MoveCardToBoard { id, list_id } => {
                let call = Call::post(format!("/cards/{id}/moves"), json!({ "listId": list_id }));
                self.boards_wait(call, move |runner, _| {
                    if let Some(open) = runner.boards.board.as_mut() {
                        open.content
                            .update(|content| content.cards.retain(|card| card.id != id));
                    }
                    runner.leave_card();
                    runner.view.notice = Some("The card is on the other board.".to_owned());
                });
            }
            // An item can be ticked from My work, where no card is open.
            BoardIntent::TickItem { id, on } if self.boards.card.is_none() => {
                let items = self.boards.work.as_mut().map(|work| &mut work.items);
                if let Some(items) = items {
                    items.retain(|item| item.id != id || !on);
                }
                let call = Call::patch(format!("/checklist-items/{id}"), json!({"completed": on}));
                self.boards_ask(call, |runner, outcome| {
                    if let Err(refusal) = outcome {
                        runner.refused(refusal);
                        runner.load_work();
                    }
                });
            }
            other => {
                if let Some(id) = self.on_card() {
                    self.detail_act(id, other);
                }
            }
        }
    }

    fn add_card(&mut self, list_id: i64, title: &str, top: bool) {
        let Some(title) = blank(title).map(str::to_owned) else {
            return;
        };
        let Some(board_id) = self.board_id() else {
            return;
        };
        let local = self.boards.local_id();
        let at = now();
        let place = if top { Place::TOP } else { Place::default() };
        let body = with_place(json!({ "title": title.clone() }), place);
        self.change_board(
            Call::post(format!("/board-lists/{list_id}/cards"), body),
            move |content| {
                let own = content.cards.iter().filter(|card| card.list_id == list_id);
                let position = position_at(own, place, None);
                content.cards.push(Card {
                    id: local,
                    board_id,
                    list_id,
                    title: title.clone(),
                    position,
                    created_at: at.clone(),
                    updated_at: at.clone(),
                    ..Card::default()
                });
            },
            move |content, value| {
                content.cards.retain(|card| card.id != local);
                if let Ok(card) = read::<Card>(value) {
                    put_card(content, card);
                }
            },
        );
    }

    fn move_card(&mut self, id: i64, list_id: i64, place: Place) {
        let Some(content) = self.boards.content() else {
            return;
        };
        let own = content.cards.iter().filter(|card| card.list_id == list_id);
        let position = position_at(own, place, Some(id));
        let body = with_place(json!({ "listId": list_id }), place);
        let call = Call::post(format!("/cards/{id}/moves"), body);
        self.change_card(id, call, move |card| {
            card.list_id = list_id;
            card.position = position;
        });
    }

    fn archive_card(&mut self, id: i64, on: bool) {
        let at = now();
        let call = Call::patch(format!("/cards/{id}"), json!({ "archived": on }));
        if on {
            // Off the board at once, also when it is not the open one.
            if let Some(open) = self.boards.board.as_mut() {
                open.content
                    .update(|content| content.cards.retain(|card| card.id != id));
            }
            self.change_card(id, call, move |card| card.archived_at = Some(at.clone()));
            return;
        }
        self.boards_wait(call, move |runner, value| {
            if let Some(open) = runner.boards.board.as_mut() {
                open.archived_cards.retain(|card| card.id != id);
            }
            if let Ok(detail) = read::<Detail>(value) {
                runner.put_detail(detail);
            }
            runner.read_changes();
        });
    }

    // ---- The open card

    fn save_text(&mut self, id: i64, title: bool, text: String) {
        let Some(detail) = self.boards.detail() else {
            return;
        };
        let field = if title { "title" } else { "description" };
        let value = if title {
            match blank(&text) {
                Some(title) => json!(title),
                None => return,
            }
        } else {
            json!(Some(&text).filter(|text| !text.trim().is_empty()))
        };
        let call = Call::patch(format!("/cards/{id}"), json!({ field: value.clone() }))
            .made_to(&detail.version);
        let Some(card) = self.boards.card.as_mut() else {
            return;
        };
        let shown = value.as_str().map(str::to_owned);
        let drawn = card.detail.begin(Box::new(move |open| {
            if title {
                open.detail.card.title = shown.clone().unwrap_or_default();
            } else {
                open.detail.description.clone_from(&shown);
            }
        }));
        self.boards_ask(call, move |runner, outcome| {
            let Some(card) = runner.boards.card.as_mut().filter(|card| card.id == id) else {
                return;
            };
            match outcome.and_then(read::<Detail>) {
                Ok(detail) => {
                    let row = detail.card.clone();
                    card.detail.taken(drawn, |open| open.detail = detail);
                    if let Some(board) = runner.boards.board.as_mut() {
                        board.content.update(|content| put_card(content, row));
                    }
                    runner.after_change();
                }
                Err(Refusal::Problem { status: 412, .. }) => {
                    card.detail.refused(drawn);
                    runner.read_conflict(id, title, text);
                }
                Err(refusal) => {
                    card.detail.refused(drawn);
                    runner.refused(refusal);
                }
            }
        });
    }

    /// Someone was faster. Their text is read, and the person chooses.
    fn read_conflict(&mut self, id: i64, title: bool, mine: String) {
        self.boards_ask(Call::get(format!("/cards/{id}")), move |runner, outcome| {
            let Ok(detail) = outcome.and_then(read::<Detail>) else {
                return;
            };
            let theirs = if title {
                detail.card.title.clone()
            } else {
                detail.description.clone().unwrap_or_default()
            };
            runner.put_detail(detail);
            // The other change may have been to the other text, or to the same words.
            let conflict = (theirs != mine).then_some(TextConflictView {
                title,
                mine,
                theirs,
            });
            if let Some(card) = runner.boards.card.as_mut().filter(|card| card.id == id) {
                card.conflict = conflict;
            }
        });
    }

    fn patch_detail(
        &mut self,
        id: i64,
        body: Value,
        change: impl Fn(&mut Detail) + Send + 'static,
    ) {
        self.change_detail(
            Call::patch(format!("/cards/{id}"), body),
            move |open| change(&mut open.detail),
            |open, value| {
                if let Ok(detail) = read::<Detail>(value) {
                    open.detail = detail;
                }
            },
        );
    }

    fn detail_act(&mut self, id: i64, intent: BoardIntent) {
        match intent {
            BoardIntent::SaveTitle { text } => self.save_text(id, true, text),
            BoardIntent::SaveDescription { text } => self.save_text(id, false, text),
            BoardIntent::Resolve { text } => {
                let card = self.boards.card.as_mut();
                let conflict = card.and_then(|card| card.conflict.take());
                if let (Some(conflict), Some(text)) = (conflict, text) {
                    self.save_text(id, conflict.title, text);
                }
            }
            BoardIntent::SetDates {
                start_date,
                due_date,
                due_time,
                remind_minutes,
                repeat_unit,
                repeat_every,
            } => {
                let clock = self.boards.clock();
                let due = clock.from_fields(&due_date, &due_time);
                let start = clock.from_fields(&start_date, "00:00");
                if let (Some(start), Some(due)) = (&start, &due)
                    && start > due
                {
                    self.view.error = Some("The card would be due before it starts.".to_owned());
                    return;
                }
                let mut body = Map::new();
                body.insert("startAt".to_owned(), json!(start));
                body.insert("dueAt".to_owned(), json!(due));
                // Both hang on a due date, and the server refuses them without one.
                let repeat = repeat_unit.filter(|_| due.is_some()).map(|unit| {
                    json!({
                        "unit": unit,
                        "every": repeat_every.clamp(1, 99),
                        "offsetMinutes": clock.offset_minutes(),
                    })
                });
                let remind = remind_minutes.filter(|_| due.is_some());
                body.insert("remindMinutes".to_owned(), json!(remind));
                body.insert("repeat".to_owned(), json!(repeat));
                self.change_card(
                    id,
                    Call::patch(format!("/cards/{id}"), Value::Object(body)),
                    move |card| {
                        card.start_at.clone_from(&start);
                        card.due_at.clone_from(&due);
                    },
                );
            }
            BoardIntent::SetCover { color } => {
                let body = json!({ "coverColor": color.clone(), "coverFileId": null });
                self.change_card(id, Call::patch(format!("/cards/{id}"), body), move |card| {
                    card.cover_color.clone_from(&color);
                    card.cover_file_id = None;
                });
            }
            BoardIntent::SetCoverFile { attachment_id } => {
                let body = json!({ "coverFileId": attachment_id });
                self.change_card(id, Call::patch(format!("/cards/{id}"), body), move |card| {
                    card.cover_file_id = Some(attachment_id);
                });
            }
            BoardIntent::SetLocation { text } => {
                let place = blank(&text).map(str::to_owned);
                let body = json!({ "location": place.clone() });
                self.patch_detail(id, body, move |detail| {
                    detail.card.location.clone_from(&place);
                });
            }
            BoardIntent::SetCardTemplate { on } => {
                let body = json!({ "isTemplate": on });
                self.change_card(id, Call::patch(format!("/cards/{id}"), body), move |card| {
                    card.is_template = on;
                });
            }
            BoardIntent::SetField { field_id, value } => {
                let value = value.filter(|value| !value.trim().is_empty());
                let call = Call::put(
                    format!("/cards/{id}/fields/{field_id}"),
                    json!({ "value": value.clone() }),
                );
                self.change_card(id, call, move |card| {
                    card.fields.retain(|each| each.field_id != field_id);
                    card.fields
                        .extend(value.clone().map(|value| FieldValue { field_id, value }));
                });
            }
            BoardIntent::VoteCard { on } => {
                let me = self.active_account().unwrap_or(0);
                self.change_detail(
                    Call::switch(format!("/cards/{id}/votes/current"), on),
                    move |open| {
                        toggle(&mut open.detail.voter_ids, me, on);
                        open.detail.card.votes = open.detail.voter_ids.len() as u32;
                    },
                    |_, _| {},
                );
            }
            BoardIntent::WatchCard { on } => self.change_detail(
                Call::switch(format!("/cards/{id}/watches/current"), on),
                move |open| open.detail.watching = on,
                |_, _| {},
            ),
            BoardIntent::PressCardButton { id: rule } => {
                self.press(rule, Some(id));
            }
            BoardIntent::ShowCardHistory { on } => {
                if let Some(card) = self.boards.card.as_mut() {
                    let more = card.history.is_some();
                    if !on {
                        card.history = None;
                    } else if !more || card.history.as_ref().is_some_and(|h| !h.loading) {
                        self.read_history(true);
                    }
                }
            }
            BoardIntent::FindCards { query } => {
                self.boards.found_serial += 1;
                let serial = self.boards.found_serial;
                let Some(query) = blank(&query) else {
                    self.boards.found.clear();
                    return;
                };
                let path = format!("/cards?q={}&page=1&pageSize={FOUND_A_PAGE}", escaped(query));
                self.boards_read(path, move |runner, found: Option<Page<Hit>>| {
                    if runner.boards.found_serial == serial {
                        let hits = found.map_or(Vec::new(), |found| found.items);
                        runner.boards.found =
                            hits.into_iter().filter(|hit| hit.card.id != id).collect();
                    }
                });
            }
            BoardIntent::Relate { card_id, kind } => {
                self.boards.found.clear();
                // "Blocked by" is the same relation from the other card.
                let (from, to, kind) = if kind == "blocked-by" {
                    (card_id, id, "blocks".to_owned())
                } else {
                    (id, card_id, kind)
                };
                let call = Call::put(
                    format!("/cards/{from}/relations/{to}"),
                    json!({ "kind": kind }),
                );
                self.boards_wait(call, |runner, _| runner.read_card());
            }
            BoardIntent::Unrelate { card_id } => self.change_detail(
                Call::delete(format!("/cards/{id}/relations/{card_id}")),
                move |open| {
                    open.detail
                        .relations
                        .retain(|relation| relation.card_id != card_id);
                },
                |_, _| {},
            ),
            other => self.checklist_act(id, other),
        }
    }

    fn checklist_act(&mut self, id: i64, intent: BoardIntent) {
        match intent {
            BoardIntent::AddChecklist { name } => {
                let name = blank(&name).unwrap_or("Checklist").to_owned();
                self.change_detail(
                    Call::post(format!("/cards/{id}/checklists"), json!({ "name": name })),
                    |_| {},
                    |open, value| {
                        if let Ok(list) = read::<Checklist>(value) {
                            upsert(&mut open.detail.checklists, list);
                        }
                    },
                );
            }
            BoardIntent::RenameChecklist { id, name } => {
                let Some(name) = blank(&name).map(str::to_owned) else {
                    return;
                };
                self.change_detail(
                    Call::patch(format!("/checklists/{id}"), json!({ "name": name.clone() })),
                    move |open| {
                        for list in &mut open.detail.checklists {
                            if list.id == id {
                                list.name.clone_from(&name);
                            }
                        }
                    },
                    |_, _| {},
                );
            }
            BoardIntent::DeleteChecklist { id } => self.ask_first(
                "Delete this checklist?",
                "Its items go with it.",
                "Delete it",
                move |runner| {
                    runner.change_detail(
                        Call::delete(format!("/checklists/{id}")),
                        move |open| open.detail.checklists.retain(|list| list.id != id),
                        |_, _| {},
                    );
                },
            ),
            BoardIntent::AddItem { checklist_id, text } => {
                let Some(text) = blank(&text).map(str::to_owned) else {
                    return;
                };
                let local = self.boards.local_id();
                self.change_detail(
                    Call::post(
                        format!("/checklists/{checklist_id}/items"),
                        json!({ "text": text.clone() }),
                    ),
                    move |open| {
                        for list in &mut open.detail.checklists {
                            if list.id == checklist_id {
                                let position = position_at(&list.items, Place::default(), None);
                                list.items.push(Item {
                                    id: local,
                                    checklist_id,
                                    text: text.clone(),
                                    position,
                                    ..Item::default()
                                });
                            }
                        }
                    },
                    move |open, value| {
                        for list in &mut open.detail.checklists {
                            list.items.retain(|item| item.id != local);
                        }
                        settle_item(open, value);
                    },
                );
            }
            BoardIntent::TickItem { id, on } => {
                let at = now();
                self.change_item(id, json!({ "completed": on }), move |item| {
                    item.completed_at = on.then(|| at.clone());
                });
            }
            BoardIntent::EditItem { id, text } => {
                let Some(text) = blank(&text).map(str::to_owned) else {
                    return;
                };
                self.change_item(id, json!({ "text": text.clone() }), move |item| {
                    item.text.clone_from(&text);
                });
            }
            BoardIntent::AssignItem { id, user_id } => {
                self.change_item(id, json!({ "assigneeId": user_id }), move |item| {
                    item.assignee_id = user_id;
                });
            }
            BoardIntent::DateItem { id, date, time } => {
                let due = self.boards.clock().from_fields(&date, &time);
                self.change_item(id, json!({ "dueAt": due.clone() }), move |item| {
                    item.due_at.clone_from(&due);
                });
            }
            BoardIntent::MoveItem { id, to } => {
                let place = to.place();
                self.change_detail(
                    Call::post(
                        format!("/checklist-items/{id}/moves"),
                        with_place(json!({}), place),
                    ),
                    move |open| {
                        let lists = open.detail.checklists.iter_mut();
                        for list in lists.filter(|l| l.items.iter().any(|item| item.id == id)) {
                            let position = position_at(&list.items, place, Some(id));
                            for item in list.items.iter_mut().filter(|item| item.id == id) {
                                item.position = position;
                            }
                        }
                    },
                    settle_item,
                );
            }
            BoardIntent::ItemToCard { id } => {
                let call = Call::press(format!("/checklist-items/{id}/cards"));
                self.change_detail(
                    call,
                    move |open| {
                        for list in &mut open.detail.checklists {
                            list.items.retain(|item| item.id != id);
                        }
                    },
                    |_, _| {},
                );
                self.view.notice = Some("It is a card of its own now.".to_owned());
            }
            BoardIntent::DeleteItem { id } => self.change_detail(
                Call::delete(format!("/checklist-items/{id}")),
                move |open| {
                    for list in &mut open.detail.checklists {
                        list.items.retain(|item| item.id != id);
                    }
                },
                |_, _| {},
            ),
            other => self.talk_act(id, other),
        }
    }

    fn change_item(&mut self, id: i64, body: Value, change: impl Fn(&mut Item) + Send + 'static) {
        self.change_detail(
            Call::patch(format!("/checklist-items/{id}"), body),
            move |open| {
                let items = open.detail.checklists.iter_mut().flat_map(|l| &mut l.items);
                for item in items.filter(|item| item.id == id) {
                    change(item);
                }
            },
            settle_item,
        );
    }

    /// Comments, links and files.
    fn talk_act(&mut self, id: i64, intent: BoardIntent) {
        match intent {
            BoardIntent::AddComment { text } => {
                let Some(written) = blank(&text) else {
                    return;
                };
                let people = self.boards.content().map(|all| all.people.clone());
                let people = people.unwrap_or_default();
                let text = logic::encode_mentions(written, &people);
                let me = self.active_account().unwrap_or(0);
                let name = people.iter().find(|person| person.user_id == me);
                let name = name.map(|person| person.display_name.clone());
                let local = self.boards.local_id();
                let at = now();
                self.change_detail(
                    Call::post(
                        format!("/cards/{id}/comments"),
                        json!({ "text": text.clone() }),
                    ),
                    move |open| {
                        open.comments.insert(
                            0,
                            Comment {
                                id: local,
                                card_id: id,
                                author_id: Some(me),
                                author_name: name.clone(),
                                text: text.clone(),
                                created_at: at.clone(),
                                ..Comment::default()
                            },
                        );
                        open.total_comments += 1;
                    },
                    move |open, value| {
                        open.comments.retain(|comment| comment.id != local);
                        if let Ok(comment) = read::<Comment>(value) {
                            open.comments.retain(|each| each.id != comment.id);
                            open.comments.insert(0, comment);
                        }
                    },
                );
            }
            BoardIntent::EditComment { id, text } => {
                let Some(written) = blank(&text) else {
                    return;
                };
                let people = self.boards.content().map(|all| all.people.as_slice());
                let text = logic::encode_mentions(written, people.unwrap_or_default());
                self.change_detail(
                    Call::patch(
                        format!("/card-comments/{id}"),
                        json!({ "text": text.clone() }),
                    ),
                    move |open| {
                        for comment in open.comments.iter_mut().filter(|c| c.id == id) {
                            comment.text.clone_from(&text);
                        }
                    },
                    |open, value| {
                        if let Ok(comment) = read::<Comment>(value) {
                            upsert(&mut open.comments, comment);
                        }
                    },
                );
            }
            BoardIntent::DeleteComment { id } => self.ask_first(
                "Delete this comment?",
                "This can't be undone.",
                "Delete it",
                move |runner| {
                    runner.change_detail(
                        Call::delete(format!("/card-comments/{id}")),
                        move |open| {
                            open.comments.retain(|comment| comment.id != id);
                            open.total_comments = open.total_comments.saturating_sub(1);
                        },
                        |_, _| {},
                    );
                },
            ),
            BoardIntent::React {
                comment_id,
                name,
                on,
            } => {
                let me = self.active_account().unwrap_or(0);
                let call =
                    Call::switch(format!("/card-comments/{comment_id}/reactions/{name}"), on);
                self.change_detail(
                    call,
                    move |open| {
                        let comments = open.comments.iter_mut();
                        for comment in comments.filter(|comment| comment.id == comment_id) {
                            let all = &mut comment.reactions;
                            match all.iter_mut().find(|given| given.name == name) {
                                Some(given) => toggle(&mut given.user_ids, me, on),
                                None if on => all.push(Reaction {
                                    name: name.clone(),
                                    user_ids: vec![me],
                                }),
                                None => {}
                            }
                        }
                    },
                    |_, _| {},
                );
            }
            BoardIntent::MoreComments => {
                if let Some(card) = self.boards.card.as_mut() {
                    card.pages += 1;
                    let page = card.pages;
                    self.read_comments(page, COMMENTS_A_PAGE);
                }
            }
            BoardIntent::AddLink { url, name } => {
                let url = url.trim();
                let url = if url.contains("://") {
                    url.to_owned()
                } else {
                    format!("https://{url}")
                };
                self.change_detail(
                    Call::post(
                        format!("/cards/{id}/links"),
                        json!({ "url": url, "name": blank(&name) }),
                    ),
                    |_| {},
                    settle_attachment,
                );
            }
            BoardIntent::RenameAttachment { id, name } => {
                let Some(name) = blank(&name).map(str::to_owned) else {
                    return;
                };
                self.change_detail(
                    Call::patch(
                        format!("/card-attachments/{id}"),
                        json!({ "name": name.clone() }),
                    ),
                    move |open| {
                        for file in &mut open.detail.attachments {
                            if file.id == id {
                                file.name.clone_from(&name);
                            }
                        }
                    },
                    settle_attachment,
                );
            }
            BoardIntent::DeleteAttachment { id } => self.ask_first(
                "Remove this from the card?",
                "A file is deleted. This can't be undone.",
                "Remove it",
                move |runner| {
                    runner.change_detail(
                        Call::delete(format!("/card-attachments/{id}")),
                        move |open| open.detail.attachments.retain(|file| file.id != id),
                        |_, _| {},
                    );
                },
            ),
            BoardIntent::FetchAttachment { id } => {
                let detail = self.boards.detail();
                let name = detail
                    .and_then(|detail| detail.attachments.iter().find(|file| file.id == id))
                    .map_or("file".to_owned(), |file| file.name.clone());
                self.fetch_file(
                    format!("/card-attachments/{id}/downloads"),
                    name,
                    "application/octet-stream",
                );
            }
            _ => {}
        }
    }

    // ---- Files

    fn fetch_file(&mut self, path: String, name: String, mime: &'static str) {
        self.boards.busy += 1;
        let backend = self.deps_backend();
        let done = self.done_tx.clone();
        let generation = self.accounts.generation;
        tokio::spawn(async move {
            let outcome = backend.download(&format!("/api/v1{path}")).await;
            let _ = done.send(Done::Local(Box::new(move |runner: &mut Runner| {
                runner.boards_answered(generation, outcome, |runner, outcome| {
                    runner.boards.busy = runner.boards.busy.saturating_sub(1);
                    match outcome {
                        Ok(file) => {
                            let serial = runner.boards.file.as_ref().map_or(0, |f| f.serial) + 1;
                            runner
                                .pictures
                                .lock()
                                .expect("pictures")
                                .put_file(file.bytes);
                            runner.boards.file = Some(BoardFileView {
                                serial,
                                name: file.name.unwrap_or(name),
                                mime: mime.to_owned(),
                            });
                        }
                        Err(refusal) => runner.refused(refusal),
                    }
                });
            })));
        });
    }

    fn send_file(
        &mut self,
        method: &'static str,
        path: String,
        file: FileUpload,
        then: impl FnOnce(&mut Runner, Result<Value, Refusal>) + Send + 'static,
    ) {
        self.view.error = None;
        if file.bytes.len() > FILE_BYTES {
            let refusal = Refusal::Problem {
                status: 413,
                text: "That file is larger than 25 MB.".to_owned(),
            };
            then(self, Err(refusal));
            self.draw_boards();
            return;
        }
        let backend = self.deps_backend();
        let done = self.done_tx.clone();
        let generation = self.accounts.generation;
        tokio::spawn(async move {
            let path = format!("/api/v1{path}");
            let outcome = backend.upload(method, &path, file).await;
            let _ = done.send(Done::Local(Box::new(move |runner: &mut Runner| {
                runner.boards_answered(generation, outcome, then);
            })));
        });
        self.draw_boards();
    }

    fn attach_file(&mut self, file: FileUpload) {
        let Some(id) = self.on_card() else {
            return;
        };
        if let Some(card) = self.boards.card.as_mut() {
            card.uploading = Some(file.name.clone());
        }
        self.send_file(
            "POST",
            format!("/cards/{id}/files"),
            file,
            move |runner, outcome| {
                let Some(card) = runner.boards.card.as_mut().filter(|card| card.id == id) else {
                    return;
                };
                card.uploading = None;
                match outcome {
                    Ok(value) => {
                        card.detail.update(|open| settle_attachment(open, value));
                        runner.after_change();
                    }
                    Err(refusal) => runner.refused(refusal),
                }
            },
        );
    }

    fn set_picture(&mut self, file: FileUpload) {
        let Some(id) = self.board_id() else {
            return;
        };
        self.boards.busy += 1;
        let path = format!("/boards/{id}/backgrounds/current");
        self.send_file("PUT", path, file, |runner, outcome| {
            runner.boards.busy = runner.boards.busy.saturating_sub(1);
            match outcome.and_then(read::<Summary>) {
                Ok(board) => {
                    if let Some(open) = runner.boards.board.as_mut() {
                        open.content.update(|content| content.board = board);
                    }
                }
                Err(refusal) => runner.refused(refusal),
            }
        });
    }

    fn import_board(&mut self, team_id: i64, private: bool, file: FileUpload) {
        self.boards.busy += 1;
        let visibility = if private { "private" } else { "team" };
        let path = format!("/board-imports?teamId={team_id}&visibility={visibility}");
        self.send_file("POST", path, file, |runner, outcome| {
            runner.boards.busy = runner.boards.busy.saturating_sub(1);
            match outcome.and_then(read::<Import>) {
                Ok(import) => {
                    let mut notes = vec![format!(
                        "{}, {} and {} came along.",
                        super::draw::plural(import.lists, "list"),
                        super::draw::plural(import.cards, "card"),
                        super::draw::plural(import.comments, "comment"),
                    )];
                    notes.extend(import.notes);
                    runner.boards.notes = Some(notes);
                    runner.open_board(import.board.id, false);
                    runner.load_home();
                }
                Err(refusal) => runner.refused(refusal),
            }
        });
    }
}

fn settle_list(content: &mut Content, value: Value) {
    if let Ok(list) = read::<List>(value) {
        put_list(content, list);
    }
}

fn settle_field(content: &mut Content, value: Value) {
    if let Ok(field) = read::<Field>(value) {
        upsert(&mut content.fields, field);
    }
}

fn settle_item(open: &mut OpenDetail, value: Value) {
    let Ok(item) = read::<Item>(value) else {
        return;
    };
    for list in &mut open.detail.checklists {
        if list.id == item.checklist_id {
            upsert(&mut list.items, item.clone());
        } else {
            list.items.retain(|each| each.id != item.id);
        }
    }
}

fn settle_attachment(open: &mut OpenDetail, value: Value) {
    let Ok(file) = read::<Attachment>(value) else {
        return;
    };
    let files = &mut open.detail.attachments;
    match files.iter_mut().find(|each| each.id == file.id) {
        Some(old) => *old = file,
        None => files.insert(0, file),
    }
}

#[uniffi::export]
impl Engine {
    /// Everything a person does with boards.
    pub fn boards(&self, intent: BoardIntent) {
        self.run(move |runner| runner.boards_act(intent));
    }

    /// Puts a file on the open card.
    pub fn board_attach(&self, name: String, mime: String, bytes: Vec<u8>) {
        self.run(move |runner| runner.attach_file(FileUpload { name, mime, bytes }));
    }

    /// Makes a picture the background of the open board.
    pub fn board_set_picture(&self, name: String, mime: String, bytes: Vec<u8>) {
        self.run(move |runner| runner.set_picture(FileUpload { name, mime, bytes }));
    }

    /// Makes a board from the export of a Trello or Runova board.
    pub fn board_import(&self, team_id: i64, private: bool, name: String, bytes: Vec<u8>) {
        self.run(move |runner| {
            let mime = "application/json".to_owned();
            runner.import_board(team_id, private, FileUpload { name, mime, bytes });
        });
    }

    /// People whose name fits the `@na` at the end of a text, to pick one for a comment.
    pub fn board_mentions(&self, text: String, people: Vec<PersonChip>) -> Vec<PersonChip> {
        let Some(query) = logic::mention_at(&text) else {
            return Vec::new();
        };
        let all: Vec<Person> = people
            .iter()
            .map(|person| Person {
                user_id: person.id,
                display_name: person.name.clone(),
                ..Person::default()
            })
            .collect();
        logic::suggest_people(&all, query)
            .into_iter()
            .filter_map(|found| people.iter().find(|person| person.id == found.user_id))
            .cloned()
            .collect()
    }
}
