//! Writing to a terminal from the phone: the message as a whole, and the files and pictures that
//! go with it. A file is sent to the computer as soon as it is picked and typed as its path there,
//! which is how a CLI takes one. What was attached outlasts the link, because picking takes long
//! enough for the phone to let go of the computer.

use crate::engine::{Done, Engine, Runner};
use crate::labels::bytes_label;
use crate::send::{PickedFile, PickedFiles};
use crate::terminals::Typed;
use crate::view::{MessageFileState, MessageFileView};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use runova_rpc::{ManageClient, RpcError};
use serde::Deserialize;
use serde_json::json;
use std::sync::Arc;
use tokio::sync::Semaphore;
use tokio::task::AbortHandle;

/// As the computer checks it too.
const MAX_BYTES: u64 = 25 * 1024 * 1024;
const MAX_FILES: usize = 10;
/// Small enough that typing and the screen get through between two parts.
const PART_BYTES: u64 = 256 * 1024;
/// At once, so one large picture does not hold up a small one.
const AT_ONCE: usize = 2;
/// A line longer than this can look like a paste to a CLI, which would then take Enter as part of it.
const TYPED_CHARS: usize = 200;
/// The computer takes 64 K at once, counted as UTF-16, where one of these is two at most.
const PIECE_CHARS: usize = 30_000;
const PASTE_START: &str = "\u{1b}[200~";
const PASTE_END: &str = "\u{1b}[201~";

const TOO_MANY: &str = "Up to 10 files can go with one message.";
const TOO_OLD: &str = "Update Runova on this computer to attach files from here.";
const UNREADABLE: &str = "This computer sent something this version of the app can't read.";
const GONE: &str = "The phone can't read this file any more. Pick it again.";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenedDto {
    attach_id: String,
}

#[derive(Deserialize)]
struct WrittenDto {
    text: Option<String>,
}

fn name_of(file: &PickedFile) -> &str {
    file.path.rsplit('/').next().unwrap_or_default()
}

struct Attachment {
    id: String,
    file: PickedFile,
    picked: Arc<dyn PickedFiles>,
    state: MessageFileState,
    /// What to type for it, once it is on the computer.
    text: Option<String>,
    sending: Option<AbortHandle>,
}

impl Attachment {
    fn name(&self) -> &str {
        name_of(&self.file)
    }

    fn stop(&mut self) {
        if let Some(task) = self.sending.take() {
            task.abort();
            self.picked.close(self.file.handle.clone());
        }
    }
}

pub(crate) struct Attachments {
    session_id: String,
    items: Vec<Attachment>,
    next_id: u64,
    turns: Arc<Semaphore>,
}

impl Default for Attachments {
    fn default() -> Self {
        Self {
            session_id: String::new(),
            items: Vec::new(),
            next_id: 0,
            turns: Arc::new(Semaphore::new(AT_ONCE)),
        }
    }
}

impl Attachments {
    fn clear(&mut self) {
        for item in &mut self.items {
            item.stop();
        }
        self.items.clear();
    }

    /// Why the message can not go yet.
    fn hold(&self) -> Option<String> {
        let mut going = self
            .items
            .iter()
            .filter(|i| matches!(i.state, MessageFileState::Sending { .. }));
        let failed = self
            .items
            .iter()
            .find(|i| matches!(i.state, MessageFileState::Failed { .. }));
        match (failed, going.next(), going.count()) {
            (Some(item), ..) => Some(format!(
                "{} was not sent. Try again or remove it.",
                item.name()
            )),
            (None, Some(item), 0) => Some(format!("Sending {}\u{2026}", item.name())),
            (None, Some(_), more) => Some(format!("Sending {} files\u{2026}", more + 1)),
            (None, None, _) => None,
        }
    }
}

fn pasted(text: &str) -> String {
    let body: String = text
        .replace("\r\n", "\n")
        .replace(PASTE_START, "")
        .replace(PASTE_END, "")
        .chars()
        .filter_map(|c| match c {
            '\n' | '\r' => Some('\r'),
            '\t' => Some('\t'),
            // Any other would be a key pressed rather than text.
            c if c.is_control() => None,
            c => Some(c),
        })
        .collect();
    format!("{PASTE_START}{body}{PASTE_END}")
}

fn pieces(text: &str) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    chars
        .chunks(PIECE_CHARS)
        .map(|c| c.iter().collect())
        .collect()
}

/// What to type for a message and the paths that go with it. `takes_paste` is whether the program
/// in the terminal asked for pastes to be marked, which every CLI for agents does. It then gets
/// each path as a paste of its own, which is how it knows a picture.
fn compose(text: &str, files: &[String], takes_paste: bool) -> Typed {
    let one_line = !text.contains(['\n', '\r']);
    if files.is_empty() && one_line && (!takes_paste || text.chars().count() <= TYPED_CHARS) {
        return Typed::Keys(format!("{text}\r"));
    }
    let text = text.trim_end();
    if !takes_paste {
        let lines = text.replace("\r\n", "\r").replace('\n', "\r");
        let words = (!lines.is_empty()).then_some(lines);
        let all: Vec<String> = words.into_iter().chain(files.iter().cloned()).collect();
        return Typed::Keys(format!("{}\r", all.join(" ")));
    }
    let mut parts = Vec::new();
    if !text.is_empty() {
        parts.extend(pieces(&pasted(text)));
        if !files.is_empty() {
            parts.push(" ".to_owned());
        }
    }
    for file in files {
        parts.push(pasted(file));
        parts.push(" ".to_owned());
    }
    Typed::Message(parts)
}

fn reason(error: RpcError) -> Option<String> {
    match error {
        // The file goes again once the computer is back.
        RpcError::Closed => None,
        RpcError::Refused { code, .. } if code == "unknown-method" => Some(TOO_OLD.to_owned()),
        RpcError::Refused { message, .. } => Some(message),
        error => Some(error.to_string()),
    }
}

struct Sender {
    client: ManageClient,
    session_id: String,
    name: String,
    file: PickedFile,
    picked: Arc<dyn PickedFiles>,
}

impl Sender {
    async fn part(&self, offset: u64) -> Option<Vec<u8>> {
        let length = PART_BYTES.min(self.file.size - offset);
        if length == 0 {
            return Some(Vec::new());
        }
        let (picked, handle) = (self.picked.clone(), self.file.handle.clone());
        // Native code reads from storage, or from a cloud drive behind it.
        let read = tokio::task::spawn_blocking(move || picked.read(handle, offset, length as u32));
        read.await.ok()?.filter(|bytes| !bytes.is_empty())
    }

    /// What to type for the file, or why it did not get there.
    async fn run(&self, progress: impl Fn(u8)) -> Result<String, Option<String>> {
        let unreadable = |_| Some(UNREADABLE.to_owned());
        let params = json!({
            "sessionId": self.session_id, "name": self.name, "size": self.file.size,
        });
        let opened = self.client.call("terminals.attachOpen", Some(params)).await;
        let OpenedDto { attach_id } =
            serde_json::from_value(opened.map_err(reason)?).map_err(unreadable)?;
        let mut sent = 0;
        loop {
            let bytes = self.part(sent).await.ok_or_else(|| Some(GONE.to_owned()))?;
            let params = json!({
                "attachId": attach_id, "offset": sent, "data": STANDARD.encode(&bytes),
            });
            let written = self
                .client
                .call("terminals.attachWrite", Some(params))
                .await;
            let WrittenDto { text } =
                serde_json::from_value(written.map_err(reason)?).map_err(unreadable)?;
            sent += bytes.len() as u64;
            if sent >= self.file.size {
                return text.ok_or_else(|| Some(UNREADABLE.to_owned()));
            }
            progress((sent * 100 / self.file.size) as u8);
        }
    }
}

impl Runner {
    fn attachment(&mut self, id: &str) -> Option<&mut Attachment> {
        self.attachments.items.iter_mut().find(|i| i.id == id)
    }

    fn attach(&mut self, session_id: String, files: Vec<PickedFile>, picked: Arc<dyn PickedFiles>) {
        // The person went to another terminal while the files were being read.
        if let Some(open) = &self.view.terminal
            && open.session_id != session_id
        {
            return;
        }
        if self.attachments.session_id != session_id {
            self.attachments.clear();
            self.attachments.session_id = session_id;
        }
        for file in files {
            if file.size > MAX_BYTES {
                let name = name_of(&file);
                self.view.error = Some(format!(
                    "{name} is over 25 MB. Send files takes larger ones."
                ));
                continue;
            }
            if self.attachments.items.len() == MAX_FILES {
                self.view.error = Some(TOO_MANY.to_owned());
                break;
            }
            self.attachments.next_id += 1;
            self.attachments.items.push(Attachment {
                id: self.attachments.next_id.to_string(),
                file,
                picked: picked.clone(),
                state: MessageFileState::Sending { percent: 0 },
                text: None,
                sending: None,
            });
        }
        self.send_attachments();
    }

    /// Starts what is still to go to the terminal on show, and draws it all.
    pub(crate) fn send_attachments(&mut self) {
        let open = self.view.terminal.as_ref().map(|t| &t.session_id);
        if open == Some(&self.attachments.session_id)
            && let Some(client) = self.client()
        {
            let attempt = self.attempt;
            for item in &mut self.attachments.items {
                if item.sending.is_some() || !matches!(item.state, MessageFileState::Sending { .. })
                {
                    continue;
                }
                let sender = Sender {
                    client: client.clone(),
                    session_id: self.attachments.session_id.clone(),
                    name: item.name().to_owned(),
                    file: item.file.clone(),
                    picked: item.picked.clone(),
                };
                let (id, done) = (item.id.clone(), self.done_tx.clone());
                let turns = self.attachments.turns.clone();
                let task = tokio::spawn(async move {
                    let _turn = turns.acquire().await;
                    let progress = |percent| {
                        let id = id.clone();
                        let _ = done.send(Done::Run {
                            attempt,
                            task: Box::new(move |r| {
                                if let Some(item) = r.attachment(&id) {
                                    item.state = MessageFileState::Sending { percent };
                                }
                                r.draw_attachments();
                            }),
                        });
                    };
                    let outcome = sender.run(progress).await;
                    let _ = done.send(Done::Run {
                        attempt,
                        task: Box::new(move |r| r.attachment_done(&id, outcome)),
                    });
                });
                item.sending = Some(task.abort_handle());
            }
        }
        self.draw_attachments();
    }

    fn attachment_done(&mut self, id: &str, outcome: Result<String, Option<String>>) {
        if let Some(item) = self.attachment(id) {
            item.stop();
            match outcome {
                Ok(text) => {
                    item.state = MessageFileState::Ready;
                    item.text = Some(text);
                }
                Err(Some(message)) => item.state = MessageFileState::Failed { message },
                Err(None) => item.state = MessageFileState::Sending { percent: 0 },
            }
        }
        self.draw_attachments();
    }

    fn draw_attachments(&mut self) {
        let Some(terminal) = self.view.terminal.as_mut() else {
            return;
        };
        if terminal.session_id != self.attachments.session_id {
            return;
        }
        terminal.hold = self.attachments.hold();
        terminal.attachments = self
            .attachments
            .items
            .iter()
            .map(|item| MessageFileView {
                id: item.id.clone(),
                name: item.name().to_owned(),
                size_label: bytes_label(item.file.size),
                handle: item.file.handle.clone(),
                state: item.state.clone(),
            })
            .collect();
    }

    /// The link is gone. What had not arrived starts over when the terminal is open again.
    pub(crate) fn park_attachments(&mut self) {
        for item in &mut self.attachments.items {
            item.stop();
            if matches!(item.state, MessageFileState::Sending { .. }) {
                item.state = MessageFileState::Sending { percent: 0 };
            }
        }
    }

    pub(crate) fn clear_attachments(&mut self) {
        self.attachments.clear();
        self.draw_attachments();
    }

    fn terminal_send(&mut self, text: &str) {
        let Some(open) = &self.open_terminal else {
            return;
        };
        let mine = self
            .view
            .terminal
            .as_ref()
            .is_some_and(|t| t.session_id == self.attachments.session_id);
        if mine && self.attachments.hold().is_some() {
            return;
        }
        let files: Vec<String> = self
            .attachments
            .items
            .iter()
            .filter(|_| mine)
            .filter_map(|i| i.text.clone())
            .collect();
        let message = compose(text, &files, open.takes_paste());
        if self.type_in(message) {
            self.chat_sent(text, files.len());
            if mine {
                self.clear_attachments();
            }
        }
    }
}

#[uniffi::export]
impl Engine {
    /// Sends a message and what is attached to it, then presses Enter. An empty one with nothing
    /// attached is Enter alone. Nothing goes while `TerminalView::hold` says to wait.
    pub fn terminal_send(&self, text: String) {
        self.run(move |r| r.terminal_send(&text));
    }

    /// Attaches files to the next message to this terminal. They go to the computer at once, or
    /// as soon as it is back when the phone let go of it while they were picked.
    pub fn terminal_attach(
        &self,
        session_id: String,
        files: Vec<PickedFile>,
        picked: Arc<dyn PickedFiles>,
    ) {
        self.run(move |r| r.attach(session_id, files, picked));
    }

    pub fn terminal_detach(&self, id: String) {
        self.run(move |r| {
            if let Some(at) = r.attachments.items.iter().position(|i| i.id == id) {
                r.attachments.items.remove(at).stop();
            }
            r.draw_attachments();
        });
    }

    pub fn terminal_retry_attachment(&self, id: String) {
        self.run(move |r| {
            if let Some(item) = r.attachment(&id) {
                item.state = MessageFileState::Sending { percent: 0 };
            }
            r.send_attachments();
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(typed: Typed) -> Vec<String> {
        match typed {
            Typed::Message(parts) => parts,
            Typed::Keys(keys) => panic!("typed as keys: {keys:?}"),
        }
    }

    #[test]
    fn a_long_line_is_a_paste_so_enter_is_not_taken_as_part_of_it() {
        let long = "word ".repeat(60);

        assert_eq!(
            message(compose(&long, &[], true)),
            [format!("{PASTE_START}{}{PASTE_END}", long.trim_end())]
        );
        assert_eq!(compose(&long, &[], false), Typed::Keys(format!("{long}\r")));
    }

    #[test]
    fn an_answer_to_a_question_is_a_key_and_not_a_paste() {
        assert_eq!(compose("1", &[], true), Typed::Keys("1\r".into()));
        assert_eq!(compose("", &[], true), Typed::Keys("\r".into()));
    }

    #[test]
    fn a_plain_program_gets_words_and_paths_on_one_line() {
        let files = ["/a.png".to_owned(), "/b.txt".to_owned()];

        assert_eq!(
            compose("cat ", &files, false),
            Typed::Keys("cat /a.png /b.txt\r".into())
        );
    }

    #[test]
    fn windows_line_ends_are_one_line_end() {
        assert_eq!(
            pasted("a\r\nb\tc"),
            format!("{PASTE_START}a\rb\tc{PASTE_END}")
        );
    }

    #[test]
    fn a_marker_hidden_inside_another_does_not_come_together() {
        let sneaky = "\u{1b}[20\u{1b}[201~1~x";

        assert_eq!(pasted(sneaky).matches('\u{1b}').count(), 2);
    }
}
