//! Opened letters and their files, for the screens that show them.

use crate::accounts::Saved;
use crate::acts::kind_of;
use crate::api::{Letter, Message};
use crate::engine::{MailCore, Runner};
use crate::html::{parse, visit};
use crate::http::{ApiError, Payload};
use crate::letter::{Paper, draw, own_files};
use crate::people::view_of;
use crate::session::{Session, now_ms};
use crate::sync::fetch_letter;
use crate::view::{DeliveryView, FileKind, FileOnPhone, FileView, LetterView};
use reqwest::Method;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime};

/// A file takes as long as it takes, on a slow network too.
pub const FILE_TIMEOUT: Duration = Duration::from_secs(300);
/// Files somebody opened are fetched again after this long.
const MAX_AGE: Duration = Duration::from_secs(7 * 24 * 3600);
const LONGEST_NAME: usize = 120;

/// What went wrong, in words a screen can show as they are.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum MailError {
    #[error("{text}")]
    Refused {
        text: String,
        /// The server's name for it, such as `step-up-required`, or nothing.
        slug: String,
        /// What is wrong with each field that was sent.
        fields: HashMap<String, String>,
    },
}

impl MailError {
    pub fn new(text: &str) -> Self {
        Self::Refused {
            text: text.to_owned(),
            slug: String::new(),
            fields: HashMap::new(),
        }
    }

    /// What it was about is not there any more.
    pub fn gone() -> Self {
        Self::new("That is not there any more.")
    }
}

impl From<&ApiError> for MailError {
    fn from(error: &ApiError) -> Self {
        let (slug, fields) = match error {
            ApiError::Refused(problem) => (
                problem.slug.clone(),
                problem.errors.clone().into_iter().collect(),
            ),
            _ => (String::new(), HashMap::new()),
        };
        Self::Refused {
            text: error.text(),
            slug,
            fields,
        }
    }
}

/// What a file is, by its type and else by its name.
pub fn file_kind(content_type: &str, name: &str) -> FileKind {
    let kind = content_type.to_lowercase();
    let ending = name
        .rsplit_once('.')
        .map(|(_, ending)| ending.to_lowercase())
        .unwrap_or_default();
    match ending.as_str() {
        "pdf" => FileKind::Pdf,
        "doc" | "docx" | "odt" | "rtf" | "pages" => FileKind::Word,
        "xls" | "xlsx" | "ods" | "csv" | "numbers" => FileKind::Sheet,
        "ppt" | "pptx" | "odp" | "key" => FileKind::Slides,
        "zip" | "rar" | "7z" | "gz" | "tar" | "bz2" | "xz" => FileKind::Zip,
        "html" | "css" | "js" | "ts" | "json" | "xml" | "py" | "rs" | "cs" | "java" | "kt"
        | "swift" | "sh" | "sql" | "yml" | "yaml" => FileKind::Code,
        _ if kind == "application/pdf" => FileKind::Pdf,
        _ if kind.starts_with("image/") => FileKind::Image,
        _ if kind.starts_with("video/") => FileKind::Video,
        _ if kind.starts_with("audio/") => FileKind::Audio,
        _ if kind.starts_with("text/") => FileKind::Text,
        _ => FileKind::Other,
    }
}

/// A name that is nothing but a name, whatever the letter says the file is called.
pub fn safe_name(name: &str) -> String {
    let last = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let clean: String = last
        .chars()
        .map(|c| {
            let is_hidden = c.is_control() || ('\u{202a}'..='\u{202e}').contains(&c);
            if is_hidden || "<>:\"|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let clean = clean.trim().trim_start_matches('.').trim_end_matches('.');
    if clean.is_empty() {
        return "file".to_owned();
    }
    let length = clean.chars().count();
    if length <= LONGEST_NAME {
        return clean.to_owned();
    }
    // The ending says what opens it, so that stays.
    let ending: String = clean
        .rsplit_once('.')
        .map(|(_, ending)| format!(".{ending}"))
        .filter(|ending| ending.len() <= 12)
        .unwrap_or_default();
    let kept = LONGEST_NAME - ending.chars().count();
    clean.chars().take(kept).collect::<String>() + &ending
}

/// Ids come from a server and become part of a path.
pub(crate) fn is_plain_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Whether it would load something from the internet to be drawn whole.
fn has_remote_pictures(html: &str) -> bool {
    let is_remote = |value: &str| {
        let value = value.trim().to_ascii_lowercase();
        value.starts_with("http:") || value.starts_with("https:") || value.starts_with("//")
    };
    let mut found = false;
    visit(&parse(html), &mut |element| {
        let is_picture = element.tag == "img" && element.attribute("src").is_some_and(is_remote);
        let has_background = element.attribute("background").is_some_and(is_remote);
        let in_style = element.attribute("style").is_some_and(|style| {
            let style = style.to_ascii_lowercase();
            style
                .match_indices("url(")
                .any(|(at, _)| is_remote(style[at + 4..].trim_start_matches(['"', '\'', ' '])))
        });
        found |= is_picture || has_background || in_style;
    });
    found
}

/// Why the server thinks so, for a person. Reasons that only repeat the verdict are left out.
fn reason(name: &str) -> Option<&'static str> {
    Some(match name {
        "forgedSender" => "The sender is forged.",
        "blocked" => "You blocked this sender.",
        "failedChecks" => "The sender could not be verified.",
        "misleadingName" => "The sender's name is another address than the real one.",
        "misleadingLink" => "A link in it leads somewhere else than it says.",
        "dangerousFile" => "It has a file that can do harm.",
        "noSender" => "It does not say who sent it.",
        "words" => "It reads like mail you marked as spam.",
        _ => return None,
    })
}

fn warning(letter: &Letter, is_spam: bool) -> Option<String> {
    if is_spam {
        let reasons = letter.summary.spam_reasons.iter().map(String::as_str);
        let words: Vec<&str> = ["This is in spam."]
            .into_iter()
            .chain(reasons.filter_map(reason))
            .collect();
        return Some(words.join(" "));
    }
    (letter.sender_check.as_deref() == Some("fail")).then(|| {
        format!(
            "Nothing proves that this is from {}. Do not open its links or files unless you expected it.",
            letter.summary.from.address
        )
    })
}

fn failures(letter: &Letter) -> Vec<DeliveryView> {
    let words = |state: &str| match state {
        "delayed" => Some("is delayed"),
        "bounced" => Some("came back"),
        "complained" => Some("marked it as spam"),
        _ => None,
    };
    letter
        .deliveries
        .iter()
        .filter_map(|one| {
            let words = words(&one.state)?;
            Some(DeliveryView {
                address: one.address.clone(),
                text: match one.detail.as_deref().filter(|d| !d.is_empty()) {
                    Some(detail) => format!("{words}: {detail}"),
                    None => format!("{words}."),
                },
            })
        })
        .collect()
}

fn view(
    account: &str,
    letter: &Letter,
    own: &HashSet<String>,
    paper: &Paper,
    has_images: bool,
    is_spam: bool,
) -> LetterView {
    let people = |all: &[crate::api::Person]| all.iter().map(|p| view_of(p, own)).collect();
    let about = &letter.summary;
    let drawn = draw(account, letter, paper, has_images, false);
    LetterView {
        id: about.id.clone(),
        subject: about.subject.clone(),
        from: view_of(&about.from, own),
        to: people(&about.to),
        cc: people(&letter.cc),
        bcc: people(&letter.bcc),
        reply_to: people(&letter.reply_to),
        sent_at: about.sent_at.unwrap_or(about.received_at),
        document: drawn.document,
        is_white: drawn.is_white,
        has_hidden_pictures: !has_images && letter.html.as_deref().is_some_and(has_remote_pictures),
        warning: warning(letter, is_spam),
        files: own_files(letter)
            .map(|file| FileView {
                index: file.index,
                name: file.file_name.clone(),
                content_type: file.content_type.clone(),
                size: file.size,
                kind: file_kind(&file.content_type, &file.file_name),
            })
            .collect(),
        failures: failures(letter),
        is_delivered: !letter.deliveries.is_empty()
            && letter.deliveries.iter().all(|one| one.state == "delivered"),
    }
}

/// Everything there is to know before a letter is drawn.
pub(crate) struct Asked {
    key: i64,
    session: Option<Arc<Session>>,
    letter: Option<Letter>,
    message: Option<Message>,
    own: HashSet<String>,
    is_spam: bool,
    may_load: bool,
}

impl Runner {
    fn ask_for_letter(&mut self, account: &str, id: &str) -> Option<Asked> {
        let lane = self.lane(account)?;
        let (key, own) = (lane.key, lane.own.clone());
        let folders = self.db.folders(key).unwrap_or_default();
        let message = self.db.message(key, id).ok().flatten();
        let is_spam = message
            .as_ref()
            .is_some_and(|m| kind_of(&folders, &m.folder_id) == Some("spam"));
        let may_load = message
            .as_ref()
            .is_some_and(|m| self.preferences.may_load_pictures(&m.from.address));
        Some(Asked {
            key,
            session: self.session(account),
            letter: self.db.letter(key, id, now_ms()).ok().flatten(),
            message,
            own,
            is_spam,
            // Pictures in spam tell the sender that somebody reads here, whatever the choice is.
            may_load: may_load && !is_spam,
        })
    }

    pub fn files_of(&self, account: &str) -> PathBuf {
        self.deps.data.join("files").join(account)
    }

    /// Removes what nobody opened for a while. Runs next to everything else.
    pub fn tidy_files(&self) {
        let root = self.deps.data.join("files");
        tokio::task::spawn_blocking(move || remove_old(&root, SystemTime::now()));
    }
}

/// `root/account/message`: a message whose files are all old goes.
fn remove_old(root: &Path, now: SystemTime) {
    let inside = |path: &Path| -> Vec<PathBuf> {
        std::fs::read_dir(path)
            .into_iter()
            .flatten()
            .flatten()
            .map(|entry| entry.path())
            .collect()
    };
    for message in inside(root).iter().flat_map(|account| inside(account)) {
        let is_old = std::fs::metadata(&message)
            .and_then(|about| about.modified())
            .is_ok_and(|at| now.duration_since(at).is_ok_and(|age| age > MAX_AGE));
        if is_old {
            let _ = std::fs::remove_dir_all(&message);
        }
    }
}

/// Keeps `bytes` under a name of its own, so a file that is half written is never opened.
async fn keep_file(folder: &Path, name: &str, bytes: &[u8]) -> std::io::Result<PathBuf> {
    tokio::fs::create_dir_all(folder).await?;
    let path = folder.join(name);
    let half = folder.join(format!("{}.part", crate::compose::new_id()));
    tokio::fs::write(&half, bytes).await?;
    tokio::fs::rename(&half, &path).await?;
    Ok(path)
}

fn no_room(_: std::io::Error) -> MailError {
    MailError::new("The phone could not keep the file. Is there room left?")
}

fn on_phone(path: &Path, name: String, content_type: String) -> FileOnPhone {
    FileOnPhone {
        path: path.to_string_lossy().into_owned(),
        name,
        content_type,
    }
}

impl MailCore {
    /// The letter as the phone has it, or else from the server.
    pub(crate) async fn letter_of(
        &self,
        account: &str,
        id: &str,
    ) -> Result<(Letter, Asked), MailError> {
        let (of, message) = (account.to_owned(), id.to_owned());
        let mut asked = self
            .ask(move |runner| runner.ask_for_letter(&of, &message))
            .await?
            .ok_or_else(MailError::gone)?;
        // What became of a letter that was sent from here changes after it was read.
        let changes = asked
            .message
            .as_ref()
            .is_some_and(|m| m.send_state.is_some());
        let kept = asked.letter.take();
        if let Some(letter) = kept.clone().filter(|_| !changes) {
            return Ok((letter, asked));
        }
        let Some(session) = asked.session.clone() else {
            let error = MailError::from(&ApiError::SignedOut);
            return kept.map(|letter| (letter, asked)).ok_or(error);
        };
        let name = id.to_owned();
        let answer = self
            .work(async move { fetch_letter(&session, &name).await })
            .await?;
        match (answer, kept) {
            (Ok(letter), _) => {
                let (key, copy) = (asked.key, letter.clone());
                self.run(move |runner| {
                    let _ = runner.db.keep_letter(key, &copy, now_ms());
                });
                Ok((letter, asked))
            }
            (Err(_), Some(letter)) => Ok((letter, asked)),
            (Err(error), None) => Err(self.refused(account, &error)),
        }
    }
}

#[uniffi::export]
impl MailCore {
    /// A letter, ready to be drawn. `shows_pictures` loads what is on the internet this once.
    pub async fn letter(
        &self,
        account: String,
        message: String,
        paper: Paper,
        shows_pictures: bool,
    ) -> Result<LetterView, MailError> {
        let (letter, asked) = self.letter_of(&account, &message).await?;
        let has_images = shows_pictures || asked.may_load;
        Ok(view(
            &account,
            &letter,
            &asked.own,
            &paper,
            has_images,
            asked.is_spam,
        ))
    }

    /// Puts a file of a letter on the phone, to be shown, opened or shared.
    pub async fn file(
        &self,
        account: String,
        message: String,
        index: i32,
    ) -> Result<FileOnPhone, MailError> {
        let (letter, _) = self.letter_of(&account, &message).await?;
        let file = letter
            .attachments
            .into_iter()
            .find(|file| file.index == index)
            .ok_or_else(MailError::gone)?;
        let name = safe_name(&file.file_name);
        let folder = format!("{index}");
        let path = format!("/mail/messages/{message}/attachments/{index}");
        self.download(account, message, folder, name, file.content_type, path)
            .await
    }

    /// The letter as it came, as a file other programs understand.
    pub async fn original(
        &self,
        account: String,
        message: String,
    ) -> Result<FileOnPhone, MailError> {
        let (of, id) = (account.clone(), message.clone());
        let subject = self
            .ask(move |runner| {
                let key = runner.lane(&of)?.key;
                Some(runner.db.message(key, &id).ok()??.subject)
            })
            .await?
            .unwrap_or_default();
        let name = safe_name(&format!(
            "{}.eml",
            if subject.trim().is_empty() {
                "letter"
            } else {
                subject.trim()
            }
        ));
        let path = format!("/mail/messages/{message}/raw");
        let kind = "message/rfc822".to_owned();
        self.download(account, message, "original".to_owned(), name, kind, path)
            .await
    }
}

impl MailCore {
    async fn download(
        &self,
        account: String,
        message: String,
        folder: String,
        name: String,
        content_type: String,
        path: String,
    ) -> Result<FileOnPhone, MailError> {
        if !is_plain_id(&account) || !is_plain_id(&message) {
            return Err(MailError::gone());
        }
        let (session, files) = self
            .ask(move |runner| (runner.session(&account), runner.files_of(&account)))
            .await?;
        let folder = files.join(&message).join(folder);
        let there = folder.join(&name);
        self.work(async move {
            if tokio::fs::try_exists(&there).await.unwrap_or(false) {
                return Ok(on_phone(&there, name, content_type));
            }
            let session = session.ok_or_else(|| MailError::from(&ApiError::SignedOut))?;
            let bytes = session
                .bytes(Method::GET, &path, Payload::None, FILE_TIMEOUT)
                .await
                .map_err(|error| MailError::from(&error))?;
            let path = keep_file(&folder, &name, &bytes).await.map_err(no_room)?;
            Ok(on_phone(&path, name, content_type))
        })
        .await?
    }

    /// What a screen is told, after the app knows it too.
    pub(crate) fn refused(&self, account: &str, error: &ApiError) -> MailError {
        if *error == ApiError::SignedOut {
            let account = account.to_owned();
            self.run(move |runner| {
                let is_in = |saved: &Saved| !saved.is_signed_out;
                if runner.index.get(&account).is_some_and(is_in) {
                    runner.signed_out(&account);
                }
            });
        }
        MailError::from(error)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_files_name_is_never_a_way_out_of_its_folder() {
        for (name, safe) in [
            ("../../etc/passwd", "passwd"),
            ("..\\..\\boot.ini", "boot.ini"),
            ("..", "file"),
            ("", "file"),
            (".bashrc", "bashrc"),
            ("a\u{0}b\n.txt", "a_b_.txt"),
            ("invoice\u{202e}fdp.exe", "invoice_fdp.exe"),
            ("Q3: plan?.pdf", "Q3_ plan_.pdf"),
            ("Über uns.docx", "Über uns.docx"),
        ] {
            assert_eq!(safe_name(name), safe, "{name:?}");
        }
        let long = safe_name(&format!("{}.pdf", "ä".repeat(300)));
        assert_eq!(long.chars().count(), LONGEST_NAME);
        assert!(long.ends_with(".pdf"));
    }

    #[test]
    fn an_id_that_is_a_path_is_no_id() {
        assert!(is_plain_id("11111111-0000-4000-8000-000000000001"));
        for bad in ["", "..", "a/b", "a\\b", "a.b", &"a".repeat(65)] {
            assert!(!is_plain_id(bad), "{bad}");
        }
    }

    #[test]
    fn a_file_is_known_by_its_ending_first() {
        for (kind, name, is) in [
            ("application/octet-stream", "Plan.PDF", FileKind::Pdf),
            ("application/zip", "a.docx", FileKind::Word),
            ("image/png", "photo", FileKind::Image),
            ("text/plain", "notes.txt", FileKind::Text),
            ("text/plain", "run.sh", FileKind::Code),
            ("application/octet-stream", "thing", FileKind::Other),
        ] {
            assert_eq!(file_kind(kind, name), is, "{name}");
        }
    }

    #[test]
    fn pictures_from_the_internet_are_found_wherever_they_are() {
        for html in [
            "<p><img src=\"https://x.org/a.png\"></p>",
            "<table background=\"http://x.org/a.png\"></table>",
            "<div style=\"background: URL( 'https://x.org/a.png')\"></div>",
            "<img src=\"//x.org/a.png\">",
        ] {
            assert!(has_remote_pictures(html), "{html}");
        }
        for html in [
            "<a href=\"https://x.org\">x</a>",
            "<img src=\"cid:a\"><img src=\"data:image/png;base64,AA\">",
            "<div style=\"color:red\">https://x.org/a.png</div>",
        ] {
            assert!(!has_remote_pictures(html), "{html}");
        }
    }

    #[test]
    fn what_to_be_careful_about_is_said_in_words() {
        let mut letter = Letter::default();
        letter.summary.from.address = "boss@bank.example".to_owned();
        letter.summary.spam_reasons = vec!["words".to_owned(), "score".to_owned()];
        assert_eq!(warning(&letter, false), None);
        assert_eq!(
            warning(&letter, true).unwrap(),
            "This is in spam. It reads like mail you marked as spam."
        );
        letter.sender_check = Some("fail".to_owned());
        assert!(
            warning(&letter, false)
                .unwrap()
                .contains("boss@bank.example")
        );
    }

    #[test]
    fn old_files_go_and_new_ones_stay() {
        let root = std::env::temp_dir().join(crate::compose::new_id());
        let message = root.join("account").join("message");
        std::fs::create_dir_all(&message).unwrap();

        remove_old(&root, SystemTime::now());
        assert!(message.exists());
        remove_old(&root, SystemTime::now() + MAX_AGE + MAX_AGE);
        assert!(!message.exists());
        std::fs::remove_dir_all(&root).unwrap();
    }
}
