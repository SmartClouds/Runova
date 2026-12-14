//! What the screens draw. The core pushes a whole view each time something in it changed.

use crate::rich::RichText;

#[uniffi::export(with_foreign)]
pub trait MailListener: Send + Sync {
    fn on_view(&self, view: MailView);

    /// A moment as somebody reads it in their own language and time zone, for the line above a
    /// letter that is answered: "Monday, December 14, 2026 at 9:41 AM".
    fn written_date(&self, at: i64) -> String;
}

#[derive(Debug, Clone, Default, PartialEq, uniffi::Record)]
pub struct MailView {
    pub accounts: Vec<AccountView>,
    /// The folders and the open list of the account in use. None until somebody signed in.
    pub mailbox: Option<MailboxView>,
    /// Set while somebody searches.
    pub search: Option<SearchView>,
    /// The conversation that is open.
    pub reader: Option<ReaderView>,
    /// The letter somebody writes.
    pub composer: Option<ComposerView>,
    /// Something to say at the bottom of the screen for a moment.
    pub notice: Option<NoticeView>,
    pub preferences: PreferencesView,
    /// Being told of new mail.
    pub push: PushView,
    /// Set while somebody signs in: on a new phone, or to add an account.
    pub sign_in: Option<SignInView>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct PushView {
    /// The phone is signed in to Runova, which wakes it for new mail.
    pub is_on: bool,
    /// Who it is signed in as.
    pub email: Option<String>,
    pub is_busy: bool,
    pub problem: Option<String>,
    /// Google or Apple gave this phone a name to wake it by.
    pub has_token: bool,
    /// Empty while it is off.
    pub accounts: Vec<PushAccountView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PushAccountView {
    pub account: String,
    pub email: String,
    pub state: PushState,
    /// What the server said, when it failed.
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum PushState {
    On,
    /// It is asked for, or tried again later.
    Waiting,
    /// The mail server is not connected to Runova. Only its admin can do that.
    NotConnected,
    Failed,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct AccountView {
    pub id: String,
    pub email: String,
    pub name: String,
    /// The host of its mail server.
    pub server: String,
    pub initials: String,
    /// Which of the kit's six avatar colors it has.
    pub tone: u32,
    pub is_active: bool,
    /// The server ended the sign-in, so the password is needed again.
    pub is_signed_out: bool,
    /// Unread messages in its inbox.
    pub unread: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SignInStep {
    Email,
    /// No mail server was found for the address, so the person says where it is.
    Server,
    Password,
    /// From the authenticator app, or one of the recovery codes.
    Code,
    /// Somebody else chose the password, so it is changed before anything else.
    NewPassword,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct SignInView {
    pub step: SignInStep,
    pub email: String,
    /// The host of the mail server, once it is known.
    pub server: String,
    pub busy: bool,
    pub problem: Option<String>,
    /// There are accounts already, so signing in can be left.
    pub can_cancel: bool,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct PersonView {
    /// Their name, or their address when they have none.
    pub name: String,
    pub address: String,
    pub initials: String,
    /// Which of the kit's six avatar colors they have.
    pub tone: u32,
    /// One of the account's own addresses.
    pub is_me: bool,
}

/// A place to look at, by what it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum PlaceKind {
    /// The inboxes of every account together.
    Inboxes,
    Inbox,
    Starred,
    Drafts,
    Sent,
    Archive,
    Spam,
    Trash,
    All,
    /// A folder somebody made.
    Folder,
    Label,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PlaceView {
    /// What `open_place` takes.
    pub id: String,
    pub kind: PlaceKind,
    pub title: String,
    /// How many folders it is in.
    pub depth: u32,
    /// What its number says: unread messages, or all of them in Drafts. 0 shows none.
    pub count: u32,
    pub is_active: bool,
    /// The folder's own id, where mail can be moved to.
    pub move_to: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct LabelView {
    pub id: String,
    pub name: String,
    /// One of the ten names, such as `blue`.
    pub color: String,
    /// What `open_place` takes.
    pub place: String,
    pub is_active: bool,
}

/// What makes sense in a place.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, uniffi::Record)]
pub struct Can {
    pub archive: bool,
    pub trash: bool,
    pub spam: bool,
    pub move_away: bool,
    /// Read, starred, labels.
    pub mark: bool,
    /// Back out of spam.
    pub not_spam: bool,
    /// Back out of the trash.
    pub restore: bool,
    /// For good.
    pub delete: bool,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct MailboxView {
    pub place: String,
    pub kind: PlaceKind,
    pub title: String,
    /// The built-in places, and the folders somebody made below them.
    pub places: Vec<PlaceView>,
    pub labels: Vec<LabelView>,
    pub rows: Vec<RowView>,
    pub has_more: bool,
    pub is_unread_only: bool,
    pub can: Can,
    /// Nothing is known about this list yet.
    pub is_loading: bool,
    /// Somebody asked for new mail, and the answer is on its way.
    pub is_refreshing: bool,
    /// The server does not answer. What is here can still be read.
    pub is_offline: bool,
    /// The first time, until everything there is has been read.
    pub is_catching_up: bool,
}

/// Something written here that has not gone out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Going {
    Draft,
    /// Waits on this phone for a network.
    Waiting,
    Scheduled,
    Sending,
    Failed,
}

/// A conversation in a list.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct RowView {
    pub account: String,
    pub thread: String,
    pub who: String,
    pub initials: String,
    pub tone: u32,
    pub subject: String,
    pub snippet: String,
    /// Milliseconds since 1970. The screen writes it in the phone's own time.
    pub at: i64,
    pub count: u32,
    pub is_unread: bool,
    pub is_starred: bool,
    pub has_files: bool,
    pub going: Option<Going>,
    pub labels: Vec<LabelView>,
    /// The draft to go on with, when this is nothing but that.
    pub draft: Option<String>,
    /// Whose it is, where several accounts are in one list.
    pub of: Option<String>,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct SearchView {
    pub text: String,
    pub rows: Vec<RowView>,
    pub has_more: bool,
    /// The server is still looking. What the phone found is there already.
    pub is_searching: bool,
    /// The server could not be asked, so only what is on the phone was searched.
    pub is_phone_only: bool,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct ReaderView {
    pub account: String,
    pub thread: String,
    pub subject: String,
    pub labels: Vec<LabelView>,
    pub is_starred: bool,
    pub letters: Vec<CardView>,
    /// So many more of this conversation are in spam or the trash, or outside of it.
    pub elsewhere: u32,
    /// What the buttons at the bottom answer.
    pub answers: Option<String>,
    pub can: Can,
    pub is_loading: bool,
    /// Why it could not be fetched.
    pub problem: Option<String>,
    /// The next ones in the list, to go there with a swipe.
    pub newer: Option<String>,
    pub older: Option<String>,
}

/// One letter of a conversation, as a line that opens.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct CardView {
    pub id: String,
    pub from: PersonView,
    /// Who it was for: "me, Kim".
    pub to: String,
    pub snippet: String,
    pub at: i64,
    pub is_read: bool,
    pub is_starred: bool,
    pub going: Option<Going>,
    pub send_at: Option<i64>,
    pub problem: Option<String>,
    pub has_files: bool,
    /// Open when the conversation opens: the newest one, and what was not read.
    pub opens: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct NoticeView {
    pub id: u64,
    pub text: String,
    /// It can be taken back with `undo`.
    pub can_undo: bool,
    pub is_problem: bool,
    /// How long it stays.
    pub seconds: u32,
}

/// An opened letter, ready to be drawn.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct LetterView {
    pub id: String,
    pub subject: String,
    pub from: PersonView,
    pub to: Vec<PersonView>,
    pub cc: Vec<PersonView>,
    pub bcc: Vec<PersonView>,
    pub reply_to: Vec<PersonView>,
    pub sent_at: i64,
    /// A whole HTML document for a web view that runs nothing.
    pub document: String,
    /// It has colors of its own and is drawn on white paper, also in the dark.
    pub is_white: bool,
    /// Pictures from the internet were left out.
    pub has_hidden_pictures: bool,
    /// Why to be careful with it.
    pub warning: Option<String>,
    pub files: Vec<FileView>,
    /// What became of it for the people it did not reach.
    pub failures: Vec<DeliveryView>,
    /// Everybody has it.
    pub is_delivered: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum FileKind {
    Pdf,
    Image,
    Video,
    Audio,
    Word,
    Sheet,
    Slides,
    Zip,
    Code,
    Text,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FileView {
    pub index: i32,
    pub name: String,
    pub content_type: String,
    pub size: i64,
    pub kind: FileKind,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DeliveryView {
    pub address: String,
    pub text: String,
}

/// A file that is on the phone now.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FileOnPhone {
    pub path: String,
    pub name: String,
    pub content_type: String,
}

/// How the app behaves on this phone.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct PreferencesView {
    /// How long a letter can be taken back after Send.
    pub undo_seconds: u32,
    pub loads_pictures: bool,
    /// Senders whose pictures load without asking.
    pub pictures_from: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum AnswerKind {
    Reply,
    ReplyAll,
    Forward,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Field {
    To,
    Cc,
    Bcc,
}

/// Something to ask before a letter goes out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Doubt {
    NoSubject,
    /// It speaks of a file and has none.
    NoFile,
}

/// Where what was written is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SaveState {
    /// Nothing was written.
    New,
    /// It changed a moment ago.
    Waiting,
    Saving,
    Saved,
    /// There is no network. It goes to the server later.
    OnPhone,
    /// Another device changed it too. `keep_mine` or `take_theirs`.
    Conflict,
    /// It was sent or thrown away elsewhere. `start_anew` goes on with the text.
    Gone,
}

/// An address somebody writes from.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct IdentityView {
    pub id: String,
    pub address: String,
    pub name: String,
    pub is_default: bool,
    pub signature: RichText,
    /// The signature has more than that, such as a picture or a table.
    pub has_kept: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ComposerFileView {
    /// What `detach` takes.
    pub key: String,
    pub name: String,
    pub size: i64,
    pub kind: FileKind,
    /// On its way to the server.
    pub is_waiting: bool,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct ComposerView {
    pub account: String,
    pub id: String,
    /// The letter it answers, or the draft, is on its way here.
    pub is_loading: bool,
    pub from: Option<String>,
    pub identities: Vec<IdentityView>,
    pub to: Vec<PersonView>,
    pub cc: Vec<PersonView>,
    pub bcc: Vec<PersonView>,
    /// What the fields start with. They are only filled in again when `revision` goes up, so
    /// nothing is ever changed under somebody's fingers.
    pub subject: String,
    pub text: RichText,
    pub revision: u32,
    /// A signature or the like goes out below the text. `below` draws it.
    pub has_kept: bool,
    /// The letter it answers goes out below that.
    pub has_quote: bool,
    pub files: Vec<ComposerFileView>,
    /// The files of the letter that is passed on come along in a moment.
    pub takes_files_along: bool,
    pub is_answer: bool,
    pub state: SaveState,
    pub problem: Option<String>,
    pub doubt: Option<Doubt>,
}
