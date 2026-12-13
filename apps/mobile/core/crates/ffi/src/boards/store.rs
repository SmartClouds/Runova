//! What the server said last, with the changes on their way drawn over it. A change is there at
//! once; when the server takes it, it becomes part of what the server said, and when it does not, it
//! is simply no longer drawn.

use super::model::{Card, Changes, Comment, Content, Detail, Field, Label, List};

pub(crate) type Change<T> = Box<dyn Fn(&mut T) + Send>;

pub(crate) struct Overlay<T> {
    settled: Option<T>,
    pending: Vec<(u64, Change<T>)>,
    shown: Option<T>,
    next: u64,
}

impl<T> Default for Overlay<T> {
    fn default() -> Self {
        Self {
            settled: None,
            pending: Vec::new(),
            shown: None,
            next: 1,
        }
    }
}

impl<T: Clone> Overlay<T> {
    fn draw(&mut self) {
        self.shown = self.settled.clone().map(|mut all| {
            for (_, change) in &self.pending {
                change(&mut all);
            }
            all
        });
    }

    pub fn shown(&self) -> Option<&T> {
        self.shown.as_ref()
    }

    pub fn settled(&self) -> Option<&T> {
        self.settled.as_ref()
    }

    /// What the server says now. Changes still on their way stay drawn over it.
    pub fn replace(&mut self, settled: T) {
        self.settled = Some(settled);
        self.draw();
    }

    pub fn update(&mut self, change: impl FnOnce(&mut T)) {
        if let Some(settled) = self.settled.as_mut() {
            change(settled);
        }
        self.draw();
    }

    /// Draws a change that is being sent, and says what to end it with.
    pub fn begin(&mut self, change: Change<T>) -> u64 {
        let id = self.next;
        self.next += 1;
        self.pending.push((id, change));
        self.draw();
        id
    }

    /// The server took it: it is settled, and `answer` puts in what the server made of it.
    pub fn taken(&mut self, id: u64, answer: impl FnOnce(&mut T)) {
        let change = self.end(id);
        if let Some(settled) = self.settled.as_mut() {
            if let Some(change) = change {
                change(settled);
            }
            answer(settled);
        }
        self.draw();
    }

    /// The server did not, so it was never there.
    pub fn refused(&mut self, id: u64) {
        self.end(id);
        self.draw();
    }

    fn end(&mut self, id: u64) -> Option<Change<T>> {
        let at = self.pending.iter().position(|(each, _)| *each == id)?;
        Some(self.pending.remove(at).1)
    }
}

pub(crate) trait Row {
    fn row_id(&self) -> i64;
}

macro_rules! rows {
    ($($row:ty),*) => {$(
        impl Row for $row {
            fn row_id(&self) -> i64 {
                self.id
            }
        }
    )*};
}
rows!(
    Card,
    List,
    Label,
    Field,
    Comment,
    super::model::Item,
    super::model::Checklist,
    super::model::Attachment
);

/// Puts a row in, in place of the one with its id.
pub(crate) fn upsert<T: Row>(rows: &mut Vec<T>, row: T) {
    match rows.iter_mut().find(|each| each.row_id() == row.row_id()) {
        Some(old) => *old = row,
        None => rows.push(row),
    }
}

/// A card as the server has it now: one that went away, or to another board, is no longer here.
pub(crate) fn put_card(content: &mut Content, card: Card) {
    let open = content
        .lists
        .iter()
        .any(|list| list.id == card.list_id && list.archived_at.is_none());
    if card.archived_at.is_some() || card.board_id != content.board.id || !open {
        content.cards.retain(|each| each.id != card.id);
    } else {
        upsert(&mut content.cards, card);
    }
}

/// A list as the server has it now. The cards of one that went away go with it.
pub(crate) fn put_list(content: &mut Content, list: List) {
    if list.archived_at.is_some() || list.board_id != content.board.id {
        drop_list(content, list.id);
    } else {
        upsert(&mut content.lists, list);
    }
}

pub(crate) fn drop_list(content: &mut Content, id: i64) {
    content.lists.retain(|list| list.id != id);
    content.cards.retain(|card| card.list_id != id);
}

pub(crate) fn drop_label(content: &mut Content, id: i64) {
    content.labels.retain(|label| label.id != id);
    for card in &mut content.cards {
        card.label_ids.retain(|each| *each != id);
    }
}

pub(crate) fn drop_field(content: &mut Content, id: i64) {
    content.fields.retain(|field| field.id != id);
    for card in &mut content.cards {
        card.fields.retain(|value| value.field_id != id);
    }
}

pub(crate) fn merge(content: &mut Content, changes: Changes) {
    content.board = changes.board;
    content.people = changes.people;
    if let Some(buttons) = changes.buttons {
        content.buttons = buttons;
    }
    for label in changes.labels {
        upsert(&mut content.labels, label);
    }
    for field in changes.fields {
        upsert(&mut content.fields, field);
    }
    for list in changes.lists {
        put_list(content, list);
    }
    for card in changes.cards {
        put_card(content, card);
    }
    for gone in changes.deleted {
        match gone.kind.as_str() {
            "list" => drop_list(content, gone.id),
            "card" => content.cards.retain(|card| card.id != gone.id),
            "label" => drop_label(content, gone.id),
            "field" => drop_field(content, gone.id),
            _ => {}
        }
    }
}

/// The open card with the comments read so far, newest first.
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct OpenDetail {
    pub detail: Detail,
    pub comments: Vec<Comment>,
    pub total_comments: u32,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::boards::model::{Gone, Summary};

    fn card(id: i64, list_id: i64) -> Card {
        Card {
            id,
            list_id,
            board_id: 1,
            ..Card::default()
        }
    }

    fn list(id: i64) -> List {
        List {
            id,
            board_id: 1,
            ..List::default()
        }
    }

    fn board() -> Content {
        Content {
            board: Summary {
                id: 1,
                ..Summary::default()
            },
            lists: vec![list(1), list(2)],
            cards: vec![card(11, 1), card(12, 1), card(13, 2)],
            ..Content::default()
        }
    }

    fn title(of: &Overlay<Content>, id: i64) -> String {
        let cards = &of.shown().unwrap().cards;
        cards.iter().find(|c| c.id == id).unwrap().title.clone()
    }

    fn rename(id: i64, to: &'static str) -> Change<Content> {
        Box::new(move |content| {
            for card in content.cards.iter_mut().filter(|card| card.id == id) {
                card.title = to.to_owned();
            }
        })
    }

    #[test]
    fn a_refused_change_leaves_the_ones_around_it() {
        let mut overlay = Overlay::default();
        overlay.replace(board());
        let first = overlay.begin(rename(11, "First"));
        let second = overlay.begin(rename(12, "Second"));
        assert_eq!(title(&overlay, 11), "First");

        overlay.refused(first);

        assert_eq!(title(&overlay, 11), "");
        assert_eq!(title(&overlay, 12), "Second");
        overlay.taken(second, |_| {});
        assert_eq!(title(&overlay, 12), "Second");
        assert_eq!(overlay.settled().unwrap().cards[1].title, "Second");
    }

    #[test]
    fn what_others_did_comes_in_under_a_change_on_its_way() {
        let mut overlay = Overlay::default();
        overlay.replace(board());
        overlay.begin(rename(11, "Mine"));

        let mut theirs = board();
        theirs.cards[0].title = "Theirs".to_owned();
        theirs.cards[0].comments = 4;
        overlay.replace(theirs);

        assert_eq!(title(&overlay, 11), "Mine");
        assert_eq!(overlay.shown().unwrap().cards[0].comments, 4);
    }

    #[test]
    fn what_changed_is_merged_and_what_is_gone_goes() {
        let mut content = board();
        let archived = Card {
            archived_at: Some("2026-12-01T00:00:00Z".to_owned()),
            ..card(11, 1)
        };
        merge(
            &mut content,
            Changes {
                board: Summary {
                    id: 1,
                    revision: 9,
                    ..Summary::default()
                },
                lists: vec![list(3)],
                cards: vec![archived, card(14, 3)],
                deleted: vec![Gone {
                    kind: "list".to_owned(),
                    id: 2,
                }],
                ..Changes::default()
            },
        );

        let cards: Vec<i64> = content.cards.iter().map(|card| card.id).collect();
        let lists: Vec<i64> = content.lists.iter().map(|list| list.id).collect();
        assert_eq!(cards, [12, 14]);
        assert_eq!(lists, [1, 3]);
        assert_eq!(content.board.revision, 9);
    }
}
