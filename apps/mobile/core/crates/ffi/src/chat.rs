//! A CLI shown as a chat. The computer reads the conversation from what the CLI writes down and
//! sends it here in parts. A message sent from the chat is typed into the terminal, which is still
//! open behind it. `keep_chat` runs before every publish, so the chat opens and closes with the
//! terminal, the list of CLIs and the way of looking last chosen, whichever of them changes.

use crate::boards::markdown;
use crate::chat_view::{
    ChatBody, ChatDiffLine, ChatEntryView, ChatPhase, ChatTone, ChatToolKind, ChatToolState,
    ChatToolView, ChatView, ChatWaitingView,
};
use crate::engine::{Done, Engine, Runner, Task, UNREADABLE};
use crate::terminals::{AfterEnd, after_end, agent_state};
use crate::view::AgentState;
use runova_rpc::{ManageClient, StreamEvent};
use serde::Deserialize;
use serde_json::json;
use std::collections::HashSet;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

const CHAT: &str = "terminals.chat";
/// Set while the chat was the last way a CLI was looked at.
const SHOWS_CHAT: &str = "cli-chat";
/// Between two tries, so a link that can not keep up is not asked for everything at once.
const FOLLOW_AGAIN_AFTER: Duration = Duration::from_millis(300);
const STOPPED: &str = "This chat stopped. The terminal still has everything.";

#[derive(Deserialize)]
struct EventDto {
    seq: u64,
    reset: bool,
    waiting: bool,
    status: Option<String>,
    earlier: bool,
    items: Vec<ItemDto>,
}

#[derive(Deserialize)]
struct ItemDto {
    key: String,
    kind: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    images: u32,
    tone: Option<String>,
    tool: Option<ToolDto>,
}

#[derive(Deserialize)]
struct ToolDto {
    kind: String,
    title: String,
    detail: Option<String>,
    status: String,
    output: Option<String>,
    edit: Option<EditDto>,
}

#[derive(Deserialize)]
struct EditDto {
    before: String,
    after: String,
}

/// The chat on show.
struct OpenChat {
    session_id: String,
    follow: JoinHandle<()>,
}

impl Drop for OpenChat {
    fn drop(&mut self) {
        // Ending the task drops the subscription, which tells the computer to stop reading.
        self.follow.abort();
    }
}

#[derive(Default)]
pub(crate) struct ChatState {
    open: Option<OpenChat>,
    sent: u64,
}

fn tool_kind(kind: &str) -> (ChatToolKind, &'static str) {
    match kind {
        "shell" => (ChatToolKind::Shell, "Ran"),
        "read" => (ChatToolKind::Read, "Read"),
        "edit" => (ChatToolKind::Edit, "Edited"),
        "search" => (ChatToolKind::Search, "Searched"),
        "web" => (ChatToolKind::Web, "Browsed"),
        "task" => (ChatToolKind::Task, "Agent"),
        "plan" => (ChatToolKind::Plan, "Plan"),
        _ => (ChatToolKind::Other, "Used"),
    }
}

fn tool_of(dto: ToolDto) -> (ChatToolView, String) {
    let (kind, verb) = tool_kind(&dto.kind);
    let lines = |text: &str, added: bool| -> Vec<ChatDiffLine> {
        let line = |text: &str| ChatDiffLine {
            added,
            text: text.to_owned(),
        };
        text.lines().map(line).collect()
    };
    let output = dto.output.filter(|o| !o.is_empty());
    let (copy, diff) = match &dto.edit {
        Some(edit) => {
            let mut diff = lines(&edit.before, false);
            diff.extend(lines(&edit.after, true));
            (edit.after.clone(), diff)
        }
        None => {
            let asked = dto.detail.as_deref().unwrap_or(&dto.title);
            let parts = [Some(asked), output.as_deref()];
            let copy = parts.into_iter().flatten().collect::<Vec<_>>().join("\n\n");
            (copy, Vec::new())
        }
    };
    let detail = dto
        .detail
        .filter(|detail| dto.edit.is_none() && *detail != dto.title);
    let tool = ChatToolView {
        kind,
        verb: verb.to_owned(),
        title: dto.title,
        detail,
        state: match dto.status.as_str() {
            "running" => ChatToolState::Running,
            "error" => ChatToolState::Failed,
            _ => ChatToolState::Done,
        },
        output,
        diff,
    };
    (tool, copy)
}

/// `None` for a kind only a newer computer knows.
fn entry_of(item: ItemDto) -> Option<ChatEntryView> {
    let (body, copy) = match item.kind.as_str() {
        "user" => (
            ChatBody::You {
                text: item.text.clone(),
                images: item.images,
            },
            item.text,
        ),
        "assistant" => (
            ChatBody::Reply {
                blocks: markdown::blocks_with_tables(&item.text),
            },
            item.text,
        ),
        "thinking" => (
            ChatBody::Thinking {
                text: item.text.clone(),
            },
            item.text,
        ),
        "notice" => (
            ChatBody::Notice {
                text: item.text.clone(),
                tone: match item.tone.as_deref() {
                    Some("error") => ChatTone::Error,
                    Some("warning") => ChatTone::Warning,
                    _ => ChatTone::Info,
                },
            },
            item.text,
        ),
        "tool" => {
            let (tool, copy) = tool_of(item.tool?);
            (ChatBody::Tool { tool }, copy)
        }
        _ => return None,
    };
    Some(ChatEntryView {
        key: item.key,
        body,
        starts_reply: false,
        copy,
        ends_reply: false,
    })
}

fn from_the_cli(entry: &ChatEntryView) -> bool {
    !matches!(entry.body, ChatBody::You { .. } | ChatBody::Notice { .. })
}

fn mark_replies(entries: &mut [ChatEntryView]) {
    let mut in_reply = false;
    for entry in entries.iter_mut() {
        let part = from_the_cli(entry);
        entry.starts_reply = part && !in_reply;
        in_reply = part;
    }
    let mut said_last = false;
    for entry in entries.iter_mut().rev() {
        if !from_the_cli(entry) {
            said_last = false;
        }
        let words = matches!(entry.body, ChatBody::Reply { .. });
        entry.ends_reply = words && !said_last;
        said_last |= words;
    }
}

fn is_yours(entry: &ChatEntryView) -> bool {
    matches!(entry.body, ChatBody::You { .. })
}

fn take_in(chat: &mut ChatView, event: EventDto) {
    let first = chat.phase == ChatPhase::Loading;
    let known: HashSet<String> = chat
        .entries
        .iter()
        .filter(|e| is_yours(e))
        .map(|e| e.key.clone())
        .collect();
    let was = chat.status;
    chat.phase = if event.waiting {
        ChatPhase::Waiting
    } else {
        ChatPhase::Ready
    };
    chat.status = agent_state(event.status.as_deref());
    chat.earlier = event.earlier;
    chat.problem = None;
    if event.reset {
        chat.entries.clear();
    }
    let mut arrived = 0;
    for entry in event.items.into_iter().filter_map(entry_of) {
        if is_yours(&entry) && !known.contains(&entry.key) {
            arrived += 1;
        }
        match chat.entries.iter_mut().find(|e| e.key == entry.key) {
            Some(old) => *old = entry,
            None => chat.entries.push(entry),
        }
    }
    mark_replies(&mut chat.entries);
    // A CLI takes messages in the order they were sent and may write them differently, so each
    // new one written down is the oldest one sent.
    if !first {
        chat.sent.drain(..arrived.min(chat.sent.len()));
    }
    // By the time it is done it has written down all it ever will.
    if was == Some(AgentState::Working)
        && matches!(chat.status, Some(AgentState::Done | AgentState::Idle))
    {
        chat.sent.clear();
    }
}

struct Follower {
    client: ManageClient,
    session_id: String,
    attempt: u64,
    done: mpsc::UnboundedSender<Done>,
}

impl Follower {
    fn change(&self, change: impl FnOnce(&mut ChatView) + Send + 'static) {
        let session_id = self.session_id.clone();
        let task: Task = Box::new(move |runner| {
            if let Some(terminal) = runner.view.terminal.as_mut()
                && terminal.session_id == session_id
                && let Some(chat) = terminal.chat.as_mut()
            {
                change(chat);
            }
        });
        let _ = self.done.send(Done::Run {
            attempt: self.attempt,
            task,
        });
    }

    async fn run(self) {
        let reason = loop {
            match self.follow_once().await {
                AfterEnd::FollowAgain => tokio::time::sleep(FOLLOW_AGAIN_AFTER).await,
                AfterEnd::Over(reason) => break reason,
            }
        };
        self.change(move |chat| chat.problem = Some(reason.unwrap_or_else(|| STOPPED.to_owned())));
    }

    async fn follow_once(&self) -> AfterEnd {
        let params = json!({ "sessionId": self.session_id });
        let mut stream = match self.client.subscribe(CHAT, Some(params)).await {
            Ok(stream) => stream,
            Err(error) => return after_end(Some(error)),
        };
        let mut next = 0;
        loop {
            match stream.next().await {
                Some(StreamEvent::Value(value)) => {
                    let Ok(event) = serde_json::from_value::<EventDto>(value) else {
                        return AfterEnd::Over(Some(UNREADABLE.to_owned()));
                    };
                    // The computer leaves events out when the link is slow.
                    if event.seq != next {
                        return AfterEnd::FollowAgain;
                    }
                    next += 1;
                    self.change(move |chat| take_in(chat, event));
                }
                Some(StreamEvent::Bytes(_)) => {}
                Some(StreamEvent::Ended(error)) => return after_end(error),
                None => return AfterEnd::Over(None),
            }
        }
    }
}

impl Runner {
    fn shows_chat(&self) -> bool {
        self.deps.secure.get(SHOWS_CHAT.to_owned()).is_some()
    }

    /// Opens or closes the chat, whatever made the difference, and lets the terminal rest while
    /// something covers it.
    pub(crate) fn keep_chat(&mut self) {
        let Some(terminal) = self.view.terminal.as_mut() else {
            self.chat.open = None;
            return;
        };
        let session_id = terminal.session_id.clone();
        let item = self
            .view
            .terminals
            .iter()
            .find(|t| t.session_id == session_id);
        if let Some(item) = item {
            terminal.can_chat = item.chat;
        }
        let name = item.map(|t| crate::clis::kind_label(t.cli_id.as_deref()));
        let wanted = terminal.can_chat && self.wants_chat;
        // A terminal that was opened again starts with no chat, whatever is followed.
        let is_open = wanted
            && terminal.chat.is_some()
            && self
                .chat
                .open
                .as_ref()
                .is_some_and(|open| open.session_id == session_id);
        if !is_open {
            self.chat.open = None;
            terminal.chat = None;
        }
        if wanted
            && self.chat.open.is_none()
            && let Some(client) = self.session.as_ref().map(|s| s.client.clone())
        {
            terminal.chat = Some(ChatView {
                phase: ChatPhase::Loading,
                cli_name: name.unwrap_or_default(),
                status: item.and_then(|t| t.status),
                earlier: false,
                entries: Vec::new(),
                sent: Vec::new(),
                problem: None,
            });
            let follower = Follower {
                client,
                session_id: session_id.clone(),
                attempt: self.attempt,
                done: self.done_tx.clone(),
            };
            self.chat.open = Some(OpenChat {
                session_id,
                follow: tokio::spawn(follower.run()),
            });
        }
        let covered = terminal.chat.is_some() || terminal.copying.is_some();
        if let Some(open) = &self.open_terminal {
            open.rest(covered);
        }
    }

    /// Shows a message as on its way. A command or an answer to a question is not one: the CLI
    /// does not write those down as messages.
    pub(crate) fn chat_sent(&mut self, text: &str, files: usize) {
        let Some(chat) = self.view.terminal.as_mut().and_then(|t| t.chat.as_mut()) else {
            return;
        };
        let text = text.trim();
        let is_message = !text.starts_with('/') && !(text.is_empty() && files == 0);
        if chat.phase == ChatPhase::Loading
            || chat.status == Some(AgentState::NeedsInput)
            || !is_message
        {
            return;
        }
        self.chat.sent += 1;
        chat.sent.push(ChatWaitingView {
            key: format!("sent-{}", self.chat.sent),
            text: text.to_owned(),
            files: u32::try_from(files).unwrap_or(u32::MAX),
        });
    }

    pub(crate) fn load_chat_choice(&mut self) {
        self.wants_chat = self.shows_chat();
    }
}

#[uniffi::export]
impl Engine {
    /// Shows the open CLI as a chat, or as its terminal again. The next one opens the same way.
    pub fn terminal_show_chat(&self, on: bool) {
        self.run(move |r| {
            r.wants_chat = on;
            if on {
                r.deps.secure.set(SHOWS_CHAT.to_owned(), "1".to_owned());
            } else {
                r.deps.secure.remove(SHOWS_CHAT.to_owned());
            }
        });
    }

    /// Puts all the text of the open terminal in `TerminalView::copying`, to select from.
    pub fn terminal_copy(&self) {
        self.run(|r| r.copy_terminal());
    }

    pub fn terminal_copy_done(&self) {
        self.run(|r| {
            if let Some(terminal) = r.view.terminal.as_mut() {
                terminal.copying = None;
            }
        });
    }
}
