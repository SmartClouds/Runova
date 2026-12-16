//! Writing a letter. It is in the phone's database a moment after each change and on the server soon
//! after that, so nothing that was typed is lost. Sending works without a network: the letter waits
//! and goes out by itself.

use crate::accounts::{initials, tone};
use crate::acts::{Action, folder_of};
use crate::api::{
    Act, Attachment, Draft, Identity, Letter, Message, Person, SendState, send_state,
};
use crate::engine::{MailCore, Runner};
use crate::html::{Node, escape, parse, words, write};
use crate::http::{ANSWER_TIMEOUT, ApiError, Payload, read};
use crate::letter::{Paper, QUOTE_CLASS, draw};
use crate::letters::{FILE_TIMEOUT, MailError, file_kind, safe_name};
use crate::mailbox::{NOTICE_SECONDS, Undo};
use crate::news::NewLetter;
use crate::people::{is_address, unique, view_of, written, written_all};
use crate::rich::{self, RichText};
use crate::session::{Session, now_ms};
use crate::settings::identity_view;
use crate::sync::{act_of, fetch_letter};
use crate::view::{
    AnswerKind, ComposerFileView, ComposerView, Doubt, Field, PersonView, SaveState,
};
use reqwest::{Method, Url};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

/// A change is saved when nothing else was typed for so long.
const PAUSE: Duration = Duration::from_millis(900);
const RETRY: [u64; 4] = [3, 10, 30, 60];
const MAX_FILES: usize = 100;
const MAX_BYTES: i64 = 20 * 1024 * 1024;
const MAX_PEOPLE: usize = 50;
const MAX_SUBJECT: usize = 1_000;
pub const SIGNATURE_CLASS: &str = "runova_signature";

/// A file on its way to the server. The phone has its own copy until then.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Upload {
    id: String,
    name: String,
    content_type: String,
    path: PathBuf,
    size: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Wish {
    at: Option<i64>,
    undo_seconds: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Copy {
    message: String,
    pictures_only: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
enum Trouble {
    /// Another device was faster.
    Conflict,
    /// It was sent or thrown away there.
    Gone,
}

/// A letter somebody writes, as the phone keeps it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct LocalDraft {
    thread: String,
    from: Option<String>,
    to: Vec<Person>,
    cc: Vec<Person>,
    bcc: Vec<Person>,
    subject: String,
    /// What the editor holds, as HTML.
    text: String,
    /// What it cannot hold: the signature, and what another program put there.
    kept: String,
    /// The letter this one answers, which goes along as it came.
    quote: Option<String>,
    answers: Option<String>,
    is_forward: bool,
    /// The server's version this stands on, or 0 when it was never there.
    version: i32,
    /// Goes up with every change.
    edits: u64,
    is_saved: bool,
    is_touched: bool,
    files: Vec<Attachment>,
    uploads: Vec<Upload>,
    removed: Vec<i32>,
    copy: Option<Copy>,
    wish: Option<Wish>,
    trouble: Option<Trouble>,
    problem: Option<String>,
    at: i64,
}

/// The letter that is open.
pub(crate) struct Composer {
    pub account: String,
    pub id: String,
    /// None while it is fetched.
    draft: Option<LocalDraft>,
    /// What the editor starts with. It goes its own way after that.
    text: RichText,
    subject: String,
    /// Goes up when the text changes without the editor.
    revision: u32,
    round: u64,
    doubt: Option<(Doubt, Option<i64>)>,
    wrong: Option<String>,
}

/// What became of an answer from a notification.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Fate {
    Going,
    /// Nobody can be reached. It goes out by itself when that changes.
    Later,
    Sent,
    Refused(String),
}

/// One thing the server has to do for a draft.
enum Step {
    Save(u64),
    Copy,
    Remove(i32),
    Upload(Upload),
    Send(Wish),
}

/// Somebody, as a screen hands them over.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PersonInput {
    pub name: Option<String>,
    pub address: String,
}

impl From<PersonInput> for Person {
    fn from(input: PersonInput) -> Self {
        Self {
            name: input.name.filter(|n| !n.trim().is_empty()),
            address: input.address.trim().to_lowercase(),
        }
    }
}

/// An id as the server takes one: a random UUID.
pub(crate) fn new_id() -> String {
    let mut bytes = [0_u8; 16];
    // Without any randomness nothing on the phone would work, TLS first of all.
    let _ = getrandom::fill(&mut bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    )
}

fn signature_of(identity: Option<&Identity>) -> String {
    match identity.map(|i| i.signature.as_str()) {
        Some(signature) if !signature.is_empty() => {
            format!("<div class=\"{SIGNATURE_CLASS}\">{signature}</div>")
        }
        _ => String::new(),
    }
}

fn is_signature(node: &Node) -> bool {
    node.element().is_some_and(|e| e.has_class(SIGNATURE_CLASS))
}

fn with_signature(kept: &str, identity: Option<&Identity>) -> String {
    let mut nodes = parse(kept);
    nodes.retain(|node| !is_signature(node));
    write(&nodes) + &signature_of(identity)
}

fn usual(identities: &[Identity]) -> Option<&Identity> {
    identities
        .iter()
        .find(|one| one.is_default)
        .or(identities.first())
}

/// Takes a saved letter apart: the text, what is kept below it, and the letter it answers.
fn take_apart(html: &str) -> (String, String, Option<String>) {
    let mut nodes = parse(html);
    while nodes
        .last()
        .is_some_and(|n| matches!(n, Node::Text(t) if t.trim().is_empty()))
    {
        nodes.pop();
    }
    let is_quote = nodes
        .last()
        .and_then(Node::element)
        .is_some_and(|e| e.tag == "div" && e.has_class(QUOTE_CLASS));
    let quote = match nodes.last() {
        Some(Node::Element(element)) if is_quote => Some(write(&element.children)),
        _ => None,
    };
    if is_quote {
        nodes.pop();
    }
    let (text, kept) = rich::split(&write(&nodes));
    (text, kept, quote)
}

impl LocalDraft {
    fn of_server(draft: Draft) -> Self {
        let (text, kept, quote) = take_apart(&draft.html);
        Self {
            thread: draft.thread_id,
            from: Some(draft.from.address),
            to: draft.to,
            cc: draft.cc,
            bcc: draft.bcc,
            subject: draft.subject,
            text,
            kept,
            quote,
            answers: draft.answers_id,
            is_forward: draft.is_forward,
            version: draft.version,
            is_saved: true,
            is_touched: true,
            files: draft.files,
            problem: draft.send_problem,
            at: draft.saved_at,
            ..Self::default()
        }
    }

    fn html(&self) -> String {
        let quote = match &self.quote {
            Some(quote) => format!("<div class=\"{QUOTE_CLASS}\">{quote}</div>"),
            None => String::new(),
        };
        format!("{}{}{quote}", self.text, self.kept)
    }

    fn people(&self) -> impl Iterator<Item = &Person> {
        self.to.iter().chain(&self.cc).chain(&self.bcc)
    }

    /// Nobody would miss it.
    fn is_empty(&self) -> bool {
        self.people().next().is_none()
            && self.subject.trim().is_empty()
            && self.files.is_empty()
            && self.uploads.is_empty()
            && self.quote.is_none()
            && rich::read(&self.text).0.is_blank()
            && parse(&self.kept)
                .iter()
                .all(|n| n.is_blank() || is_signature(n))
    }

    fn change(&mut self) {
        self.edits += 1;
        self.is_saved = false;
        self.is_touched = true;
        self.problem = None;
        self.at = now_ms();
    }

    fn bytes(&self) -> i64 {
        let there: i64 = self.files.iter().map(|f| f.size).sum();
        there + self.uploads.iter().map(|u| u.size).sum::<i64>()
    }

    /// Pictures whose place in the text is gone.
    fn orphan(&self) -> Option<i32> {
        let html = self.html();
        self.files
            .iter()
            .find(|file| {
                file.inline
                    && file
                        .content_id
                        .as_ref()
                        .is_some_and(|id| !html.contains(&format!("cid:{id}")))
            })
            .map(|file| file.index)
    }

    fn next(&self) -> Option<Step> {
        if self.trouble.is_some() {
            return None;
        }
        // One that nobody touched has nothing to keep. Its files come once there is a draft.
        if !self.is_touched && self.wish.is_none() {
            return None;
        }
        if !self.is_saved || self.version == 0 {
            return Some(Step::Save(self.edits));
        }
        if self.copy.is_some() {
            return Some(Step::Copy);
        }
        if let Some(index) = self.removed.first() {
            return Some(Step::Remove(*index));
        }
        if let Some(upload) = self.uploads.first() {
            return Some(Step::Upload(upload.clone()));
        }
        let wish = self.wish.clone()?;
        Some(match self.orphan() {
            Some(index) => Step::Remove(index),
            None => Step::Send(wish),
        })
    }

    fn message(&self, id: &str, folder: &str, email: &str) -> Message {
        let text = rich::read(&self.text).0.words();
        let kept = words(&parse(&self.kept));
        let snippet: String = format!("{text} {kept}")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(200)
            .collect();
        Message {
            id: id.to_owned(),
            thread_id: self.thread.clone(),
            folder_id: folder.to_owned(),
            from: Person {
                name: None,
                address: self.from.clone().unwrap_or_else(|| email.to_owned()),
            },
            to: self.to.clone(),
            subject: self.subject.clone(),
            snippet,
            received_at: self.at,
            is_read: true,
            has_attachments: !self.uploads.is_empty() || self.files.iter().any(|f| !f.inline),
            send_state: Some(send_state::DRAFT.to_owned()),
            ..Message::default()
        }
    }
}

fn prefixed(is_forward: bool, subject: &str) -> String {
    let lower = subject.trim_start().to_lowercase();
    let starts = if is_forward {
        ["fwd:", "fw:"].iter()
    } else {
        ["re:", "re :"].iter()
    };
    if starts.clone().any(|start| lower.starts_with(start)) {
        return subject.to_owned();
    }
    let start = if is_forward { "Fwd" } else { "Re" };
    format!("{start}: {subject}").trim().to_owned()
}

/// The letter below an answer, with who wrote it and when.
fn quote_of(letter: &Letter, is_forward: bool, date: &str) -> String {
    let body = match (&letter.html, &letter.text) {
        (Some(html), _) => html.clone(),
        (None, text) => format!(
            "<div style=\"white-space:pre-wrap\">{}</div>",
            escape(text.as_deref().unwrap_or_default())
        ),
    };
    let about = &letter.summary;
    if !is_forward {
        return format!(
            "<p>On {}, {} wrote:</p><blockquote type=\"cite\">{body}</blockquote>",
            escape(date),
            escape(&written(&about.from))
        );
    }
    let lines = [
        ("From", written(&about.from)),
        ("Date", date.to_owned()),
        ("Subject", about.subject.clone()),
        ("To", written_all(&about.to)),
        ("Cc", written_all(&letter.cc)),
    ];
    let head: String = lines
        .iter()
        .filter(|(_, value)| !value.is_empty())
        .map(|(name, value)| format!("<br><b>{name}:</b> {}", escape(value)))
        .collect();
    format!("<p>---------- Forwarded message ----------{head}</p>{body}")
}

fn answer_to(
    letter: &Letter,
    kind: AnswerKind,
    identities: &[Identity],
    own: &HashSet<String>,
    date: &str,
) -> LocalDraft {
    let is_forward = kind == AnswerKind::Forward;
    let lower = |person: &Person| person.address.to_lowercase();
    let is_mine = |person: &Person| own.contains(&lower(person));
    let about = &letter.summary;
    let named: HashSet<String> = about
        .to
        .iter()
        .chain(&letter.cc)
        .chain(&letter.bcc)
        .chain([&about.from])
        .map(lower)
        .collect();
    let identity = identities
        .iter()
        .find(|one| named.contains(&one.address.to_lowercase()))
        .or(usual(identities));

    // Answering one's own letter goes on with the people it was for.
    let sender = if letter.reply_to.is_empty() {
        vec![about.from.clone()]
    } else {
        letter.reply_to.clone()
    };
    let back = if is_mine(&about.from) && !about.to.is_empty() {
        about.to.clone()
    } else {
        sender
    };
    let everybody: Vec<Person> = unique(back.iter().chain(&about.to).cloned())
        .into_iter()
        .filter(|person| !is_mine(person))
        .collect();
    let to = match kind {
        AnswerKind::Forward => Vec::new(),
        AnswerKind::ReplyAll if !everybody.is_empty() => everybody,
        _ => back,
    };
    let taken: HashSet<String> = to.iter().map(lower).collect();
    let cc = if kind == AnswerKind::ReplyAll {
        unique(letter.cc.iter().cloned())
            .into_iter()
            .filter(|one| !is_mine(one) && !taken.contains(&lower(one)))
            .collect()
    } else {
        Vec::new()
    };
    let quote = quote_of(letter, is_forward, date);
    let has_files = if is_forward {
        !letter.attachments.is_empty()
    } else {
        let mut shown = letter
            .attachments
            .iter()
            .filter_map(|f| f.content_id.as_ref());
        shown.any(|id| quote.contains(&format!("cid:{id}")))
    };
    LocalDraft {
        thread: about.thread_id.clone(),
        from: identity.map(|one| one.address.clone()),
        to,
        cc,
        subject: prefixed(is_forward, &about.subject),
        kept: signature_of(identity),
        quote: Some(quote),
        answers: Some(about.id.clone()),
        is_forward,
        copy: has_files.then(|| Copy {
            message: about.id.clone(),
            pictures_only: !is_forward,
        }),
        ..LocalDraft::default()
    }
}

/// What a `mailto:` link asks for.
fn of_link(link: &str) -> Option<(Vec<Person>, Vec<Person>, String, String)> {
    let url = Url::parse(link)
        .ok()
        .filter(|url| url.scheme() == "mailto")?;
    let decode = |text: &str| -> String {
        // A plus is a plus in an address, unlike in a form.
        let fixed = text.replace('+', "%2B");
        Url::parse(&format!("x:?a={fixed}"))
            .ok()
            .and_then(|one| {
                one.query_pairs()
                    .next()
                    .map(|(_, value)| value.into_owned())
            })
            .unwrap_or_default()
    };
    let mut to = crate::people::read_people(&decode(url.path()));
    let (mut cc, mut subject, mut body) = (Vec::new(), String::new(), String::new());
    for pair in url.query().unwrap_or_default().split('&') {
        let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
        let value = decode(value);
        match name.to_lowercase().as_str() {
            "to" => to.extend(crate::people::read_people(&value)),
            "cc" => cc.extend(crate::people::read_people(&value)),
            "subject" => subject = value.replace(['\r', '\n'], " "),
            "body" => body = value.replace("\r\n", "\n"),
            // Others, such as bcc or a file, are not for a link to choose.
            _ => {}
        }
    }
    Some((to, cc, subject, body))
}

fn lines_of(text: &str) -> String {
    let lines = text.split('\n').map(|line| rich::Line {
        kind: rich::LineKind::Plain,
        runs: vec![rich::Run {
            text: line.to_owned(),
            ..rich::Run::default()
        }],
    });
    rich::write_html(&RichText {
        lines: lines.collect(),
    })
}

/// Words people use for a file, in a letter that has none.
fn speaks_of_files(text: &str) -> bool {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .any(|word| {
            matches!(
                word,
                "attached" | "attachment" | "attachments" | "attaching" | "enclosed"
            )
        })
}

// What somebody does.
impl Runner {
    /// The draft as it is now: the open one as it was typed, and any other from the database.
    fn draft(&mut self, account: &str, id: &str) -> Option<LocalDraft> {
        if let Some(open) = &self.composer
            && open.account == account
            && open.id == id
            && open.draft.is_some()
        {
            return open.draft.clone();
        }
        let key = self.lane(account)?.key;
        self.db.draft(key, id).ok().flatten()
    }

    fn keep(&mut self, account: &str, id: &str, draft: LocalDraft) {
        let Some(lane) = self.lane(account) else {
            return;
        };
        let key = lane.key;
        if draft.is_touched || draft.version > 0 {
            let _ = self.db.keep_draft(key, id, &draft);
        }
        if draft.wish.is_some() {
            self.waiting.insert(id.to_owned());
        } else {
            self.waiting.remove(id);
        }
        self.put_draft(account, id, &draft);
        if let Some(open) = &mut self.composer
            && open.account == account
            && open.id == id
        {
            open.draft = Some(draft);
        }
    }

    /// The phone's copy is not needed any more.
    fn forget(&mut self, account: &str, id: &str) {
        if let Some(draft) = self.draft(account, id) {
            for upload in &draft.uploads {
                let _ = std::fs::remove_file(&upload.path);
            }
        }
        if let Some(key) = self.lane(account).map(|lane| lane.key) {
            let _ = self.db.forget_draft(key, id);
        }
        self.waiting.remove(id);
    }

    /// An account signed out, and what was written with it goes.
    pub fn forget_drafts(&mut self, account: &str) {
        let Some(key) = self.lane(account).map(|lane| lane.key) else {
            return;
        };
        for (id, _) in self.db.drafts::<LocalDraft>(key).unwrap_or_default() {
            self.forget(account, &id);
        }
    }

    /// Shows a draft in the lists as it is on the phone.
    fn put_draft(&mut self, account: &str, id: &str, draft: &LocalDraft) {
        if draft.trouble.is_some() || (draft.is_saved && draft.wish.is_none()) || !draft.is_touched
        {
            return;
        }
        let Some(frame) = self.frame(account) else {
            return;
        };
        let Some(email) = self.index.get(account).map(|a| a.email.clone()) else {
            return;
        };
        if let Some(folder) = folder_of(&frame.folders, "drafts") {
            let mut message = draft.message(id, folder, &email);
            let before = self.db.message(frame.key, id).ok().flatten();
            message.is_starred = before.is_some_and(|m| m.is_starred);
            let _ = self.db.put(frame.key, &[message]);
        }
    }

    /// The server put a new letter in a conversation of its own, and the row in the lists goes
    /// there now. Otherwise it moves when the server's copy comes in, and an action on the row
    /// as it was shown finds nothing.
    fn rethread(&mut self, account: &str, id: &str, thread: &str) {
        let Some(key) = self.lane(account).map(|lane| lane.key) else {
            return;
        };
        if let Ok(Some(mut message)) = self.db.message(key, id) {
            message.thread_id = thread.to_owned();
            let _ = self.db.put(key, &[message]);
        }
    }

    /// After a page of changes: what the phone has is newer.
    pub fn put_drafts(&mut self, account: &str) {
        let Some(key) = self.lane(account).map(|lane| lane.key) else {
            return;
        };
        for (id, draft) in self.db.drafts::<LocalDraft>(key).unwrap_or_default() {
            self.put_draft(account, &id, &draft);
        }
    }

    /// Takes drafts that are only on the phone out of what the server is asked to do.
    pub fn known_to_server(
        &mut self,
        account: &str,
        action: Action,
        ids: Vec<String>,
    ) -> Vec<String> {
        let Some(key) = self.lane(account).map(|lane| lane.key) else {
            return ids;
        };
        ids.into_iter()
            .filter(|id| {
                let Ok(Some(draft)) = self.db.draft::<LocalDraft>(key, id) else {
                    return true;
                };
                let is_known = draft.version > 0 || self.posting.contains(id);
                if action == Action::Trash {
                    self.forget(account, id);
                    if !is_known {
                        let _ = self.db.delete(key, std::slice::from_ref(id));
                    }
                }
                is_known
            })
            .collect()
    }

    fn open_composer(&mut self, account: &str, id: String, draft: Option<LocalDraft>) {
        self.close_composer();
        let mut composer = Composer {
            account: account.to_owned(),
            id,
            draft: None,
            text: RichText::default(),
            subject: String::new(),
            revision: 0,
            round: 0,
            doubt: None,
            wrong: None,
        };
        if let Some(draft) = draft {
            composer.show(draft);
        }
        self.composer = Some(composer);
    }

    /// The account a new letter is written from.
    fn writer(&self) -> Option<String> {
        self.index.active.clone()
    }

    pub fn write_letter(&mut self, to: Vec<Person>, cc: Vec<Person>, subject: &str, text: &str) {
        let Some(account) = self.writer() else {
            return;
        };
        let Some(identity) = self.lane(&account).map(|l| usual(&l.identities).cloned()) else {
            return;
        };
        let draft = LocalDraft {
            thread: new_id(),
            from: identity.as_ref().map(|one| one.address.clone()),
            is_touched: !(to.is_empty() && subject.is_empty() && text.is_empty()),
            to,
            cc,
            subject: subject.chars().take(MAX_SUBJECT).collect(),
            text: lines_of(text),
            kept: signature_of(identity.as_ref()),
            at: now_ms(),
            ..LocalDraft::default()
        };
        self.open_composer(&account, new_id(), Some(draft));
    }

    pub fn write_to_link(&mut self, link: &str) {
        if let Some((to, cc, subject, body)) = of_link(link) {
            self.write_letter(to, cc, &subject, &body);
        }
    }

    pub fn answer(&mut self, account: &str, message: &str, kind: AnswerKind) {
        let Some(key) = self.lane(account).map(|lane| lane.key) else {
            return;
        };
        let id = new_id();
        self.open_composer(account, id.clone(), None);
        if let Ok(Some(letter)) = self.db.letter(key, message, now_ms()) {
            return self.answer_letter(account, &id, &letter, kind);
        }
        let (account, message) = (account.to_owned(), message.to_owned());
        let Some(session) = self.session(&account) else {
            return;
        };
        self.work(
            async move { fetch_letter(&session, &message).await },
            move |runner, answer| match answer {
                Ok(letter) => {
                    let _ = runner.db.keep_letter(key, &letter, now_ms());
                    runner.answer_letter(&account, &id, &letter, kind);
                }
                Err(error) => runner.did_not_open(&id, &error),
            },
        );
    }

    fn answer_letter(&mut self, account: &str, id: &str, letter: &Letter, kind: AnswerKind) {
        let at = letter.summary.sent_at.unwrap_or(letter.summary.received_at);
        let date = self.deps.listener.written_date(at);
        let Some(lane) = self.lane(account) else {
            return;
        };
        let mut draft = answer_to(letter, kind, &lane.identities, &lane.own, &date);
        draft.at = now_ms();
        draft.text = lines_of("");
        if let Some(open) = self.composer.as_mut().filter(|open| open.id == id) {
            open.show(draft);
        }
    }

    /// Sends an answer without a screen. `fate_of` says what came of it.
    pub fn send_reply(&mut self, account: &str, letter: &Letter, text: &str) -> Option<String> {
        let at = letter.summary.sent_at.unwrap_or(letter.summary.received_at);
        let date = self.deps.listener.written_date(at);
        let lane = self.lane(account)?;
        let mut draft = answer_to(
            letter,
            AnswerKind::Reply,
            &lane.identities,
            &lane.own,
            &date,
        );
        (draft.text, draft.at, draft.is_touched) = (lines_of(text), now_ms(), true);
        draft.wish = Some(Wish {
            at: None,
            undo_seconds: 0,
        });
        let id = new_id();
        self.fates.insert(id.clone(), Fate::Going);
        self.keep(account, &id, draft);
        self.post(account, &id);
        Some(id)
    }

    /// `is_last` when nobody asks again, so whatever comes later is said in the app.
    pub fn fate_of(&mut self, id: &str, is_last: bool) -> Fate {
        let fate = self.fates.get(id).cloned().unwrap_or(Fate::Later);
        if is_last || fate != Fate::Going {
            self.fates.remove(id);
        }
        if is_last && fate == Fate::Going {
            return Fate::Later;
        }
        fate
    }

    /// Keeps what somebody answered to a letter that could not be read. Without its text there is
    /// nothing to quote, so it waits in the drafts until somebody looked at it.
    pub fn draft_reply(&mut self, about: &NewLetter, text: &str) {
        let Some(lane) = self.lane(&about.account) else {
            return;
        };
        let identity = usual(&lane.identities).cloned();
        let named = (about.sender != about.address).then(|| about.sender.clone());
        let draft = LocalDraft {
            thread: about.thread.clone(),
            from: identity.as_ref().map(|one| one.address.clone()),
            to: vec![Person {
                name: named,
                address: about.address.clone(),
            }],
            subject: prefixed(false, &about.subject),
            text: lines_of(text),
            kept: signature_of(identity.as_ref()),
            answers: Some(about.message.clone()),
            is_touched: true,
            at: now_ms(),
            ..LocalDraft::default()
        };
        let id = new_id();
        self.keep(&about.account, &id, draft);
        self.post(&about.account, &id);
    }

    fn did_not_open(&mut self, id: &str, error: &ApiError) {
        if self.composer.as_ref().is_some_and(|open| open.id == id) {
            self.composer = None;
            self.complain(error.text());
        }
    }

    /// Goes on with a draft.
    pub fn edit(&mut self, account: &str, id: &str) {
        let mut local = self.draft(account, id);
        if let Some(draft) = &mut local
            && draft.wish.take().is_some()
        {
            // It does not go while somebody changes it.
            self.keep(account, id, draft.clone());
        }
        let is_here = local.is_some();
        self.open_composer(account, id.to_owned(), local);
        if is_here {
            return;
        }
        let Some(session) = self.session(account) else {
            self.composer = None;
            return;
        };
        let (path, id) = (format!("/mail/drafts/{id}"), id.to_owned());
        self.work(
            async move { session.get::<Draft>(&path).await },
            move |runner, answer| match answer {
                Ok(draft) => {
                    if let Some(open) = runner.composer.as_mut().filter(|open| open.id == id) {
                        open.show(LocalDraft::of_server(draft));
                    }
                }
                Err(error) => runner.did_not_open(&id, &error),
            },
        );
    }

    /// Changes the open letter, and saves it when nothing else comes for a moment.
    fn change_letter(&mut self, change: impl FnOnce(&mut LocalDraft)) {
        let Some(open) = &mut self.composer else {
            return;
        };
        let Some(draft) = &mut open.draft else {
            return;
        };
        let before = draft.clone();
        change(draft);
        if *draft == before {
            return;
        }
        draft.change();
        open.wrong = None;
        open.doubt = None;
        open.round += 1;
        let (id, round) = (open.id.clone(), open.round);
        self.later(PAUSE, move |runner| {
            let is_last = runner
                .composer
                .as_ref()
                .is_some_and(|open| open.id == id && open.round == round);
            if is_last {
                runner.save_open();
            }
        });
    }

    /// Writes the open letter down, on the phone and then on the server.
    pub fn save_open(&mut self) {
        let Some(open) = &self.composer else {
            return;
        };
        let (account, id) = (open.account.clone(), open.id.clone());
        if let Some(draft) = open.draft.clone().filter(|draft| draft.is_touched) {
            self.keep(&account, &id, draft);
            self.post(&account, &id);
        }
    }

    fn set_people(&mut self, field: Field, people: Vec<Person>) {
        let people = unique(people);
        self.change_letter(|draft| match field {
            Field::To => draft.to = people,
            Field::Cc => draft.cc = people,
            Field::Bcc => draft.bcc = people,
        });
    }

    fn set_from(&mut self, address: &str) {
        let Some(account) = self.composer.as_ref().map(|open| open.account.clone()) else {
            return;
        };
        let identity = self.lane(&account).and_then(|lane| {
            lane.identities
                .iter()
                .find(|one| one.address == address)
                .cloned()
        });
        self.change_letter(|draft| {
            draft.kept = with_signature(&draft.kept, identity.as_ref());
            draft.from = Some(address.to_owned());
        });
    }

    fn attach(&mut self, path: &Path, name: &str, content_type: &str) {
        let Some(open) = &self.composer else {
            return;
        };
        let Some(draft) = &open.draft else {
            return;
        };
        let size = std::fs::metadata(path).map_or(-1, |about| about.len() as i64);
        let problem = if size < 0 {
            Some(format!("{name} could not be read."))
        } else if draft.bytes() + size > MAX_BYTES {
            let most = MAX_BYTES / 1024 / 1024;
            Some(format!(
                "{name} is too big. A letter can have {most} MB of files."
            ))
        } else if draft.files.len() + draft.uploads.len() >= MAX_FILES {
            Some(format!("A letter can have {MAX_FILES} files."))
        } else {
            None
        };
        let id = new_id();
        let kept = self.outbox().join(&id);
        let is_copied = problem.is_none()
            && std::fs::create_dir_all(self.outbox()).is_ok()
            && std::fs::copy(path, &kept).is_ok();
        if !is_copied {
            return self.complain(problem.unwrap_or_else(|| format!("{name} could not be read.")));
        }
        let upload = Upload {
            id,
            name: safe_name(name),
            content_type: content_type.to_owned(),
            path: kept,
            size,
        };
        self.change_letter(|draft| draft.uploads.push(upload));
        self.save_open();
    }

    fn outbox(&self) -> PathBuf {
        self.deps.data.join("outbox")
    }

    /// `key` is what the view calls the file.
    fn detach(&mut self, key: &str) {
        let mut gone = None;
        self.change_letter(|draft| {
            if let Some(at) = draft.uploads.iter().position(|u| u.id == key) {
                gone = Some(draft.uploads.remove(at).path);
            } else if let Some(at) = draft.files.iter().position(|f| f.index.to_string() == key) {
                let file = draft.files.remove(at);
                draft.removed.push(file.index);
            }
        });
        if let Some(path) = gone {
            let _ = std::fs::remove_file(path);
        }
        self.save_open();
    }

    /// Closes it. What was written stays a draft, and one that nobody wrote anything in is dropped.
    pub fn close_composer(&mut self) {
        let Some(open) = &self.composer else {
            return;
        };
        let (account, id) = (open.account.clone(), open.id.clone());
        let Some(draft) = open.draft.clone() else {
            self.composer = None;
            return;
        };
        let is_worth_it = draft.version > 0 || (draft.is_touched && !draft.is_empty());
        if is_worth_it {
            self.save_open();
            self.composer = None;
            self.post(&account, &id);
        } else {
            self.drop_unsaved(&account, &id);
            self.composer = None;
        }
    }

    /// A draft the server may not have.
    fn drop_unsaved(&mut self, account: &str, id: &str) {
        self.forget(account, id);
        if let Some(key) = self.lane(account).map(|lane| lane.key) {
            let _ = self.db.delete(key, &[id.to_owned()]);
        }
    }

    pub fn discard(&mut self) {
        let Some(open) = self.composer.take() else {
            return;
        };
        let (account, id) = (open.account, open.id);
        let Some(mut draft) = open.draft else {
            return;
        };
        let is_known = draft.version > 0 || self.posting.contains(&id);
        if draft.trouble == Some(Trouble::Gone) || draft.is_empty() && !is_known {
            return self.drop_unsaved(&account, &id);
        }
        let Some(key) = self.lane(&account).map(|lane| lane.key) else {
            return;
        };
        let undo = if is_known {
            self.forget(&account, &id);
            let act = act_of(Action::Trash.name(), std::slice::from_ref(&id), None, None);
            self.put_act(key, &act);
            let _ = self.db.queue(key, &act);
            self.pump(&account);
            let back: Vec<Act> = vec![act_of("restore", &[id], None, None)];
            Undo::Acts(back.into_iter().map(|act| (account.clone(), act)).collect())
        } else {
            // Its files are gone with it.
            self.drop_unsaved(&account, &id);
            draft.uploads.clear();
            Undo::Draft {
                account,
                id,
                draft: Box::new(draft),
            }
        };
        self.say("Draft thrown away.".to_owned(), Some(undo), NOTICE_SECONDS);
    }

    pub fn bring_back(&mut self, account: &str, id: &str, draft: LocalDraft) {
        self.open_composer(account, id.to_owned(), Some(draft));
        self.save_open();
    }

    // Sending

    pub fn send(&mut self, at: Option<i64>, is_sure: bool) {
        let Some(open) = &mut self.composer else {
            return;
        };
        let Some(draft) = &open.draft else {
            return;
        };
        open.doubt = None;
        let everybody = draft.people().count();
        let wrong = if everybody == 0 {
            Some("Say who it is for.".to_owned())
        } else if everybody > MAX_PEOPLE {
            Some(format!("A letter can go to {MAX_PEOPLE} people."))
        } else if draft.trouble.is_some() {
            Some("The draft changed on another device. Choose which one counts first.".to_owned())
        } else {
            draft
                .people()
                .find(|person| !is_address(&person.address))
                .map(|person| format!("{} is not an address.", person.address))
        };
        if wrong.is_some() {
            open.wrong = wrong;
            return;
        }
        if !is_sure {
            let has_files = !draft.uploads.is_empty()
                || draft.files.iter().any(|f| !f.inline)
                || draft.copy.as_ref().is_some_and(|copy| !copy.pictures_only);
            let text = rich::read(&draft.text).0.words();
            let doubt = if !has_files && speaks_of_files(&text) {
                Some(Doubt::NoFile)
            } else if draft.subject.trim().is_empty() {
                Some(Doubt::NoSubject)
            } else {
                None
            };
            if let Some(doubt) = doubt {
                open.doubt = Some((doubt, at));
                return;
            }
        }
        let (account, id) = (open.account.clone(), open.id.clone());
        let mut draft = draft.clone();
        let undo_seconds = self.preferences.undo_seconds;
        draft.is_touched = true;
        draft.at = now_ms();
        draft.wish = Some(Wish {
            at,
            undo_seconds: if at.is_some() { 0 } else { undo_seconds },
        });
        let is_offline = self.lane(&account).is_none_or(|lane| lane.is_offline);
        self.keep(&account, &id, draft);
        self.composer = None;
        let words = if is_offline {
            "It goes out when you are online again."
        } else {
            "Sending."
        };
        let undo = Undo::Send {
            account: account.clone(),
            draft: id.clone(),
        };
        self.say(words.to_owned(), Some(undo), NOTICE_SECONDS);
        self.post(&account, &id);
    }

    pub fn answer_doubt(&mut self, sends: bool) {
        let doubt = self.composer.as_mut().and_then(|open| open.doubt.take());
        if let Some((_, at)) = doubt.filter(|_| sends) {
            self.send(at, true);
        }
    }

    /// Takes back what was sent a moment ago, and opens it again.
    pub fn take_back(&mut self, account: &str, id: &str) {
        if let Some(mut draft) = self.draft(account, id) {
            if !self.posting.contains(id) {
                return self.edit(account, id);
            }
            // The server has it in its hands this moment. `posted` opens it.
            draft.wish = None;
            self.keep(account, id, draft);
            self.reopen.insert(id.to_owned());
            return;
        }
        self.cancel_sending(account, id, true);
    }

    /// Makes a letter that waits on the server a draft again.
    pub fn cancel_sending(&mut self, account: &str, id: &str, opens: bool) {
        let Some(session) = self.session(account) else {
            return;
        };
        let (account, id) = (account.to_owned(), id.to_owned());
        let path = format!("/mail/drafts/{id}/cancel");
        self.work(
            async move { session.call::<SendState>(Method::POST, &path, None).await },
            move |runner, answer| {
                match answer {
                    Ok(state) => {
                        runner.have_state(&account, &id, &state);
                        if opens {
                            runner.edit(&account, &id);
                        } else {
                            let words = "It is a draft again.".to_owned();
                            runner.say(words, None, NOTICE_SECONDS);
                        }
                    }
                    Err(error) => runner.complain(error.text()),
                }
                runner.look(&account);
            },
        );
    }

    fn have_state(&mut self, account: &str, id: &str, state: &SendState) {
        let Some(key) = self.lane(account).map(|lane| lane.key) else {
            return;
        };
        if let Ok(Some(mut message)) = self.db.message(key, id) {
            message.send_state = Some(state.send_state.clone());
            message.send_at = state.send_at;
            message.send_problem = None;
            let _ = self.db.put(key, &[message]);
        }
    }

    // What another device did

    pub fn keep_mine(&mut self) {
        self.with_theirs(|runner, account, id, theirs| {
            if let Some(mut draft) = runner.draft(account, id) {
                (draft.version, draft.files) = (theirs.version, theirs.files);
                (draft.trouble, draft.copy) = (None, None);
                draft.removed.clear();
                draft.change();
                runner.keep(account, id, draft);
                runner.post(account, id);
            }
        });
    }

    pub fn take_theirs(&mut self) {
        self.with_theirs(|runner, account, id, theirs| {
            runner.forget(account, id);
            if let Some(open) = runner.composer.as_mut().filter(|open| open.id == id) {
                open.show(LocalDraft::of_server(theirs));
            }
        });
    }

    fn with_theirs(&mut self, then: impl FnOnce(&mut Runner, &str, &str, Draft) + Send + 'static) {
        let Some(open) = &self.composer else {
            return;
        };
        let (account, id) = (open.account.clone(), open.id.clone());
        let Some(session) = self.session(&account) else {
            return;
        };
        let path = format!("/mail/drafts/{id}");
        self.work(
            async move { session.get::<Draft>(&path).await },
            move |runner, answer| match answer {
                Ok(theirs) => then(runner, &account, &id, theirs),
                Err(error) => runner.complain(error.text()),
            },
        );
    }

    /// Goes on with the same text as a new letter, when the old one was sent or thrown away elsewhere.
    pub fn start_anew(&mut self) {
        let Some(open) = self.composer.take() else {
            return;
        };
        let (account, id) = (open.account, open.id);
        let Some(mut draft) = open.draft else {
            return;
        };
        // Its files on the phone go along, so they are not deleted with the old one.
        let uploads = std::mem::take(&mut draft.uploads);
        if let Some(key) = self.lane(&account).map(|lane| lane.key) {
            let _ = self.db.forget_draft(key, &id);
        }
        draft.uploads = uploads;
        (draft.version, draft.trouble) = (0, None);
        draft.files.clear();
        draft.removed.clear();
        draft.change();
        self.open_composer(&account, new_id(), Some(draft));
        self.save_open();
    }

    // The server's side

    pub fn send_drafts(&mut self, account: &str) {
        let Some(key) = self.lane(account).map(|lane| lane.key) else {
            return;
        };
        for (id, draft) in self.db.drafts::<LocalDraft>(key).unwrap_or_default() {
            if draft.wish.is_some() {
                self.waiting.insert(id.clone());
            }
            self.post(account, &id);
        }
    }

    /// Does the next thing a draft needs on the server.
    fn post(&mut self, account: &str, id: &str) {
        if self.posting.contains(id) {
            return;
        }
        let Some(draft) = self.draft(account, id) else {
            return;
        };
        let Some(step) = draft.next() else {
            let is_open = self.composer.as_ref().is_some_and(|open| open.id == id);
            if !is_open && draft.trouble.is_none() && draft.is_saved && draft.problem.is_none() {
                // The server has all of it.
                self.forget(account, id);
            }
            return;
        };
        let Some(session) = self.session(account) else {
            return;
        };
        self.posting.insert(id.to_owned());
        let (account, id) = (account.to_owned(), id.to_owned());
        let name = id.clone();
        self.work(
            async move {
                let answer = take_step(&session, &name, &draft, &step).await;
                (step, answer)
            },
            move |runner, (step, answer)| runner.posted(&account, &id, &step, answer),
        );
    }

    fn posted(&mut self, account: &str, id: &str, step: &Step, answer: Result<Vec<u8>, ApiError>) {
        self.posting.remove(id);
        let reopens = self.reopen.remove(id);
        let Some(mut draft) = self.draft(account, id) else {
            // Thrown away while it was on its way. Then it has to go there too.
            if answer.is_ok()
                && matches!(step, Step::Save(_))
                && let Some(key) = self.lane(account).map(|lane| lane.key)
            {
                let act = act_of("trash", &[id.to_owned()], None, None);
                let _ = self.db.queue(key, &act);
                self.pump(account);
            }
            return;
        };
        let answer = match answer {
            Ok(body) => self.step_done(account, id, step, &body, &mut draft),
            Err(error) => Err(error),
        };
        match answer {
            Ok(true) => {
                self.drafts_tries = 0;
                self.keep(account, id, draft);
                if reopens {
                    self.edit(account, id);
                } else {
                    self.post(account, id);
                }
            }
            // It is on its way, and the phone has nothing more to do with it.
            Ok(false) => {}
            Err(error) => {
                self.step_failed(account, id, step, &error, draft);
                if reopens {
                    self.edit(account, id);
                }
            }
        }
    }

    /// False when the draft is over.
    fn step_done(
        &mut self,
        account: &str,
        id: &str,
        step: &Step,
        body: &[u8],
        draft: &mut LocalDraft,
    ) -> Result<bool, ApiError> {
        match step {
            Step::Save(edits) => {
                let saved: Draft = read(body)?;
                draft.version = saved.version;
                if draft.thread != saved.thread_id {
                    self.rethread(account, id, &saved.thread_id);
                }
                draft.thread = saved.thread_id;
                if draft.removed.is_empty() {
                    draft.files = saved.files;
                }
                draft.is_saved = draft.edits == *edits;
            }
            Step::Copy => {
                draft.files.extend(read::<Vec<Attachment>>(body)?);
                draft.copy = None;
            }
            Step::Remove(index) => {
                draft.removed.retain(|one| one != index);
                draft.files.retain(|file| file.index != *index);
            }
            Step::Upload(upload) => {
                let file: Attachment = read(body)?;
                if let Some(at) = draft.uploads.iter().position(|u| u.id == upload.id) {
                    draft.uploads.remove(at);
                    draft.files.push(file);
                } else {
                    // Taken out again while it was on its way.
                    draft.removed.push(file.index);
                }
                let _ = std::fs::remove_file(&upload.path);
            }
            Step::Send(wish) => {
                let state: SendState = read(body)?;
                if draft.wish.is_none() {
                    // Taken back while it was on its way.
                    self.forget(account, id);
                    self.composer.take_if(|open| open.id == id);
                    self.cancel_sending(account, id, true);
                    return Ok(false);
                }
                self.forget(account, id);
                self.have_state(account, id, &state);
                self.look(account);
                self.say_sent(account, id, wish);
                return Ok(false);
            }
        }
        Ok(true)
    }

    fn say_sent(&mut self, account: &str, id: &str, wish: &Wish) {
        let undo = || Undo::Send {
            account: account.to_owned(),
            draft: id.to_owned(),
        };
        if wish.at.is_none() {
            self.leaving.insert(id.to_owned());
        } else {
            self.leaving.remove(id);
        }
        if let Some(fate) = self.fates.get_mut(id) {
            *fate = Fate::Sent;
            return;
        }
        match (wish.at, wish.undo_seconds) {
            (Some(_), _) => self.say("Scheduled.".to_owned(), Some(undo()), NOTICE_SECONDS),
            (None, 0) => self.say("Sent.".to_owned(), None, NOTICE_SECONDS),
            (None, seconds) => self.say("Sent.".to_owned(), Some(undo()), seconds),
        }
    }

    fn step_failed(
        &mut self,
        account: &str,
        id: &str,
        step: &Step,
        error: &ApiError,
        mut draft: LocalDraft,
    ) {
        if *error == ApiError::SignedOut {
            if let Some(fate) = self.fates.get_mut(id) {
                *fate = Fate::Later;
            }
            return self.signed_out(account);
        }
        if error.is_temporary() {
            if let Some(fate) = self.fates.get_mut(id) {
                *fate = Fate::Later;
            }
            // The lane finds out by itself when the server is there again.
            if self.lane(account).is_some_and(|lane| !lane.is_offline) {
                self.look(account);
            }
            let pause = RETRY[self.drafts_tries.min(RETRY.len() - 1)];
            self.drafts_tries += 1;
            let (account, id) = (account.to_owned(), id.to_owned());
            self.later(Duration::from_secs(pause), move |runner| {
                runner.post(&account, &id);
            });
            return;
        }
        match (step, error) {
            // The server does not have the file any more, which is what was wanted.
            (Step::Remove(index), _) => {
                draft.removed.retain(|one| one != index);
                draft.files.retain(|file| file.index != *index);
                self.keep(account, id, draft);
                return self.post(account, id);
            }
            (Step::Copy, _) => draft.copy = None,
            (Step::Upload(upload), _) => {
                draft.uploads.retain(|one| one.id != upload.id);
                let _ = std::fs::remove_file(&upload.path);
            }
            (_, error) if error.is("conflict") => draft.trouble = Some(Trouble::Conflict),
            (_, error) if error.is("not-found") || error.is("already-sent") => {
                draft.trouble = Some(Trouble::Gone);
            }
            _ => {}
        }
        let was_going = draft.wish.take().is_some();
        let what = match step {
            Step::Upload(upload) => format!("{}: {}", upload.name, error.text()),
            _ => error.text(),
        };
        draft.problem = Some(what.clone());
        self.keep(account, id, draft);
        let is_open = self.composer.as_ref().is_some_and(|open| open.id == id);
        if let Some(fate) = self.fates.get_mut(id) {
            *fate = Fate::Refused(what);
        } else if was_going {
            self.complain(format!("It was not sent. {what}"));
        } else if !is_open || matches!(step, Step::Upload(_) | Step::Copy) {
            self.complain(what);
        }
    }

    // The view

    pub fn composer_view(&mut self) -> Option<ComposerView> {
        let (account, id) = {
            let open = self.composer.as_ref()?;
            (open.account.clone(), open.id.clone())
        };
        let lane = self.lane(&account)?;
        let (own, is_offline) = (lane.own.clone(), lane.is_offline);
        let identities = lane.identities.iter().map(identity_view).collect();
        let is_posting = self.posting.contains(&id);
        let open = self.composer.as_ref()?;
        let empty = LocalDraft::default();
        let draft = open.draft.as_ref().unwrap_or(&empty);
        let people = |all: &[Person]| -> Vec<PersonView> {
            all.iter().map(|one| view_of(one, &own)).collect()
        };
        let state = match draft.trouble {
            Some(Trouble::Conflict) => SaveState::Conflict,
            Some(Trouble::Gone) => SaveState::Gone,
            None if !draft.is_touched => SaveState::New,
            None if draft.next().is_none() => SaveState::Saved,
            None if is_offline => SaveState::OnPhone,
            None if is_posting => SaveState::Saving,
            None => SaveState::Waiting,
        };
        let files = draft
            .files
            .iter()
            .filter(|file| !file.inline)
            .map(|file| ComposerFileView {
                key: file.index.to_string(),
                name: file.file_name.clone(),
                size: file.size,
                kind: file_kind(&file.content_type, &file.file_name),
                is_waiting: false,
            })
            .chain(draft.uploads.iter().map(|upload| ComposerFileView {
                key: upload.id.clone(),
                name: upload.name.clone(),
                size: upload.size,
                kind: file_kind(&upload.content_type, &upload.name),
                is_waiting: true,
            }))
            .collect();
        Some(ComposerView {
            account,
            id,
            is_loading: open.draft.is_none(),
            from: draft.from.clone(),
            identities,
            to: people(&draft.to),
            cc: people(&draft.cc),
            bcc: people(&draft.bcc),
            subject: open.subject.clone(),
            text: open.text.clone(),
            revision: open.revision,
            has_kept: !parse(&draft.kept).iter().all(Node::is_blank),
            has_quote: draft.quote.is_some(),
            files,
            takes_files_along: draft.copy.as_ref().is_some_and(|copy| !copy.pictures_only),
            is_answer: draft.answers.is_some() && !draft.is_forward,
            state,
            problem: open.wrong.clone().or(draft.problem.clone()),
            doubt: open.doubt.as_ref().map(|(doubt, _)| *doubt),
        })
    }
}

impl Composer {
    fn show(&mut self, draft: LocalDraft) {
        self.text = rich::read(&draft.text).0;
        if self.text.lines.is_empty() {
            self.text.lines.push(rich::Line::default());
        }
        self.subject = draft.subject.clone();
        self.revision += 1;
        self.doubt = None;
        self.wrong = None;
        self.draft = Some(draft);
    }
}

async fn take_step(
    session: &Arc<Session>,
    id: &str,
    draft: &LocalDraft,
    step: &Step,
) -> Result<Vec<u8>, ApiError> {
    let path = format!("/mail/drafts/{id}");
    let (method, path, payload, timeout) = match step {
        Step::Save(_) => (
            Method::PUT,
            path,
            Payload::Json(json!({
                "version": draft.version,
                "from": draft.from,
                "to": draft.to,
                "cc": draft.cc,
                "bcc": draft.bcc,
                "subject": draft.subject,
                "html": draft.html(),
                "answersId": draft.answers,
                "isForward": draft.is_forward,
            })),
            ANSWER_TIMEOUT,
        ),
        Step::Copy => {
            let Some(copy) = &draft.copy else {
                return Err(ApiError::NotUnderstood);
            };
            let body = json!({ "messageId": copy.message, "picturesOnly": copy.pictures_only });
            let path = format!("{path}/files/copy");
            (Method::POST, path, Payload::Json(body), FILE_TIMEOUT)
        }
        Step::Remove(index) => (
            Method::DELETE,
            format!("{path}/files/{index}"),
            Payload::None,
            ANSWER_TIMEOUT,
        ),
        Step::Upload(upload) => {
            // One that cannot be read any more is refused as the server would refuse it.
            let bytes = tokio::fs::read(&upload.path).await.map_err(|_| {
                ApiError::Refused(crate::http::Problem {
                    status: 400,
                    detail: "The file could not be read.".to_owned(),
                    ..crate::http::Problem::default()
                })
            })?;
            let about = [("name", &upload.name), ("type", &upload.content_type)];
            let query =
                Url::parse_with_params("https://x/", about).map_err(|_| ApiError::NotUnderstood)?;
            let path = format!("{path}/files?{}", query.query().unwrap_or_default());
            (
                Method::POST,
                path,
                Payload::Bytes(bytes.into()),
                FILE_TIMEOUT,
            )
        }
        Step::Send(wish) => {
            let body = json!({
                "version": draft.version,
                "at": wish.at,
                "undoSeconds": wish.undo_seconds,
            });
            let path = format!("{path}/send");
            (Method::POST, path, Payload::Json(body), ANSWER_TIMEOUT)
        }
    };
    session.bytes(method, &path, payload, timeout).await
}

/// What stands below the text of a letter somebody writes.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Below {
    pub document: String,
    pub is_white: bool,
}

/// Reads what somebody typed or pasted into a field for people.
#[uniffi::export]
pub fn read_people(text: String) -> Vec<PersonView> {
    crate::people::read_people(&text)
        .iter()
        .map(|person| PersonView {
            name: crate::people::name_of(person).to_owned(),
            address: person.address.clone(),
            initials: initials(person.name.as_deref().unwrap_or_default(), &person.address),
            tone: tone(&person.address),
            is_me: false,
        })
        .collect()
}

#[uniffi::export]
pub fn is_mail_address(text: String) -> bool {
    is_address(&text)
}

#[uniffi::export]
impl MailCore {
    /// A new letter, to nobody yet or to these people.
    pub fn write(&self, to: Vec<PersonInput>, subject: String, text: String) {
        let to = to.into_iter().map(Person::from).collect();
        self.run(move |r| r.write_letter(to, Vec::new(), &subject, &text));
    }

    /// What a `mailto:` link asks for.
    pub fn write_to_link(&self, link: String) {
        self.run(move |r| r.write_to_link(&link));
    }

    pub fn answer(&self, account: String, message: String, kind: AnswerKind) {
        self.run(move |r| r.answer(&account, &message, kind));
    }

    pub fn edit_draft(&self, account: String, draft: String) {
        self.run(move |r| r.edit(&account, &draft));
    }

    pub fn set_from(&self, address: String) {
        self.run(move |r| r.set_from(&address));
    }

    pub fn set_people(&self, field: Field, people: Vec<PersonInput>) {
        let people = people.into_iter().map(Person::from).collect();
        self.run(move |r| r.set_people(field, people));
    }

    pub fn set_subject(&self, subject: String) {
        let subject: String = subject.chars().take(MAX_SUBJECT).collect();
        self.run(move |r| r.change_letter(|draft| draft.subject = subject));
    }

    pub fn set_text(&self, text: RichText) {
        self.run(move |r| {
            r.change_letter(|draft| {
                // What another program wrote stays as it is until somebody changes it.
                if rich::read(&draft.text).0 != text {
                    draft.text = rich::write_html(&text);
                }
            });
        });
    }

    /// Takes a copy of the file at `path`, which can go away after that.
    pub fn attach(&self, path: String, name: String, content_type: String) {
        self.run(move |r| r.attach(Path::new(&path), &name, &content_type));
    }

    pub fn detach(&self, key: String) {
        self.run(move |r| r.detach(&key));
    }

    /// Leaves out the letter this one answers.
    pub fn remove_quote(&self) {
        self.run(|r| r.change_letter(|draft| draft.quote = None));
    }

    /// Goes back to the list. What was written is a draft.
    pub fn close_composer(&self) {
        self.run(Runner::close_composer);
    }

    pub fn discard_draft(&self) {
        self.run(Runner::discard);
    }

    /// Sends the open letter now, or at a time.
    pub fn send(&self, at: Option<i64>) {
        self.run(move |r| r.send(at, false));
    }

    /// The answer to `doubt`.
    pub fn answer_doubt(&self, sends: bool) {
        self.run(move |r| r.answer_doubt(sends));
    }

    /// Makes a letter that waits for its time a draft again.
    pub fn cancel_sending(&self, account: String, message: String) {
        self.run(move |r| r.cancel_sending(&account, &message, false));
    }

    /// Another device changed the draft too. This one counts.
    pub fn keep_mine(&self) {
        self.run(Runner::keep_mine);
    }

    /// And here the other one does.
    pub fn take_theirs(&self) {
        self.run(Runner::take_theirs);
    }

    pub fn start_anew(&self) {
        self.run(Runner::start_anew);
    }
}

#[uniffi::export]
impl MailCore {
    /// The signature and the letter that go out below the text.
    pub async fn below(&self, paper: Paper) -> Result<Below, MailError> {
        let found = self
            .ask(|runner| {
                let open = runner.composer.as_ref()?;
                let draft = open.draft.as_ref()?;
                Some((open.account.clone(), open.id.clone(), draft.clone()))
            })
            .await?;
        let Some((account, id, draft)) = found else {
            return Err(MailError::gone());
        };
        let quote = draft.quote.as_deref().unwrap_or_default();
        let letter = Letter {
            summary: Message {
                id,
                ..Message::default()
            },
            html: Some(format!("{}{quote}", draft.kept)),
            attachments: draft.files,
            ..Letter::default()
        };
        let drawn = draw(&account, &letter, &paper, false, true);
        Ok(Below {
            document: drawn.document,
            is_white: drawn.is_white,
        })
    }

    /// People somebody may mean, from the mail on the phone.
    pub async fn suggest(&self, words: String) -> Result<Vec<PersonView>, MailError> {
        self.ask(move |runner| {
            let account = match &runner.composer {
                Some(open) => Some(open.account.clone()),
                None => runner.index.active.clone(),
            };
            let Some(lane) = account.and_then(|id| runner.lane(&id)) else {
                return Vec::new();
            };
            let (key, own) = (lane.key, lane.own.clone());
            runner
                .db
                .people(key, &words, 8)
                .unwrap_or_default()
                .iter()
                .map(|person| view_of(person, &own))
                .collect()
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn person(name: &str, address: &str) -> Person {
        Person {
            name: (!name.is_empty()).then(|| name.to_owned()),
            address: address.to_owned(),
        }
    }

    fn identity(address: &str, is_default: bool) -> Identity {
        Identity {
            address_id: address.to_owned(),
            address: address.to_owned(),
            name: "Sam".to_owned(),
            signature: format!("<p>{address}</p>"),
            is_default,
        }
    }

    fn letter() -> Letter {
        let mut letter = Letter {
            html: Some("<p>Hi <img src=\"cid:a\"></p>".to_owned()),
            cc: vec![person("", "lee@x.org"), person("", "sales@example.com")],
            ..Letter::default()
        };
        letter.summary.id = "m1".to_owned();
        letter.summary.thread_id = "t1".to_owned();
        letter.summary.subject = "Towels".to_owned();
        letter.summary.from = person("Kim <3", "kim@x.org");
        letter.summary.to = vec![person("", "sales@example.com"), person("", "ana@x.org")];
        letter
    }

    fn answer(letter: &Letter, kind: AnswerKind) -> LocalDraft {
        let identities = [
            identity("sam@example.com", true),
            identity("sales@example.com", false),
        ];
        let own = identities.iter().map(|i| i.address.clone()).collect();
        answer_to(letter, kind, &identities, &own, "Mon 14 Dec")
    }

    fn addresses(people: &[Person]) -> Vec<&str> {
        people.iter().map(|p| p.address.as_str()).collect()
    }

    #[test]
    fn an_answer_goes_back_from_the_address_it_came_to() {
        let reply = answer(&letter(), AnswerKind::Reply);
        assert_eq!(reply.from.as_deref(), Some("sales@example.com"));
        assert_eq!(addresses(&reply.to), ["kim@x.org"]);
        assert_eq!(reply.subject, "Re: Towels");
        assert!(reply.kept.contains("sales@example.com"));
        assert_eq!(
            reply.quote.as_deref(),
            Some(
                "<p>On Mon 14 Dec, Kim &lt;3 &lt;kim@x.org&gt; wrote:</p><blockquote type=\"cite\"><p>Hi <img src=\"cid:a\"></p></blockquote>"
            )
        );

        let all = answer(&letter(), AnswerKind::ReplyAll);
        assert_eq!(addresses(&all.to), ["kim@x.org", "ana@x.org"]);
        assert_eq!(addresses(&all.cc), ["lee@x.org"]);
    }

    #[test]
    fn answering_ones_own_letter_goes_on_with_its_people() {
        let mut own = letter();
        own.summary.from = person("", "sam@example.com");
        own.summary.to = vec![person("", "kim@x.org")];

        assert_eq!(
            addresses(&answer(&own, AnswerKind::Reply).to),
            ["kim@x.org"]
        );
    }

    #[test]
    fn a_reply_goes_where_the_letter_asks_for_it() {
        let mut list = letter();
        list.reply_to = vec![person("", "list@x.org")];

        assert_eq!(
            addresses(&answer(&list, AnswerKind::Reply).to),
            ["list@x.org"]
        );
    }

    #[test]
    fn passing_on_takes_the_files_along_and_names_everybody() {
        let mut with_file = letter();
        with_file.attachments = vec![Attachment {
            index: 0,
            file_name: "a.pdf".to_owned(),
            content_type: "application/pdf".to_owned(),
            size: 1,
            content_id: Some("a".to_owned()),
            inline: false,
        }];

        let forward = answer(&with_file, AnswerKind::Forward);
        assert!(forward.to.is_empty());
        assert_eq!(forward.subject, "Fwd: Towels");
        assert_eq!(
            forward.copy,
            Some(Copy {
                message: "m1".to_owned(),
                pictures_only: false
            })
        );
        let quote = forward.quote.unwrap();
        assert!(
            quote.contains(
                "<br><b>From:</b> Kim &lt;3 &lt;kim@x.org&gt;<br><b>Date:</b> Mon 14 Dec"
            ),
            "{quote}"
        );
        assert_eq!(
            answer(&with_file, AnswerKind::Reply).copy,
            Some(Copy {
                message: "m1".to_owned(),
                pictures_only: true
            })
        );
        assert_eq!(answer(&letter(), AnswerKind::Reply).copy, None);
    }

    #[test]
    fn a_subject_is_marked_once() {
        for (is_forward, subject, marked) in [
            (false, "Re: a", "Re: a"),
            (false, "RE: a", "RE: a"),
            (false, "Fwd: a", "Re: Fwd: a"),
            (true, "Fw: a", "Fw: a"),
            (true, "", "Fwd:"),
        ] {
            assert_eq!(prefixed(is_forward, subject), marked);
        }
    }

    #[test]
    fn a_saved_letter_comes_apart_and_together_again() {
        let html = "<p>Hello</p><div class=\"runova_signature\"><p>Sam</p></div><div class=\"runova_quote\"><p>Old</p></div>";
        let draft = LocalDraft::of_server(Draft {
            id: "d".to_owned(),
            version: 3,
            thread_id: "t".to_owned(),
            from: person("", "sam@example.com"),
            to: vec![],
            cc: vec![],
            bcc: vec![],
            subject: "S".to_owned(),
            html: html.to_owned(),
            answers_id: None,
            is_forward: false,
            files: vec![],
            saved_at: 1,
            send_state: "draft".to_owned(),
            send_at: None,
            send_problem: None,
        });

        assert_eq!(draft.text, "<p>Hello</p>");
        assert_eq!(draft.quote.as_deref(), Some("<p>Old</p>"));
        assert_eq!(draft.html(), html);
        assert_eq!(
            with_signature(&draft.kept, Some(&identity("new@x.org", false))),
            "<div class=\"runova_signature\"><p>new@x.org</p></div>"
        );
        assert_eq!(with_signature(&draft.kept, None), "");
    }

    #[test]
    fn a_link_fills_in_a_letter_and_nothing_hidden() {
        let (to, cc, subject, body) = of_link(
            "mailto:kim+a@x.org,lee%40x.org?subject=Hi%20there%0Ayou&body=One%0D%0ATwo&cc=ana@x.org&bcc=spy@x.org&attach=/etc/passwd",
        )
        .unwrap();

        assert_eq!(addresses(&to), ["kim+a@x.org", "lee@x.org"]);
        assert_eq!(addresses(&cc), ["ana@x.org"]);
        assert_eq!(
            (subject.as_str(), body.as_str()),
            ("Hi there you", "One\nTwo")
        );
        assert_eq!(of_link("https://x.org"), None);
    }

    #[test]
    fn only_words_for_files_speak_of_files() {
        assert!(speaks_of_files("See the Attached plan"));
        assert!(!speaks_of_files("I am attachedly unattachable"));
    }

    #[test]
    fn an_id_is_a_random_uuid() {
        let id = new_id();

        assert_eq!(id.len(), 36);
        assert_eq!(id.as_bytes()[14], b'4');
        assert_ne!(id, new_id());
    }
}
