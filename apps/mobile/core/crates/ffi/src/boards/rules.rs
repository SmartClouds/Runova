//! What a board's rules can be made of: how each part is called where it is picked, which fields
//! it has and how it reads. As `rules.ts` on the website, and the fields are those of `RuleParts.cs`
//! on the server, with a question mark for one that may stay empty.

use super::logic::{color_label, field_text, in_order, label_name};
use super::model::{Content, Definition, Part};
use super::time::{WEEKDAYS, time_of_day};
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, uniffi::Enum)]
pub enum RuleRole {
    Trigger,
    Condition,
    Action,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Spec {
    #[serde(rename = "type")]
    pub kind: &'static str,
    pub label: &'static str,
    pub fields: &'static str,
    /// The heading it is under where there are many to pick from.
    pub group: &'static str,
}

const fn spec(
    group: &'static str,
    kind: &'static str,
    label: &'static str,
    fields: &'static str,
) -> Spec {
    Spec {
        kind,
        label,
        fields,
        group,
    }
}

const ON_CARD: &str = "What is on a card";

pub const TRIGGERS: [Spec; 18] = [
    spec("Cards", "card-added", "A card gets to a list", "listId?"),
    spec("Cards", "card-created", "A card is made", "listId?"),
    spec(
        "Cards",
        "card-moved",
        "A card is moved",
        "listId? fromListId?",
    ),
    spec("Cards", "card-completed", "A card is marked as done", ""),
    spec("Cards", "card-reopened", "A card is opened again", ""),
    spec("Cards", "card-archived", "A card is archived", ""),
    spec(ON_CARD, "label-added", "A label is added", "labelId?"),
    spec(ON_CARD, "label-removed", "A label is taken off", "labelId?"),
    spec(
        ON_CARD,
        "member-added",
        "Someone is put on a card",
        "userId?",
    ),
    spec(
        ON_CARD,
        "member-removed",
        "Someone is taken off a card",
        "userId?",
    ),
    spec(
        ON_CARD,
        "checklist-completed",
        "A checklist is finished",
        "text?",
    ),
    spec(ON_CARD, "comment-added", "Someone comments", "text?"),
    spec(
        ON_CARD,
        "field-changed",
        "A field changes",
        "fieldId value?",
    ),
    spec("Time", "dates-changed", "The dates of a card change", ""),
    spec("Time", "due", "Around a due date", "minutes"),
    spec(
        "Time",
        "schedule",
        "On a schedule",
        "unit every? day? minutes timeZone",
    ),
    spec("Buttons", "card-button", "A button on every card", "color?"),
    spec("Buttons", "board-button", "A button on the board", "color?"),
];

pub const CONDITIONS: [Spec; 9] = [
    spec("", "list", "The list it is in", "listId"),
    spec("", "label", "A label on it", "labelId"),
    spec("", "member", "Who is on it", "userId?"),
    spec("", "due", "When it is due", "value"),
    spec("", "completed", "Whether it is done", ""),
    spec("", "checklists", "Whether its checklists are finished", ""),
    spec("", "text", "What it says", "text"),
    spec("", "field", "A field", "fieldId value?"),
    spec("", "idle", "How long nothing changed", "days"),
];

const ON_IT: &str = "What is on it";

pub const ACTIONS: [Spec; 17] = [
    spec("The card", "move", "Move it to a list", "listId place?"),
    spec("The card", "complete", "Mark it as done", ""),
    spec("The card", "reopen", "Open it again", ""),
    spec("The card", "archive", "Archive it", ""),
    spec(ON_IT, "add-label", "Add a label", "labelId"),
    spec(ON_IT, "remove-label", "Take a label off", "labelId?"),
    spec(ON_IT, "add-member", "Put someone on it", "userId?"),
    spec(ON_IT, "remove-member", "Take someone off it", "userId?"),
    spec(
        ON_IT,
        "set-due",
        "Set its due date",
        "days minutes timeZone",
    ),
    spec(ON_IT, "clear-due", "Take its due date off", ""),
    spec(ON_IT, "set-cover", "Set its color", "color?"),
    spec(ON_IT, "set-field", "Fill in a field", "fieldId value?"),
    spec(ON_IT, "add-checklist", "Add a checklist", "text items"),
    spec("People", "comment", "Write a comment", "text"),
    spec("People", "notify", "Tell someone", "text userId?"),
    spec(
        "The board",
        "create-card",
        "Make a new card",
        "listId text? cardId? place?",
    ),
    spec("The board", "sort-list", "Sort a list", "listId value"),
];

pub fn specs(role: RuleRole) -> &'static [Spec] {
    match role {
        RuleRole::Trigger => &TRIGGERS,
        RuleRole::Condition => &CONDITIONS,
        RuleRole::Action => &ACTIONS,
    }
}

pub fn spec_of(role: RuleRole, kind: &str) -> Option<&'static Spec> {
    specs(role).iter().find(|spec| spec.kind == kind)
}

impl Spec {
    fn needs(&self, field: &str) -> bool {
        self.fields.split(' ').any(|name| name == field)
    }

    /// Whether it has a field at all, needed or not.
    pub fn has(&self, field: &str) -> bool {
        self.fields
            .split(' ')
            .any(|name| name.trim_end_matches('?') == field)
    }

    pub fn may_be_empty(&self, field: &str) -> bool {
        !self.needs(field)
    }
}

/// With one of these no card sets off the rule, so its conditions say which cards it is about.
pub fn has_no_card(trigger: &Part) -> bool {
    matches!(trigger.kind.as_str(), "schedule" | "board-button")
}

/// Done once a run and not to each card.
fn is_once(action: &Part) -> bool {
    matches!(action.kind.as_str(), "create-card" | "sort-list")
}

/// Its value, its name where it is picked, and how it reads.
pub const SORTS: [(&str, &str, &str); 4] = [
    ("due", "What is due first", "by due date"),
    ("title", "Title, A to Z", "by title"),
    ("newest", "Newest first", "newest first"),
    ("created", "Oldest first", "oldest first"),
];

/// Its value, its name where it is picked, how it reads, and how the opposite does.
pub const DUE_CONDITIONS: [(&str, &str, &str, &str); 6] = [
    ("overdue", "Overdue", "it is overdue", "it is not overdue"),
    (
        "day",
        "Due by tomorrow",
        "it is due by tomorrow",
        "it is not due by tomorrow",
    ),
    (
        "week",
        "Due within a week",
        "it is due within a week",
        "it is not due within a week",
    ),
    (
        "month",
        "Due within a month",
        "it is due within a month",
        "it is not due within a month",
    ),
    (
        "any",
        "Has a due date",
        "it has a due date",
        "it has no due date",
    ),
    (
        "none",
        "Has no due date",
        "it has no due date",
        "it has a due date",
    ),
];

/// What a text can hold that is filled in when the rule runs.
pub const PLACEHOLDERS: [(&str, &str); 6] = [
    ("{card}", "Card"),
    ("{number}", "Number"),
    ("{list}", "List"),
    ("{board}", "Board"),
    ("{person}", "Who did it"),
    ("{date}", "Today"),
];

const NINE: i64 = 9 * 60;
const DAY: i64 = 24 * 60;

pub fn part(kind: &str) -> Part {
    Part {
        kind: kind.to_owned(),
        ..Part::default()
    }
}

fn open_lists(content: &Content) -> Vec<(i64, &str)> {
    in_order(&content.lists)
        .into_iter()
        .filter(|list| list.archived_at.is_none())
        .map(|list| (list.id, list.name.as_str()))
        .collect()
}

/// A new part, filled in with the first that the board has of each thing it names.
pub fn default_part(of: &Spec, content: &Content, zone: &str) -> Part {
    let mut made = part(of.kind);
    if of.needs("listId") {
        made.list_id = open_lists(content).first().map(|(id, _)| *id);
    }
    if of.needs("labelId") {
        made.label_id = in_order(&content.labels).first().map(|label| label.id);
    }
    if of.needs("fieldId") {
        made.field_id = in_order(&content.fields).first().map(|field| field.id);
    }
    if of.needs("days") {
        made.days = Some(if of.kind == "idle" { 7 } else { 1 });
    }
    if of.needs("minutes") {
        made.minutes = Some(if of.kind == "due" { -DAY } else { NINE });
    }
    if of.needs("timeZone") {
        made.time_zone = Some(zone.to_owned());
    }
    match of.kind {
        "schedule" => {
            made.unit = Some("week".to_owned());
            made.day = Some(1);
        }
        "due" if of.needs("value") => made.value = Some("overdue".to_owned()),
        "sort-list" => made.value = Some("due".to_owned()),
        _ => {}
    }
    made
}

fn quoted(text: &str) -> String {
    format!("\"{text}\"")
}

/// With the full stop, unless a text it quotes last has brought its own.
fn ended(text: String) -> String {
    let own = [".\"", "!\"", "?\""].iter().any(|end| text.ends_with(end));
    if own { text } else { text + "." }
}

fn plural(count: i64, word: &str) -> String {
    format!("{count} {word}{}", if count == 1 { "" } else { "s" })
}

/// "2 hours", in the largest unit that is whole.
pub fn length_text(minutes: i64) -> String {
    let units = [(7 * DAY, "week"), (DAY, "day"), (60, "hour")];
    units
        .iter()
        .find(|(size, _)| minutes > 0 && minutes % size == 0)
        .map_or_else(
            || plural(minutes, "minute"),
            |(size, word)| plural(minutes / size, word),
        )
}

fn nth(count: i64) -> String {
    let ten = count % 100;
    let end = match count % 10 {
        _ if (11..14).contains(&ten) => "th",
        1 => "st",
        2 => "nd",
        3 => "rd",
        _ => "th",
    };
    format!("{count}{end}")
}

fn set(id: Option<i64>) -> Option<i64> {
    id.filter(|id| *id != 0)
}

/// How a part reads in the middle of a sentence. What it names that is gone is said to be.
pub fn part_text(role: RuleRole, part: &Part, content: &Content) -> String {
    let list = |id: Option<i64>| {
        content
            .lists
            .iter()
            .find(|list| Some(list.id) == id)
            .map_or("a list that is gone".to_owned(), |list| quoted(&list.name))
    };
    let label = |id: Option<i64>| {
        content
            .labels
            .iter()
            .find(|label| Some(label.id) == id)
            .map_or("a label that is gone".to_owned(), |label| {
                format!("the label {}", quoted(label_name(label)))
            })
    };
    let person = |id: Option<i64>| {
        content
            .people
            .iter()
            .find(|person| Some(person.user_id) == id)
            .map_or("someone who is gone".to_owned(), |person| {
                person.display_name.clone()
            })
    };
    let field = content
        .fields
        .iter()
        .find(|field| Some(field.id) == part.field_id);
    let field_name = field.map_or("a field that is gone".to_owned(), |field| {
        quoted(&field.name)
    });
    let checkbox = field.is_some_and(|field| field.kind == "checkbox");
    let filled = part.value.as_deref().filter(|value| !value.is_empty());
    let value = || match (field, filled) {
        (Some(_), Some("true")) if checkbox => "ticked".to_owned(),
        (Some(_), Some(_)) if checkbox => "not ticked".to_owned(),
        (Some(field), Some(value)) => {
            quoted(&field_text(field, value).unwrap_or_else(|| value.to_owned()))
        }
        _ => "nothing".to_owned(),
    };
    let time = time_of_day(part.minutes.unwrap_or(0));
    let text = quoted(part.text.as_deref().unwrap_or("").trim());
    let has_text = part.text.as_deref().is_some_and(|text| !text.is_empty());
    let kind = part.kind.as_str();
    let top = part.place.as_deref() == Some("top");

    let said = match role {
        RuleRole::Trigger => match kind {
            "card-created" if set(part.list_id).is_some() => {
                format!("a card is made in {}", list(part.list_id))
            }
            "card-created" => "a card is made".to_owned(),
            "card-added" if set(part.list_id).is_some() => {
                format!("a card gets to {}", list(part.list_id))
            }
            "card-added" => "a card is made or moved".to_owned(),
            "card-moved" => {
                let mut said = "a card is moved".to_owned();
                if set(part.from_list_id).is_some() {
                    said += &format!(" from {}", list(part.from_list_id));
                }
                if set(part.list_id).is_some() {
                    said += &format!(" to {}", list(part.list_id));
                }
                said
            }
            "card-completed" => "a card is marked as done".to_owned(),
            "card-reopened" => "a card is opened again".to_owned(),
            "card-archived" => "a card is archived".to_owned(),
            "label-added" | "label-removed" => {
                let what = if set(part.label_id).is_some() {
                    label(part.label_id)
                } else {
                    "a label".to_owned()
                };
                let how = if kind == "label-added" {
                    "added to"
                } else {
                    "taken off"
                };
                format!("{what} is {how} a card")
            }
            "member-added" | "member-removed" => {
                let who = if set(part.user_id).is_some() {
                    person(part.user_id)
                } else {
                    "someone".to_owned()
                };
                let how = if kind == "member-added" {
                    "put on"
                } else {
                    "taken off"
                };
                format!("{who} is {how} a card")
            }
            "dates-changed" => "the dates of a card change".to_owned(),
            "checklist-completed" if has_text => {
                format!("a checklist with {text} in its name is finished")
            }
            "checklist-completed" => "a checklist is finished".to_owned(),
            "comment-added" if has_text => format!("someone writes a comment with {text} in it"),
            "comment-added" => "someone comments on a card".to_owned(),
            "field-changed" if filled.is_none() => format!("{field_name} changes"),
            "field-changed" if checkbox => format!("{field_name} is {}", value()),
            "field-changed" => format!("{field_name} is set to {}", value()),
            "due" => match part.minutes.unwrap_or(0) {
                0 => "a card is due".to_owned(),
                minutes if minutes < 0 => format!("a card is due in {}", length_text(-minutes)),
                minutes => format!("a card is {} overdue", length_text(minutes)),
            },
            "schedule" => {
                let every = match part.every {
                    Some(every) if every > 1 => format!("every {}", nth(every)),
                    _ => "every".to_owned(),
                };
                let day = part.day.unwrap_or(1);
                match part.unit.as_deref() {
                    Some("weekday") => format!("it is {time} every weekday"),
                    Some("week") => {
                        let name = usize::try_from(day)
                            .ok()
                            .and_then(|day| WEEKDAYS.get(day).copied());
                        format!("it is {time} {every} {}", name.unwrap_or("week"))
                    }
                    Some("month") => format!("it is {time} on day {day} of {every} month"),
                    _ => format!("it is {time} {every} day"),
                }
            }
            "card-button" => "someone presses the button on a card".to_owned(),
            "board-button" => "someone presses the button on the board".to_owned(),
            _ => String::new(),
        },
        RuleRole::Condition => {
            let not = part.not == Some(true);
            let no = if not { "not " } else { "" };
            match kind {
                "list" => format!("it is {no}in {}", list(part.list_id)),
                "label" => {
                    let has = if not { "does not have" } else { "has" };
                    format!("it {has} {}", label(part.label_id))
                }
                "member" => match (set(part.user_id), not) {
                    (None, true) => "nobody is on it".to_owned(),
                    (None, false) => "someone is on it".to_owned(),
                    _ => format!("{} is {no}on it", person(part.user_id)),
                },
                "due" => DUE_CONDITIONS
                    .iter()
                    .find(|(value, ..)| Some(*value) == part.value.as_deref())
                    .map_or(
                        "it is due",
                        |(_, _, is, is_not)| if not { is_not } else { is },
                    )
                    .to_owned(),
                "completed" => format!("it is {no}done"),
                "checklists" => format!("its checklists are {no}finished"),
                "text" => {
                    let says = if not { "does not say" } else { "says" };
                    format!("it {says} {text}")
                }
                "field" if filled.is_none() => {
                    let state = if not { "empty" } else { "filled in" };
                    format!("{field_name} is {state}")
                }
                "field" => format!("{field_name} is {no}{}", value()),
                "idle" => {
                    let days = plural(part.days.unwrap_or(0), "day");
                    if not {
                        format!("something changed on it in the last {days}")
                    } else {
                        format!("nothing changed on it for {days}")
                    }
                }
                _ => String::new(),
            }
        }
        RuleRole::Action => String::new(),
    };
    if !said.is_empty() {
        return said;
    }

    match kind {
        "move" => {
            let place = if top { "the top of " } else { "" };
            format!("move it to {place}{}", list(part.list_id))
        }
        "complete" => "mark it as done".to_owned(),
        "reopen" => "open it again".to_owned(),
        "archive" => "archive it".to_owned(),
        "add-label" => format!("add {}", label(part.label_id)),
        "remove-label" if set(part.label_id).is_some() => {
            format!("take {} off", label(part.label_id))
        }
        "remove-label" => "take every label off".to_owned(),
        "add-member" if set(part.user_id).is_none() => "put whoever did it on the card".to_owned(),
        "add-member" => format!("put {} on the card", person(part.user_id)),
        "remove-member" if set(part.user_id).is_none() => "take everyone off the card".to_owned(),
        "remove-member" => format!("take {} off the card", person(part.user_id)),
        "set-due" => {
            let when = match part.days.unwrap_or(0) {
                0 => "today".to_owned(),
                1 => "tomorrow".to_owned(),
                days => format!("in {days} days"),
            };
            format!("make it due {when} at {time}")
        }
        "clear-due" => "take its due date off".to_owned(),
        "set-cover" => match part.color.as_deref().filter(|color| !color.is_empty()) {
            Some(color) => format!("make it {}", color_label(color).to_lowercase()),
            None => "take its color off".to_owned(),
        },
        "set-field" if filled.is_none() => format!("empty {field_name}"),
        "set-field" if checkbox => {
            let tick = if filled == Some("true") {
                "tick"
            } else {
                "untick"
            };
            format!("{tick} {field_name}")
        }
        "set-field" => format!("set {field_name} to {}", value()),
        "add-checklist" => format!("add the checklist {text}"),
        "comment" => format!("comment {text}"),
        "notify" if set(part.user_id).is_none() => format!("tell everyone on it {text}"),
        "notify" => format!("tell {} {text}", person(part.user_id)),
        "create-card" => {
            let what = match set(part.card_id) {
                Some(id) => {
                    let copied = content.cards.iter().find(|card| card.id == id);
                    let name = copied.map_or("a template that is gone".to_owned(), |card| {
                        quoted(&card.title)
                    });
                    format!("make a card from {name}")
                }
                None => format!("make the card {text}"),
            };
            let place = if top { "at the top of" } else { "in" };
            format!("{what} {place} {}", list(part.list_id))
        }
        "sort-list" => {
            let how = SORTS
                .iter()
                .find(|(value, ..)| Some(*value) == part.value.as_deref())
                .map_or("", |(.., text)| text);
            format!("sort {} {how}", list(part.list_id))
                .trim()
                .to_owned()
        }
        _ => "do something this version does not know".to_owned(),
    }
}

fn joined(parts: &[String]) -> String {
    match parts.split_last() {
        None => String::new(),
        Some((last, [])) => last.clone(),
        Some((last, rest)) => format!("{} and {last}", rest.join(", ")),
    }
}

/// The whole rule as one sentence.
pub fn rule_text(rule: &Definition, content: &Content) -> String {
    let when = part_text(RuleRole::Trigger, &rule.trigger, content);
    let conditions: Vec<String> = rule
        .conditions
        .iter()
        .map(|part| part_text(RuleRole::Condition, part, content))
        .collect();
    let actions: Vec<String> = rule
        .actions
        .iter()
        .map(|part| part_text(RuleRole::Action, part, content))
        .collect();
    let then = ended(joined(&actions));
    if !conditions.is_empty() && has_no_card(&rule.trigger) {
        return format!(
            "When {when}, take every card where {}: {then}",
            conditions.join(" and ")
        );
    }
    let whole: Vec<String> = [when].into_iter().chain(conditions).collect();
    format!("When {}, {then}", whole.join(" and "))
}

fn missing(field: &str, part: &Part) -> Option<&'static str> {
    let blank = |text: &Option<String>| text.as_deref().is_none_or(|text| text.trim().is_empty());
    let (empty, text) = match field {
        "listId" => (part.list_id.is_none(), "Pick a list."),
        "labelId" => (part.label_id.is_none(), "Pick a label."),
        "fieldId" => (part.field_id.is_none(), "Pick a field."),
        "text" => (blank(&part.text), "Write the text."),
        "value" => (blank(&part.value), "Pick one."),
        "days" => (part.days.is_none(), "Say how many days."),
        "minutes" => (part.minutes.is_none(), "Set a time."),
        "timeZone" => (blank(&part.time_zone), "Set a time zone."),
        "unit" => (blank(&part.unit), "Say how often."),
        "items" => (
            part.items
                .as_deref()
                .is_none_or(|items| items.iter().all(|item| item.trim().is_empty())),
            "Add at least one item.",
        ),
        _ => (false, ""),
    };
    empty.then_some(text)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Problem {
    /// The part it is in, named as the server does: `trigger`, `conditions[0]`, `actions`.
    pub at: String,
    pub text: String,
}

/// The first thing that is still missing, and the part it is missing in.
pub fn rule_problem(rule: &Definition) -> Option<Problem> {
    let problem = |at: String, text: &str| {
        Some(Problem {
            at,
            text: text.to_owned(),
        })
    };
    let parts = [("trigger".to_owned(), RuleRole::Trigger, &rule.trigger)]
        .into_iter()
        .chain(
            rule.conditions
                .iter()
                .enumerate()
                .map(|(at, part)| (format!("conditions[{at}]"), RuleRole::Condition, part)),
        )
        .chain(
            rule.actions
                .iter()
                .enumerate()
                .map(|(at, part)| (format!("actions[{at}]"), RuleRole::Action, part)),
        );
    for (at, role, part) in parts {
        let fields = spec_of(role, &part.kind).map_or("", |spec| spec.fields);
        let first = fields
            .split(' ')
            .filter(|name| !name.ends_with('?'))
            .find_map(|name| missing(name, part));
        if let Some(text) = first {
            return problem(at, text);
        }
        let untitled = part
            .text
            .as_deref()
            .is_none_or(|text| text.trim().is_empty());
        if part.kind == "create-card" && untitled && set(part.card_id).is_none() {
            return problem(at, "Give the new card a title, or pick a template.");
        }
    }
    if rule.actions.is_empty() {
        return problem("actions".to_owned(), "Add something for the rule to do.");
    }
    if rule.conditions.is_empty() && has_no_card(&rule.trigger) && !rule.actions.iter().all(is_once)
    {
        return problem(
            "conditions".to_owned(),
            "Say which cards this is for. Without a condition it would change every card on the board.",
        );
    }
    None
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ReadyRule {
    pub name: String,
    pub rule: Definition,
}

const DONE_WORDS: [&str; 7] = [
    "done",
    "complete",
    "completed",
    "finished",
    "shipped",
    "live",
    "closed",
];

/// Rules most teams want, made for the lists this board has.
pub fn ready_rules(content: &Content, zone: &str) -> Vec<ReadyRule> {
    let lists = open_lists(content);
    let is_done = |name: &str| {
        name.to_lowercase()
            .split(|c: char| !c.is_alphanumeric() && c != '_')
            .any(|word| DONE_WORDS.contains(&word))
    };
    let done = lists
        .iter()
        .find(|(_, name)| is_done(name))
        .or(lists.last())
        .copied();
    let first = lists.first().copied();
    let doing = lists
        .iter()
        .copied()
        .find(|list| Some(*list) != first && Some(*list) != done);
    let schedule = |minutes: i64| Part {
        unit: Some("week".to_owned()),
        day: Some(1),
        minutes: Some(minutes),
        time_zone: Some(zone.to_owned()),
        ..part("schedule")
    };
    let move_to = |id: i64| Part {
        list_id: Some(id),
        place: Some("top".to_owned()),
        ..part("move")
    };
    let mut ready = Vec::new();
    let mut add = |name: String, trigger: Part, actions: Vec<Part>, conditions: Vec<Part>| {
        ready.push(ReadyRule {
            name,
            rule: Definition {
                trigger,
                conditions,
                actions,
            },
        });
    };
    if let Some((id, name)) = done {
        let gets_there = Part {
            list_id: Some(id),
            ..part("card-added")
        };
        add(
            format!("Done in {name}"),
            gets_there,
            vec![part("complete")],
            vec![],
        );
        add(
            format!("To {name} when done"),
            part("card-completed"),
            vec![move_to(id)],
            vec![],
        );
    }
    add(
        "Remind a day before".to_owned(),
        Part {
            minutes: Some(-DAY),
            ..part("due")
        },
        vec![Part {
            text: Some("{card} is due tomorrow.".to_owned()),
            ..part("notify")
        }],
        vec![Part {
            not: Some(true),
            ..part("completed")
        }],
    );
    add(
        "Put cards away".to_owned(),
        schedule(7 * 60),
        vec![part("archive")],
        vec![
            part("completed"),
            Part {
                days: Some(14),
                ..part("idle")
            },
        ],
    );
    add(
        "Done when its checklists are".to_owned(),
        part("checklist-completed"),
        vec![part("complete")],
        vec![part("checklists")],
    );
    add(
        "Whoever makes it has it".to_owned(),
        part("card-created"),
        vec![part("add-member")],
        vec![],
    );
    if let Some((id, _)) = doing {
        let button = Part {
            color: Some("blue".to_owned()),
            ..part("card-button")
        };
        add(
            "I take this".to_owned(),
            button,
            vec![part("add-member"), move_to(id)],
            vec![],
        );
    }
    if let Some((id, _)) = first {
        let plan = Part {
            list_id: Some(id),
            text: Some("Plan the week".to_owned()),
            place: Some("top".to_owned()),
            ..part("create-card")
        };
        add(
            "Weekly planning".to_owned(),
            schedule(NINE),
            vec![plan],
            vec![],
        );
    }
    ready
}
