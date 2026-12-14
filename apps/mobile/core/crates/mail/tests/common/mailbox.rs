//! A person's mail on the fake server: folders, labels, messages with revisions, the change feed from
//! new to old, what can be done to mail, drafts and sending. The same rules as the real server's, as far
//! as the phone can notice them.

use super::contract::Call;
use super::{now_ms, problem};
use serde_json::{Value, json};
use std::collections::HashMap;

/// 2026-12-01, and every message after it one minute later than the one before.
pub const FIRST: i64 = 1_796_083_200_000;
pub const INBOX: &str = "f0000000-0000-4000-8000-000000000001";
pub const ARCHIVE: &str = "f0000000-0000-4000-8000-000000000002";
pub const DRAFTS: &str = "f0000000-0000-4000-8000-000000000003";
pub const SENT: &str = "f0000000-0000-4000-8000-000000000004";
pub const SPAM: &str = "f0000000-0000-4000-8000-000000000005";
pub const TRASH: &str = "f0000000-0000-4000-8000-000000000006";

const PREFIX: &str = "/api/v1/mail";

pub struct Kept {
    pub about: Value,
    /// `cc`, `html`, `attachments` and so on, as the opened letter has them.
    pub letter: Value,
    pub revision: i64,
    pub previous: Option<String>,
    pub draft: Option<Writing>,
}

pub struct Writing {
    pub version: i64,
    pub body: Value,
    pub files: Vec<Value>,
}

pub struct Mailbox {
    pub address: String,
    pub revision: i64,
    /// Changes before this one are forgotten, so whoever was away longer starts over.
    pub forgotten_before: i64,
    pub folders: Vec<Value>,
    pub labels: Vec<Value>,
    /// In the order they came.
    pub messages: Vec<Kept>,
    pub deleted: Vec<(String, i64)>,
    pub identities: Vec<Value>,
    pub senders: Vec<Value>,
    pub rules: Vec<Value>,
    /// When each folder and label changed last.
    touched: HashMap<String, i64>,
    made: u32,
}

/// What a test says about a message. The rest is filled in.
#[derive(Clone)]
pub struct New {
    pub from: (&'static str, &'static str),
    pub to: Vec<&'static str>,
    pub subject: String,
    pub html: String,
    pub folder: &'static str,
    pub thread: Option<String>,
    pub is_read: bool,
    pub letter: Value,
}

pub fn mail(from: &'static str, subject: &str) -> New {
    New {
        from: ("", from),
        to: vec!["sam@example.com"],
        subject: subject.to_owned(),
        html: format!("<p>About {subject}</p>"),
        folder: INBOX,
        thread: None,
        is_read: false,
        letter: json!({}),
    }
}

impl New {
    pub fn named(mut self, name: &'static str) -> Self {
        self.from.0 = name;
        self
    }

    pub fn saying(mut self, html: &str) -> Self {
        html.clone_into(&mut self.html);
        self
    }

    pub fn in_folder(mut self, folder: &'static str) -> Self {
        self.folder = folder;
        self
    }

    pub fn answering(mut self, thread: &str) -> Self {
        self.thread = Some(thread.to_owned());
        self
    }

    pub fn to(mut self, people: &[&'static str]) -> Self {
        self.to = people.to_vec();
        self
    }

    pub fn read(mut self) -> Self {
        self.is_read = true;
        self
    }

    /// More of the opened letter, such as its `cc` or `attachments`.
    pub fn with(mut self, letter: Value) -> Self {
        self.letter = letter;
        self
    }
}

fn person(address: &str) -> Value {
    json!({ "name": null, "address": address })
}

fn words_of(html: &str) -> String {
    let mut out = String::new();
    let mut is_tag = false;
    for letter in html.chars() {
        match letter {
            '<' => is_tag = true,
            '>' => {
                is_tag = false;
                out.push(' ');
            }
            _ if !is_tag => out.push(letter),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn missing(what: &str) -> (u16, Value) {
    problem(404, "not-found", what, json!({}))
}

/// A parameter of the query, with its escapes undone.
fn parameter(target: &str, name: &str) -> Option<String> {
    let (_, query) = target.split_once('?')?;
    let value = query
        .split('&')
        .find_map(|pair| pair.strip_prefix(&format!("{name}=")))?;
    let mut bytes = Vec::new();
    let mut rest = value.bytes();
    while let Some(byte) = rest.next() {
        bytes.push(match byte {
            b'+' => b' ',
            b'%' => {
                let hex = [rest.next().unwrap(), rest.next().unwrap()];
                u8::from_str_radix(std::str::from_utf8(&hex).unwrap(), 16).unwrap()
            }
            other => other,
        });
    }
    Some(String::from_utf8(bytes).unwrap())
}

impl Mailbox {
    pub fn new(address: &str) -> Self {
        let kinds = [
            (INBOX, "inbox"),
            (ARCHIVE, "archive"),
            (DRAFTS, "drafts"),
            (SENT, "sent"),
            (SPAM, "spam"),
            (TRASH, "trash"),
        ];
        Self {
            address: address.to_owned(),
            revision: 1,
            forgotten_before: 0,
            folders: kinds
                .iter()
                .enumerate()
                .map(|(position, (id, kind))| {
                    json!({ "id": id, "kind": kind, "name": kind.to_uppercase(), "parentId": null,
                        "position": position })
                })
                .collect(),
            labels: Vec::new(),
            messages: Vec::new(),
            deleted: Vec::new(),
            identities: vec![json!({
                "addressId": "a0000000-0000-4000-8000-000000000001", "address": address,
                "name": "Sam Reed", "signature": "<p>Sam</p>", "isDefault": true,
            })],
            senders: Vec::new(),
            rules: Vec::new(),
            touched: HashMap::new(),
            made: 0,
        }
    }

    fn id(&mut self) -> String {
        self.made += 1;
        format!("e0000000-0000-4000-8000-{:012}", self.made)
    }

    /// Something changed.
    pub fn touch(&mut self) -> i64 {
        self.revision += 1;
        self.revision
    }

    fn touch_one(&mut self, id: &str) {
        let revision = self.touch();
        self.touched.insert(id.to_owned(), revision);
    }

    /// Takes a folder or a label away.
    pub fn drop_one(&mut self, id: &str) {
        let revision = self.touch();
        self.folders.retain(|f| f["id"] != id);
        self.labels.retain(|l| l["id"] != id);
        self.deleted.push((id.to_owned(), revision));
    }

    pub fn add(&mut self, new: New) -> String {
        let id = self.id();
        let revision = self.touch();
        let at = FIRST + i64::from(self.made) * 60_000;
        let mut letter = json!({
            "messageId": null, "cc": [], "bcc": [], "replyTo": [], "senderCheck": "pass",
            "text": null, "html": new.html, "hasRemoteImages": false, "attachments": [],
            "deliveries": [],
        });
        for (name, value) in new.letter.as_object().into_iter().flatten() {
            letter[name] = value.clone();
        }
        let has_files = letter["attachments"]
            .as_array()
            .is_some_and(|a| !a.is_empty());
        let name = (!new.from.0.is_empty()).then_some(new.from.0);
        self.messages.push(Kept {
            about: json!({
                "id": id, "threadId": new.thread.clone().unwrap_or_else(|| id.clone()),
                "folderId": new.folder, "from": { "name": name, "address": new.from.1 },
                "to": new.to.iter().map(|a| person(a)).collect::<Vec<_>>(),
                "subject": new.subject, "snippet": words_of(&new.html), "sentAt": at - 1000,
                "receivedAt": at, "size": 1000, "isRead": new.is_read, "isStarred": false,
                "hasAttachments": has_files, "spamReasons": [], "isAnswered": false,
                "sendState": (new.folder == SENT).then_some("sent"), "sendAt": null,
                "sendProblem": null, "labelIds": [],
            }),
            letter,
            revision,
            previous: None,
            draft: None,
        });
        id
    }

    pub fn add_folder(&mut self, name: &str, parent: Option<&str>) -> String {
        let id = self.id();
        self.touch_one(&id);
        self.folders.push(json!({
            "id": id, "kind": "custom", "name": name, "parentId": parent,
            "position": self.folders.len(),
        }));
        id
    }

    pub fn add_label(&mut self, name: &str, color: &str) -> String {
        let id = self.id();
        self.touch_one(&id);
        self.labels
            .push(json!({ "id": id, "name": name, "color": color }));
        id
    }

    pub fn kept(&self, id: &str) -> Option<&Kept> {
        self.messages.iter().find(|m| m.about["id"] == id)
    }

    pub fn about(&self, id: &str) -> &Value {
        &self.kept(id).expect("the message is there").about
    }

    /// Changes a message, as another device would.
    pub fn change(&mut self, id: &str, change: impl FnOnce(&mut Kept)) {
        let revision = self.touch();
        let kept = self.messages.iter_mut().find(|m| m.about["id"] == id);
        let kept = kept.expect("the message is there");
        change(kept);
        kept.revision = revision;
    }

    pub fn remove(&mut self, id: &str) {
        let revision = self.touch();
        self.messages.retain(|m| m.about["id"] != id);
        self.deleted.push((id.to_owned(), revision));
    }

    fn kind(&self, folder: &Value) -> String {
        let found = self.folders.iter().find(|f| f["id"] == *folder);
        found.map_or(String::new(), |f| f["kind"].as_str().unwrap().to_owned())
    }

    fn counted_folders(&self) -> Vec<Value> {
        self.folders
            .iter()
            .map(|folder| {
                let inside = || {
                    let here = folder["id"].clone();
                    self.messages
                        .iter()
                        .filter(move |m| m.about["folderId"] == here)
                };
                let mut folder = folder.clone();
                folder["total"] = json!(inside().count());
                folder["unread"] = json!(inside().filter(|m| m.about["isRead"] == false).count());
                folder
            })
            .collect()
    }

    fn changes(&self, target: &str) -> (u16, Value) {
        let since = parameter(target, "since").unwrap();
        let limit: usize = parameter(target, "limit").unwrap().parse().unwrap();
        let first = since == "0" || since.starts_with("p-");
        let (mut below, mut known) = (usize::MAX, self.revision);
        if let Some(place) = since.strip_prefix("p-") {
            let (seq, until) = place.split_once('-').unwrap();
            (below, known) = (seq.parse().unwrap(), until.parse().unwrap());
        } else if !first {
            known = since.parse().unwrap();
        }
        if known < self.forgotten_before || known > self.revision {
            let detail = "You were away too long. Read everything again.";
            return problem(410, "resync-required", detail, json!({}));
        }
        let mut found: Vec<(usize, &Kept)> = self.messages.iter().enumerate().collect();
        if first {
            found.retain(|(seq, _)| *seq < below);
            found.reverse();
        } else {
            found.retain(|(_, m)| m.revision > known);
            found.sort_by_key(|(_, m)| m.revision);
        }
        let has_more = found.len() > limit;
        found.truncate(limit);
        let (next, more) = match (first, has_more, found.last()) {
            (true, true, Some((seq, _))) => (format!("p-{seq}-{known}"), true),
            (true, _, _) => (known.to_string(), self.revision > known),
            (false, true, Some((_, last))) => (last.revision.to_string(), true),
            _ => (self.revision.to_string(), false),
        };
        // As the real one: all of them on the very first page, and later those that changed.
        let is_news = |one: &Value| {
            let at = self.touched.get(one["id"].as_str().unwrap());
            since == "0" || (!first && at.is_some_and(|at| *at > known))
        };
        let news = |all: Vec<Value>| all.into_iter().filter(is_news).collect::<Vec<_>>();
        let deleted = self.deleted.iter().filter(|(_, at)| *at > known);
        (
            200,
            json!({
                "next": next, "more": more, "folders": news(self.counted_folders()),
                "labels": news(self.labels.clone()),
                "messages": found.iter().map(|(_, m)| &m.about).collect::<Vec<_>>(),
                "deleted": deleted.map(|(id, _)| id).collect::<Vec<_>>(),
            }),
        )
    }

    fn act(&mut self, body: &Value) -> (u16, Value) {
        let action = body["action"].as_str().unwrap().to_owned();
        let ids = body["messageIds"].as_array().cloned().unwrap_or_default();
        let mut changed = Vec::new();
        for id in ids.iter().filter_map(Value::as_str) {
            let Some(at) = self.messages.iter().position(|m| m.about["id"] == id) else {
                continue;
            };
            let here = self.messages[at].about["folderId"].clone();
            let is_away = |kind: &str| kind == "spam" || kind == "trash";
            let was_away = is_away(&self.kind(&here));
            let previous = self.messages[at].previous.clone();
            let to = match action.as_str() {
                "archive" => Some(ARCHIVE.to_owned()),
                "trash" => Some(TRASH.to_owned()),
                "spam" => Some(SPAM.to_owned()),
                "move" => body["folderId"].as_str().map(str::to_owned),
                "notSpam" | "restore" => Some(previous.unwrap_or_else(|| INBOX.to_owned())),
                "delete" => {
                    if was_away {
                        self.remove(id);
                        changed.push(json!({ "id": id, "folderId": here }));
                    }
                    continue;
                }
                _ => None,
            };
            let label = body["labelId"].clone();
            let goes_away = to
                .as_ref()
                .is_some_and(|to| is_away(&self.kind(&json!(to))));
            self.change(id, |kept| {
                let about = &mut kept.about;
                match action.as_str() {
                    "read" | "unread" => about["isRead"] = json!(action == "read"),
                    "star" | "unstar" => about["isStarred"] = json!(action == "star"),
                    "label" => about["labelIds"].as_array_mut().unwrap().push(label),
                    "unlabel" => about["labelIds"]
                        .as_array_mut()
                        .unwrap()
                        .retain(|l| *l != label),
                    _ => {}
                }
                if let Some(to) = to {
                    if goes_away && !was_away {
                        kept.previous = here.as_str().map(str::to_owned);
                    } else if !goes_away {
                        kept.previous = None;
                    }
                    about["folderId"] = json!(to);
                }
            });
            changed.push(json!({ "id": id, "folderId": here }));
        }
        (
            200,
            json!({ "changed": changed.len(), "messages": changed }),
        )
    }

    /// Good enough for the tests: every word is somewhere in the subject, the sender or the text.
    fn search(&self, target: &str) -> (u16, Value) {
        let text = parameter(target, "q").unwrap_or_default().to_lowercase();
        let has_all = |kept: &&Kept| {
            let there = format!("{} {}", kept.about, kept.letter["html"]).to_lowercase();
            text.split_whitespace().all(|word| there.contains(word))
        };
        let folder = parameter(target, "folder");
        let is_listed = |kept: &&Kept| {
            let is_there = folder
                .as_ref()
                .is_none_or(|id| kept.about["folderId"] == **id);
            let is_unread = parameter(target, "view").as_deref() == Some("unread");
            is_there && !(is_unread && kept.about["isRead"] == true)
        };
        let mut seen = std::collections::HashSet::new();
        let items: Vec<Value> = self
            .messages
            .iter()
            .rev()
            .filter(has_all)
            .filter(is_listed)
            .filter(|kept| folder.is_none() || seen.insert(kept.about["threadId"].to_string()))
            .map(|kept| {
                let about = &kept.about;
                json!({
                    "id": about["threadId"], "subject": about["subject"],
                    "snippet": about["snippet"], "people": [about["from"]], "to": about["to"],
                    "count": 1, "unread": u8::from(about["isRead"] == false),
                    "receivedAt": about["receivedAt"], "isStarred": about["isStarred"],
                    "hasAttachments": about["hasAttachments"], "sendState": about["sendState"],
                    "labelIds": about["labelIds"],
                })
            })
            .collect();
        (200, json!({ "items": items, "next": null }))
    }

    fn opened(&self, id: &str) -> (u16, Value) {
        let Some(kept) = self.kept(id) else {
            return missing("That message is not in your mailbox.");
        };
        let mut letter = kept.letter.clone();
        letter["summary"] = kept.about.clone();
        (200, letter)
    }

    fn draft_dto(&self, id: &str) -> Value {
        let kept = self.kept(id).unwrap();
        let writing = kept.draft.as_ref().unwrap();
        let from = writing.body["from"].as_str().unwrap_or(&self.address);
        let of = |name: &str| match &writing.body[name] {
            Value::Null => json!([]),
            people => people.clone(),
        };
        json!({
            "id": id, "version": writing.version, "threadId": kept.about["threadId"],
            "from": person(from), "to": of("to"), "cc": of("cc"), "bcc": of("bcc"),
            "subject": writing.body["subject"], "html": writing.body["html"],
            "answersId": writing.body["answersId"], "isForward": writing.body["isForward"],
            "files": writing.files, "savedAt": kept.about["receivedAt"],
            "sendState": kept.about["sendState"], "sendAt": kept.about["sendAt"],
            "sendProblem": kept.about["sendProblem"],
        })
    }

    fn save_draft(&mut self, id: &str, body: &Value) -> (u16, Value) {
        let sent = body["version"].as_i64().unwrap();
        let thread = body["answersId"]
            .as_str()
            .and_then(|answers| self.kept(answers))
            .map(|kept| kept.about["threadId"].clone());
        match self.kept(id) {
            None if sent > 0 => return missing("That draft is not there any more."),
            None => {
                let revision = self.touch();
                self.messages.push(Kept {
                    about: json!({
                        "id": id, "threadId": thread.unwrap_or_else(|| json!(id)),
                        "folderId": DRAFTS, "from": person(&self.address), "to": [],
                        "subject": "", "snippet": "", "sentAt": null, "receivedAt": now_ms(),
                        "size": 10, "isRead": true, "isStarred": false, "hasAttachments": false,
                        "spamReasons": [], "isAnswered": false, "sendState": "draft",
                        "sendAt": null, "sendProblem": null, "labelIds": [],
                    }),
                    letter: json!({}),
                    revision,
                    previous: None,
                    draft: Some(Writing {
                        version: 0,
                        body: Value::Null,
                        files: Vec::new(),
                    }),
                });
            }
            Some(kept) if kept.about["sendState"] != "draft" => {
                return problem(409, "already-sent", "It was sent already.", json!({}));
            }
            Some(kept) if kept.draft.as_ref().unwrap().version != sent => {
                let detail = "The draft was changed on another device.";
                return problem(409, "conflict", detail, json!({}));
            }
            Some(_) => {}
        }
        let body = body.clone();
        self.change(id, |kept| {
            kept.about["subject"] = body["subject"].clone();
            kept.about["to"] = body["to"].clone();
            kept.about["snippet"] = json!(words_of(body["html"].as_str().unwrap()));
            let writing = kept.draft.as_mut().unwrap();
            writing.version += 1;
            writing.body = body;
        });
        (200, self.draft_dto(id))
    }

    fn add_file(&mut self, id: &str, file: &Value) -> (u16, Value) {
        let mut file = file.clone();
        self.change(id, |kept| {
            let files = &mut kept.draft.as_mut().unwrap().files;
            let index = files.iter().filter_map(|f| f["index"].as_i64()).max();
            file["index"] = json!(index.map_or(0, |last| last + 1));
            files.push(file.clone());
            kept.about["hasAttachments"] = json!(true);
        });
        (200, file)
    }

    fn drafts(&mut self, call: &Call, id: &str, rest: &str) -> (u16, Value) {
        let body = call.body.clone().unwrap_or_default();
        if (call.method.as_str(), rest) == ("PUT", "") {
            return self.save_draft(id, &body);
        }
        if self.kept(id).is_none_or(|kept| kept.draft.is_none()) {
            return missing("That draft is not there any more.");
        }
        match (call.method.as_str(), rest) {
            ("GET", "") => (200, self.draft_dto(id)),
            ("POST", "/files") => {
                let name = parameter(&call.target, "name");
                let kind = parameter(&call.target, "type");
                let file = json!({
                    "fileName": name, "contentType": kind, "size": call.bytes.len(),
                    "contentId": null, "inline": false,
                });
                self.add_file(id, &file)
            }
            ("POST", "/files/copy") => {
                let from = self.kept(body["messageId"].as_str().unwrap()).unwrap();
                let files = from.letter["attachments"].as_array().unwrap().clone();
                let only_shown = body["picturesOnly"] == true;
                let copied: Vec<Value> = files
                    .iter()
                    .filter(|file| !only_shown || file["inline"] == true)
                    .map(|file| self.add_file(id, file).1)
                    .collect();
                (200, json!(copied))
            }
            ("DELETE", rest) => {
                let index = rest.rsplit('/').next().unwrap().parse::<i64>().unwrap();
                self.change(id, |kept| {
                    let files = &mut kept.draft.as_mut().unwrap().files;
                    files.retain(|f| f["index"] != index);
                });
                (204, Value::Null)
            }
            ("POST", "/send") => {
                if self.about(id)["sendState"] != "draft" {
                    return problem(409, "already-sent", "It was sent already.", json!({}));
                }
                let version = self.kept(id).unwrap().draft.as_ref().unwrap().version;
                if body["version"] != version {
                    return problem(409, "conflict", "It was changed.", json!({}));
                }
                let seconds = body["undoSeconds"].as_i64().unwrap_or(0);
                let at = body["at"].as_i64().unwrap_or(now_ms() + seconds * 1000);
                self.change(id, |kept| {
                    kept.about["sendState"] = json!("scheduled");
                    kept.about["sendAt"] = json!(at);
                });
                (
                    200,
                    json!({ "id": id, "sendState": "scheduled", "sendAt": at }),
                )
            }
            ("POST", "/cancel") => {
                self.change(id, |kept| {
                    kept.about["sendState"] = json!("draft");
                    kept.about["sendAt"] = Value::Null;
                });
                (
                    200,
                    json!({ "id": id, "sendState": "draft", "sendAt": null }),
                )
            }
            other => panic!("the fake has no {other:?}"),
        }
    }

    /// What the server does when the time of a letter has come.
    pub fn send_out(&mut self, id: &str) {
        self.change(id, |kept| {
            kept.about["sendState"] = json!("sent");
            kept.about["sendAt"] = Value::Null;
            kept.about["folderId"] = json!(SENT);
            let writing = kept.draft.take().unwrap();
            kept.letter = json!({
                "messageId": null, "cc": writing.body["cc"], "bcc": writing.body["bcc"],
                "replyTo": [], "senderCheck": null, "text": null, "html": writing.body["html"],
                "hasRemoteImages": false, "attachments": writing.files, "deliveries": [],
            });
        });
    }

    pub fn answer(&mut self, call: &Call) -> Option<(u16, Value)> {
        let path = call.target.split('?').next()?.strip_prefix(PREFIX)?;
        let body = call.body.clone().unwrap_or_default();
        let parts: Vec<&str> = path.trim_matches('/').split('/').collect();
        Some(match (call.method.as_str(), parts.as_slice()) {
            ("GET", [""]) => (
                200,
                json!({ "revision": self.revision, "usedBytes": 1000, "quotaBytes": 5000,
                    "folders": self.counted_folders(), "labels": self.labels }),
            ),
            ("GET", ["changes"]) => self.changes(&call.target),
            ("GET", ["threads"]) => self.search(&call.target),
            ("GET", ["threads", id]) => {
                let there: Vec<&Value> = self
                    .messages
                    .iter()
                    .map(|kept| &kept.about)
                    .filter(|about| about["threadId"] == *id)
                    .collect();
                if there.is_empty() {
                    return Some(missing("That conversation is not in your mailbox."));
                }
                (200, json!(there))
            }
            ("GET", ["messages", id]) => self.opened(id),
            ("GET", ["messages", id, "raw"]) => (200, json!(format!("raw {id}"))),
            ("GET", ["messages", id, "attachments", index]) => {
                (200, json!(format!("file {index} of {id}")))
            }
            ("POST", ["actions"]) => self.act(&body),
            ("GET", ["identities"]) => (200, json!(self.identities)),
            ("PUT", ["identities", id]) => {
                if body["isDefault"] == true {
                    for one in &mut self.identities {
                        one["isDefault"] = json!(false);
                    }
                }
                let one = self.identities.iter_mut().find(|i| i["addressId"] == *id)?;
                for name in ["name", "signature", "isDefault"] {
                    one[name] = body[name].clone();
                }
                (200, one.clone())
            }
            (_, ["drafts", id, rest @ ..]) => {
                let rest = rest.iter().map(|part| format!("/{part}"));
                self.drafts(call, id, &rest.collect::<String>())
            }
            ("POST", ["folders"]) => {
                let id = self.add_folder(body["name"].as_str()?, body["parentId"].as_str());
                let all = self.counted_folders();
                (201, all.into_iter().find(|f| f["id"] == id)?)
            }
            ("PATCH", ["folders", id]) => {
                self.touch_one(id);
                let one = self.folders.iter_mut().find(|f| f["id"] == *id)?;
                one["name"] = body["name"].clone();
                let all = self.counted_folders();
                (200, all.into_iter().find(|f| f["id"] == *id)?)
            }
            ("DELETE", ["folders", id]) => {
                self.drop_one(id);
                (204, Value::Null)
            }
            ("POST", ["folders", id, "empty"]) => {
                let inside: Vec<String> = self
                    .messages
                    .iter()
                    .filter(|m| m.about["folderId"] == *id)
                    .filter_map(|m| m.about["id"].as_str().map(str::to_owned))
                    .collect();
                for one in &inside {
                    self.remove(one);
                }
                (200, json!({ "changed": inside.len(), "messages": [] }))
            }
            ("POST", ["labels"]) => {
                if body["name"] == "" {
                    let more = json!({ "errors": { "name": ["Give the label a name."] } });
                    let detail = "Give the label a name.";
                    return Some(problem(400, "validation-failed", detail, more));
                }
                self.add_label(body["name"].as_str()?, body["color"].as_str()?);
                (201, self.labels.last()?.clone())
            }
            ("PATCH", ["labels", id]) => {
                self.touch_one(id);
                let one = self.labels.iter_mut().find(|l| l["id"] == *id)?;
                (one["name"], one["color"]) = (body["name"].clone(), body["color"].clone());
                (200, one.clone())
            }
            ("DELETE", ["labels", id]) => {
                self.drop_one(id);
                (204, Value::Null)
            }
            ("GET", ["senders"]) => (200, json!(self.senders)),
            ("POST", ["senders"]) => {
                let id = self.id();
                let one = json!({ "id": id, "sender": body["sender"], "allow": body["allow"] });
                self.senders.push(one.clone());
                (201, one)
            }
            ("DELETE", ["senders", id]) => {
                self.senders.retain(|s| s["id"] != *id);
                (204, Value::Null)
            }
            ("GET", ["rules"]) => (200, json!(self.rules)),
            ("POST", ["rules"]) => {
                let mut one = body;
                one["id"] = json!(self.id());
                self.rules.push(one.clone());
                (201, one)
            }
            ("PUT", ["rules", id]) => {
                let one = self.rules.iter_mut().find(|r| r["id"] == *id)?;
                *one = body;
                one["id"] = json!(id);
                (200, one.clone())
            }
            ("DELETE", ["rules", id]) => {
                self.rules.retain(|r| r["id"] != *id);
                (204, Value::Null)
            }
            _ => return None,
        })
    }
}
