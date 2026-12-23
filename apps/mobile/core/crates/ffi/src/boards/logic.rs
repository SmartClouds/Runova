//! What a board shows and in which order, worked out as the website does it: places, filters,
//! search terms, the table, the numbers and how values read. Held to `apps/desktop/src/shared/boards`
//! by `packages/protocol/test-vectors/boards-logic-v1.json`.

use super::model::{Assigned, Card, Content, End, Field, Label, Person, Place};
use super::time::{Clock, DueState, MONDAY, full_day_text, week_of};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::HashMap;
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

// ---- Places

/// The room the server leaves between two rows (`Positions.Step`).
const STEP: f64 = 65_536.0;

pub trait Placed {
    fn id(&self) -> i64;
    fn position(&self) -> f64;
}

macro_rules! placed {
    ($($row:ty),*) => {$(
        impl Placed for $row {
            fn id(&self) -> i64 {
                self.id
            }
            fn position(&self) -> f64 {
                self.position
            }
        }
    )*};
}
placed!(
    Card,
    Label,
    Field,
    super::model::List,
    super::model::Item,
    super::model::Checklist
);

impl Placed for (i64, f64) {
    fn id(&self) -> i64 {
        self.0
    }
    fn position(&self) -> f64 {
        self.1
    }
}

/// Rows as people see them. Two with one position go by id, as on the server.
pub fn by_place<T: Placed + ?Sized>(a: &T, b: &T) -> Ordering {
    a.position()
        .total_cmp(&b.position())
        .then(a.id().cmp(&b.id()))
}

pub fn in_order<'a, T: Placed>(rows: impl IntoIterator<Item = &'a T>) -> Vec<&'a T> {
    let mut rows: Vec<&T> = rows.into_iter().collect();
    rows.sort_by(|a, b| by_place(*a, *b));
    rows
}

/// The position a row gets at a place among others, as the server will work it out. Only a guess
/// for the moment until it answers.
pub fn position_at<'a, T: Placed + 'a>(
    others: impl IntoIterator<Item = &'a T>,
    place: Place,
    moving: Option<i64>,
) -> f64 {
    let rows = in_order(others.into_iter().filter(|row| Some(row.id()) != moving));
    let end = if place.end == Some(End::Top) {
        0
    } else {
        rows.len()
    };
    let index = place
        .after_id
        .and_then(|after| rows.iter().position(|row| row.id() == after))
        .map_or(end, |at| at + 1);
    let before = index.checked_sub(1).map(|at| rows[at].position());
    let next = rows.get(index).map(|row| row.position());
    match (before, next) {
        (None, None) => STEP,
        (None, Some(next)) => next / 2.0,
        (Some(before), None) => before + STEP,
        (Some(before), Some(next)) => before + (next - before) / 2.0,
    }
}

/// The ids named take the places they already have among all of them, in the order they are named,
/// and the others stay where they are. As on the server, which keeps one order for each person
/// whatever group a board is shown in.
pub fn arranged(all: &[i64], wanted: &[i64]) -> Vec<i64> {
    let mut next = wanted.iter().filter(|id| all.contains(id));
    all.iter()
        .map(|id| match wanted.contains(id) {
            true => *next.next().unwrap_or(id),
            false => *id,
        })
        .collect()
}

/// How to ask for a row to be at an index among its neighbours, itself left out of them.
pub fn place_at<'a, T: Placed + 'a>(
    others: impl IntoIterator<Item = &'a T>,
    index: usize,
) -> Place {
    let rows = in_order(others);
    match index.checked_sub(1).and_then(|at| rows.get(at)) {
        Some(before) => Place::after(before.id()),
        None => Place::TOP,
    }
}

// ---- Filter

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, uniffi::Enum)]
#[serde(rename_all = "lowercase")]
pub enum DueFilter {
    Overdue,
    Day,
    Week,
    Month,
    None,
}

/// What a board shows. An empty part asks for nothing, and a card has to pass every other part. In
/// `member_ids`, 0 is for cards nobody is on.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase", default)]
pub struct BoardFilter {
    pub text: String,
    pub label_ids: Vec<i64>,
    pub member_ids: Vec<i64>,
    pub due: Option<DueFilter>,
    /// Only done cards, or only open ones.
    #[serde(with = "done_word")]
    pub done: Option<bool>,
}

mod done_word {
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    pub fn serialize<S: Serializer>(done: &Option<bool>, out: S) -> Result<S::Ok, S::Error> {
        done.map(|done| if done { "done" } else { "open" })
            .serialize(out)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(input: D) -> Result<Option<bool>, D::Error> {
        Ok(Option::<String>::deserialize(input)?.map(|word| word == "done"))
    }
}

/// How many parts are set, for the number on the filter button.
pub fn filter_count(filter: &BoardFilter) -> u32 {
    (usize::from(!filter.text.trim().is_empty())
        + filter.label_ids.len()
        + filter.member_ids.len()
        + usize::from(filter.due.is_some())
        + usize::from(filter.done.is_some())) as u32
}

/// Without accents and in small letters, so "cafe" finds "Café".
pub fn fold(text: &str) -> String {
    text.nfd()
        .filter(|c| !is_combining_mark(*c))
        .collect::<String>()
        .to_lowercase()
}

fn is_due(card: &Card, due: DueFilter, clock: &Clock) -> bool {
    if due == DueFilter::None {
        return card.due_at.is_none();
    }
    let Some(at) = card
        .due_at
        .as_deref()
        .filter(|_| card.completed_at.is_none())
    else {
        return false;
    };
    let most = match due {
        DueFilter::Overdue => {
            return clock.due_state(Some(at), false) == Some(DueState::Overdue);
        }
        DueFilter::Day => 1,
        DueFilter::Week => 7,
        _ => 31,
    };
    clock
        .days_from(at)
        .is_some_and(|days| (0..=most).contains(&days))
}

/// Whether a card shows. Within labels, and within people, one of those picked is enough.
pub fn matches(card: &Card, filter: &BoardFilter, clock: &Clock) -> bool {
    let title = fold(&card.title);
    let number = format!("#{}", card.number);
    if !fold(&filter.text)
        .split_whitespace()
        .all(|word| title.contains(word) || word == number)
    {
        return false;
    }
    if !filter.label_ids.is_empty()
        && !filter
            .label_ids
            .iter()
            .any(|id| card.label_ids.contains(id))
    {
        return false;
    }
    if !filter.member_ids.is_empty()
        && !filter.member_ids.iter().any(|id| match id {
            0 => card.member_ids.is_empty(),
            id => card.member_ids.contains(id),
        })
    {
        return false;
    }
    if filter.due.is_some_and(|due| !is_due(card, due, clock)) {
        return false;
    }
    filter
        .done
        .is_none_or(|done| card.completed_at.is_some() == done)
}

// ---- Search

/// Things a search understands, for those who do not know it can: what to insert, and its name.
pub const SEARCH_HINTS: [(&str, &str); 12] = [
    ("@me", "On my name"),
    ("is:open", "Not done"),
    ("is:done", "Done"),
    ("due:overdue", "Overdue"),
    ("due:week", "Due in 7 days"),
    ("due:none", "No due date"),
    ("has:files", "With files"),
    ("is:watching", "That I watch"),
    ("is:archived", "Archived"),
    ("label:", "With a label"),
    ("list:", "In a list"),
    ("board:", "On a board"),
];

const STATES: [&str; 3] = ["is:open", "is:done", "is:archived"];

/// Split at spaces outside quotes, as the server does (`CardQuery.cs`).
fn terms(query: &str) -> Vec<&str> {
    let mut found = Vec::new();
    let mut start = None;
    let mut quoted = false;
    for (at, c) in query.char_indices() {
        if c == '"' {
            quoted = !quoted;
        }
        if c.is_whitespace() && !quoted {
            if let Some(from) = start.take() {
                found.push(&query[from..at]);
            }
        } else if start.is_none() {
            start = Some(at);
        }
    }
    found.extend(start.map(|from| &query[from..]));
    found
}

/// Whether two can not both hold, so that the new one takes the place of the old.
fn excludes(a: &str, b: &str) -> bool {
    (a.starts_with("due:") && b.starts_with("due:")) || (STATES.contains(&a) && STATES.contains(&b))
}

pub fn has_operator(query: &str, operator: &str) -> bool {
    terms(query).contains(&operator)
}

/// The search with an operator added, ready to go on typing.
pub fn add_operator(query: &str, operator: &str) -> String {
    let now = terms(query);
    if now.contains(&operator) {
        return query.to_owned();
    }
    let open = operator.ends_with(':');
    let mut kept: Vec<&str> = now
        .into_iter()
        .filter(|term| open || !excludes(term, operator))
        .collect();
    kept.push(operator);
    kept.join(" ") + if open { "" } else { " " }
}

pub fn remove_operator(query: &str, operator: &str) -> String {
    let kept: Vec<&str> = terms(query)
        .into_iter()
        .filter(|term| *term != operator)
        .collect();
    kept.join(" ")
}

fn is_operator(term: &str) -> bool {
    let lower = term.to_lowercase();
    let after = |start: &str| {
        lower
            .strip_prefix(start)
            .is_some_and(|rest| !rest.is_empty())
    };
    after("-")
        || after("@")
        || lower
            .strip_prefix('#')
            .is_some_and(|rest| !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()))
        || ["label:", "list:", "board:", "due:", "is:", "has:"]
            .iter()
            .any(|start| after(start))
}

/// The words of a search that can be in a title, to mark them there.
pub fn search_words(query: &str) -> Vec<String> {
    terms(query)
        .into_iter()
        .filter(|term| !is_operator(term))
        .map(|term| term.replace('"', "").trim().to_owned())
        .filter(|term| !term.is_empty())
        .collect()
}

// ---- My work

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkEntry {
    /// Its place among the cards, or among the items.
    Card(usize),
    Item(usize),
}

pub struct WorkGroup {
    pub key: &'static str,
    pub label: &'static str,
    pub entries: Vec<WorkEntry>,
}

const GROUPS: [(&str, &str); 5] = [
    ("overdue", "Overdue"),
    ("today", "Today"),
    ("week", "In the next 7 days"),
    ("later", "Later"),
    ("none", "No due date"),
];

/// What a person has to do, by when it is due. Groups with nothing in them are left out.
pub fn work_groups(work: &Assigned, clock: &Clock) -> Vec<WorkGroup> {
    let mut entries: Vec<(&str, WorkEntry)> = work
        .cards
        .iter()
        .enumerate()
        .map(|(at, hit)| {
            (
                hit.card.due_at.as_deref().unwrap_or(""),
                WorkEntry::Card(at),
            )
        })
        .chain(
            work.items
                .iter()
                .enumerate()
                .map(|(at, item)| (item.due_at.as_deref().unwrap_or(""), WorkEntry::Item(at))),
        )
        .collect();
    entries.sort_by_key(|(due, _)| *due);
    let group_of = |due: &str| match clock.days_from(due) {
        None => "none",
        Some(_) if clock.due_state(Some(due), false) == Some(DueState::Overdue) => "overdue",
        Some(0) => "today",
        Some(days) if days <= 7 => "week",
        Some(_) => "later",
    };
    GROUPS
        .into_iter()
        .map(|(key, label)| WorkGroup {
            key,
            label,
            entries: entries
                .iter()
                .filter(|(due, _)| group_of(due) == key)
                .map(|(_, entry)| *entry)
                .collect(),
        })
        .filter(|group| !group.entries.is_empty())
        .collect()
}

// ---- Table

enum Key {
    Number(f64),
    Text(String),
}

/// By the numbers in them and without minding accents or capitals: "card 9" before "Card 10".
fn compare_text(a: &str, b: &str) -> Ordering {
    let (a, b) = (fold(a), fold(b));
    let (mut a, mut b) = (a.as_str(), b.as_str());
    loop {
        match (a.chars().next(), b.chars().next()) {
            (None, None) => return Ordering::Equal,
            (None, _) => return Ordering::Less,
            (_, None) => return Ordering::Greater,
            (Some(x), Some(y)) if x.is_ascii_digit() && y.is_ascii_digit() => {
                let digits = |text: &str| {
                    text.find(|c: char| !c.is_ascii_digit())
                        .unwrap_or(text.len())
                };
                let (x, rest_a) = a.split_at(digits(a));
                let (y, rest_b) = b.split_at(digits(b));
                let (x, y) = (x.trim_start_matches('0'), y.trim_start_matches('0'));
                let order = x.len().cmp(&y.len()).then(x.cmp(y));
                if order != Ordering::Equal {
                    return order;
                }
                (a, b) = (rest_a, rest_b);
            }
            (Some(x), Some(y)) => {
                // Letters come after spaces and signs, as in a dictionary.
                let order = (x.is_alphanumeric(), x).cmp(&(y.is_alphanumeric(), y));
                if order != Ordering::Equal {
                    return order;
                }
                (a, b) = (&a[x.len_utf8()..], &b[y.len_utf8()..]);
            }
        }
    }
}

fn joined_names(ids: &[i64], names: &HashMap<i64, &str>) -> Option<Key> {
    let mut all: Vec<&str> = ids
        .iter()
        .map(|id| names.get(id).copied().unwrap_or(""))
        .collect();
    all.sort_by(|a, b| compare_text(a, b));
    Some(all.join(" "))
        .filter(|text| !text.is_empty())
        .map(Key::Text)
}

/// The cards as the table has them, by a column: `board`, `number`, `title`, `list`, `labels`,
/// `people`, `start`, `due`, `progress`, `updated` or `field:<id>`. Those with nothing in the
/// column come last, either way round.
pub fn sort_cards<'a>(
    content: &Content,
    cards: impl IntoIterator<Item = &'a Card>,
    by: &str,
    down: bool,
) -> Vec<&'a Card> {
    let places: HashMap<i64, usize> = in_order(&content.lists)
        .iter()
        .enumerate()
        .map(|(at, list)| (list.id, at))
        .collect();
    let place = |card: &Card| places.get(&card.list_id).copied().unwrap_or(places.len());
    let mut cards: Vec<&Card> = cards.into_iter().collect();
    cards.sort_by(|a, b| place(a).cmp(&place(b)).then(by_place(*a, *b)));

    let labels: HashMap<i64, &str> = content
        .labels
        .iter()
        .map(|label| {
            let name = if label.name.is_empty() {
                &label.color
            } else {
                &label.name
            };
            (label.id, name.as_str())
        })
        .collect();
    let people: HashMap<i64, &str> = content
        .people
        .iter()
        .map(|person| (person.user_id, person.display_name.as_str()))
        .collect();
    let field = by
        .strip_prefix("field:")
        .and_then(|id| id.parse::<i64>().ok())
        .and_then(|id| content.fields.iter().find(|field| field.id == id));
    let moment = |iso: &Option<String>| {
        iso.as_deref()
            .and_then(super::time::parse)
            .map(|at| Key::Number(at.as_millisecond() as f64))
    };
    let key = |card: &Card| -> Option<Key> {
        match by {
            "number" => Some(Key::Number(card.number as f64)),
            "title" => Some(Key::Text(card.title.clone())),
            "list" => Some(Key::Number(place(card) as f64)),
            "labels" => joined_names(&card.label_ids, &labels),
            "people" => joined_names(&card.member_ids, &people),
            "start" => moment(&card.start_at),
            "due" => moment(&card.due_at),
            "updated" => moment(&Some(card.updated_at.clone())),
            "progress" if card.completed_at.is_some() => Some(Key::Number(2.0)),
            "progress" => (card.checklist_items > 0).then(|| {
                Key::Number(f64::from(card.checklist_done) / f64::from(card.checklist_items))
            }),
            _ => {
                let field = field?;
                let value = &card.fields.iter().find(|v| v.field_id == field.id)?.value;
                match field.kind.as_str() {
                    _ if value.is_empty() => None,
                    "number" => value.parse().ok().map(Key::Number),
                    // A choice goes by the place it has among the others: High, Medium, Low.
                    "select" => field
                        .options
                        .iter()
                        .position(|option| option.id == *value)
                        .map(|at| Key::Number(at as f64)),
                    _ => Some(Key::Text(value.clone())),
                }
            }
        }
    };
    if by == "board" || (by.starts_with("field:") && field.is_none()) {
        return cards;
    }
    let mut keyed: Vec<(Option<Key>, &Card)> = cards.into_iter().map(|c| (key(c), c)).collect();
    keyed.sort_by(|(a, _), (b, _)| {
        let order = match (a, b) {
            (Some(a), Some(b)) => match (a, b) {
                (Key::Number(a), Key::Number(b)) => a.total_cmp(b),
                (Key::Text(a), Key::Text(b)) => compare_text(a, b),
                _ => Ordering::Equal,
            },
            (a, b) => return a.is_none().cmp(&b.is_none()),
        };
        if down { order.reverse() } else { order }
    });
    keyed.into_iter().map(|(_, card)| card).collect()
}

// ---- Fields

/// A field's value as people read it, or none when it has nothing to show.
pub fn field_text(field: &Field, value: &str) -> Option<String> {
    match field.kind.as_str() {
        "checkbox" => (value == "true").then(|| "Yes".to_owned()),
        "select" => field
            .options
            .iter()
            .find(|option| option.id == value)
            .map(|option| option.name.clone()),
        // A day and not a moment, so the time zone has no say in it.
        "date" => value.parse().ok().map(full_day_text),
        _ => (!value.is_empty()).then(|| value.to_owned()),
    }
}

// ---- Mentions

/// Mentions in a comment. The API wants `@[Mia](user:12)`; people write and read `@Mia`.
struct Mention<'a> {
    name: &'a str,
    len: usize,
}

fn mention(text: &str) -> Option<Mention<'_>> {
    let rest = text.strip_prefix("@[")?;
    let (name, after) = rest.split_once("](user:")?;
    let (id, _) = after.split_once(')')?;
    // The people of the demo have ids below zero.
    let digits = id.strip_prefix('-').unwrap_or(id);
    let number = (1..=18).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit());
    let fits = !name.is_empty() && !name.contains([']', '\r', '\n']) && name.chars().count() <= 120;
    (fits && (id == "all" || number)).then(|| Mention {
        name,
        len: "@[](user:)".len() + name.len() + id.len(),
    })
}

/// The text with every mention changed by `write`.
fn with_mentions(text: &str, write: impl Fn(&str) -> String) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find("@[") {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        match mention(rest) {
            Some(found) => {
                out.push_str(&write(found.name));
                rest = &rest[found.len..];
            }
            None => {
                out.push_str("@[");
                rest = &rest[2..];
            }
        }
    }
    out + rest
}

/// The text as it is written in a field.
pub fn decode_mentions(text: &str) -> String {
    with_mentions(text, |name| format!("@{name}"))
}

/// Markdown with each mention as bold text.
pub fn mentions_to_markdown(text: &str) -> String {
    with_mentions(text, |name| {
        let mut out = String::from("**@");
        for c in name.chars() {
            if "\\`*_[]<>".contains(c) {
                out.push('\\');
            }
            out.push(c);
        }
        out + "**"
    })
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// The length of `name` at the start of `text`, whatever the capitals, when it is there.
fn starts_with_name(text: &str, name: &str) -> Option<usize> {
    let mut len = 0;
    let mut chars = text.chars();
    for wanted in name.chars() {
        let c = chars.next()?;
        if !c.to_lowercase().eq(wanted.to_lowercase()) {
            return None;
        }
        len += c.len_utf8();
    }
    (!chars.next().is_some_and(is_word)).then_some(len)
}

/// Back to the API's form: every `@Name` of someone on the board, the longest name that fits.
pub fn encode_mentions(text: &str, people: &[Person]) -> String {
    let mut names: Vec<(&str, String)> = people
        .iter()
        .map(|person| (person.display_name.as_str(), person.user_id.to_string()))
        .chain([("Everyone", "all".to_owned())])
        // A name with a bracket in it can not be written in the API's form.
        .filter(|(name, _)| {
            !name.is_empty() && name.chars().count() <= 120 && !name.contains([']', '\r', '\n'])
        })
        .collect();
    names.sort_by_key(|(name, _)| std::cmp::Reverse(name.encode_utf16().count()));
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    let mut before = ' ';
    while let Some(c) = rest.chars().next() {
        let hit = if c == '@' && !is_word(before) {
            names
                .iter()
                .find_map(|(name, id)| Some((name, id, starts_with_name(&rest[1..], name)?)))
        } else {
            None
        };
        let len = match hit {
            Some((name, id, len)) => {
                out.push_str(&format!("@[{name}](user:{id})"));
                1 + len
            }
            None => {
                out.push(c);
                c.len_utf8()
            }
        };
        before = rest[..len].chars().next_back().unwrap_or(' ');
        rest = &rest[len..];
    }
    out
}

/// The `@na` being written at the end of a text: what is after the sign, for people to pick from.
pub fn mention_at(text: &str) -> Option<&str> {
    let from = text.rfind('@')?;
    if text[..from].chars().next_back().is_some_and(is_word) {
        return None;
    }
    let query = &text[from + 1..];
    let fits = query.chars().count() <= 40
        && !query.contains(['\r', '\n'])
        && !query.ends_with(char::is_whitespace);
    fits.then_some(query)
}

/// Those whose name, or a word of it, starts with what was typed. Six at the most.
pub fn suggest_people<'a>(people: &'a [Person], query: &str) -> Vec<&'a Person> {
    let wanted = query.to_lowercase();
    people
        .iter()
        .filter(|person| {
            let name = person.display_name.to_lowercase();
            name.starts_with(&wanted)
                || name
                    .split_whitespace()
                    .any(|word| word.starts_with(&wanted))
        })
        .take(6)
        .collect()
}

// ---- Colors

/// The names a label, a cover, a list or a button can have, and how they read. Gray is also what
/// a color this version does not know becomes.
pub const COLORS: [(&str, &str); 10] = [
    ("green", "Green"),
    ("yellow", "Yellow"),
    ("orange", "Orange"),
    ("red", "Red"),
    ("purple", "Purple"),
    ("blue", "Blue"),
    ("sky", "Sky"),
    ("lime", "Lime"),
    ("pink", "Pink"),
    ("gray", "Gray"),
];

pub const BACKGROUNDS: [(&str, &str); 12] = [
    ("runova", "Runova"),
    ("slate", "Slate"),
    ("ocean", "Ocean"),
    ("plum", "Plum"),
    ("ember", "Ember"),
    ("sand", "Sand"),
    ("dawn", "Dawn"),
    ("aurora", "Aurora"),
    ("dusk", "Dusk"),
    ("lagoon", "Lagoon"),
    ("meadow", "Meadow"),
    ("nebula", "Nebula"),
];

pub fn color_label(name: &str) -> &'static str {
    COLORS
        .iter()
        .find(|(color, _)| *color == name)
        .map_or("Gray", |(_, label)| label)
}

/// A label without a name goes by its color.
pub fn label_name(label: &Label) -> &str {
    if label.name.is_empty() {
        color_label(&label.color)
    } else {
        &label.name
    }
}

/// A person's circle: the same color for the same person everywhere, and their initials.
pub fn avatar(user_id: i64, name: &str) -> (String, &'static str) {
    let words: Vec<&str> = name.split_whitespace().collect();
    let first = words.first().and_then(|word| word.chars().next());
    let last = (words.len() > 1)
        .then(|| words.last().and_then(|word| word.chars().next()))
        .flatten();
    let letters: String = first.into_iter().chain(last).collect();
    let initials = if letters.is_empty() {
        "?".to_owned()
    } else {
        letters.to_uppercase()
    };
    // Gray is for nobody in particular, so nobody gets it.
    let color = (user_id.wrapping_mul(7)).unsigned_abs() as usize % (COLORS.len() - 1);
    (initials, COLORS[color].0)
}

// ---- Numbers

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct StatRow {
    /// Of the list, person or label. 0 is for cards with nobody on them, or without a label.
    pub id: i64,
    pub name: String,
    pub color: Option<String>,
    pub open: u32,
    pub done: u32,
    pub overdue: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct WeekStat {
    pub from: i32,
    pub done: u32,
}

/// A board in numbers, for its dashboard. Cards that are templates do not count.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub total: u32,
    pub open: u32,
    pub done: u32,
    pub overdue: u32,
    /// Open, and due within seven days.
    pub this_week: u32,
    /// Open, and without a due date.
    pub no_date: u32,
    pub lists: Vec<StatRow>,
    /// Those with something to do, the busiest first.
    pub people: Vec<StatRow>,
    pub labels: Vec<StatRow>,
    /// How many were completed in each of the last eight weeks, this one last.
    pub weeks: Vec<WeekStat>,
}

const WEEKS: i32 = 8;

pub fn board_stats(content: &Content, cards: &[&Card], clock: &Clock) -> Stats {
    let work: Vec<&Card> = cards.iter().copied().filter(|c| !c.is_template).collect();
    let open: Vec<&Card> = work
        .iter()
        .copied()
        .filter(|card| card.completed_at.is_none())
        .collect();
    let late =
        |card: &Card| clock.due_state(card.due_at.as_deref(), false) == Some(DueState::Overdue);
    let row = |id: i64, name: &str, color: Option<&str>, has: &dyn Fn(&Card) -> bool| {
        let own = work.iter().filter(|card| has(card)).count() as u32;
        let left: Vec<&&Card> = open.iter().filter(|card| has(card)).collect();
        StatRow {
            id,
            name: name.to_owned(),
            color: color.map(str::to_owned),
            open: left.len() as u32,
            done: own - left.len() as u32,
            overdue: left.iter().filter(|card| late(card)).count() as u32,
        }
    };
    let busy = |mut rows: Vec<StatRow>, rest: StatRow| {
        rows.sort_by_key(|row| std::cmp::Reverse(row.open));
        rows.push(rest);
        rows.retain(|row| row.open > 0);
        rows
    };
    let this_week = week_of(clock.today(), MONDAY)[0];
    let mut weeks: Vec<WeekStat> = (0..WEEKS)
        .map(|index| WeekStat {
            from: this_week - 7 * (WEEKS - 1 - index),
            done: 0,
        })
        .collect();
    for card in &work {
        let Some(day) = card.completed_at.as_deref().and_then(|at| clock.day_of(at)) else {
            continue;
        };
        let back = (this_week + 6 - day).div_euclid(7);
        if let Some(week) = usize::try_from(WEEKS - 1 - back)
            .ok()
            .and_then(|at| weeks.get_mut(at))
        {
            week.done += 1;
        }
    }
    Stats {
        total: work.len() as u32,
        open: open.len() as u32,
        done: (work.len() - open.len()) as u32,
        overdue: open.iter().filter(|card| late(card)).count() as u32,
        this_week: open
            .iter()
            .filter(|card| !late(card))
            .filter_map(|card| clock.days_from(card.due_at.as_deref()?))
            .filter(|days| *days <= 7)
            .count() as u32,
        no_date: open.iter().filter(|card| card.due_at.is_none()).count() as u32,
        lists: in_order(&content.lists)
            .into_iter()
            .filter(|list| list.archived_at.is_none())
            .map(|list| {
                row(list.id, &list.name, list.color.as_deref(), &|card| {
                    card.list_id == list.id
                })
            })
            .collect(),
        people: busy(
            content
                .people
                .iter()
                .map(|person| {
                    row(person.user_id, &person.display_name, None, &|card| {
                        card.member_ids.contains(&person.user_id)
                    })
                })
                .collect(),
            row(0, "Nobody", None, &|card| card.member_ids.is_empty()),
        ),
        labels: busy(
            in_order(&content.labels)
                .into_iter()
                .map(|label| {
                    row(label.id, label_name(label), Some(&label.color), &|card| {
                        card.label_ids.contains(&label.id)
                    })
                })
                .collect(),
            row(0, "No label", None, &|card| card.label_ids.is_empty()),
        ),
        weeks,
    }
}
