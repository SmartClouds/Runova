//! What the Codes page shows (E183). Only codes cross into native code: a key does so only in
//! `revealed`, after the phone's own check, and a new recovery phrase only once in `set_up`. Both
//! hide themselves from a debug print.

use crate::view::BiometricRequestView;

/// Every field has a default, so screens and fixtures built before E183 need only `CodesScreen()`.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct CodesScreen {
    /// The page is on screen, so codes are kept fresh.
    #[uniffi(default = false)]
    pub on_show: bool,
    /// Nothing is held yet and the first sync is under way.
    #[uniffi(default = false)]
    pub loading: bool,
    #[uniffi(default = "")]
    pub search: String,
    /// The person's own codes first, then a group per team.
    #[uniffi(default = [])]
    pub groups: Vec<CodeGroupView>,
    /// "Synced just now", "Syncing", "Offline. Codes still work."
    #[uniffi(default = "")]
    pub sync_line: String,
    #[uniffi(default = false)]
    pub offline: bool,
    /// Said when the phone's clock is far from the server's, because codes would be refused.
    #[uniffi(default = None)]
    pub clock_warning: Option<String>,
    /// Items changed here and elsewhere, waiting for the person to pick.
    #[uniffi(default = [])]
    pub conflicts: Vec<CodeConflictView>,
    /// Codes read from a scan, a picture or typing, waiting for "Save".
    #[uniffi(default = None)]
    pub adding: Option<AddCodesView>,
    /// The sheet of one code.
    #[uniffi(default = None)]
    pub detail: Option<CodeDetailView>,
    /// A key on screen after the phone's check. Closes on its own.
    #[uniffi(default = None)]
    pub revealed: Option<RevealedCodeKeyView>,
    /// Native code runs the phone's check and answers with `biometric_result`.
    #[uniffi(default = None)]
    pub biometric: Option<BiometricRequestView>,
    /// The code waiting for "Delete it?".
    #[uniffi(default = None)]
    pub confirm_delete: Option<CodeRef>,
    /// A group asking for its passphrase or recovery phrase.
    #[uniffi(default = None)]
    pub unlock: Option<UnlockCodesView>,
    /// Making the account's first key.
    #[uniffi(default = None)]
    pub set_up: Option<SetUpCodesView>,
    #[uniffi(default = None)]
    pub notice: Option<String>,
    #[uniffi(default = None)]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum CodeGroupState {
    Open,
    /// The account has a key this phone does not hold yet.
    NeedsKey,
    /// The account has no key at all: codes can be made only once one is set up.
    NoKeyYet,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CodeRef {
    pub scope_id: i64,
    pub id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CodeGroupView {
    pub scope_id: i64,
    /// "Mine", or the team's name.
    pub name: String,
    pub team: bool,
    /// False for a team the person only views.
    pub can_write: bool,
    pub state: CodeGroupState,
    /// Codes that wait for the key.
    pub waiting: u32,
    pub rows: Vec<CodeRowView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CodeRowView {
    pub id: String,
    pub scope_id: i64,
    pub issuer: String,
    pub account: String,
    /// The letter on the tile.
    pub initial: String,
    /// Which of the palette's tints the tile takes, from the issuer's name.
    pub tint: u32,
    /// Empty when the key does not read (`broken`).
    pub code: String,
    /// The code after this one, shown when this one is about to end.
    pub next_code: Option<String>,
    pub hotp: bool,
    /// Seconds a code lasts; the ring goes round once in it.
    pub period: u32,
    /// When the code stops being good, in ms since 1970. None for HOTP.
    pub valid_until_ms: Option<i64>,
    pub digits: u32,
    pub favorite: bool,
    /// The entry's key does not read, so there is no code.
    pub broken: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CodeConflictView {
    pub scope_id: i64,
    pub id: String,
    pub issuer: String,
    /// Deleted on another device.
    pub theirs_deleted: bool,
    /// False when the other copy was sealed with a key this phone does not hold.
    pub readable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AddCodesView {
    pub items: Vec<AddCodeItem>,
    /// Codes in an export that Runova can not use.
    pub skipped: u32,
    /// Where they can go: the person's own codes, and each team they can change.
    pub targets: Vec<CodeTargetView>,
    pub target: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AddCodeItem {
    pub issuer: String,
    pub account: String,
    /// The code it gives now, to check against the site.
    pub code: String,
    pub hotp: bool,
    /// The same code is already saved there.
    pub duplicate: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CodeTargetView {
    pub scope_id: i64,
    pub name: String,
    pub team: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CodeDetailView {
    pub id: String,
    pub scope_id: i64,
    pub issuer: String,
    pub account: String,
    /// Where it is now: "Mine" or the team's name.
    pub place: String,
    pub hotp: bool,
    pub favorite: bool,
    pub can_edit: bool,
    /// Where it can be moved: a team to share it with, or back to the person's own.
    pub move_to: Vec<CodeTargetView>,
    /// The entry also holds a password, so deleting it deletes that too.
    pub has_password: bool,
}

#[derive(Clone, PartialEq, Eq, uniffi::Record)]
pub struct RevealedCodeKeyView {
    pub id: String,
    pub scope_id: i64,
    pub issuer: String,
    pub account: String,
    /// The key in groups of four, to type into another app.
    pub key: String,
    /// The whole `otpauth://` link, drawn as a QR code for another authenticator to scan.
    pub link: String,
}

impl std::fmt::Debug for RevealedCodeKeyView {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RevealedCodeKeyView")
            .field("id", &self.id)
            .field("scope_id", &self.scope_id)
            .field("key", &"<hidden>")
            .field("link", &"<hidden>")
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct UnlockCodesView {
    pub scope_id: i64,
    pub name: String,
    pub team: bool,
    pub busy: bool,
    pub error: Option<String>,
}

#[derive(Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct SetUpCodesView {
    pub busy: bool,
    pub error: Option<String>,
    /// The new recovery phrase, shown once. Also kept in Recovery phrases on this phone.
    pub phrase: Vec<String>,
}

impl std::fmt::Debug for SetUpCodesView {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SetUpCodesView")
            .field("busy", &self.busy)
            .field("error", &self.error)
            .field(
                "phrase",
                &if self.phrase.is_empty() {
                    ""
                } else {
                    "<hidden>"
                },
            )
            .finish()
    }
}

/// What the person does on the Codes page.
#[derive(Clone, PartialEq, Eq, uniffi::Enum)]
pub enum CodesIntent {
    Search {
        text: String,
    },
    /// Native code copied a row's code; the core only says so.
    Copied {
        scope_id: i64,
        id: String,
    },
    /// A scanned QR code, a picture's code or pasted text: one link, or a Google export.
    Read {
        text: String,
    },
    /// A key typed by hand, with its settings.
    Type {
        issuer: String,
        account: String,
        key: String,
        hotp: bool,
        digits: u32,
        period: u32,
        algorithm: String,
    },
    ChooseTarget {
        scope_id: i64,
    },
    SaveAdding,
    CancelAdding,
    Open {
        scope_id: i64,
        id: String,
    },
    CloseDetail,
    Rename {
        scope_id: i64,
        id: String,
        issuer: String,
        account: String,
    },
    Favorite {
        scope_id: i64,
        id: String,
        on: bool,
    },
    /// Shares a code with a team, moves it between teams, or takes it back.
    Move {
        scope_id: i64,
        id: String,
        to: i64,
    },
    /// Asks for the phone's check, then shows the key and its QR code.
    Reveal {
        scope_id: i64,
        id: String,
    },
    HideKey,
    /// Asks for the phone's check, then "Delete it?".
    Delete {
        scope_id: i64,
        id: String,
    },
    DeleteAnswer {
        yes: bool,
    },
    /// The next code of an HOTP entry.
    Next {
        scope_id: i64,
        id: String,
    },
    KeepMine {
        scope_id: i64,
        id: String,
    },
    TakeTheirs {
        scope_id: i64,
        id: String,
    },
    AskUnlock {
        scope_id: i64,
    },
    /// The passphrase or the recovery phrase of the group asking.
    Unlock {
        text: String,
    },
    CancelUnlock,
    AskSetUp,
    /// The passphrase for the account's first key, typed twice.
    SetUp {
        passphrase: String,
        again: String,
    },
    /// The phrase was written down: it leaves the screen.
    SetUpDone,
    CancelSetUp,
    /// Pulled to refresh.
    Sync,
}

/// Only the intent's name: several carry a passphrase or a key.
impl std::fmt::Debug for CodesIntent {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let name = match self {
            CodesIntent::Search { .. } => "Search",
            CodesIntent::Copied { .. } => "Copied",
            CodesIntent::Read { .. } => "Read",
            CodesIntent::Type { .. } => "Type",
            CodesIntent::ChooseTarget { .. } => "ChooseTarget",
            CodesIntent::SaveAdding => "SaveAdding",
            CodesIntent::CancelAdding => "CancelAdding",
            CodesIntent::Open { .. } => "Open",
            CodesIntent::CloseDetail => "CloseDetail",
            CodesIntent::Rename { .. } => "Rename",
            CodesIntent::Favorite { .. } => "Favorite",
            CodesIntent::Move { .. } => "Move",
            CodesIntent::Reveal { .. } => "Reveal",
            CodesIntent::HideKey => "HideKey",
            CodesIntent::Delete { .. } => "Delete",
            CodesIntent::DeleteAnswer { .. } => "DeleteAnswer",
            CodesIntent::Next { .. } => "Next",
            CodesIntent::KeepMine { .. } => "KeepMine",
            CodesIntent::TakeTheirs { .. } => "TakeTheirs",
            CodesIntent::AskUnlock { .. } => "AskUnlock",
            CodesIntent::Unlock { .. } => "Unlock",
            CodesIntent::CancelUnlock => "CancelUnlock",
            CodesIntent::AskSetUp => "AskSetUp",
            CodesIntent::SetUp { .. } => "SetUp",
            CodesIntent::SetUpDone => "SetUpDone",
            CodesIntent::CancelSetUp => "CancelSetUp",
            CodesIntent::Sync => "Sync",
        };
        f.write_str(name)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "S3cretJBSWY3DP";

    fn every_intent() -> Vec<CodesIntent> {
        let s = || SECRET.to_owned();
        vec![
            CodesIntent::Search { text: s() },
            CodesIntent::Copied {
                scope_id: 1,
                id: s(),
            },
            CodesIntent::Read { text: s() },
            CodesIntent::Type {
                issuer: s(),
                account: s(),
                key: s(),
                hotp: false,
                digits: 6,
                period: 30,
                algorithm: s(),
            },
            CodesIntent::ChooseTarget { scope_id: 1 },
            CodesIntent::SaveAdding,
            CodesIntent::CancelAdding,
            CodesIntent::Open {
                scope_id: 1,
                id: s(),
            },
            CodesIntent::CloseDetail,
            CodesIntent::Rename {
                scope_id: 1,
                id: s(),
                issuer: s(),
                account: s(),
            },
            CodesIntent::Favorite {
                scope_id: 1,
                id: s(),
                on: true,
            },
            CodesIntent::Move {
                scope_id: 1,
                id: s(),
                to: 2,
            },
            CodesIntent::Reveal {
                scope_id: 1,
                id: s(),
            },
            CodesIntent::HideKey,
            CodesIntent::Delete {
                scope_id: 1,
                id: s(),
            },
            CodesIntent::DeleteAnswer { yes: true },
            CodesIntent::Next {
                scope_id: 1,
                id: s(),
            },
            CodesIntent::KeepMine {
                scope_id: 1,
                id: s(),
            },
            CodesIntent::TakeTheirs {
                scope_id: 1,
                id: s(),
            },
            CodesIntent::AskUnlock { scope_id: 1 },
            CodesIntent::Unlock { text: s() },
            CodesIntent::CancelUnlock,
            CodesIntent::AskSetUp,
            CodesIntent::SetUp {
                passphrase: s(),
                again: s(),
            },
            CodesIntent::SetUpDone,
            CodesIntent::CancelSetUp,
            CodesIntent::Sync,
        ]
    }

    #[test]
    fn an_intent_prints_its_name_and_nothing_it_carries() {
        let mut names = std::collections::HashSet::new();
        for intent in every_intent() {
            let printed = format!("{intent:?}");
            assert!(!printed.contains(SECRET), "{printed}");
            assert!(names.insert(printed));
        }
    }

    #[test]
    fn a_shown_key_and_a_new_phrase_never_print() {
        let shown = RevealedCodeKeyView {
            id: "a".into(),
            scope_id: 1,
            issuer: "GitHub".into(),
            account: "octocat".into(),
            key: SECRET.into(),
            link: format!("otpauth://totp/x?secret={SECRET}"),
        };
        assert!(!format!("{shown:?}").contains(SECRET));
        let set_up = SetUpCodesView {
            busy: false,
            error: None,
            phrase: vec![SECRET.into(); 24],
        };
        assert!(!format!("{set_up:?}").contains(SECRET));
        assert!(format!("{:?}", SetUpCodesView::default()).contains("phrase: \"\""));
    }
}
