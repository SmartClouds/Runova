//! What the mail server says and hears, as its OpenAPI document has it.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Person {
    pub name: Option<String>,
    pub address: String,
}

/// How far something written here is.
pub mod send_state {
    pub const DRAFT: &str = "draft";
    pub const SCHEDULED: &str = "scheduled";
    pub const SENDING: &str = "sending";
    pub const SENT: &str = "sent";
    pub const FAILED: &str = "failed";
    pub const BOUNCED: &str = "bounced";
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub position: i64,
    pub total: i64,
    pub unread: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Label {
    pub id: String,
    pub name: String,
    pub color: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: String,
    pub thread_id: String,
    pub folder_id: String,
    pub from: Person,
    pub to: Vec<Person>,
    pub subject: String,
    pub snippet: String,
    pub sent_at: Option<i64>,
    pub received_at: i64,
    pub size: i64,
    pub is_read: bool,
    pub is_starred: bool,
    pub has_attachments: bool,
    pub spam_reasons: Vec<String>,
    pub is_answered: bool,
    pub send_state: Option<String>,
    pub send_at: Option<i64>,
    pub send_problem: Option<String>,
    pub label_ids: Vec<String>,
}

impl Message {
    pub fn state(&self) -> Option<&str> {
        self.send_state.as_deref()
    }

    /// Written here, and not gone out.
    pub fn is_waiting(&self) -> bool {
        self.state()
            .is_some_and(|s| s != send_state::SENT && s != send_state::BOUNCED)
    }

    /// Somebody can go on writing it.
    pub fn is_open_draft(&self) -> bool {
        matches!(self.state(), Some(send_state::DRAFT | send_state::FAILED))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub index: i32,
    pub file_name: String,
    pub content_type: String,
    pub size: i64,
    pub content_id: Option<String>,
    pub inline: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Delivery {
    pub address: String,
    pub state: String,
    pub detail: Option<String>,
    pub at: i64,
}

/// An opened message.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Letter {
    pub summary: Message,
    pub cc: Vec<Person>,
    pub bcc: Vec<Person>,
    pub reply_to: Vec<Person>,
    pub sender_check: Option<String>,
    pub text: Option<String>,
    pub html: Option<String>,
    pub has_remote_images: bool,
    pub attachments: Vec<Attachment>,
    pub deliveries: Vec<Delivery>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Changes {
    pub next: String,
    pub more: bool,
    pub folders: Vec<Folder>,
    pub labels: Vec<Label>,
    pub messages: Vec<Message>,
    pub deleted: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mailbox {
    pub used_bytes: i64,
    pub quota_bytes: i64,
}

/// A conversation as the server's own search lists it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    pub id: String,
    pub subject: String,
    pub snippet: String,
    pub people: Vec<Person>,
    pub to: Vec<Person>,
    pub count: u32,
    pub unread: u32,
    pub received_at: i64,
    pub is_starred: bool,
    pub has_attachments: bool,
    pub send_state: Option<String>,
    pub label_ids: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ThreadPage {
    pub items: Vec<Thread>,
    pub next: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    pub address_id: String,
    pub address: String,
    pub name: String,
    pub signature: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub id: String,
    pub version: i32,
    pub thread_id: String,
    pub from: Person,
    pub to: Vec<Person>,
    pub cc: Vec<Person>,
    pub bcc: Vec<Person>,
    pub subject: String,
    pub html: String,
    pub answers_id: Option<String>,
    pub is_forward: bool,
    pub files: Vec<Attachment>,
    pub saved_at: i64,
    pub send_state: String,
    pub send_at: Option<i64>,
    pub send_problem: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendState {
    pub send_state: String,
    pub send_at: Option<i64>,
}

/// Something done to messages, in the order it was done. Kept until the server has it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Act {
    pub action: String,
    pub message_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label_id: Option<String>,
}
