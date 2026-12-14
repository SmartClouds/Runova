//! What can be done to mail, by the same rules as on the server (`MailActions.cs`), so a row on the
//! phone looks at once as it will when the server has done it.

use crate::api::{Act, Folder, Message, send_state};
use crate::view::{Can, PlaceKind};

pub const MAX_IDS: usize = 1_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, uniffi::Enum)]
pub enum Action {
    Read,
    Unread,
    Star,
    Unstar,
    Label,
    Unlabel,
    Archive,
    Move,
    Trash,
    Spam,
    NotSpam,
    Restore,
    Delete,
}

impl Action {
    pub fn name(self) -> &'static str {
        match self {
            Self::Read => "read",
            Self::Unread => "unread",
            Self::Star => "star",
            Self::Unstar => "unstar",
            Self::Label => "label",
            Self::Unlabel => "unlabel",
            Self::Archive => "archive",
            Self::Move => "move",
            Self::Trash => "trash",
            Self::Spam => "spam",
            Self::NotSpam => "notSpam",
            Self::Restore => "restore",
            Self::Delete => "delete",
        }
    }

    /// What is said afterwards. The rest shows by itself.
    pub fn done(self) -> Option<&'static str> {
        match self {
            Self::Archive => Some("archived"),
            Self::Move => Some("moved"),
            Self::Trash => Some("moved to the trash"),
            Self::Spam => Some("moved to spam"),
            Self::NotSpam => Some("moved out of spam"),
            Self::Restore => Some("moved out of the trash"),
            Self::Delete => Some("deleted"),
            _ => None,
        }
    }

    /// These take a conversation away from where it was, so it does not stay open.
    pub fn closes(self) -> bool {
        self.done().is_some() || self == Self::Unread
    }

    /// These are only about what is in spam and trash. The others leave that alone.
    pub fn is_for_away(self) -> bool {
        matches!(self, Self::NotSpam | Self::Restore | Self::Delete)
    }

    /// These are about the messages in the folder that is open, and leave the rest of the
    /// conversation alone.
    pub fn is_for_folder(self) -> bool {
        matches!(self, Self::Archive | Self::Move | Self::Spam) || self.is_for_away()
    }

    /// Sorting a conversation away is about what came in. Only the trash takes the answers too.
    pub fn spares_sent(self) -> bool {
        matches!(self, Self::Archive | Self::Move | Self::Spam)
    }
}

pub fn kind_of<'a>(folders: &'a [Folder], id: &str) -> Option<&'a str> {
    folders.iter().find(|f| f.id == id).map(|f| f.kind.as_str())
}

pub fn folder_of<'a>(folders: &'a [Folder], kind: &str) -> Option<&'a str> {
    folders
        .iter()
        .find(|f| f.kind == kind)
        .map(|f| f.id.as_str())
}

pub fn is_away(kind: Option<&str>) -> bool {
    matches!(kind, Some("spam" | "trash"))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Effect {
    Same,
    Changed,
    Gone,
}

/// Does it to one message. `previous` is where the message was before spam or the trash, as far as
/// the phone knows.
pub fn apply(
    act: &Act,
    message: &mut Message,
    previous: &mut Option<String>,
    folders: &[Folder],
) -> Effect {
    let flag = |there: &mut bool, on: bool| {
        if *there == on {
            Effect::Same
        } else {
            *there = on;
            Effect::Changed
        }
    };
    match act.action.as_str() {
        "read" => flag(&mut message.is_read, true),
        "unread" => flag(&mut message.is_read, false),
        "star" => flag(&mut message.is_starred, true),
        "unstar" => flag(&mut message.is_starred, false),
        "label" | "unlabel" => {
            let Some(label) = &act.label_id else {
                return Effect::Same;
            };
            let has = message.label_ids.contains(label);
            match (act.action == "label", has) {
                (true, false) => message.label_ids.push(label.clone()),
                (false, true) => message.label_ids.retain(|one| one != label),
                _ => return Effect::Same,
            }
            Effect::Changed
        }
        "delete" if is_away(kind_of(folders, &message.folder_id)) => Effect::Gone,
        "delete" => Effect::Same,
        action => travel(action, act.folder_id.as_deref(), message, previous, folders),
    }
}

fn travel(
    action: &str,
    target: Option<&str>,
    message: &mut Message,
    previous: &mut Option<String>,
    folders: &[Folder],
) -> Effect {
    let from = kind_of(folders, &message.folder_id);
    let was_away = is_away(from);
    let action = match target.and_then(|id| kind_of(folders, id)) {
        // Moving something to Spam or Trash means the same as pressing the button.
        Some(kind @ ("spam" | "trash")) if action == "move" => kind,
        _ => action,
    };
    // A draft can be thrown away and got back, and is nowhere else.
    if from == Some("drafts") && (action != "trash" || message.state() == Some(send_state::SENDING))
    {
        return Effect::Same;
    }
    let back = || {
        previous
            .as_deref()
            .filter(|id| kind_of(folders, id).is_some_and(|kind| !is_away(Some(kind))))
            .or_else(|| folder_of(folders, "inbox"))
    };
    let to = match action {
        "archive" | "trash" | "spam" => folder_of(folders, action),
        "move" => target.filter(|id| {
            kind_of(folders, id).is_some_and(|kind| kind != "drafts" && kind != "sent")
        }),
        "notSpam" | "restore" if was_away => back(),
        _ => None,
    };
    let Some(to) = to.map(str::to_owned).filter(|to| *to != message.folder_id) else {
        return Effect::Same;
    };
    if message.state() == Some(send_state::SCHEDULED) {
        message.send_state = Some(send_state::DRAFT.to_owned());
        message.send_at = None;
    }
    if !is_away(kind_of(folders, &to)) {
        *previous = None;
    } else if !was_away {
        *previous = Some(message.folder_id.clone());
    }
    message.folder_id = to;
    Effect::Changed
}

/// What makes sense in a place.
pub fn can_in(kind: PlaceKind) -> Can {
    let is_written = matches!(kind, PlaceKind::Sent | PlaceKind::Drafts);
    match kind {
        PlaceKind::Spam => Can {
            not_spam: true,
            move_away: true,
            delete: true,
            ..Can::default()
        },
        PlaceKind::Trash => Can {
            restore: true,
            move_away: true,
            delete: true,
            ..Can::default()
        },
        _ => Can {
            archive: !is_written && kind != PlaceKind::Archive,
            trash: true,
            spam: !is_written,
            move_away: !is_written,
            mark: kind != PlaceKind::Drafts,
            ..Can::default()
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folders() -> Vec<Folder> {
        [
            "inbox", "archive", "drafts", "sent", "spam", "trash", "custom",
        ]
        .iter()
        .map(|kind| Folder {
            id: format!("f-{kind}"),
            kind: (*kind).to_owned(),
            name: (*kind).to_owned(),
            parent_id: None,
            position: 0,
            total: 0,
            unread: 0,
        })
        .collect()
    }

    fn act(action: Action, folder: Option<&str>) -> Act {
        Act {
            action: action.name().to_owned(),
            message_ids: vec!["m".to_owned()],
            folder_id: folder.map(|f| format!("f-{f}")),
            label_id: Some("l".to_owned()),
        }
    }

    /// Where a message ends up, and where it would come back to.
    fn moved(
        action: Action,
        target: Option<&str>,
        from: &str,
        before: Option<&str>,
        state: Option<&str>,
    ) -> (Effect, String, Option<String>) {
        let mut message = Message {
            folder_id: format!("f-{from}"),
            send_state: state.map(str::to_owned),
            ..Message::default()
        };
        let mut previous = before.map(|f| format!("f-{f}"));
        let effect = apply(
            &act(action, target),
            &mut message,
            &mut previous,
            &folders(),
        );
        let short = |id: String| id.trim_start_matches("f-").to_owned();
        (effect, short(message.folder_id), previous.map(short))
    }

    #[test]
    fn mail_goes_where_the_server_puts_it() {
        use Effect::{Changed, Same};
        let some = |f: &str| Some(f.to_owned());
        for (action, target, from, before, to, back) in [
            (
                Action::Archive,
                None,
                "inbox",
                None,
                (Changed, "archive"),
                None,
            ),
            (
                Action::Archive,
                None,
                "archive",
                None,
                (Same, "archive"),
                None,
            ),
            (
                Action::Archive,
                None,
                "drafts",
                None,
                (Same, "drafts"),
                None,
            ),
            (
                Action::Trash,
                None,
                "custom",
                None,
                (Changed, "trash"),
                some("custom"),
            ),
            (
                Action::Trash,
                None,
                "drafts",
                None,
                (Changed, "trash"),
                some("drafts"),
            ),
            (
                Action::Trash,
                None,
                "spam",
                Some("custom"),
                (Changed, "trash"),
                some("custom"),
            ),
            (
                Action::Spam,
                None,
                "inbox",
                None,
                (Changed, "spam"),
                some("inbox"),
            ),
            (
                Action::Move,
                Some("custom"),
                "inbox",
                None,
                (Changed, "custom"),
                None,
            ),
            (
                Action::Move,
                Some("trash"),
                "inbox",
                None,
                (Changed, "trash"),
                some("inbox"),
            ),
            (
                Action::Move,
                Some("sent"),
                "inbox",
                None,
                (Same, "inbox"),
                None,
            ),
            (
                Action::Move,
                Some("nowhere"),
                "inbox",
                None,
                (Same, "inbox"),
                None,
            ),
            (
                Action::Move,
                Some("inbox"),
                "trash",
                Some("custom"),
                (Changed, "inbox"),
                None,
            ),
            (
                Action::Restore,
                None,
                "trash",
                Some("custom"),
                (Changed, "custom"),
                None,
            ),
            (
                Action::Restore,
                None,
                "trash",
                None,
                (Changed, "inbox"),
                None,
            ),
            (
                Action::Restore,
                None,
                "trash",
                Some("gone"),
                (Changed, "inbox"),
                None,
            ),
            (Action::Restore, None, "inbox", None, (Same, "inbox"), None),
            (
                Action::NotSpam,
                None,
                "spam",
                None,
                (Changed, "inbox"),
                None,
            ),
        ] {
            let (effect, folder, previous) = moved(action, target, from, before, None);
            assert_eq!((effect, folder.as_str()), to, "{action:?} {from}");
            assert_eq!(previous, back, "{action:?} {from}");
        }
        assert_eq!(
            moved(Action::Delete, None, "trash", None, None).0,
            Effect::Gone
        );
        assert_eq!(moved(Action::Delete, None, "inbox", None, None).0, Same);
        assert_eq!(
            moved(Action::Trash, None, "drafts", None, Some("sending")).0,
            Same
        );
    }

    #[test]
    fn what_waits_to_go_out_stops_when_it_is_thrown_away() {
        let mut message = Message {
            folder_id: "f-drafts".to_owned(),
            send_state: Some("scheduled".to_owned()),
            send_at: Some(5),
            ..Message::default()
        };
        apply(
            &act(Action::Trash, None),
            &mut message,
            &mut None,
            &folders(),
        );

        assert_eq!((message.state(), message.send_at), (Some("draft"), None));
    }

    #[test]
    fn marks_are_set_once() {
        let mut message = Message::default();
        for (on, off) in [
            (Action::Read, Action::Unread),
            (Action::Star, Action::Unstar),
            (Action::Label, Action::Unlabel),
        ] {
            let mut run = |action| apply(&act(action, None), &mut message, &mut None, &[]);
            let effects = [run(off), run(on), run(on), run(off)];
            assert_eq!(
                effects,
                [Effect::Same, Effect::Changed, Effect::Same, Effect::Changed],
                "{on:?}"
            );
        }
        assert_eq!(message, Message::default());
    }

    #[test]
    fn a_place_offers_what_makes_sense_there() {
        assert_eq!(
            can_in(PlaceKind::Inbox),
            Can {
                archive: true,
                trash: true,
                spam: true,
                move_away: true,
                mark: true,
                ..Can::default()
            }
        );
        assert!(!can_in(PlaceKind::Archive).archive);
        assert!(!can_in(PlaceKind::Drafts).mark);
        assert!(can_in(PlaceKind::Trash).delete && !can_in(PlaceKind::Trash).trash);
        assert!(can_in(PlaceKind::Spam).not_spam && !can_in(PlaceKind::Spam).restore);
    }
}
