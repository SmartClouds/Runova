//! The boards of the demo (E144): a small server of them inside the app. They change as they are
//! used, as a real one would, and are gone when the demo is left. Tests use it as the website too.
//!
//! It keeps to what the app needs to look and feel right. Sharing, importing and exporting say that
//! this is the demo, as the website's demo does for everything it does not answer.

use crate::backend::{FileDownload, FileUpload, Refusal};
use crate::boards::logic::{Placed, arranged, in_order, position_at};
use crate::boards::model::{
    Access, Activity, Attachment, Card, Checklist, Comment, Content, Definition, Detail, Field,
    FieldOption, FieldValue, Item, Label, List, Person, Place, Reaction, Relation, Repeat, Rule,
    RuleRun, Summary,
};
use crate::boards::rules;
use crate::boards::time::iso;
use jiff::{SignedDuration, Timestamp};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};

const READ_ONLY: &str = "This is the demo account, so it can only look around. Sign in with your own Runova account to do this.";
pub const DEMO_USER: i64 = -1;
const TEAM: i64 = -21;

struct HeldCard {
    detail: Detail,
    comments: Vec<Comment>,
}

struct Held {
    content: Content,
    cards: BTreeMap<i64, HeldCard>,
    activity: Vec<Activity>,
    rules: Vec<Rule>,
    runs: HashMap<i64, Vec<RuleRun>>,
}

pub struct BoardServer {
    boards: BTreeMap<i64, Held>,
    /// The order the person put them in. Those that are not in it come after, by name.
    order: Vec<i64>,
    files: HashMap<i64, (String, Vec<u8>)>,
    next: i64,
    /// What the hub would say, until it is taken.
    events: Vec<Value>,
    pub me: i64,
    /// The next requests that fail, by method and path.
    refused: Vec<(String, String, u16, String)>,
}

type Answer = Result<Value, Refusal>;

fn problem(status: u16, text: &str) -> Refusal {
    Refusal::Problem {
        status,
        text: text.to_owned(),
    }
}

fn missing() -> Refusal {
    problem(404, "There is no such thing here.")
}

fn json_of(value: impl serde::Serialize) -> Value {
    serde_json::to_value(value).unwrap_or(Value::Null)
}

fn now() -> String {
    iso(Timestamp::now())
}

/// Sets a field when the patch has it. Null empties it.
fn patch<T: serde::de::DeserializeOwned>(field: &mut T, body: &Value, name: &str) {
    if let Some(value) = body.get(name)
        && let Ok(value) = serde_json::from_value(value.clone())
    {
        *field = value;
    }
}

fn place_of(body: &Value) -> Place {
    serde_json::from_value(body.clone()).unwrap_or_default()
}

fn id_of(body: &Value, name: &str) -> Option<i64> {
    body.get(name).and_then(Value::as_i64)
}

fn text_of(body: &Value, name: &str) -> String {
    body.get(name)
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned()
}

fn toggle(ids: &mut Vec<i64>, id: i64, on: bool) {
    ids.retain(|each| *each != id);
    if on {
        ids.push(id);
    }
}

impl Held {
    fn touch(&mut self) -> i64 {
        self.content.board.revision += 1;
        self.content.board.revision
    }

    /// The card as it is on the board, with its counts.
    fn row(&self, id: i64) -> Option<Card> {
        let held = self.cards.get(&id)?;
        let items = || held.detail.checklists.iter().flat_map(|list| &list.items);
        Some(Card {
            checklist_items: items().count() as u32,
            checklist_done: items().filter(|item| item.completed_at.is_some()).count() as u32,
            comments: held.comments.len() as u32,
            attachments: held.detail.attachments.len() as u32,
            votes: held.detail.voter_ids.len() as u32,
            has_description: held.detail.description.is_some(),
            repeats: held.detail.repeat.is_some(),
            ..held.detail.card.clone()
        })
    }

    fn open(&self) -> Content {
        let lists = self.content.lists.iter();
        let lists: Vec<List> = lists.filter(|l| l.archived_at.is_none()).cloned().collect();
        let cards = self.cards.keys().filter_map(|id| self.row(*id));
        let cards: Vec<Card> = cards
            .filter(|card| card.archived_at.is_none())
            .filter(|card| lists.iter().any(|list| list.id == card.list_id))
            .collect();
        let mut board = self.content.board.clone();
        board.open_cards = Some(cards.len() as u32);
        let buttons = self
            .rules
            .iter()
            .filter(|rule| rule.enabled && rule.definition.trigger.kind.ends_with("-button"));
        Content {
            board,
            buttons: buttons
                .map(|rule| crate::boards::model::Button {
                    id: rule.id,
                    name: rule.name.clone(),
                    trigger: rule.definition.trigger.kind.clone(),
                    color: rule.definition.trigger.color.clone(),
                })
                .collect(),
            lists,
            cards,
            ..self.content.clone()
        }
    }

    fn detail(&self, id: i64) -> Option<Detail> {
        Some(Detail {
            card: self.row(id)?,
            ..self.cards.get(&id)?.detail.clone()
        })
    }

    fn place_in(&self, list_id: i64, place: Place, moving: Option<i64>) -> f64 {
        let rows: Vec<&Card> = self
            .cards
            .values()
            .map(|held| &held.detail.card)
            .filter(|card| card.list_id == list_id && card.archived_at.is_none())
            .collect();
        position_at(rows, place, moving)
    }
}

impl Default for BoardServer {
    fn default() -> Self {
        Self::new()
    }
}

impl BoardServer {
    pub fn new() -> Self {
        Self {
            boards: BTreeMap::new(),
            order: Vec::new(),
            files: HashMap::new(),
            next: 100,
            events: Vec::new(),
            me: DEMO_USER,
            refused: Vec::new(),
        }
    }

    /// Whether it answers a path, which is everything but the account's own routes.
    pub fn knows(path: &str) -> bool {
        let path = path.strip_prefix("/api/v1").unwrap_or(path);
        let path = path.trim_start_matches('/');
        let first = path.split(['/', '?']).next().unwrap_or("");
        first.starts_with("board")
            || first.starts_with("card")
            || first.starts_with("checklist")
            || matches!(
                path,
                "accounts/me/assignments"
                    | "accounts/me/board-order"
                    | "accounts/me/board-preferences"
            )
    }

    /// What the hub would have said since the last time.
    pub fn take_events(&mut self) -> Vec<Value> {
        std::mem::take(&mut self.events)
    }

    /// The next such request is turned down, once.
    pub fn refuse(&mut self, method: &str, path: &str, status: u16, text: &str) {
        self.refused
            .push((method.to_owned(), path.to_owned(), status, text.to_owned()));
    }

    fn id(&mut self) -> i64 {
        self.next += 1;
        self.next
    }

    fn changed(&mut self, board_id: i64, home: bool) {
        if let Some(held) = self.boards.get_mut(&board_id) {
            let revision = held.touch();
            self.events.push(json!({
                "teamId": held.content.board.team_id,
                "boardId": board_id,
                "revision": revision,
                "home": home,
            }));
        }
    }

    fn note(&mut self, board_id: i64, card_id: Option<i64>, action: &str, mut details: Value) {
        let id = self.id();
        let me = self.me;
        if let Some(held) = self.boards.get_mut(&board_id) {
            let names = held.content.people.iter();
            let name = names
                .clone()
                .find(|person| person.user_id == me)
                .map(|person| person.display_name.clone());
            if let Some(title) = card_id.and_then(|id| held.cards.get(&id)) {
                details["card"] = json!(title.detail.card.title);
            }
            held.activity.insert(
                0,
                Activity {
                    id,
                    card_id,
                    actor_id: Some(me),
                    actor_name: name,
                    rule: None,
                    action: action.to_owned(),
                    at: now(),
                    details: Some(details),
                },
            );
        }
    }

    // ---- Building

    pub fn add_board(&mut self, team_id: i64, team: &str, name: &str, lists: &[&str]) -> i64 {
        let id = self.id();
        let lists = lists
            .iter()
            .enumerate()
            .map(|(at, name)| List {
                id: self.id(),
                board_id: id,
                name: (*name).to_owned(),
                position: (at + 1) as f64 * 65_536.0,
                revision: 1,
                ..List::default()
            })
            .collect();
        let content = Content {
            board: Summary {
                id,
                team_id,
                team_name: team.to_owned(),
                name: name.to_owned(),
                background: "runova".to_owned(),
                visibility: "team".to_owned(),
                access: Access::Manage,
                created_at: now(),
                revision: 1,
                ..Summary::default()
            },
            lists,
            people: people(),
            ..Content::default()
        };
        self.boards.insert(
            id,
            Held {
                content,
                cards: BTreeMap::new(),
                activity: Vec::new(),
                rules: Vec::new(),
                runs: HashMap::new(),
            },
        );
        id
    }

    /// Lets a test or the demo set up what no request does.
    pub fn board(&mut self, id: i64, change: impl FnOnce(&mut Content)) {
        if let Some(held) = self.boards.get_mut(&id) {
            change(&mut held.content);
        }
    }

    pub fn list_ids(&self, board_id: i64) -> Vec<i64> {
        let lists = self.boards.get(&board_id).map(|held| &held.content.lists);
        in_order(lists.into_iter().flatten())
            .iter()
            .map(|list| list.id())
            .collect()
    }

    pub fn add_card(&mut self, list_id: i64, title: &str) -> i64 {
        let id = self.id();
        let Some(held) = self.holding_list(list_id) else {
            return 0;
        };
        let board_id = held.content.board.id;
        let position = held.place_in(list_id, Place::default(), None);
        let number = held.cards.len() as i64 + 1;
        held.cards.insert(
            id,
            HeldCard {
                detail: Detail {
                    card: Card {
                        id,
                        board_id,
                        list_id,
                        number,
                        title: title.to_owned(),
                        position,
                        created_at: now(),
                        updated_at: now(),
                        revision: 1,
                        ..Card::default()
                    },
                    created_by: Some(-2),
                    created_by_name: Some("Maya Lindqvist".to_owned()),
                    version: "1".to_owned(),
                    ..Detail::default()
                },
                comments: Vec::new(),
            },
        );
        self.changed(board_id, false);
        id
    }

    /// The same for a card, as someone else would change it.
    pub fn card(&mut self, id: i64, change: impl FnOnce(&mut Detail)) {
        let Some(held) = self.holding_card(id) else {
            return;
        };
        let board_id = held.content.board.id;
        let revision = held.content.board.revision + 1;
        if let Some(card) = held.cards.get_mut(&id) {
            change(&mut card.detail);
            card.detail.card.revision = revision;
        }
        self.changed(board_id, false);
    }

    pub fn add_comment(&mut self, card_id: i64, author: i64, text: &str) -> i64 {
        let id = self.id();
        let people = people();
        let name = people.iter().find(|person| person.user_id == author);
        let comment = Comment {
            id,
            card_id,
            author_id: Some(author),
            author_name: name.map(|person| person.display_name.clone()),
            text: text.to_owned(),
            created_at: now(),
            ..Comment::default()
        };
        if let Some(card) = self.held_card(card_id) {
            card.comments.insert(0, comment);
        }
        self.card(card_id, |_| {});
        id
    }

    fn holding_list(&mut self, id: i64) -> Option<&mut Held> {
        self.boards
            .values_mut()
            .find(|held| held.content.lists.iter().any(|list| list.id == id))
    }

    fn holding_card(&mut self, id: i64) -> Option<&mut Held> {
        self.boards
            .values_mut()
            .find(|held| held.cards.contains_key(&id))
    }

    fn held_card(&mut self, id: i64) -> Option<&mut HeldCard> {
        self.holding_card(id)?.cards.get_mut(&id)
    }

    /// The titles in a list, in order, for a test to look at.
    pub fn titles(&self, list_id: i64) -> Vec<String> {
        let cards = self.boards.values().flat_map(|held| held.cards.values());
        let cards: Vec<&Card> = cards
            .map(|held| &held.detail.card)
            .filter(|card| card.list_id == list_id && card.archived_at.is_none())
            .collect();
        let cards = in_order(cards);
        cards.iter().map(|card| card.title.clone()).collect()
    }

    pub fn detail(&self, id: i64) -> Option<Detail> {
        self.boards.values().find_map(|held| held.detail(id))
    }

    // ---- Answering

    pub fn ask(
        &mut self,
        method: &str,
        path: &str,
        body: Option<Value>,
        if_match: Option<&str>,
    ) -> Answer {
        let path = path.strip_prefix("/api/v1").unwrap_or(path);
        let (path, query) = path.split_once('?').unwrap_or((path, ""));
        let refused = self
            .refused
            .iter()
            .position(|(m, p, ..)| m == method && p == path);
        if let Some(at) = refused {
            let (_, _, status, text) = self.refused.remove(at);
            return Err(problem(status, &text));
        }
        let body = body.unwrap_or_else(|| json!({}));
        let query: HashMap<&str, String> = query
            .split('&')
            .filter_map(|pair| pair.split_once('='))
            .map(|(name, value)| (name, value.replace("%20", " ").replace("%23", "#")))
            .collect();
        let parts: Vec<&str> = path.trim_start_matches('/').split('/').collect();
        match (method, parts.as_slice()) {
            ("GET", ["boards"]) => Ok(self.home(query.get("state").map(String::as_str))),
            ("POST", ["boards"]) => self.make_board(&body),
            ("GET", ["board-templates"]) => Ok(templates()),
            ("GET", ["accounts", "me", "assignments"]) => Ok(self.assignments()),
            ("GET", ["accounts", "me", "board-preferences"]) => Ok(json!({ "emails": "hourly" })),
            ("PUT", ["accounts", "me", "board-preferences"]) => Ok(body),
            ("PUT", ["accounts", "me", "board-order"]) => {
                let read = |value: &Value, of: &str| -> Vec<i64> {
                    let all = value.as_array().into_iter().flatten();
                    let id = |each: &Value| {
                        if of.is_empty() {
                            each.as_i64()
                        } else {
                            each[of].as_i64()
                        }
                    };
                    all.filter_map(id).collect()
                };
                let wanted = read(&body["boardIds"], "");
                let now = read(&self.home(None)["items"], "id");
                self.order = arranged(&now, &wanted);
                // Only word that the list is another one: the boards themselves did not change.
                if let Some(held) = wanted.iter().find_map(|id| self.boards.get(id)) {
                    let board = &held.content.board;
                    self.events.push(json!({
                        "teamId": board.team_id,
                        "boardId": board.id,
                        "revision": board.revision,
                        "home": true,
                    }));
                }
                Ok(Value::Null)
            }
            ("GET", ["cards"]) => Ok(self.search(query.get("q").map_or("", String::as_str))),
            (_, [kind, id, rest @ ..]) => {
                let id = id.parse().map_err(|_| missing())?;
                match *kind {
                    "boards" => self.board_route(method, id, rest, &query, &body),
                    "board-lists" => self.list_route(method, id, rest, &body),
                    "board-labels" => self.label_route(method, id, &body),
                    "board-fields" => self.field_route(method, id, rest, &body),
                    "board-rules" => self.rule_route(method, id, rest, &body),
                    "cards" => self.card_route(method, id, rest, &body, if_match),
                    "checklists" => self.checklist_route(method, id, rest, &body),
                    "checklist-items" => self.item_route(method, id, rest, &body),
                    "card-comments" => self.comment_route(method, id, rest, &body),
                    "card-attachments" => self.attachment_route(method, id, rest, &body),
                    _ => Err(problem(403, READ_ONLY)),
                }
            }
            _ => Err(problem(403, READ_ONLY)),
        }
    }

    fn home(&self, state: Option<&str>) -> Value {
        let closed = state == Some("closed");
        let boards = self.boards.values().map(|held| held.open().board);
        let mut boards: Vec<Summary> = boards
            .filter(|board| board.closed_at.is_some() == closed)
            .collect();
        boards.sort_by_key(|board| {
            let place = self.order.iter().position(|id| *id == board.id);
            (place.unwrap_or(usize::MAX), board.name.to_lowercase())
        });
        json!({ "items": boards })
    }

    fn make_board(&mut self, body: &Value) -> Answer {
        let lists = body["lists"].as_array().cloned().unwrap_or_default();
        let lists: Vec<&str> = lists.iter().filter_map(Value::as_str).collect();
        let lists = if lists.is_empty() {
            vec!["To do", "Doing", "Done"]
        } else {
            lists
        };
        let name = text_of(body, "name");
        if name.is_empty() {
            return Err(problem(400, "Give the board a name."));
        }
        let team = self
            .boards
            .values()
            .next()
            .map_or("Northwind".to_owned(), |held| {
                held.content.board.team_name.clone()
            });
        let id = self.add_board(id_of(body, "teamId").unwrap_or(TEAM), &team, &name, &lists);
        self.board(id, |content| {
            patch(&mut content.board.background, body, "background");
            patch(&mut content.board.visibility, body, "visibility");
        });
        self.note(id, None, "board-created", json!({}));
        self.changed(id, true);
        Ok(self.summary(id))
    }

    fn summary(&self, id: i64) -> Value {
        json_of(self.boards.get(&id).map(|held| held.open().board))
    }

    fn hit(&self, held: &Held, card: Card) -> Value {
        let list = held.content.lists.iter().find(|l| l.id == card.list_id);
        json!({
            "card": card,
            "boardName": held.content.board.name,
            "background": held.content.board.background,
            "listName": list.map(|list| list.name.clone()),
            "teamId": held.content.board.team_id,
            "teamName": held.content.board.team_name,
        })
    }

    fn assignments(&self) -> Value {
        let me = self.me;
        let mut cards = Vec::new();
        let mut items = Vec::new();
        for held in self.boards.values() {
            let content = held.open();
            for card in &content.cards {
                let mine = card.member_ids.contains(&me);
                if mine && card.completed_at.is_none() && !card.is_template {
                    cards.push(self.hit(held, card.clone()));
                }
                let lists = held.cards.get(&card.id).map(|held| &held.detail.checklists);
                for item in lists.into_iter().flatten().flat_map(|list| &list.items) {
                    if item.assignee_id == Some(me) && item.completed_at.is_none() {
                        items.push(json!({
                            "id": item.id,
                            "text": item.text,
                            "dueAt": item.due_at,
                            "cardId": card.id,
                            "cardTitle": card.title,
                            "cardNumber": card.number,
                            "boardId": card.board_id,
                            "boardName": content.board.name,
                            "background": content.board.background,
                        }));
                    }
                }
            }
        }
        json!({ "cards": cards, "items": items })
    }

    /// Words in the title, `@me` and whether it is done. The real one knows more.
    fn search(&self, query: &str) -> Value {
        let query = query.to_lowercase();
        let found: Vec<Value> = self
            .boards
            .values()
            .flat_map(|held| held.open().cards.into_iter().map(move |card| (held, card)))
            .filter(|(_, card)| {
                query.split_whitespace().all(|word| match word {
                    "@me" => card.member_ids.contains(&self.me),
                    "is:open" => card.completed_at.is_none(),
                    "is:done" => card.completed_at.is_some(),
                    "has:files" => card.attachments > 0,
                    "due:none" => card.due_at.is_none(),
                    word => word.contains(':') || card.title.to_lowercase().contains(word),
                })
            })
            .map(|(held, card)| self.hit(held, card))
            .collect();
        page_of(found)
    }

    fn board_route(
        &mut self,
        method: &str,
        id: i64,
        rest: &[&str],
        query: &HashMap<&str, String>,
        body: &Value,
    ) -> Answer {
        let held = self.boards.get_mut(&id).ok_or_else(missing)?;
        match (method, rest) {
            ("GET", []) => Ok(json_of(held.open())),
            ("GET", ["changes"]) => {
                let since: i64 = query.get("since").and_then(|s| s.parse().ok()).unwrap_or(0);
                let open = held.open();
                let gone: Vec<Card> = held
                    .cards
                    .keys()
                    .filter_map(|id| held.row(*id))
                    .filter(|card| card.archived_at.is_some() && card.revision > since)
                    .collect();
                let cards: Vec<Card> = open.cards.iter().cloned().chain(gone).collect();
                let lists = held.content.lists.clone();
                Ok(json!({
                    "revision": open.board.revision,
                    "reload": false,
                    "board": open.board,
                    "people": open.people,
                    "lists": lists,
                    "labels": open.labels,
                    "fields": open.fields,
                    "buttons": open.buttons,
                    "cards": cards,
                    "deleted": [],
                }))
            }
            ("PATCH", []) => {
                let board = &mut held.content.board;
                for (field, name) in [
                    (&mut board.name, "name"),
                    (&mut board.background, "background"),
                    (&mut board.visibility, "visibility"),
                ] {
                    patch(field, body, name);
                }
                patch(&mut board.description, body, "description");
                patch(&mut board.is_template, body, "isTemplate");
                if let Some(closed) = body["closed"].as_bool() {
                    board.closed_at = closed.then(now);
                }
                self.changed(id, true);
                Ok(self.summary(id))
            }
            ("DELETE", []) => {
                self.boards.remove(&id);
                Ok(Value::Null)
            }
            ("POST", ["visits"]) => {
                held.content.board.last_opened_at = Some(now());
                Ok(Value::Null)
            }
            ("PUT" | "DELETE", ["stars", "current"]) => {
                held.content.board.starred = method == "PUT";
                Ok(Value::Null)
            }
            ("PUT" | "DELETE", ["watches", "current"]) => {
                held.content.board.watching = method == "PUT";
                Ok(Value::Null)
            }
            ("PUT" | "DELETE", ["members", user]) => {
                let user: i64 = user.parse().map_err(|_| missing())?;
                let person = held.content.people.iter_mut().find(|p| p.user_id == user);
                let person = person.ok_or_else(missing)?;
                person.board_role = body["role"].as_str().map(str::to_owned);
                let answer = json_of(&*person);
                self.changed(id, false);
                Ok(if method == "PUT" { answer } else { Value::Null })
            }
            ("GET", ["activities"]) => Ok(page_of(
                held.activity.iter().map(json_of).collect::<Vec<_>>(),
            )),
            ("GET", ["archived-lists"]) => {
                let lists = held.content.lists.iter();
                let lists: Vec<&List> = lists.filter(|l| l.archived_at.is_some()).collect();
                Ok(json!({ "items": lists }))
            }
            ("GET", ["archived-cards"]) => {
                let cards = held.cards.keys().filter_map(|id| held.row(*id));
                let cards = cards.filter(|card| card.archived_at.is_some());
                Ok(page_of(cards.map(json_of).collect()))
            }
            ("GET", ["rules"]) => Ok(json!({ "items": held.rules })),
            ("GET", ["shares", "current"]) => Err(missing()),
            ("POST", ["rules"]) => {
                let rule_id = self.id();
                let rule = Rule {
                    id: rule_id,
                    name: text_of(body, "name"),
                    enabled: true,
                    definition: serde_json::from_value(body.clone()).unwrap_or_default(),
                    ..Rule::default()
                };
                let answer = json_of(&rule);
                if let Some(held) = self.boards.get_mut(&id) {
                    held.rules.push(rule);
                }
                self.changed(id, false);
                Ok(answer)
            }
            ("POST", ["lists"]) => {
                let list = List {
                    id: self.id(),
                    board_id: id,
                    name: text_of(body, "name"),
                    revision: 1,
                    ..List::default()
                };
                let held = self.boards.get_mut(&id).ok_or_else(missing)?;
                let position = position_at(&held.content.lists, place_of(body), None);
                let list = List { position, ..list };
                held.content.lists.push(list.clone());
                self.note(id, None, "list-created", json!({ "list": list.name }));
                self.changed(id, false);
                Ok(json_of(list))
            }
            ("POST", ["labels"]) => {
                let position = position_at(&held.content.labels, Place::default(), None);
                let label = Label {
                    id: self.id(),
                    board_id: id,
                    name: text_of(body, "name"),
                    color: text_of(body, "color"),
                    position,
                    revision: 1,
                };
                self.board(id, |content| content.labels.push(label.clone()));
                self.changed(id, false);
                Ok(json_of(label))
            }
            ("POST", ["fields"]) => {
                let position = position_at(&held.content.fields, Place::default(), None);
                let mut field = Field {
                    id: self.id(),
                    board_id: id,
                    name: text_of(body, "name"),
                    kind: text_of(body, "type"),
                    on_card: body["onCard"].as_bool().unwrap_or(false),
                    position,
                    revision: 1,
                    ..Field::default()
                };
                field.options = self.options(body);
                self.board(id, |content| content.fields.push(field.clone()));
                self.changed(id, false);
                Ok(json_of(field))
            }
            ("POST", ["copies"]) => {
                let source = held.open();
                let name = text_of(body, "name");
                let lists: Vec<String> = source.lists.iter().map(|l| l.name.clone()).collect();
                let lists: Vec<&str> = lists.iter().map(String::as_str).collect();
                let team = source.board.team_name.clone();
                let copy = self.add_board(source.board.team_id, &team, &name, &lists);
                self.board(copy, |content| {
                    content.board.background = source.board.background.clone();
                });
                if body["cards"].as_bool().unwrap_or(true) {
                    for (from, to) in source.lists.iter().zip(self.list_ids(copy)) {
                        let cards = source.cards.iter().filter(|c| c.list_id == from.id);
                        let titles: Vec<String> =
                            in_order(cards).iter().map(|c| c.title.clone()).collect();
                        for title in titles {
                            self.add_card(to, &title);
                        }
                    }
                }
                self.changed(copy, true);
                Ok(self.summary(copy))
            }
            _ => Err(problem(403, READ_ONLY)),
        }
    }

    fn options(&mut self, body: &Value) -> Vec<FieldOption> {
        let options = body["options"].as_array().cloned().unwrap_or_default();
        options
            .iter()
            .map(|option| FieldOption {
                id: option["id"]
                    .as_str()
                    .map_or_else(|| format!("o{}", self.id()), str::to_owned),
                name: text_of(option, "name"),
                color: option["color"].as_str().map(str::to_owned),
            })
            .collect()
    }

    fn list_route(&mut self, method: &str, id: i64, rest: &[&str], body: &Value) -> Answer {
        let next = self.id();
        let held = self.holding_list(id).ok_or_else(missing)?;
        let board_id = held.content.board.id;
        let at = held.content.lists.iter().position(|list| list.id == id);
        let at = at.ok_or_else(missing)?;
        let answer = match (method, rest) {
            ("PATCH", []) => {
                let list = &mut held.content.lists[at];
                patch(&mut list.name, body, "name");
                patch(&mut list.color, body, "color");
                patch(&mut list.wip_limit, body, "wipLimit");
                if let Some(archived) = body["archived"].as_bool() {
                    list.archived_at = archived.then(now);
                }
                json_of(&held.content.lists[at])
            }
            ("DELETE", []) => {
                held.content.lists.remove(at);
                held.cards.retain(|_, card| card.detail.card.list_id != id);
                Value::Null
            }
            ("POST", ["moves"]) => {
                let position = position_at(&held.content.lists, place_of(body), Some(id));
                held.content.lists[at].position = position;
                json_of(&held.content.lists[at])
            }
            ("POST", ["copies"]) => {
                let position = position_at(&held.content.lists, Place::after(id), None);
                let copy = List {
                    id: next,
                    position,
                    ..held.content.lists[at].clone()
                };
                held.content.lists.push(copy.clone());
                let titles = self.titles(id);
                for title in titles {
                    self.add_card(next, &title);
                }
                json_of(copy)
            }
            ("POST", ["sorts"]) => {
                let by = text_of(body, "by");
                let mut cards: Vec<&mut Card> = held
                    .cards
                    .values_mut()
                    .map(|held| &mut held.detail.card)
                    .filter(|card| card.list_id == id)
                    .collect();
                cards.sort_by_key(|card| match by.as_str() {
                    "title" => card.title.to_lowercase(),
                    "due" => card.due_at.clone().unwrap_or_else(|| "~".to_owned()),
                    _ => card.created_at.clone(),
                });
                for (at, card) in cards.into_iter().enumerate() {
                    card.position = (at + 1) as f64 * 65_536.0;
                }
                Value::Null
            }
            ("POST", ["card-moves"]) => {
                let to = id_of(body, "toListId").ok_or_else(missing)?;
                for card in held.cards.values_mut() {
                    if card.detail.card.list_id == id {
                        card.detail.card.list_id = to;
                        card.detail.card.position += 1e9;
                    }
                }
                Value::Null
            }
            ("POST", ["card-archives"]) => {
                for card in held.cards.values_mut() {
                    if card.detail.card.list_id == id {
                        card.detail.card.archived_at = Some(now());
                        card.detail.card.revision = i64::MAX / 2;
                    }
                }
                Value::Null
            }
            ("POST", ["cards"]) => {
                let title = text_of(body, "title");
                let position = held.place_in(id, place_of(body), None);
                let card = self.add_card(id, &title);
                let me = self.me;
                if let Some(held) = self.held_card(card) {
                    held.detail.card.position = position;
                    patch(&mut held.detail.description, body, "description");
                    held.detail.created_by = Some(me);
                    held.detail.created_by_name = Some("You".to_owned());
                }
                self.note(board_id, Some(card), "card-created", json!({}));
                let row = self.boards.get(&board_id).and_then(|held| held.row(card));
                return Ok(json_of(row));
            }
            _ => return Err(problem(403, READ_ONLY)),
        };
        self.changed(board_id, false);
        Ok(answer)
    }

    fn label_route(&mut self, method: &str, id: i64, body: &Value) -> Answer {
        let held = self
            .boards
            .values_mut()
            .find(|held| held.content.labels.iter().any(|label| label.id == id))
            .ok_or_else(missing)?;
        let board_id = held.content.board.id;
        let mut answer = Value::Null;
        if method == "DELETE" {
            held.content.labels.retain(|label| label.id != id);
            for card in held.cards.values_mut() {
                toggle(&mut card.detail.card.label_ids, id, false);
            }
        } else if let Some(label) = held.content.labels.iter_mut().find(|l| l.id == id) {
            patch(&mut label.name, body, "name");
            patch(&mut label.color, body, "color");
            answer = json_of(&*label);
        }
        self.changed(board_id, false);
        Ok(answer)
    }

    fn field_route(&mut self, method: &str, id: i64, rest: &[&str], body: &Value) -> Answer {
        let options = self.options(body);
        let held = self
            .boards
            .values_mut()
            .find(|held| held.content.fields.iter().any(|field| field.id == id))
            .ok_or_else(missing)?;
        let board_id = held.content.board.id;
        let mut answer = Value::Null;
        if method == "DELETE" {
            held.content.fields.retain(|field| field.id != id);
        } else if rest.is_empty()
            && let Some(field) = held.content.fields.iter_mut().find(|f| f.id == id)
        {
            patch(&mut field.name, body, "name");
            patch(&mut field.on_card, body, "onCard");
            if !options.is_empty() {
                field.options = options;
            }
            answer = json_of(&*field);
        }
        self.changed(board_id, false);
        Ok(answer)
    }

    fn rule_route(&mut self, method: &str, id: i64, rest: &[&str], body: &Value) -> Answer {
        let run_id = self.id();
        let held = self
            .boards
            .values_mut()
            .find(|held| held.rules.iter().any(|rule| rule.id == id))
            .ok_or_else(missing)?;
        let board_id = held.content.board.id;
        let at = held.rules.iter().position(|rule| rule.id == id);
        let at = at.ok_or_else(missing)?;
        let answer = match (method, rest) {
            ("PATCH", []) => {
                let rule = &mut held.rules[at];
                patch(&mut rule.name, body, "name");
                patch(&mut rule.enabled, body, "enabled");
                if body.get("trigger").is_some() {
                    rule.definition = serde_json::from_value(body.clone()).unwrap_or_default();
                }
                json_of(&held.rules[at])
            }
            ("DELETE", []) => {
                held.rules.remove(at);
                Value::Null
            }
            ("GET", ["runs"]) => {
                let runs = held.runs.get(&id).cloned().unwrap_or_default();
                return Ok(page_of(runs.iter().map(json_of).collect()));
            }
            ("POST", ["runs"]) => {
                let card = id_of(body, "cardId");
                let title = card.and_then(|id| held.cards.get(&id));
                let run = RuleRun {
                    id: run_id,
                    card_id: card,
                    card_title: title.map(|held| held.detail.card.title.clone()),
                    cards: 1,
                    at: now(),
                    ..RuleRun::default()
                };
                held.rules[at].run_count += 1;
                held.rules[at].last_run_at = Some(now());
                held.runs.entry(id).or_default().insert(0, run.clone());
                let actions = held.rules[at].definition.actions.clone();
                if let Some(card) = card {
                    self.run(card, &actions);
                }
                json_of(run)
            }
            _ => return Err(problem(403, READ_ONLY)),
        };
        self.changed(board_id, false);
        Ok(answer)
    }

    /// What a button on a card does, for the actions the demo has.
    fn run(&mut self, card: i64, actions: &[crate::boards::model::Part]) {
        let me = self.me;
        for action in actions {
            let Some(held) = self.holding_card(card) else {
                return;
            };
            let to = action.list_id.unwrap_or(0);
            let position = held.place_in(to, Place::TOP, Some(card));
            let Some(held) = held.cards.get_mut(&card) else {
                return;
            };
            let row = &mut held.detail.card;
            match action.kind.as_str() {
                "move" => {
                    row.list_id = to;
                    row.position = position;
                }
                "complete" => row.completed_at = Some(now()),
                "add-member" => toggle(&mut row.member_ids, action.user_id.unwrap_or(me), true),
                "add-label" => toggle(&mut row.label_ids, action.label_id.unwrap_or(0), true),
                _ => {}
            }
        }
    }

    fn card_route(
        &mut self,
        method: &str,
        id: i64,
        rest: &[&str],
        body: &Value,
        if_match: Option<&str>,
    ) -> Answer {
        let me = self.me;
        let next = self.id();
        let held = self.holding_card(id).ok_or_else(missing)?;
        let board_id = held.content.board.id;
        let revision = held.content.board.revision + 1;
        if held.content.board.closed_at.is_some() && method != "GET" {
            return Err(problem(
                409,
                "The board is closed. Open it again to change it.",
            ));
        }
        let move_to = id_of(body, "listId").unwrap_or(0);
        let position = held.place_in(move_to, place_of(body), Some(id));
        let names: HashMap<i64, String> = held
            .content
            .people
            .iter()
            .map(|person| (person.user_id, person.display_name.clone()))
            .collect();
        let list_name = |held: &Held, id: i64| {
            let list = held.content.lists.iter().find(|list| list.id == id);
            list.map_or(String::new(), |list| list.name.clone())
        };
        let from = held.cards[&id].detail.card.list_id;
        let (from_name, to_name) = (list_name(held, from), list_name(held, move_to));
        let other = match rest {
            ["relations", other] => other.parse::<i64>().ok().and_then(|id| held.row(id)),
            _ => None,
        };
        let (board_name, other_list) = (
            held.content.board.name.clone(),
            other.as_ref().map(|card| list_name(held, card.list_id)),
        );
        let activity: Vec<Value> = held
            .activity
            .iter()
            .filter(|entry| entry.card_id == Some(id))
            .map(json_of)
            .collect();
        let Some(card) = held.cards.get_mut(&id) else {
            return Err(missing());
        };
        let detail = &mut card.detail;
        let mut note: Option<(&str, Value)> = None;
        let mut answer = Value::Null;
        match (method, rest) {
            ("GET", []) => return Ok(json_of(held.detail(id))),
            ("GET", ["activities"]) => return Ok(page_of(activity)),
            ("GET", ["comments"]) => {
                return Ok(page_of(card.comments.iter().map(json_of).collect()));
            }
            ("PATCH", []) => {
                let texts = body.get("title").is_some() || body.get("description").is_some();
                if texts {
                    match if_match {
                        None => return Err(problem(428, "Say which version this changes.")),
                        Some(version) if version != format!("\"{}\"", detail.version) => {
                            return Err(problem(412, "Someone else changed this card."));
                        }
                        Some(_) => {}
                    }
                    detail.version = next.to_string();
                    note = Some(("card-updated", json!({ "description": true })));
                }
                patch(&mut detail.card.title, body, "title");
                patch(&mut detail.description, body, "description");
                patch(&mut detail.card.cover_color, body, "coverColor");
                patch(&mut detail.card.cover_file_id, body, "coverFileId");
                patch(&mut detail.card.location, body, "location");
                patch(&mut detail.card.start_at, body, "startAt");
                patch(&mut detail.card.due_at, body, "dueAt");
                patch(&mut detail.card.is_template, body, "isTemplate");
                patch(&mut detail.remind_minutes, body, "remindMinutes");
                patch(&mut detail.repeat, body, "repeat");
                if let Some(done) = body["completed"].as_bool() {
                    detail.card.completed_at = done.then(now);
                    let action = if done {
                        "card-completed"
                    } else {
                        "card-reopened"
                    };
                    note = Some((action, json!({})));
                }
                if let Some(archived) = body["archived"].as_bool() {
                    detail.card.archived_at = archived.then(now);
                    let action = if archived {
                        "card-archived"
                    } else {
                        "card-restored"
                    };
                    note = Some((action, json!({})));
                }
                answer = json!("detail");
            }
            ("DELETE", []) => {
                held.cards.remove(&id);
                self.changed(board_id, false);
                return Ok(Value::Null);
            }
            ("POST", ["moves"]) => {
                detail.card.list_id = move_to;
                detail.card.position = position;
                if from != move_to {
                    note = Some(("card-moved", json!({ "from": from_name, "to": to_name })));
                }
                answer = json!("card");
            }
            ("POST", ["copies"]) => {
                let title = body["title"]
                    .as_str()
                    .unwrap_or(&detail.card.title)
                    .to_owned();
                let to = if move_to == 0 { from } else { move_to };
                let copy = self.add_card(to, &title);
                let held = self.holding_card(copy).ok_or_else(missing)?;
                return Ok(json_of(held.row(copy)));
            }
            ("PUT" | "DELETE", ["labels", label]) => {
                let label = label.parse().map_err(|_| missing())?;
                toggle(&mut detail.card.label_ids, label, method == "PUT");
            }
            ("PUT" | "DELETE", ["members", user]) => {
                let user = user.parse().map_err(|_| missing())?;
                let on = method == "PUT";
                toggle(&mut detail.card.member_ids, user, on);
                let action = if on {
                    "card-assigned"
                } else {
                    "card-unassigned"
                };
                note = Some((action, json!({ "name": names.get(&user) })));
            }
            ("PUT", ["fields", field]) => {
                let field_id = field.parse().map_err(|_| missing())?;
                let values = &mut detail.card.fields;
                values.retain(|value| value.field_id != field_id);
                let value = body["value"].as_str().map(str::to_owned);
                values.extend(value.map(|value| FieldValue { field_id, value }));
            }
            ("PUT" | "DELETE", ["votes", "current"]) => {
                toggle(&mut detail.voter_ids, me, method == "PUT");
            }
            ("PUT" | "DELETE", ["watches", "current"]) => {
                detail.watching = method == "PUT";
            }
            ("PUT" | "DELETE", ["relations", _]) => {
                let other = other.ok_or_else(missing)?;
                detail.relations.retain(|each| each.card_id != other.id);
                if method == "PUT" {
                    detail.relations.push(Relation {
                        card_id: other.id,
                        kind: text_of(body, "kind"),
                        title: other.title,
                        number: other.number,
                        board_id,
                        board_name,
                        list_name: other_list.unwrap_or_default(),
                        ..Relation::default()
                    });
                }
            }
            ("POST", ["checklists"]) => {
                let position = position_at(&detail.checklists, Place::default(), None);
                let list = Checklist {
                    id: next,
                    card_id: id,
                    name: text_of(body, "name"),
                    position,
                    items: Vec::new(),
                };
                answer = json_of(&list);
                detail.checklists.push(list);
            }
            ("POST", ["links"]) => {
                let url = text_of(body, "url");
                let file = Attachment {
                    id: next,
                    card_id: Some(id),
                    name: body["name"].as_str().unwrap_or(&url).to_owned(),
                    url: Some(url),
                    created_by: Some(me),
                    created_by_name: names.get(&me).cloned(),
                    created_at: now(),
                    ..Attachment::default()
                };
                answer = json_of(&file);
                detail.attachments.insert(0, file);
            }
            ("POST", ["comments"]) => {
                let comment = Comment {
                    id: next,
                    card_id: id,
                    author_id: Some(me),
                    author_name: names.get(&me).cloned(),
                    text: text_of(body, "text"),
                    created_at: now(),
                    ..Comment::default()
                };
                answer = json_of(&comment);
                card.comments.insert(0, comment);
                note = Some(("comment-added", json!({})));
            }
            _ => return Err(problem(403, READ_ONLY)),
        }
        card.detail.card.revision = revision;
        card.detail.card.updated_at = now();
        if let Some((action, details)) = note {
            self.note(board_id, Some(id), action, details);
        }
        self.changed(board_id, false);
        let held = self.holding_card(id).ok_or_else(missing)?;
        Ok(match answer.as_str() {
            Some("detail") => json_of(held.detail(id)),
            Some("card") => json_of(held.row(id)),
            _ => answer,
        })
    }

    /// The card with a checklist, an item, a comment or a file that `has` finds.
    fn card_with(&mut self, has: impl Fn(&HeldCard) -> bool) -> Result<&mut HeldCard, Refusal> {
        self.boards
            .values_mut()
            .flat_map(|held| held.cards.values_mut())
            .find(|card| has(card))
            .ok_or_else(missing)
    }

    fn checklist_route(&mut self, method: &str, id: i64, rest: &[&str], body: &Value) -> Answer {
        let next = self.id();
        let card = self.card_with(|card| card.detail.checklists.iter().any(|l| l.id == id))?;
        let card_id = card.detail.card.id;
        let lists = &mut card.detail.checklists;
        let at = lists.iter().position(|list| list.id == id);
        let at = at.ok_or_else(missing)?;
        let answer = match (method, rest) {
            ("PATCH", []) => {
                patch(&mut lists[at].name, body, "name");
                json_of(&lists[at])
            }
            ("DELETE", []) => {
                lists.remove(at);
                Value::Null
            }
            ("POST", ["items"]) => {
                let item = Item {
                    id: next,
                    checklist_id: id,
                    text: text_of(body, "text"),
                    position: position_at(&lists[at].items, place_of(body), None),
                    ..Item::default()
                };
                lists[at].items.push(item.clone());
                json_of(item)
            }
            _ => return Err(problem(403, READ_ONLY)),
        };
        self.card(card_id, |_| {});
        Ok(answer)
    }

    fn item_route(&mut self, method: &str, id: i64, rest: &[&str], body: &Value) -> Answer {
        let has = |list: &Checklist| list.items.iter().any(|item| item.id == id);
        let card = self.card_with(|card| card.detail.checklists.iter().any(has))?;
        let (card_id, list_id) = (card.detail.card.id, card.detail.card.list_id);
        let list = card.detail.checklists.iter_mut().find(|list| has(list));
        let items = &mut list.ok_or_else(missing)?.items;
        let at = items.iter().position(|item| item.id == id);
        let at = at.ok_or_else(missing)?;
        let answer = match (method, rest) {
            ("PATCH", []) => {
                let item = &mut items[at];
                patch(&mut item.text, body, "text");
                patch(&mut item.assignee_id, body, "assigneeId");
                patch(&mut item.due_at, body, "dueAt");
                if let Some(done) = body["completed"].as_bool() {
                    item.completed_at = done.then(now);
                }
                json_of(&items[at])
            }
            ("DELETE", []) => {
                items.remove(at);
                Value::Null
            }
            ("POST", ["moves"]) => {
                items[at].position = position_at(&*items, place_of(body), Some(id));
                json_of(&items[at])
            }
            ("POST", ["cards"]) => {
                let text = items.remove(at).text;
                let made = self.add_card(list_id, &text);
                let held = self.holding_card(made).ok_or_else(missing)?;
                json_of(held.row(made))
            }
            _ => return Err(problem(403, READ_ONLY)),
        };
        self.card(card_id, |_| {});
        Ok(answer)
    }

    fn comment_route(&mut self, method: &str, id: i64, rest: &[&str], body: &Value) -> Answer {
        let me = self.me;
        let card = self.card_with(|card| card.comments.iter().any(|each| each.id == id))?;
        let card_id = card.detail.card.id;
        let at = card.comments.iter().position(|each| each.id == id);
        let at = at.ok_or_else(missing)?;
        let comment = &mut card.comments[at];
        let mut answer = Value::Null;
        match (method, rest) {
            ("PATCH", []) => {
                patch(&mut comment.text, body, "text");
                comment.edited_at = Some(now());
                answer = json_of(&*comment);
            }
            ("DELETE", []) => {
                card.comments.remove(at);
            }
            (_, ["reactions", name]) => {
                let on = method == "PUT";
                match comment.reactions.iter_mut().find(|each| each.name == *name) {
                    Some(given) => toggle(&mut given.user_ids, me, on),
                    None => comment.reactions.push(Reaction {
                        name: (*name).to_owned(),
                        user_ids: vec![me],
                    }),
                }
            }
            _ => return Err(problem(403, READ_ONLY)),
        }
        self.card(card_id, |_| {});
        Ok(answer)
    }

    fn attachment_route(&mut self, method: &str, id: i64, rest: &[&str], body: &Value) -> Answer {
        let has = |card: &HeldCard| card.detail.attachments.iter().any(|file| file.id == id);
        let card = self.card_with(has)?;
        let card_id = card.detail.card.id;
        let files = &mut card.detail.attachments;
        let mut answer = Value::Null;
        match (method, rest) {
            ("PATCH", []) => {
                if let Some(file) = files.iter_mut().find(|file| file.id == id) {
                    patch(&mut file.name, body, "name");
                    answer = json_of(&*file);
                }
            }
            ("DELETE", []) => files.retain(|file| file.id != id),
            _ => return Err(problem(403, READ_ONLY)),
        }
        self.card(card_id, |_| {});
        Ok(answer)
    }

    pub fn upload(&mut self, _method: &str, path: &str, file: FileUpload) -> Answer {
        let path = path.strip_prefix("/api/v1").unwrap_or(path);
        let id = path
            .strip_prefix("/cards/")
            .and_then(|rest| rest.strip_suffix("/files"))
            .and_then(|id| id.parse::<i64>().ok())
            .ok_or_else(|| problem(403, READ_ONLY))?;
        let next = self.id();
        let me = self.me;
        let is_picture = file.mime.starts_with("image/");
        let made = Attachment {
            id: next,
            card_id: Some(id),
            name: file.name.clone(),
            size: file.bytes.len() as i64,
            preview_width: is_picture.then_some(800),
            preview_height: is_picture.then_some(600),
            created_by: Some(me),
            created_by_name: Some("You".to_owned()),
            created_at: now(),
            ..Attachment::default()
        };
        self.files.insert(next, (file.name, file.bytes));
        let answer = json_of(&made);
        self.card(id, |detail| detail.attachments.insert(0, made));
        Ok(answer)
    }

    pub fn download(&self, path: &str) -> Result<FileDownload, Refusal> {
        let id = path
            .split('/')
            .nth(4)
            .and_then(|id| id.parse::<i64>().ok())
            .ok_or_else(missing)?;
        let (name, bytes) = self.files.get(&id).ok_or_else(missing)?;
        Ok(FileDownload {
            name: Some(name.clone()),
            bytes: bytes.clone(),
        })
    }
}

fn page_of(items: Vec<Value>) -> Value {
    json!({
        "page": 1,
        "pageSize": 100,
        "totalItems": items.len(),
        "totalPages": 1,
        "items": items,
    })
}

fn templates() -> Value {
    let template = |key: &str, name: &str, about: &str, background: &str, lists: &[&str]| {
        json!({
            "key": key,
            "name": name,
            "about": about,
            "background": background,
            "lists": lists,
            "cards": 3,
        })
    };
    json!({ "items": [
        template("kanban", "Kanban", "Work that flows from an idea to done.", "runova",
            &["Ideas", "Ready", "Doing", "Done"]),
        template("sprint", "Sprint", "Two weeks of work for a software team.", "dawn",
            &["Backlog", "Sprint", "Review", "Done"]),
        template("bugs", "Bug tracker", "Reports from users, from the first look to the fix.", "ember",
            &["New", "Confirmed", "Fixing", "Fixed"]),
    ] })
}

fn people() -> Vec<Person> {
    [
        (-1, "Demo", "owner", Access::Manage),
        (-2, "Maya Lindqvist", "admin", Access::Manage),
        (-3, "Omar Haddad", "member", Access::Write),
        (-4, "Priya Nair", "viewer", Access::Read),
    ]
    .into_iter()
    .map(|(user_id, name, role, access)| Person {
        user_id,
        display_name: name.to_owned(),
        team_role: role.to_owned(),
        board_role: None,
        access,
    })
    .collect()
}

/// What the demo opens with, as it is at a moment: a launch in the middle of it, and two boards to browse.
pub fn demo_boards(at: Timestamp) -> BoardServer {
    // So many hours from then, and before it when negative.
    let hours = |count: i64| iso(at + SignedDuration::from_hours(count));
    let mut server = BoardServer::new();
    let launch = server.add_board(
        TEAM,
        "Northwind",
        "Spring launch",
        &["Ideas", "To do", "In progress", "Review", "Done"],
    );
    let lists = server.list_ids(launch);
    let labels: Vec<i64> = [
        ("Design", "purple"),
        ("Build", "blue"),
        ("Copy", "yellow"),
        ("Urgent", "red"),
    ]
    .into_iter()
    .enumerate()
    .map(|(at, (name, color))| {
        let id = server.id();
        server.board(launch, |content| {
            content.labels.push(Label {
                id,
                board_id: launch,
                name: name.to_owned(),
                color: color.to_owned(),
                position: (at + 1) as f64 * 65_536.0,
                revision: 1,
            });
        });
        id
    })
    .collect();
    let priority = server.id();
    server.board(launch, |content| {
        content.board.background = "aurora".to_owned();
        content.board.starred = true;
        content.board.description =
            Some("Everything that has to be ready before the spring catalog goes live.".to_owned());
        content.lists[2].wip_limit = Some(3);
        content.lists[3].color = Some("purple".to_owned());
        content.fields.push(Field {
            id: priority,
            board_id: launch,
            name: "Priority".to_owned(),
            kind: "select".to_owned(),
            options: [("high", "High", "red"), ("low", "Low", "gray")]
                .into_iter()
                .map(|(id, name, color)| FieldOption {
                    id: id.to_owned(),
                    name: name.to_owned(),
                    color: Some(color.to_owned()),
                })
                .collect(),
            on_card: true,
            position: 65_536.0,
            revision: 1,
        });
    });

    let [design, build, copy, urgent] = labels[..] else {
        return server;
    };
    type Ids<'a> = &'a [i64];
    let put = |server: &mut BoardServer,
               list: usize,
               title: &str,
               labels: Ids,
               members: Ids,
               due: Option<i64>| {
        let id = server.add_card(lists[list], title);
        server.card(id, |detail| {
            detail.card.label_ids = labels.to_vec();
            detail.card.member_ids = members.to_vec();
            detail.card.due_at = due.map(hours);
        });
        id
    };
    put(
        &mut server,
        0,
        "Customer stories with photos",
        &[copy],
        &[],
        None,
    );
    put(
        &mut server,
        0,
        "A page that compares the two sizes",
        &[],
        &[],
        None,
    );
    put(
        &mut server,
        1,
        "Write the shipping page",
        &[copy, urgent],
        &[-1],
        Some(-20),
    );
    put(
        &mut server,
        1,
        "Pick the launch date with the whole team",
        &[],
        &[-1, -2, -3],
        Some(70),
    );
    put(&mut server, 1, "Order stickers", &[], &[], Some(190));
    let hero = put(
        &mut server,
        2,
        "New hero for the shop",
        &[design, build],
        &[-1, -2],
        Some(5),
    );
    let search = put(
        &mut server,
        2,
        "Search that knows typos",
        &[build],
        &[-3],
        Some(96),
    );
    put(
        &mut server,
        3,
        "Gift cards at checkout",
        &[build],
        &[-2],
        Some(30),
    );
    for (title, label) in [("Choose the photos", design), ("New size chart", copy)] {
        let id = put(&mut server, 4, title, &[label], &[-2], Some(-200));
        server.card(id, |detail| detail.card.completed_at = Some(hours(-150)));
    }

    let ids: Vec<i64> = (0..6).map(|_| server.id()).collect();
    server.card(hero, |detail| {
        detail.card.start_at = Some(hours(-40));
        detail.card.cover_color = Some("sky".to_owned());
        detail.card.fields.push(FieldValue {
            field_id: priority,
            value: "high".to_owned(),
        });
        detail.description = Some(
            "The hero has to say **what is new this spring** in one sentence.\n\n\
             - Headline under 8 words\n- One button, not two\n\n> Keep the photo under 200 KB."
                .to_owned(),
        );
        detail.remind_minutes = Some(60);
        detail.watching = true;
        detail.checklists.push(Checklist {
            id: ids[0],
            card_id: hero,
            name: "Before it goes live".to_owned(),
            position: 65_536.0,
            items: [
                ("The headline is agreed", true),
                ("Works on a small phone", false),
                ("Nothing moves with reduced motion", false),
            ]
            .into_iter()
            .enumerate()
            .map(|(at, (text, done))| Item {
                id: ids[at + 1],
                checklist_id: ids[0],
                text: text.to_owned(),
                position: (at + 1) as f64 * 65_536.0,
                completed_at: done.then(|| hours(-8)),
                assignee_id: (at == 1).then_some(DEMO_USER),
                due_at: None,
            })
            .collect(),
        });
        detail.attachments.push(Attachment {
            id: ids[4],
            card_id: Some(hero),
            name: "The brief".to_owned(),
            url: Some("https://northwind.example/spring".to_owned()),
            created_by: Some(-2),
            created_by_name: Some("Maya Lindqvist".to_owned()),
            created_at: hours(-30),
            ..Attachment::default()
        });
        detail.relations.push(Relation {
            card_id: search,
            kind: "blocks".to_owned(),
            title: "Search that knows typos".to_owned(),
            board_id: launch,
            board_name: "Spring launch".to_owned(),
            list_name: "In progress".to_owned(),
            ..Relation::default()
        });
    });
    server.card(search, |detail| {
        detail.repeat = None::<Repeat>;
        detail.description = Some("Try *sneekers* and *jaket*.".to_owned());
    });
    let first = server.add_comment(
        hero,
        -2,
        "First draft is up. @[Demo](user:-1) can you look at the headline?",
    );
    server.add_comment(
        hero,
        -3,
        "I like the second photo more. The first one is too dark.",
    );
    if let Some(card) = server.held_card(hero)
        && let Some(comment) = card.comments.iter_mut().find(|each| each.id == first)
    {
        comment.reactions.push(Reaction {
            name: "thumbs-up".to_owned(),
            user_ids: vec![-3],
        });
    }
    let ready = server
        .boards
        .get(&launch)
        .map(|held| rules::ready_rules(&held.open(), "UTC"))
        .unwrap_or_default();
    for ready in ready
        .into_iter()
        .filter(|ready| ready.name == "I take this" || ready.name.starts_with("Done in"))
    {
        let id = server.id();
        if let Some(held) = server.boards.get_mut(&launch) {
            held.rules.push(Rule {
                id,
                name: ready.name,
                enabled: true,
                definition: Definition { ..ready.rule },
                run_count: 4,
                last_run_at: Some(hours(-26)),
                ..Rule::default()
            });
        }
    }

    for (who, card, action, details) in [
        (-2, search, "card-labelled", json!({ "label": "Build" })),
        (
            -2,
            search,
            "card-assigned",
            json!({ "name": "Omar Haddad" }),
        ),
        (
            -2,
            hero,
            "card-moved",
            json!({ "from": "To do", "to": "In progress" }),
        ),
        (
            -1,
            hero,
            "item-completed",
            json!({ "item": "The headline is agreed" }),
        ),
    ] {
        server.me = who;
        server.note(launch, Some(card), action, details);
    }
    server.me = DEMO_USER;
    if let Some(held) = server.boards.get_mut(&launch) {
        for (entry, back) in held.activity.iter_mut().zip([-8, -27, -50, -51]) {
            entry.at = hours(back);
        }
        for card in held.cards.values_mut() {
            for (comment, back) in card.comments.iter_mut().zip([-2, -5]) {
                comment.created_at = hours(back);
            }
        }
    }

    let support = server.add_board(
        TEAM,
        "Northwind",
        "Support",
        &["New", "Answering", "Solved"],
    );
    server.board(support, |content| {
        content.board.background = "runova".to_owned()
    });
    let lists = server.list_ids(support);
    for (list, title) in [
        (0, "Order 4411 arrived without the belt"),
        (0, "Can't pay with the new card"),
        (1, "Change the address of order 4398"),
        (2, "Return label for order 4301"),
    ] {
        server.add_card(lists[list], title);
    }
    let hiring = server.add_board(
        TEAM,
        "Northwind",
        "Hiring",
        &["Applied", "Talking", "Hired"],
    );
    server.board(hiring, |content| {
        content.board.background = "plum".to_owned();
        content.board.visibility = "private".to_owned();
    });
    let lists = server.list_ids(hiring);
    server.add_card(lists[0], "Photographer, Malm\u{f6}");
    server.add_card(lists[1], "Warehouse lead");
    server.events.clear();
    server
}
