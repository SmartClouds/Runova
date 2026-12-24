//! A new card written on the phone, with a description and files. The card goes first, and its files
//! follow once the website has it, one at a time so that only one is ever in memory. A card the
//! website does not take comes back with its words and files, so nothing is written twice.

use super::acts::{now, settle_attachment, with_place};
use super::draw::plural;
use super::logic::position_at;
use super::model::{Card, FILE_BYTES, Place};
use super::state::{Call, read};
use super::store::put_card;
use super::view::{BoardView, ReturnedCardView};
use crate::backend::{FileUpload, Refusal};
use crate::engine::{Done, Engine, Runner};
use crate::labels::bytes_label;
use crate::send::{PickedFile, PickedFiles};
use crate::view::{MessageFileState, MessageFileView};
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::sync::Arc;

/// As the website counts them, in UTF-16.
const TITLE_UNITS: usize = 500;
const MAX_FILES: usize = 10;
const PART_BYTES: u32 = 1024 * 1024;

const TOO_MANY: &str = "Up to 10 files can go with a new card.";
const GONE: &str = "The phone can't read it any more.";

struct NewFile {
    id: String,
    file: PickedFile,
    picked: Arc<dyn PickedFiles>,
}

impl NewFile {
    fn name(&self) -> &str {
        self.file.path.rsplit('/').next().unwrap_or_default()
    }

    fn view(&self) -> MessageFileView {
        MessageFileView {
            id: self.id.clone(),
            name: self.name().to_owned(),
            size_label: bytes_label(self.file.size),
            handle: self.file.handle.clone(),
            state: MessageFileState::Ready,
        }
    }
}

struct Returned {
    board_id: i64,
    words: ReturnedCardView,
    files: Vec<NewFile>,
}

/// The files on their way to one card. The first is the one going.
struct Going {
    card_id: i64,
    title: String,
    files: VecDeque<NewFile>,
    /// The names of those that did not get there, and why the last did not.
    failed: Vec<String>,
    reason: String,
}

#[derive(Default)]
pub(crate) struct NewCards {
    /// The board of the card being written, and its files.
    board_id: i64,
    files: Vec<NewFile>,
    next_id: u64,
    returned: Vec<Returned>,
    going: VecDeque<Going>,
}

impl NewCards {
    pub fn drop_file(&mut self, id: &str) {
        self.files.retain(|file| file.id != id);
    }

    pub fn forget(&mut self) {
        self.files.clear();
    }

    pub fn take_back(&mut self, board_id: i64) {
        let at = self.returned.iter().position(|r| r.board_id == board_id);
        if let Some(at) = at {
            self.board_id = board_id;
            self.files = self.returned.remove(at).files;
        }
    }

    /// The file on its way to a card, by its name.
    pub fn going_to(&self, card_id: i64) -> Option<String> {
        let going = self.going.iter().find(|going| going.card_id == card_id)?;
        Some(going.files.front()?.name().to_owned())
    }

    pub fn draw(&self, board: &mut BoardView) {
        if self.board_id == board.id {
            board.new_card_files = self.files.iter().map(NewFile::view).collect();
        }
        let returned = self.returned.iter().find(|r| r.board_id == board.id);
        board.returned_card = returned.map(|r| r.words.clone());
        for card in board.lists.iter_mut().flat_map(|list| &mut list.cards) {
            let going = self.going.iter().find(|going| going.card_id == card.id);
            card.sending =
                going.map(|going| format!("Sending {}", plural(going.files.len() as u32, "file")));
        }
    }
}

/// A title the website takes, cut at a word when it can be.
fn short(line: &str) -> String {
    let mut units = 0;
    let fits = line.chars().take_while(|c| {
        units += c.len_utf16();
        units < TITLE_UNITS
    });
    let cut: String = fits.collect();
    let end = cut.rfind(char::is_whitespace).unwrap_or(cut.len());
    format!("{}\u{2026}", cut[..end].trim_end())
}

/// The title and the description of what was written. Nothing written is lost: what does not fit in
/// a title goes to the description, and a description alone gives its first line as the title.
fn words(title: &str, description: &str) -> Option<(String, String)> {
    let (title, description) = match (title.trim(), description.trim()) {
        ("", only) => (only, ""),
        both => both,
    };
    let (first, rest) = title.split_once('\n').unwrap_or((title, ""));
    let first = first.trim();
    if first.is_empty() {
        return None;
    }
    let long = first.encode_utf16().count() > TITLE_UNITS;
    let about: Vec<&str> = [if long { first } else { "" }, rest.trim(), description]
        .into_iter()
        .filter(|part| !part.is_empty())
        .collect();
    let title = if long { short(first) } else { first.to_owned() };
    Some((title, about.join("\n\n")))
}

fn mime_of(name: &str) -> &'static str {
    let ending = name.rsplit_once('.').map(|(_, ending)| ending);
    match ending.unwrap_or_default().to_ascii_lowercase().as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "heic" => "image/heic",
        "pdf" => "application/pdf",
        "txt" | "log" | "md" => "text/plain",
        _ => "application/octet-stream",
    }
}

/// The whole of a picked file. Native code reads from storage, or from a cloud drive behind it.
fn read_all(picked: &dyn PickedFiles, file: &PickedFile) -> Option<Vec<u8>> {
    let mut bytes = Vec::with_capacity(file.size as usize);
    while (bytes.len() as u64) < file.size {
        let left = file.size - bytes.len() as u64;
        let length = left.min(u64::from(PART_BYTES)) as u32;
        let part = picked.read(file.handle.clone(), bytes.len() as u64, length);
        match part.filter(|part| !part.is_empty()) {
            Some(part) => bytes.extend(part),
            None => {
                picked.close(file.handle.clone());
                return None;
            }
        }
    }
    picked.close(file.handle.clone());
    Some(bytes)
}

impl Runner {
    fn attach_to_new_card(
        &mut self,
        board_id: i64,
        files: Vec<PickedFile>,
        picked: &Arc<dyn PickedFiles>,
    ) {
        // The person went to another board while the files were being read. With none open yet, the
        // phone had ended the app under its picker, and the board is on its way back.
        if self.boards.board.as_ref().is_some_and(|b| b.id != board_id) {
            return;
        }
        let new = &mut self.boards.new_cards;
        if new.board_id != board_id {
            new.forget();
            new.board_id = board_id;
        }
        self.view.error = None;
        for file in files {
            if file.size > FILE_BYTES as u64 {
                let name = file.path.rsplit('/').next().unwrap_or_default();
                self.view.error = Some(format!(
                    "{name} is over 25 MB, the most a card takes at once."
                ));
                continue;
            }
            if new.files.len() == MAX_FILES {
                self.view.error = Some(TOO_MANY.to_owned());
                break;
            }
            new.next_id += 1;
            new.files.push(NewFile {
                id: new.next_id.to_string(),
                file,
                picked: picked.clone(),
            });
        }
        self.draw_boards();
    }

    pub(super) fn add_card(&mut self, list_id: i64, title: &str, description: &str, top: bool) {
        let Some((title, description)) = words(title, description) else {
            return;
        };
        let local = self.boards.local_id();
        let Some(board) = self.boards.board.as_mut() else {
            return;
        };
        let Some(board_id) = board.content.shown().map(|all| all.board.id) else {
            return;
        };
        let place = if top { Place::TOP } else { Place::default() };
        let mut body = json!({ "title": title });
        if !description.is_empty() {
            body["description"] = json!(description);
        }
        let card = Card {
            id: local,
            board_id,
            list_id,
            title: title.clone(),
            has_description: !description.is_empty(),
            created_at: now(),
            updated_at: now(),
            ..Card::default()
        };
        let drawn = board.content.begin(Box::new(move |content| {
            let own = content.cards.iter().filter(|card| card.list_id == list_id);
            let position = position_at(own, place, None);
            content.cards.push(Card {
                position,
                ..card.clone()
            });
        }));
        let new = &mut self.boards.new_cards;
        let files = if new.board_id == board_id {
            std::mem::take(&mut new.files)
        } else {
            Vec::new()
        };
        let call = Call::post(
            format!("/board-lists/{list_id}/cards"),
            with_place(body, place),
        );
        self.boards_ask(call, move |runner, outcome| {
            let board = runner.boards.board.as_mut().filter(|b| b.id == board_id);
            match outcome {
                Ok(value) => {
                    let card = read::<Card>(value).ok();
                    let id = card.as_ref().map(|card| card.id);
                    if let Some(board) = board {
                        board.content.taken(drawn, |content| {
                            content.cards.retain(|card| card.id != local);
                            if let Some(card) = card {
                                put_card(content, card);
                            }
                        });
                    }
                    runner.after_change();
                    if let Some(id) = id {
                        runner.send_card_files(id, title, files);
                    }
                }
                Err(refusal) => {
                    if let Some(board) = board {
                        board.content.refused(drawn);
                    }
                    runner.boards.new_cards.returned.push(Returned {
                        board_id,
                        words: ReturnedCardView {
                            list_id,
                            title,
                            description,
                        },
                        files,
                    });
                    runner.refused(refusal);
                }
            }
        });
    }

    fn send_card_files(&mut self, card_id: i64, title: String, files: Vec<NewFile>) {
        if files.is_empty() {
            return;
        }
        let going = &mut self.boards.new_cards.going;
        going.push_back(Going {
            card_id,
            title,
            files: files.into(),
            failed: Vec::new(),
            reason: String::new(),
        });
        if going.len() == 1 {
            self.send_card_file();
        }
    }

    /// Sends the first file that waits.
    fn send_card_file(&mut self) {
        let Some(going) = self.boards.new_cards.going.front() else {
            return;
        };
        let Some(next) = going.files.front() else {
            return;
        };
        let path = format!("/api/v1/cards/{}/files", going.card_id);
        let name = next.name().to_owned();
        let (file, picked) = (next.file.clone(), next.picked.clone());
        let backend = self.deps_backend();
        let done = self.done_tx.clone();
        let generation = self.accounts.generation;
        tokio::spawn(async move {
            let bytes = tokio::task::spawn_blocking(move || read_all(picked.as_ref(), &file)).await;
            let outcome = match bytes.ok().flatten() {
                Some(bytes) => {
                    let mime = mime_of(&name).to_owned();
                    let file = FileUpload { name, mime, bytes };
                    backend.upload("POST", &path, file).await
                }
                None => Err(Refusal::Problem {
                    status: 0,
                    text: GONE.to_owned(),
                }),
            };
            let _ = done.send(Done::Local(Box::new(move |runner: &mut Runner| {
                runner.boards_answered(generation, outcome, Runner::card_file_done);
            })));
        });
    }

    fn card_file_done(&mut self, outcome: Result<Value, Refusal>) {
        let Some(going) = self.boards.new_cards.going.front_mut() else {
            return;
        };
        let card_id = going.card_id;
        let sent = going.files.pop_front();
        match outcome {
            Ok(value) => {
                let open = self.boards.card.as_mut().filter(|card| card.id == card_id);
                if let Some(open) = open {
                    open.detail.update(|open| settle_attachment(open, value));
                }
                self.after_change();
            }
            Err(Refusal::Problem { text, .. }) => {
                going.failed.extend(sent.map(|file| file.name().to_owned()));
                going.reason = text;
            }
            Err(Refusal::SignedOut) => {}
        }
        let new = &mut self.boards.new_cards;
        if new
            .going
            .front()
            .is_some_and(|going| going.files.is_empty())
            && let Some(going) = new.going.pop_front()
            && !going.failed.is_empty()
        {
            let what = match &going.failed[..] {
                [name] => format!("{name} is"),
                names => format!("{} files are", names.len()),
            };
            self.view.error = Some(format!(
                "{what} not on \"{}\". {} Open the card to add what is missing.",
                going.title, going.reason
            ));
        }
        self.send_card_file();
    }
}

#[uniffi::export]
impl Engine {
    /// Puts files with the card being written on this board. They are read when the card is added.
    pub fn board_attach_to_new_card(
        &self,
        board_id: i64,
        files: Vec<PickedFile>,
        picked: Arc<dyn PickedFiles>,
    ) {
        self.run(move |runner| runner.attach_to_new_card(board_id, files, &picked));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn both(title: &str, description: &str) -> (String, String) {
        words(title, description).unwrap()
    }

    #[test]
    fn a_title_and_a_description_stay_what_they_are() {
        assert_eq!(
            both(" Order stickers ", "\nTwo sizes.\n\nMatte. "),
            ("Order stickers".into(), "Two sizes.\n\nMatte.".into())
        );
        assert_eq!(both("Alone", " "), ("Alone".into(), String::new()));
    }

    #[test]
    fn lines_after_the_title_start_the_description() {
        assert_eq!(
            both("Order stickers\r\nTwo sizes.\nMatte.", "By Friday."),
            (
                "Order stickers".into(),
                "Two sizes.\nMatte.\n\nBy Friday.".into()
            )
        );
    }

    #[test]
    fn a_description_alone_gives_the_card_its_title() {
        assert_eq!(
            both("", "Call the printer\nThey close at five."),
            ("Call the printer".into(), "They close at five.".into())
        );
        assert_eq!(words(" \n", "  "), None);
    }

    #[test]
    fn a_title_that_is_too_long_is_whole_in_the_description() {
        let long = "word ".repeat(120);
        let (title, description) = both(&long, "More.");
        assert!(title.encode_utf16().count() <= TITLE_UNITS);
        assert!(title.ends_with("word\u{2026}"), "{title}");
        assert_eq!(description, format!("{}\n\nMore.", long.trim()));

        // One word without an end, of characters that count twice.
        let (title, _) = both(&"\u{1f600}".repeat(400), "");
        assert!(title.encode_utf16().count() <= TITLE_UNITS);
        assert!(title.ends_with('\u{2026}'));
    }

    #[test]
    fn five_hundred_is_not_too_long() {
        let title = "a".repeat(TITLE_UNITS);
        assert_eq!(both(&title, ""), (title.clone(), String::new()));
    }
}
