//! What the chat page of a CLI shows.

use crate::boards::markdown::TextBlock;
use crate::view::AgentState;

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ChatPhase {
    /// The computer has not answered yet.
    Loading,
    /// The CLI has not written anything down yet, which some do only with the first message.
    Waiting,
    Ready,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ChatTone {
    Info,
    Warning,
    Error,
}

/// What a tool call does, which picks its icon.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ChatToolKind {
    Shell,
    Read,
    Edit,
    Search,
    Web,
    Task,
    Plan,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ChatToolState {
    Running,
    Done,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChatDiffLine {
    /// Put in, or else taken out.
    pub added: bool,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChatToolView {
    pub kind: ChatToolKind,
    /// "Ran", "Edited".
    pub verb: String,
    pub title: String,
    /// The whole command, path or pattern, when the title does not say all of it.
    pub detail: Option<String>,
    pub state: ChatToolState,
    pub output: Option<String>,
    pub diff: Vec<ChatDiffLine>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum ChatBody {
    You { text: String, images: u32 },
    Reply { blocks: Vec<TextBlock> },
    Thinking { text: String },
    Tool { tool: ChatToolView },
    Notice { text: String, tone: ChatTone },
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChatEntryView {
    pub key: String,
    pub body: ChatBody,
    /// The first part of a reply, which carries the CLI's name.
    pub starts_reply: bool,
    /// What its copy button copies.
    pub copy: String,
    /// The last words of a reply, which carry the button to copy them.
    #[uniffi(default = false)]
    pub ends_reply: bool,
}

/// A message sent from here that the CLI has not written down yet.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChatWaitingView {
    pub key: String,
    pub text: String,
    pub files: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChatView {
    pub phase: ChatPhase,
    /// "Claude Code".
    pub cli_name: String,
    pub status: Option<AgentState>,
    /// The conversation is longer than what is here.
    pub earlier: bool,
    pub entries: Vec<ChatEntryView>,
    pub sent: Vec<ChatWaitingView>,
    /// Why nothing new comes in any more.
    pub problem: Option<String>,
}

/// All the text of a terminal, holding still to be selected and copied.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TerminalCopyView {
    pub text: String,
    /// Where in the text the screen that was on show starts, in UTF-16 units.
    pub shown_from: u32,
}
