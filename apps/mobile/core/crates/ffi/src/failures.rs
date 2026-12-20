//! What went wrong, told in plain words.
//!
//! Errors reach the view from many places: the website's HTTP client, the hub, the link to a
//! computer and the computer's own refusals. Their text is written for developers (URLs, OS error
//! codes, parser positions), so every error is passed through here before a screen shows it.

use crate::engine::{Engine, Runner};
use crate::view::AppView;

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum FailureKind {
    /// The phone could not reach Runova or the computer.
    Offline,
    /// Runova's server answered with a failure of its own.
    Server,
    /// Anything else: a refusal in plain words, or a failure with no words fit to show.
    General,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FailureView {
    pub kind: FailureKind,
    pub title: String,
    pub message: String,
}

const OFFLINE_TITLE: &str = "No connection";
const OFFLINE: &str =
    "Runova can't be reached right now. Check your internet connection and try again.";
const LOST_TITLE: &str = "Connection lost";
const LOST: &str = "The connection to the computer was lost. Connect again to carry on.";
const SERVER_TITLE: &str = "Runova is having trouble";
const SERVER: &str = "Something went wrong on our side. Try again in a moment.";
const GENERAL_TITLE: &str = "Something went wrong";
const GENERAL: &str = "That didn't work. Try again in a moment.";

/// Signs, in lowercase, that the network let the phone down.
const OFFLINE_SIGNS: [&str; 23] = [
    "failed to lookup address",
    "no address associated",
    "name or service not known",
    "nodename nor servname",
    "dns error",
    "error sending request",
    "could not reach the hub",
    "could not reach runova",
    "connection refused",
    "connection reset",
    "connection aborted",
    "network is unreachable",
    "network unreachable",
    "host is unreachable",
    "operation timed out",
    "request timed out",
    "connection timed out",
    "deadline has elapsed",
    "broken pipe",
    "the connection to the hub closed",
    "connection closed before message completed",
    "not connected to runova",
    "tls handshake",
];

/// Signs that Runova's server failed, rather than the request or the network.
const SERVER_SIGNS: [&str; 6] = [
    "server error",
    "500 internal",
    "502 bad gateway",
    "503 service unavailable",
    "504 gateway",
    "bad gateway",
];

/// Signs that the text was written for a developer.
const CODE_SIGNS: [&str; 21] = [
    "http://",
    "https://",
    "os error",
    "io error",
    "os {",
    "panicked",
    "::",
    "backtrace",
    "invalid type:",
    "missing field",
    "unknown variant",
    "expected value",
    "at line ",
    "the hub sent something",
    "the hub turned that down",
    "0x",
    "econnrefused",
    "econnreset",
    "enotfound",
    "etimedout",
    "eai_again",
];

fn failure(kind: FailureKind, title: &str, message: &str) -> FailureView {
    FailureView {
        kind,
        title: title.to_owned(),
        message: message.to_owned(),
    }
}

/// Starts a library's lowercase phrase ("rejected: non-fast-forward") with a capital and ends it
/// with a full stop. Text that starts with a path or a name, or has capitals of its own, is left as
/// it is, since changing it could change what it means.
fn as_sentence(text: &str) -> String {
    let first = text.split_whitespace().next().unwrap_or_default();
    let word = first.trim_end_matches([':', ',']);
    let plain = !word.is_empty()
        && word.chars().all(|c| c.is_ascii_lowercase())
        && !text.chars().any(|c| c.is_uppercase());
    if !plain {
        return text.to_owned();
    }
    let mut sentence: String = text[..1].to_uppercase() + &text[1..];
    if sentence.ends_with(|c: char| c.is_alphanumeric() || c == ')' || c == '"') {
        sentence.push('.');
    }
    sentence
}

/// Says what went wrong in words for the person holding the phone. Describing what this returns
/// gives the same answer again, so it is safe to call on text that was already described.
#[uniffi::export]
pub fn describe_failure(message: String) -> FailureView {
    let text = message.trim();
    let lower = text.to_lowercase();
    let has = |signs: &[&str]| signs.iter().any(|sign| lower.contains(sign));
    if text.is_empty() {
        failure(FailureKind::General, GENERAL_TITLE, GENERAL)
    } else if text == OFFLINE || has(&OFFLINE_SIGNS) {
        failure(FailureKind::Offline, OFFLINE_TITLE, OFFLINE)
    } else if text == LOST || lower == "the connection to the computer closed" {
        failure(FailureKind::Offline, LOST_TITLE, LOST)
    } else if text == SERVER || has(&SERVER_SIGNS) {
        failure(FailureKind::Server, SERVER_TITLE, SERVER)
    } else if has(&CODE_SIGNS) || text.contains('{') || text.contains('`') {
        failure(FailureKind::General, GENERAL_TITLE, GENERAL)
    } else {
        failure(FailureKind::General, GENERAL_TITLE, &as_sentence(text))
    }
}

fn plain(error: &mut Option<String>) {
    if let Some(text) = error.as_mut() {
        let message = describe_failure(std::mem::take(text)).message;
        *text = message;
    }
}

/// Rewrites the errors the screens show in plain words, just before the view is published.
pub(crate) fn plain_errors(view: &mut AppView) {
    plain(&mut view.error);
    if let Some(connection) = view.connection.as_mut() {
        plain(&mut connection.error);
    }
    if let Some(remote) = view.remote.as_mut() {
        plain(&mut remote.error);
    }
}

/// Runova answered, so an error saying it could not be reached is out of date. Any other error
/// is about something the user did and stays until it is put away.
pub(crate) fn forget_unreachable(view: &mut AppView) {
    let unreachable = view.error.as_ref().is_some_and(|error| {
        let failure = describe_failure(error.clone());
        failure.kind == FailureKind::Server || failure.message == OFFLINE
    });
    if unreachable {
        view.error = None;
    }
}

impl Runner {
    fn dismiss_error(&mut self) {
        self.view.error = None;
    }
}

#[uniffi::export]
impl Engine {
    /// Puts away the error on show.
    pub fn dismiss_error(&self) {
        self.run(Runner::dismiss_error);
    }
}
