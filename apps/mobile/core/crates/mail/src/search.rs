//! Searching, twice: at once on the phone, and then on the server, which also knows the text of
//! letters the phone does not have.

use crate::accounts::{initials, tone};
use crate::api::{Thread, ThreadPage};
use crate::engine::Runner;
use crate::mailbox::{Frame, PAGE};
use crate::people::who_is_in;
use crate::query::Query;
use crate::view::{PlaceKind, RowView, SearchView};
use reqwest::Url;
use std::time::Duration;

/// Waits this long for the next letter before the server is bothered.
const TYPING: Duration = Duration::from_millis(300);

pub(crate) struct Search {
    text: String,
    /// What the server found, apart from what the phone did.
    found: Vec<Thread>,
    /// Goes up with every change, so a late answer to an older one is not shown.
    round: u64,
    pub limit: usize,
    is_searching: bool,
    is_phone_only: bool,
}

/// As the server's address takes it, so nothing in a search can end the parameter.
fn path_of(text: &str) -> Option<String> {
    let url = Url::parse_with_params("https://x/mail/threads", [("q", text)]).ok()?;
    Some(format!("{}?{}&limit={PAGE}", url.path(), url.query()?))
}

impl Runner {
    pub fn search(&mut self, text: &str) {
        self.searches += 1;
        let round = self.searches;
        let is_empty = text.trim().is_empty();
        self.search = Some(Search {
            text: text.to_owned(),
            found: Vec::new(),
            round,
            limit: PAGE,
            is_searching: !is_empty,
            is_phone_only: false,
        });
        if !is_empty {
            self.later(TYPING, move |runner| runner.search_server(round));
        }
    }

    pub fn close_search(&mut self) {
        self.search = None;
    }

    fn search_server(&mut self, round: u64) {
        let Some(search) = self.search.as_ref().filter(|s| s.round == round) else {
            return;
        };
        let path = path_of(&search.text);
        let active = self.index.active.clone();
        let found = move |runner: &mut Runner, answer: Option<ThreadPage>| {
            if let Some(search) = runner.search.as_mut().filter(|s| s.round == round) {
                search.is_searching = false;
                search.is_phone_only = answer.is_none();
                search.found = answer.map(|page| page.items).unwrap_or_default();
            }
        };
        let session = active.and_then(|account| self.session(&account));
        let (Some(path), Some(session)) = (path, session) else {
            return found(self, None);
        };
        self.work(
            async move { session.get::<ThreadPage>(&path).await.ok() },
            found,
        );
    }

    pub fn search_view(&mut self) -> Option<SearchView> {
        let account = self.index.active.clone()?;
        let mut frame = self.frame(&account)?;
        frame.of = None;
        let search = self.search.as_ref()?;
        let query = Query::parse(&search.text);
        let mut heads = if search.text.trim().is_empty() {
            Vec::new()
        } else {
            self.db
                .find(frame.key, &query, search.limit + 1)
                .unwrap_or_default()
        };
        let has_more = heads.len() > search.limit;
        heads.truncate(search.limit);
        let kind = match query.folder.as_deref().map(str::to_lowercase).as_deref() {
            Some("spam") => PlaceKind::Spam,
            Some("trash") => PlaceKind::Trash,
            _ => PlaceKind::All,
        };
        let mut rows = self.rows(&frame, &heads, kind);
        for thread in &search.found {
            if rows.iter().any(|row| row.thread == thread.id) {
                continue;
            }
            let here = self.db.thread(frame.key, &thread.id).unwrap_or_default();
            if here.is_empty() {
                rows.push(self.row_of_server(&frame, thread));
            } else {
                // One that is in the trash on the phone by now is not a find any more.
                rows.extend(self.row(&frame, &here, kind));
            }
        }
        rows.sort_by_key(|row| std::cmp::Reverse(row.at));
        Some(SearchView {
            text: search.text.clone(),
            rows,
            has_more,
            is_searching: search.is_searching,
            is_phone_only: search.is_phone_only,
        })
    }

    /// A conversation the server found and the phone does not have yet.
    fn row_of_server(&self, frame: &Frame, thread: &Thread) -> RowView {
        let face = thread
            .people
            .iter()
            .find(|p| !frame.own.contains(&p.address.to_lowercase()))
            .or(thread.people.first())
            .cloned()
            .unwrap_or_default();
        RowView {
            account: frame.account.clone(),
            thread: thread.id.clone(),
            who: who_is_in(&thread.people, &frame.own),
            initials: initials(face.name.as_deref().unwrap_or_default(), &face.address),
            tone: tone(&face.address),
            subject: thread.subject.clone(),
            snippet: thread.snippet.clone(),
            at: thread.received_at,
            count: thread.count,
            is_unread: thread.unread > 0,
            is_starred: thread.is_starred,
            has_files: thread.has_attachments,
            going: None,
            labels: self.labels_of(frame, thread.label_ids.iter()),
            draft: None,
            of: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_in_a_search_ends_the_parameter() {
        let path = path_of("a&limit=1#x from:\"Kim\"; DROP TABLE message; --").unwrap();

        assert_eq!(
            path,
            "/mail/threads?q=a%26limit%3D1%23x+from%3A%22Kim%22%3B+DROP+TABLE+message%3B+--&limit=50"
        );
    }
}
