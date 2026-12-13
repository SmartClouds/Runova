//! What each entry of a board's history says, as `activity.ts` on the website says it.

use super::logic::avatar;
use super::model::Activity;
use serde_json::{Map, Value};

/// A value as JavaScript's `String()` writes it, which is how the website quotes one.
fn plain(value: Option<&Value>) -> String {
    match value {
        None => "undefined".to_owned(),
        Some(Value::String(text)) => text.clone(),
        Some(other) => other.to_string(),
    }
}

fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::String(text)) => !text.is_empty(),
        Some(Value::Number(number)) => number.as_f64() != Some(0.0),
        Some(_) => true,
    }
}

/// Who did it: a person, a rule, or someone whose account is gone.
pub fn actor(entry: &Activity) -> String {
    match (&entry.rule, &entry.actor_name, entry.actor_id) {
        (Some(rule), ..) if !rule.is_empty() => format!("The rule \"{rule}\""),
        (_, Some(name), _) => name.clone(),
        (_, None, None) => "Runova".to_owned(),
        _ => "Deleted account".to_owned(),
    }
}

/// The circle beside it.
pub fn actor_avatar(entry: &Activity) -> (String, &'static str) {
    match entry.actor_id {
        Some(id) if entry.rule.is_none() => avatar(id, entry.actor_name.as_deref().unwrap_or("")),
        _ => ("R".to_owned(), "gray"),
    }
}

/// What was done, to follow the name. `here` is for a card's own history, where naming the card on
/// every line would only be noise. An action this version does not know still says something.
pub fn text(entry: &Activity, here: bool) -> String {
    let empty = Map::new();
    let details = entry
        .details
        .as_ref()
        .and_then(Value::as_object)
        .unwrap_or(&empty);
    let get = |name: &str| details.get(name);
    let has = |name: &str| truthy(get(name));
    let said = |name: &str| plain(get(name));
    let quoted = |name: &str| format!("\"{}\"", said(name));
    let count = |name: &str, what: &str| {
        let count = get(name).and_then(Value::as_f64).unwrap_or(0.0);
        format!("{count} {what}{}", if count == 1.0 { "" } else { "s" })
    };
    let label = || {
        if has("label") {
            quoted("label")
        } else {
            quoted("color")
        }
    };
    let card = if here {
        "this card".to_owned()
    } else {
        quoted("card")
    };
    let list = || quoted("list");

    match entry.action.as_str() {
        "board-created" => "made this board".to_owned(),
        "board-updated" => {
            let fields: Vec<&str> = get("fields")
                .and_then(Value::as_array)
                .map(|fields| fields.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            match fields.as_slice() {
                ["name"] => format!("renamed the board to {}", quoted("name")),
                ["visibility"] if said("visibility") == "private" => {
                    "made the board private".to_owned()
                }
                ["visibility"] => "opened the board to the team".to_owned(),
                [] => "changed the board's settings".to_owned(),
                fields => format!("changed the board's {}", fields.join(", ")),
            }
        }
        "board-closed" => "closed the board".to_owned(),
        "board-reopened" => "opened the board again".to_owned(),
        "board-claimed" => "took over the board".to_owned(),
        "board-templated" if has("isTemplate") => "made the board a template".to_owned(),
        "board-templated" => "made the template a board again".to_owned(),
        "board-copied" => "made this board as a copy of another".to_owned(),
        "board-imported" => "made this board from a file".to_owned(),
        "board-shared" => "turned on the share link".to_owned(),
        "board-unshared" => "turned off the share link".to_owned(),
        "member-set" => {
            let role = said("role");
            let article = if role == "admin" { "an" } else { "a" };
            format!("made {} {article} {role} of the board", said("name"))
        }
        "member-removed" => format!("took {} off the board", said("name")),
        "list-created" => format!("added the list {}", list()),
        "list-updated" if has("was") => {
            format!("renamed the list {} to {}", quoted("was"), list())
        }
        "list-updated" => format!("changed the list {}", list()),
        "list-moved" if has("toAnotherBoard") => {
            format!("moved the list {} to another board", list())
        }
        "list-moved" if has("fromBoard") => {
            format!(
                "moved the list {} here from {}",
                list(),
                quoted("fromBoard")
            )
        }
        "list-moved" => format!("moved the list {}", list()),
        "list-copied" => format!(
            "copied the list {} with {}",
            quoted("from"),
            count("cards", "card")
        ),
        "list-sorted" => format!("sorted the list {}", list()),
        "list-archived" => format!("archived the list {}", list()),
        "list-restored" => format!("brought back the list {}", list()),
        "list-deleted" => format!("deleted the list {}", list()),
        "cards-moved" => format!(
            "moved {} from {} to {}",
            count("cards", "card"),
            quoted("from"),
            quoted("to")
        ),
        "cards-archived" => format!("archived {} in {}", count("cards", "card"), list()),
        "card-created" if has("list") => format!("added {card} to {}", list()),
        "card-created" => format!("added {card}"),
        "card-updated" if has("was") => {
            format!("renamed {} to {}", quoted("was"), quoted("card"))
        }
        "card-updated" if has("description") => format!("changed the description of {card}"),
        "card-updated" => format!("changed {card}"),
        "card-moved" if has("toAnotherBoard") => format!("moved {card} to another board"),
        "card-moved" if has("fromAnotherBoard") => {
            format!("moved {card} here from another board")
        }
        "card-moved" => format!("moved {card} from {} to {}", quoted("from"), quoted("to")),
        "card-copied" if has("from") => format!("copied {card} from {}", quoted("from")),
        "card-copied" => format!("copied {card} here"),
        "card-archived" => format!("archived {card}"),
        "card-restored" => format!("brought back {card}"),
        "card-deleted" => format!("deleted {card}"),
        "card-completed" => format!("completed {card}"),
        "card-reopened" => format!("reopened {card}"),
        "card-dates-changed" if has("dueAt") || has("startAt") => {
            format!("changed the dates of {card}")
        }
        "card-dates-changed" => format!("took the dates off {card}"),
        "card-assigned" => format!("put {} on {card}", said("name")),
        "card-unassigned" => format!("took {} off {card}", said("name")),
        "card-labelled" => format!("added the label {} to {card}", label()),
        "card-unlabelled" => format!("took the label {} off {card}", label()),
        "card-repeated" => format!("made the next {card}, since it repeats"),
        "checklist-added" => format!("added the checklist {} to {card}", quoted("checklist")),
        "checklist-removed" => {
            format!("removed the checklist {} from {card}", quoted("checklist"))
        }
        "item-completed" => format!("ticked {} on {card}", quoted("item")),
        "item-reopened" => format!("unticked {} on {card}", quoted("item")),
        "comment-added" => format!("commented on {card}"),
        "comment-deleted" => format!("deleted a comment on {card}"),
        "file-added" => format!("added the file {} to {card}", quoted("file")),
        "link-added" => format!("added the link {} to {card}", quoted("link")),
        "attachment-removed" => format!("removed {} from {card}", quoted("name")),
        "field-created" => format!("added the field {}", quoted("field")),
        "field-deleted" => format!("deleted the field {}", quoted("field")),
        "field-set" => match get("value") {
            None | Some(Value::Null) => format!("cleared {} on {card}", quoted("field")),
            Some(_) => format!("set {} to {} on {card}", quoted("field"), quoted("value")),
        },
        "rule-created" => format!("added the rule {}", quoted("rule")),
        "rule-updated" if get("enabled") == Some(&Value::Bool(false)) => {
            format!("turned off the rule {}", quoted("rule"))
        }
        "rule-updated" => format!("changed the rule {}", quoted("rule")),
        "rule-deleted" => format!("deleted the rule {}", quoted("rule")),
        "card-related" => format!("linked another card to {card}"),
        "card-unrelated" => format!("unlinked a card from {card}"),
        other => other.replace('-', " "),
    }
}
