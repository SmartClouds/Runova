//! The shapes of the boards API (docs/website/api-contract.md, "Boards"), as the website's
//! `apps/desktop/src/shared/boards/model.ts` has them.

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

/// A field the server may send as null and that has an empty value of its own here.
fn or_default<'de, D: Deserializer<'de>, T: Default + Deserialize<'de>>(
    input: D,
) -> Result<T, D::Error> {
    Ok(Option::<T>::deserialize(input)?.unwrap_or_default())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Access {
    Read = 1,
    Write = 2,
    Manage = 3,
    /// Only that there is such a board: a private one of a team the person owns. Also what one this
    /// version does not know counts as.
    #[default]
    #[serde(other)]
    Name = 0,
}

#[test]
fn an_access_this_version_does_not_know_is_the_least() {
    let read = |name: &str| serde_json::from_str::<Access>(&format!("\"{name}\"")).unwrap();
    assert_eq!(read("from-the-future"), Access::Name);
    assert_eq!(read("write"), Access::Write);
    assert!(Access::Name < Access::Read && Access::Write < Access::Manage);
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Summary {
    pub id: i64,
    pub team_id: i64,
    pub team_name: String,
    pub name: String,
    pub description: Option<String>,
    pub background: String,
    pub background_file_id: Option<i64>,
    pub visibility: String,
    pub access: Access,
    pub starred: bool,
    pub watching: bool,
    pub last_opened_at: Option<String>,
    pub open_cards: Option<u32>,
    pub is_template: bool,
    pub shared: bool,
    pub created_at: String,
    pub closed_at: Option<String>,
    pub revision: i64,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Person {
    pub user_id: i64,
    pub display_name: String,
    pub team_role: String,
    pub board_role: Option<String>,
    pub access: Access,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct List {
    pub id: i64,
    pub board_id: i64,
    pub name: String,
    pub color: Option<String>,
    pub position: f64,
    pub wip_limit: Option<u32>,
    pub archived_at: Option<String>,
    pub revision: i64,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Label {
    pub id: i64,
    pub board_id: i64,
    #[serde(deserialize_with = "or_default")]
    pub name: String,
    pub color: String,
    pub position: f64,
    pub revision: i64,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct FieldOption {
    pub id: String,
    pub name: String,
    pub color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Field {
    pub id: i64,
    pub board_id: i64,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(deserialize_with = "or_default")]
    pub options: Vec<FieldOption>,
    pub on_card: bool,
    pub position: f64,
    pub revision: i64,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Button {
    pub id: i64,
    pub name: String,
    pub trigger: String,
    pub color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FieldValue {
    pub field_id: i64,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Card {
    pub id: i64,
    pub board_id: i64,
    pub list_id: i64,
    pub number: i64,
    pub title: String,
    pub has_description: bool,
    pub is_template: bool,
    pub cover_color: Option<String>,
    pub cover_file_id: Option<i64>,
    pub location: Option<String>,
    pub start_at: Option<String>,
    pub due_at: Option<String>,
    pub completed_at: Option<String>,
    pub repeats: bool,
    #[serde(deserialize_with = "or_default")]
    pub label_ids: Vec<i64>,
    #[serde(deserialize_with = "or_default")]
    pub member_ids: Vec<i64>,
    #[serde(deserialize_with = "or_default")]
    pub fields: Vec<FieldValue>,
    pub checklist_items: u32,
    pub checklist_done: u32,
    pub comments: u32,
    pub attachments: u32,
    pub votes: u32,
    pub position: f64,
    pub created_at: String,
    pub updated_at: String,
    pub archived_at: Option<String>,
    pub revision: i64,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Content {
    pub board: Summary,
    pub lists: Vec<List>,
    pub labels: Vec<Label>,
    pub fields: Vec<Field>,
    pub people: Vec<Person>,
    #[serde(deserialize_with = "or_default")]
    pub buttons: Vec<Button>,
    pub cards: Vec<Card>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Gone {
    pub kind: String,
    pub id: i64,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Changes {
    pub revision: i64,
    pub reload: bool,
    pub board: Summary,
    pub people: Vec<Person>,
    pub lists: Vec<List>,
    pub labels: Vec<Label>,
    pub fields: Vec<Field>,
    /// All of them, or none of it when no rule changed.
    pub buttons: Option<Vec<Button>>,
    pub cards: Vec<Card>,
    pub deleted: Vec<Gone>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Item {
    pub id: i64,
    pub checklist_id: i64,
    pub text: String,
    pub position: f64,
    pub completed_at: Option<String>,
    pub assignee_id: Option<i64>,
    pub due_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Checklist {
    pub id: i64,
    pub card_id: i64,
    pub name: String,
    pub position: f64,
    pub items: Vec<Item>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Attachment {
    pub id: i64,
    pub card_id: Option<i64>,
    pub name: String,
    /// The address of a link. A file has none.
    pub url: Option<String>,
    #[serde(deserialize_with = "or_default")]
    pub size: i64,
    pub preview_width: Option<u32>,
    pub preview_height: Option<u32>,
    pub created_by: Option<i64>,
    pub created_by_name: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Relation {
    pub card_id: i64,
    pub kind: String,
    pub title: String,
    pub number: i64,
    pub board_id: i64,
    pub board_name: String,
    pub list_name: String,
    pub completed_at: Option<String>,
    pub archived_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Repeat {
    pub unit: String,
    pub every: u32,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Detail {
    pub card: Card,
    pub description: Option<String>,
    pub created_by: Option<i64>,
    pub created_by_name: Option<String>,
    /// The ETag, bare. It changes only with the title and the description.
    #[serde(deserialize_with = "version_text")]
    pub version: String,
    pub checklists: Vec<Checklist>,
    pub attachments: Vec<Attachment>,
    pub relations: Vec<Relation>,
    #[serde(deserialize_with = "or_default")]
    pub voter_ids: Vec<i64>,
    pub watching: bool,
    pub remind_minutes: Option<i64>,
    pub repeat: Option<Repeat>,
}

fn version_text<'de, D: Deserializer<'de>>(input: D) -> Result<String, D::Error> {
    Ok(match Value::deserialize(input)? {
        Value::String(text) => text,
        Value::Null => String::new(),
        other => other.to_string(),
    })
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Reaction {
    pub name: String,
    pub user_ids: Vec<i64>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Comment {
    pub id: i64,
    pub card_id: i64,
    pub author_id: Option<i64>,
    pub author_name: Option<String>,
    pub via: Option<String>,
    pub text: String,
    pub created_at: String,
    pub edited_at: Option<String>,
    #[serde(deserialize_with = "or_default")]
    pub reactions: Vec<Reaction>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Activity {
    pub id: i64,
    pub card_id: Option<i64>,
    pub actor_id: Option<i64>,
    pub actor_name: Option<String>,
    pub rule: Option<String>,
    pub action: String,
    pub at: String,
    pub details: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Template {
    pub key: String,
    pub name: String,
    pub about: String,
    pub background: String,
    pub lists: Vec<String>,
    pub cards: u32,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Page<T> {
    pub items: Vec<T>,
    #[serde(default)]
    pub total_items: u32,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Items<T> {
    pub items: Vec<T>,
}

/// A card that a search found, or that is somebody's, with where it is.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Hit {
    pub card: Card,
    pub board_name: String,
    pub background: String,
    pub list_name: String,
    pub team_id: i64,
    pub team_name: String,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AssignedItem {
    pub id: i64,
    pub text: String,
    pub due_at: Option<String>,
    pub card_id: i64,
    pub card_title: String,
    pub card_number: i64,
    pub board_id: i64,
    pub board_name: String,
    pub background: String,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Assigned {
    pub cards: Vec<Hit>,
    pub items: Vec<AssignedItem>,
}

/// A trigger, a condition or an action of a rule: a type, and the fields that type uses.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Part {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub not: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub list_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from_list_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field_id: Option<i64>,
    /// A template card that a new card is a copy of.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub card_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub place: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub every: Option<i64>,
    /// The weekday, 0 for Sunday, or the day of the month.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub day: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub days: Option<i64>,
    /// After midnight, or around the due date: before it when negative.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub minutes: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub time_zone: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub items: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Definition {
    pub trigger: Part,
    #[serde(deserialize_with = "or_default")]
    pub conditions: Vec<Part>,
    pub actions: Vec<Part>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Rule {
    pub id: i64,
    pub name: String,
    pub enabled: bool,
    #[serde(flatten)]
    pub definition: Definition,
    pub next_run_at: Option<String>,
    pub last_run_at: Option<String>,
    pub run_count: u32,
    /// What it names that is gone. It does nothing until that is fixed.
    pub problem: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RuleRun {
    pub id: i64,
    pub card_id: Option<i64>,
    pub card_title: Option<String>,
    pub cards: u32,
    pub problem: Option<String>,
    pub actor_name: Option<String>,
    pub at: String,
}

/// The link anyone can read a board with. The server says the address only when it makes one.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Share {
    pub url: Option<String>,
    pub created_at: String,
    pub created_by_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Import {
    pub board: Summary,
    pub lists: u32,
    pub cards: u32,
    pub comments: u32,
    /// What did not come along.
    #[serde(deserialize_with = "or_default")]
    pub notes: Vec<String>,
}

/// Where a row goes: to an end, or right after another. Nothing means the bottom.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Place {
    #[serde(rename = "place", skip_serializing_if = "Option::is_none")]
    pub end: Option<End>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub after_id: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum End {
    Top,
    Bottom,
}

impl Place {
    pub const TOP: Self = Self {
        end: Some(End::Top),
        after_id: None,
    };

    pub fn after(id: i64) -> Self {
        Self {
            end: None,
            after_id: Some(id),
        }
    }
}

/// The most a file can hold, as the server checks it.
pub const FILE_BYTES: usize = 25 * 1024 * 1024;
