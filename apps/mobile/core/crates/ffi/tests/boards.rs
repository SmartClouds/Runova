//! Boards on the phone (E144): what the screens show, what a tap asks the website, and what happens
//! when someone else is faster, when the website says no, and when the hub speaks up.

mod common;

use common::{World, in_demo, signed_in};
use runova_ffi::boards::logic::BoardFilter;
use runova_ffi::boards::rules::RuleRole;
use runova_ffi::boards::view::*;
use runova_ffi::demo::boards::BoardServer;
use runova_ffi::send::{PickedFile, PickedFiles};
use runova_ffi::view::{NotificationDestination, Section};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

const TEAMS: &str = "/api/v1/teams";

struct Boards {
    world: World,
    id: i64,
    lists: Vec<i64>,
    cards: Vec<i64>,
}

impl Boards {
    fn server<T>(&self, act: impl FnOnce(&mut BoardServer) -> T) -> T {
        act(self.world.backend.boards.lock().unwrap().as_mut().unwrap())
    }

    fn act(&self, intent: BoardIntent) {
        self.world.engine.boards(intent);
    }

    async fn until(&self, check: impl Fn(&BoardsScreen) -> bool, label: &str) -> BoardsScreen {
        self.world.until(|v| check(&v.boards), label).await.boards
    }

    fn screen(&self) -> BoardsScreen {
        self.world.latest().unwrap().boards
    }

    /// Lets the hub say what changed on the server.
    fn hub(&self) {
        for event in self.server(BoardServer::take_events) {
            self.world.feed.board_changed(event);
        }
    }

    /// Every request with this method whose path ends so.
    fn asked(&self, method: &str, end: &str) -> Vec<Option<Value>> {
        let asked = self.world.backend.asked.lock().unwrap();
        asked
            .iter()
            .filter(|(m, path, _)| m == method && path.ends_with(end))
            .map(|(.., body)| body.clone())
            .collect()
    }

    /// The requests once at least one has gone. A change shows on screen before its request is
    /// sent, so reading them straight after the screen changed can find none yet.
    async fn sent(&self, method: &str, end: &str) -> Vec<Option<Value>> {
        for _ in 0..200 {
            let asked = self.asked(method, end);
            if !asked.is_empty() {
                return asked;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        panic!("no {method} request ending {end} was sent");
    }

    async fn error(&self, text: &str) {
        self.world
            .until(|v| v.error.as_deref() == Some(text), text)
            .await;
    }
}

/// A website with one board, `Launch`, and two cards in its first list.
async fn boards() -> Boards {
    let world = signed_in().await;
    world.backend.answer(
        TEAMS,
        json!({"items": [
            {"id": 7, "name": "Studio", "role": "owner"},
            {"id": 8, "name": "Guests", "role": "viewer"},
        ]}),
    );
    let mut server = BoardServer::new();
    let id = server.add_board(7, "Studio", "Launch", &["To do", "Doing", "Done"]);
    let lists = server.list_ids(id);
    let cards = vec![
        server.add_card(lists[0], "Write the post"),
        server.add_card(lists[0], "Book the venue"),
    ];
    server.take_events();
    *world.backend.boards.lock().unwrap() = Some(server);
    world.engine.set_time_zone("Europe/Berlin".to_owned());
    world.engine.open_section(Some(Section::Boards));
    let boards = Boards {
        world,
        id,
        lists,
        cards,
    };
    boards
        .until(
            |b| !b.sections.is_empty() && !b.teams.is_empty(),
            "the home",
        )
        .await;
    boards
}

async fn on_board() -> Boards {
    let boards = boards().await;
    boards.act(BoardIntent::OpenBoard { id: boards.id });
    boards.until(|b| b.board.is_some(), "the board").await;
    boards
}

async fn on_card() -> Boards {
    let boards = on_board().await;
    boards.act(BoardIntent::OpenCard {
        id: boards.cards[0],
    });
    boards.until(|b| card_of(b).is_some(), "the card").await;
    boards
}

fn card_of(screen: &BoardsScreen) -> Option<&CardView> {
    screen.card.as_ref().filter(|card| card.tile.is_some())
}

fn titles(screen: &BoardsScreen, list: usize) -> Vec<String> {
    let board = screen.board.as_ref().unwrap();
    let cards = board.lists[list].cards.iter();
    cards.map(|card| card.title.clone()).collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn the_home_needs_no_computer_and_lists_boards_by_team() {
    let boards = boards().await;
    let screen = boards.screen();

    assert!(boards.world.latest().unwrap().connection.is_none());
    assert_eq!(screen.sections.len(), 1);
    assert_eq!(screen.sections[0].title, "Studio");
    assert_eq!(screen.sections[0].boards[0].name, "Launch");
    assert_eq!(screen.sections[0].boards[0].detail, "2 cards");
    // A Viewer of a team makes no boards in it.
    let teams: Vec<&str> = screen.teams.iter().map(|team| team.name.as_str()).collect();
    assert_eq!(teams, ["Studio"]);
    assert_eq!(screen.colors.len(), 10);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_star_shows_at_once_and_goes_when_it_is_refused() {
    let boards = boards().await;
    let id = boards.id;
    boards.server(|server| {
        server.refuse(
            "PUT",
            &format!("/boards/{id}/stars/current"),
            429,
            "Slow down.",
        );
    });

    boards.act(BoardIntent::StarBoard { id, on: true });

    boards.error("Slow down.").await;
    assert_eq!(boards.screen().sections.len(), 1);
    boards.act(BoardIntent::StarBoard { id, on: true });
    let screen = boards
        .until(|b| b.sections.len() == 2, "the starred ones")
        .await;
    assert_eq!(screen.sections[0].title, "Starred");
}

/// The names of the boards of a team, in the order they are drawn.
fn names<'a>(screen: &'a BoardsScreen, section: &str) -> Vec<&'a str> {
    let section = screen.sections.iter().find(|each| each.title == section);
    let boards = section.map_or(&[][..], |section| &section.boards);
    boards.iter().map(|board| board.name.as_str()).collect()
}

const ORDER: &str = "/accounts/me/board-order";

/// The website with `Launch`, `Mail` and `News`.
async fn three_boards() -> (Boards, [i64; 3]) {
    let boards = boards().await;
    let (mail, news) = boards.server(|server| {
        let mail = server.add_board(7, "Studio", "Mail", &["To do"]);
        (mail, server.add_board(7, "Studio", "News", &["To do"]))
    });
    boards.act(BoardIntent::Reload);
    boards
        .until(
            |b| names(b, "Studio") == ["Launch", "Mail", "News"],
            "all three",
        )
        .await;
    let ids = [boards.id, mail, news];
    (boards, ids)
}

#[tokio::test(flavor = "multi_thread")]
async fn boards_are_put_in_another_order_at_once_and_stay_so() {
    let (boards, [launch, mail, news]) = three_boards().await;

    boards.act(BoardIntent::ArrangeBoards {
        ids: vec![news, launch, mail],
    });

    let order = ["News", "Launch", "Mail"];
    boards
        .until(|b| names(b, "Studio") == order, "the new order")
        .await;
    let sent = boards.sent("PUT", ORDER).await;
    assert_eq!(sent, [Some(json!({"boardIds": [news, launch, mail]}))]);
    // It is the website's now, so it is there again after a reload.
    boards.hub();
    boards.act(BoardIntent::Reload);
    boards.act(BoardIntent::StarBoard { id: mail, on: true });
    let screen = boards
        .until(|b| names(b, "Starred") == ["Mail"], "the star")
        .await;
    assert_eq!(names(&screen, "Studio"), order);
}

#[tokio::test(flavor = "multi_thread")]
async fn two_moves_in_a_row_reach_the_website_in_that_order() {
    let (boards, [launch, mail, news]) = three_boards().await;

    boards.act(BoardIntent::ArrangeBoards {
        ids: vec![news, launch, mail],
    });
    boards.act(BoardIntent::ArrangeBoards {
        ids: vec![mail, news, launch],
    });

    boards
        .until(
            |b| names(b, "Studio") == ["Mail", "News", "Launch"],
            "the last order",
        )
        .await;
    for _ in 0..200 {
        if boards.asked("PUT", ORDER).len() == 2 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    assert_eq!(
        boards.asked("PUT", ORDER),
        [
            Some(json!({"boardIds": [news, launch, mail]})),
            Some(json!({"boardIds": [mail, news, launch]})),
        ]
    );
    assert_eq!(
        names(&boards.screen(), "Studio"),
        ["Mail", "News", "Launch"]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn an_order_the_website_refuses_goes_back() {
    let (boards, [launch, mail, news]) = three_boards().await;
    boards.server(|server| server.refuse("PUT", ORDER, 429, "Slow down."));

    boards.act(BoardIntent::ArrangeBoards {
        ids: vec![news, launch, mail],
    });

    boards.error("Slow down.").await;
    assert_eq!(
        names(&boards.screen(), "Studio"),
        ["Launch", "Mail", "News"]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn boards_move_where_the_order_is_the_persons_own() {
    let (boards, _) = three_boards().await;
    boards.server(|server| {
        for at in 0..5 {
            server.add_board(7, "Studio", &format!("Other {at}"), &["To do"]);
        }
        let first = server.add_board(8, "Guests", "Alone", &["To do"]);
        server.board(first, |content| {
            content.board.last_opened_at = Some("2026-12-01T09:00:00Z".to_owned());
        });
    });
    boards.act(BoardIntent::Reload);
    let screen = boards
        .until(|b| b.sections.len() == 3, "the last opened")
        .await;

    let movable: Vec<(&str, bool)> = screen
        .sections
        .iter()
        .map(|section| (section.title.as_str(), section.movable))
        .collect();
    // The last opened are in the order they were opened, and one board has nowhere to go.
    assert_eq!(
        movable,
        [("Opened last", false), ("Guests", false), ("Studio", true)]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn making_a_board_opens_it() {
    let boards = boards().await;

    boards.act(BoardIntent::CreateBoard {
        team_id: 7,
        name: " Hiring ".to_owned(),
        private: true,
        background: "plum".to_owned(),
        template: None,
    });

    let screen = boards
        .until(
            |b| b.board.as_ref().is_some_and(|b| b.name == "Hiring"),
            "the new board",
        )
        .await;
    let board = screen.board.unwrap();
    assert!(board.private && board.can_manage);
    assert_eq!(board.background, "plum");
    let lists: Vec<&str> = board.lists.iter().map(|list| list.name.as_str()).collect();
    assert_eq!(lists, ["To do", "Doing", "Done"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_card_is_there_before_the_website_has_it() {
    let boards = on_board().await;

    boards.act(BoardIntent::AddCard {
        list_id: boards.lists[0],
        title: "  Order stickers ".to_owned(),
        description: String::new(),
        top: false,
    });

    boards
        .until(
            |b| titles(b, 0) == ["Write the post", "Book the venue", "Order stickers"],
            "the card",
        )
        .await;
    let screen = boards
        .until(
            |b| {
                b.board.as_ref().unwrap().lists[0]
                    .cards
                    .iter()
                    .all(|c| !c.saving)
            },
            "the card from the server",
        )
        .await;
    let card = &screen.board.unwrap().lists[0].cards[2];
    assert!(card.id > 0);
    let sent = boards.sent("POST", "/cards").await;
    assert_eq!(sent, [Some(json!({"title": "Order stickers"}))]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_card_the_website_refuses_goes_away_again_and_says_why() {
    let boards = on_board().await;
    let list = boards.lists[0];
    boards.server(|server| {
        server.refuse(
            "POST",
            &format!("/board-lists/{list}/cards"),
            409,
            "The board is full.",
        );
    });

    boards.act(BoardIntent::AddCard {
        list_id: list,
        title: "One too many".to_owned(),
        description: String::new(),
        top: true,
    });

    boards.error("The board is full.").await;
    assert_eq!(
        titles(&boards.screen(), 0),
        ["Write the post", "Book the venue"]
    );
}

/// Files picked on the phone. One it can not read any more has no bytes.
#[derive(Default)]
struct Picked {
    files: HashMap<String, Vec<u8>>,
    closed: Mutex<Vec<String>>,
}

impl PickedFiles for Picked {
    fn read(&self, handle: String, offset: u64, length: u32) -> Option<Vec<u8>> {
        let bytes = self.files.get(&handle)?;
        let from = (offset as usize).min(bytes.len());
        let to = (from + length as usize).min(bytes.len());
        Some(bytes[from..to].to_vec())
    }

    fn close(&self, handle: String) {
        self.closed.lock().unwrap().push(handle);
    }
}

impl Boards {
    /// Puts files with the card being written, by name and size.
    fn pick(&self, files: &[(&str, usize)]) -> Arc<Picked> {
        let picked = Arc::new(Picked {
            files: files
                .iter()
                .map(|(name, size)| ((*name).to_owned(), vec![7; *size]))
                .collect(),
            ..Picked::default()
        });
        self.pick_from(self.id, files, picked.clone());
        picked
    }

    fn pick_from(&self, board: i64, files: &[(&str, usize)], picked: Arc<Picked>) {
        let files = files.iter().map(|(name, size)| PickedFile {
            handle: (*name).to_owned(),
            path: (*name).to_owned(),
            size: *size as u64,
        });
        let engine = &self.world.engine;
        engine.board_attach_to_new_card(board, files.collect(), picked);
    }

    fn add(&self, title: &str, description: &str) {
        self.act(BoardIntent::AddCard {
            list_id: self.lists[0],
            title: title.to_owned(),
            description: description.to_owned(),
            top: false,
        });
    }
}

fn waiting(screen: &BoardsScreen) -> Vec<String> {
    let files = &screen.board.as_ref().unwrap().new_card_files;
    files.iter().map(|file| file.name.clone()).collect()
}

fn last_card(screen: &BoardsScreen) -> &CardTileView {
    let list = &screen.board.as_ref().unwrap().lists[0];
    list.cards.last().unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_card_takes_a_description_and_its_files_along() {
    let boards = on_board().await;
    // More than one read of the phone's storage.
    let picked = boards.pick(&[("shop.png", 2_500_000), ("notes.txt", 0)]);
    let screen = boards
        .until(|b| waiting(b) == ["shop.png", "notes.txt"], "the files")
        .await;
    let file = &screen.board.as_ref().unwrap().new_card_files[0];
    assert_eq!(
        (file.size_label.as_str(), file.handle.as_str()),
        ("2.4 MB", "shop.png")
    );
    assert!(boards.asked("POST", "/files").is_empty());

    boards.add("Paint the shop", "Green.\n\nTwo coats.");

    // The next card starts without them.
    boards
        .until(|b| waiting(b).is_empty(), "an empty box")
        .await;
    let screen = boards
        .until(|b| last_card(b).files == 2, "both files on the card")
        .await;
    let card = last_card(&screen);
    assert_eq!(card.title, "Paint the shop");
    assert!(card.described && card.sending.is_none());
    assert_eq!(
        boards.asked("POST", "/cards"),
        [Some(
            json!({"title": "Paint the shop", "description": "Green.\n\nTwo coats."})
        )]
    );
    assert_eq!(*picked.closed.lock().unwrap(), ["shop.png", "notes.txt"]);

    boards.act(BoardIntent::OpenCard { id: card.id });
    let screen = boards.until(|b| card_of(b).is_some(), "the card").await;
    let card = card_of(&screen).unwrap();
    assert_eq!(card.description, "Green.\n\nTwo coats.");
    let mut names: Vec<&str> = card.attachments.iter().map(|f| f.name.as_str()).collect();
    names.sort_unstable();
    assert_eq!(names, ["notes.txt", "shop.png"]);
    let picture = card.attachments.iter().find(|f| f.name == "shop.png");
    assert!(picture.unwrap().picture.is_some());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_card_the_website_refuses_comes_back_with_its_words_and_files() {
    let boards = on_board().await;
    let list = boards.lists[0];
    let path = format!("/board-lists/{list}/cards");
    boards.server(|server| server.refuse("POST", &path, 429, "Slow down."));
    boards.pick(&[("shop.png", 10)]);
    boards.until(|b| !waiting(b).is_empty(), "the file").await;

    boards.add("Paint the shop", "Green.");

    boards.error("Slow down.").await;
    let screen = boards.screen();
    assert_eq!(titles(&screen, 0), ["Write the post", "Book the venue"]);
    // It waits until the phone has the words on screen, so as not to mix with another card.
    assert!(waiting(&screen).is_empty());
    let back = screen.board.unwrap().returned_card.unwrap();
    assert_eq!(
        back,
        ReturnedCardView {
            list_id: list,
            title: "Paint the shop".to_owned(),
            description: "Green.".to_owned(),
        }
    );

    boards.act(BoardIntent::TakeReturnedCard);
    let screen = boards
        .until(|b| waiting(b) == ["shop.png"], "the file again")
        .await;
    assert_eq!(screen.board.unwrap().returned_card, None);
    boards.add(&back.title, &back.description);
    boards
        .until(|b| last_card(b).files == 1, "the card with its file")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_that_does_not_get_there_leaves_the_card_and_the_other_files() {
    let boards = on_board().await;
    let picked = Arc::new(Picked {
        files: HashMap::from([("here.txt".to_owned(), vec![1; 5])]),
        ..Picked::default()
    });
    let files = [("gone.png", 5), ("here.txt", 5)];
    boards.pick_from(boards.id, &files, picked.clone());
    boards.until(|b| waiting(b).len() == 2, "the files").await;

    boards.add("Paint the shop", "");

    boards
        .error(
            "gone.png is not on \"Paint the shop\". The phone can't read it any more. \
             Open the card to add what is missing.",
        )
        .await;
    let screen = boards
        .until(|b| last_card(b).files == 1, "the other file")
        .await;
    assert_eq!(last_card(&screen).sending, None);
    assert_eq!(*picked.closed.lock().unwrap(), ["gone.png", "here.txt"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_can_be_taken_off_and_too_much_does_not_go_on() {
    let boards = on_board().await;
    boards.pick(&[("a.png", 1), ("b.png", 1)]);
    let screen = boards.until(|b| waiting(b).len() == 2, "both").await;
    let first = screen.board.unwrap().new_card_files[0].id.clone();

    boards.act(BoardIntent::DropNewCardFile { id: first });
    boards.until(|b| waiting(b) == ["b.png"], "one").await;

    // Only its size is known, and nothing of it is read.
    let film = [("film.mov", 25 * 1024 * 1024 + 1)];
    boards.pick_from(boards.id, &film, Arc::default());
    boards
        .error("film.mov is over 25 MB, the most a card takes at once.")
        .await;
    assert_eq!(waiting(&boards.screen()), ["b.png"]);

    boards.pick(&[("c", 1); 10]);
    boards.error("Up to 10 files can go with a new card.").await;
    assert_eq!(waiting(&boards.screen()).len(), 10);
}

#[tokio::test(flavor = "multi_thread")]
async fn files_stay_with_the_board_they_were_picked_on() {
    let boards = on_board().await;
    let other = boards.server(|server| server.add_board(7, "Studio", "Mail", &["To do"]));
    boards.pick(&[("a.png", 1)]);
    boards.until(|b| !waiting(b).is_empty(), "the file").await;

    // Leaving the board lets go of them.
    boards.act(BoardIntent::LeaveBoard);
    boards.until(|b| b.board.is_none(), "the home").await;
    boards.act(BoardIntent::OpenBoard { id: boards.id });
    let screen = boards.until(|b| b.board.is_some(), "the board").await;
    assert!(waiting(&screen).is_empty());

    // Picked for a board that is not on show any more.
    boards.pick_from(other, &[("late.png", 1)], Arc::default());
    // Picked while the phone brings the board back after it had ended the app.
    boards.act(BoardIntent::LeaveBoard);
    boards.until(|b| b.board.is_none(), "the home").await;
    boards.pick(&[("early.png", 1)]);
    boards.act(BoardIntent::OpenBoard { id: boards.id });
    boards
        .until(
            |b| b.board.is_some() && waiting(b) == ["early.png"],
            "the early one alone",
        )
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_card_moves_between_two_others_and_back_when_it_may_not() {
    let boards = on_board().await;
    let [first, second] = boards.cards[..] else {
        panic!("two cards");
    };

    boards.act(BoardIntent::MoveCard {
        id: first,
        list_id: boards.lists[0],
        to: PutAt::After { id: second },
    });
    boards
        .until(
            |b| titles(b, 0) == ["Book the venue", "Write the post"],
            "the new order",
        )
        .await;
    let sent = boards.sent("POST", "/moves").await;
    assert_eq!(
        sent,
        [Some(json!({"listId": boards.lists[0], "afterId": second}))]
    );

    boards.server(|server| {
        server.refuse(
            "POST",
            &format!("/cards/{first}/moves"),
            403,
            "Only looking.",
        );
    });
    boards.act(BoardIntent::MoveCard {
        id: first,
        list_id: boards.lists[2],
        to: PutAt::Top,
    });
    boards.error("Only looking.").await;
    let screen = boards.screen();
    assert_eq!(titles(&screen, 0), ["Book the venue", "Write the post"]);
    assert!(titles(&screen, 2).is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn what_someone_else_does_comes_over_the_hub() {
    let boards = on_board().await;
    let (board, first) = (boards.id, boards.cards[0]);

    boards.server(|server| {
        let list = server.list_ids(board)[1];
        server.card(first, |detail| detail.card.list_id = list);
        server.add_card(list, "From Maya");
    });
    boards.hub();

    boards
        .until(
            |b| titles(b, 1) == ["Write the post", "From Maya"],
            "their changes",
        )
        .await;
    assert_eq!(titles(&boards.screen(), 0), ["Book the venue"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_board_that_is_gone_says_so() {
    let boards = on_board().await;
    let id = boards.id;
    boards
        .server(|server| server.ask("DELETE", &format!("/boards/{id}"), None, None))
        .unwrap();

    boards.world.feed.board_changed(json!({
        "teamId": 7, "boardId": id, "revision": 99, "home": true,
    }));

    let screen = boards
        .until(|b| b.board_problem.is_some(), "the problem")
        .await;
    assert!(screen.board.is_none());
    assert!(
        screen
            .board_problem
            .unwrap()
            .starts_with("There is no board here")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_filter_counts_what_it_leaves_and_every_view_has_it() {
    let boards = on_board().await;
    boards.act(BoardIntent::Filter {
        filter: BoardFilter {
            text: "venue".to_owned(),
            ..BoardFilter::default()
        },
    });

    let screen = boards
        .until(
            |b| b.board.as_ref().unwrap().filter_count == 1,
            "the filter",
        )
        .await;
    let board = screen.board.as_ref().unwrap();
    assert_eq!(board.shown_label.as_deref(), Some("1 of 2 cards"));
    assert_eq!(titles(&screen, 0), ["Book the venue"]);
    // The number over a list is of what is in it, whatever the filter shows.
    assert_eq!(board.lists[0].count, "2");

    for (kind, count) in [
        (BoardViewKind::Table, 1),
        (BoardViewKind::Calendar, 1),
        (BoardViewKind::Dashboard, 1),
    ] {
        boards.act(BoardIntent::ShowView { kind });
        let screen = boards
            .until(|b| b.board.as_ref().unwrap().kind == kind, "the view")
            .await;
        let board = screen.board.unwrap();
        let found = match kind {
            BoardViewKind::Table => board.table.unwrap().rows.len(),
            BoardViewKind::Calendar => board.calendar.unwrap().undated.len(),
            _ => board.dashboard.unwrap().open as usize,
        };
        assert_eq!(found, count, "{kind:?}");
        // Only what is on show is in the view.
        assert!(board.lists.iter().all(|list| list.cards.is_empty()));
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_card_put_on_a_day_is_due_there() {
    let boards = on_board().await;
    boards.act(BoardIntent::ShowView {
        kind: BoardViewKind::Calendar,
    });
    let screen = boards
        .until(
            |b| b.board.as_ref().unwrap().calendar.is_some(),
            "the calendar",
        )
        .await;
    let today = screen.board.unwrap().calendar.unwrap().picked;

    boards.act(BoardIntent::PutOnDay {
        id: boards.cards[0],
        day: today,
    });

    let screen = boards
        .until(
            |b| {
                let calendar = b.board.as_ref().unwrap().calendar.as_ref().unwrap();
                calendar.picked_cards.len() == 1
            },
            "the card on its day",
        )
        .await;
    let calendar = screen.board.unwrap().calendar.unwrap();
    assert_eq!(calendar.picked_cards[0].title, "Write the post");
    let bars: usize = calendar.weeks.iter().map(|week| week.bars.len()).sum();
    assert_eq!(bars, 1);
    let card = boards.cards[0];
    let sent = boards.sent("PATCH", &format!("/cards/{card}")).await;
    let due = sent[0].as_ref().unwrap()["dueAt"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(due.ends_with(":00:00.000Z"), "{due}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_list_is_made_changed_and_put_away() {
    let boards = on_board().await;
    boards.act(BoardIntent::AddList {
        name: "Review".to_owned(),
    });
    let screen = boards
        .until(
            |b| {
                let lists = &b.board.as_ref().unwrap().lists;
                lists.len() == 4 && !lists[3].saving
            },
            "the list",
        )
        .await;
    let id = screen.board.unwrap().lists[3].id;

    boards.act(BoardIntent::EditList {
        id,
        name: "In review".to_owned(),
        color: Some("purple".to_owned()),
        wip_limit: Some(2),
    });
    let screen = boards
        .until(
            |b| b.board.as_ref().unwrap().lists[3].name == "In review",
            "its name",
        )
        .await;
    assert_eq!(screen.board.unwrap().lists[3].count, "0/2");

    boards.act(BoardIntent::MoveList { id, to: PutAt::Top });
    boards
        .until(|b| b.board.as_ref().unwrap().lists[0].id == id, "its place")
        .await;
    boards.act(BoardIntent::ArchiveList { id, on: true });
    boards
        .until(|b| b.board.as_ref().unwrap().lists.len() == 3, "it gone")
        .await;
    boards.act(BoardIntent::ShowPanel {
        panel: Some(BoardPanel::Archive),
    });
    let screen = boards
        .until(
            |b| !b.board.as_ref().unwrap().archive.lists.is_empty(),
            "the archive",
        )
        .await;
    assert_eq!(screen.board.unwrap().archive.lists[0].label, "In review");
    boards.act(BoardIntent::ArchiveList { id, on: false });
    boards
        .until(|b| b.board.as_ref().unwrap().lists.len() == 4, "it back")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_card_shows_everything_on_it() {
    let boards = on_board().await;
    let card = boards.cards[0];
    boards.server(|server| {
        server.card(card, |detail| {
            detail.description = Some("**Short**, please".to_owned());
            detail.card.member_ids = vec![-2];
        });
        server.add_comment(card, -2, "@[Demo](user:-1) have a look");
    });

    boards.act(BoardIntent::OpenCard { id: card });

    let screen = boards
        .until(
            |b| card_of(b).is_some_and(|card| !card.comments.is_empty()),
            "the card",
        )
        .await;
    let card = card_of(&screen).unwrap();
    assert_eq!(card.about, "#1 in To do, made by Maya Lindqvist");
    assert!(card.blocks[0].spans[0].bold);
    assert_eq!(card.comments[0].author.name, "Maya Lindqvist");
    assert_eq!(card.comments[0].text, "@Demo have a look");
    assert_eq!(card.comments[0].blocks[0].spans[0].text, "@Demo");
    assert!(!card.comments[0].can_edit);
    assert_eq!(card.tile.as_ref().unwrap().people[0].initials, "ML");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_card_can_be_opened_before_its_board_is_here() {
    let boards = boards().await;

    boards.act(BoardIntent::OpenBoard { id: boards.id });
    boards.act(BoardIntent::OpenCard {
        id: boards.cards[0],
    });

    let screen = boards.until(|b| card_of(b).is_some(), "the card").await;
    assert!(screen.board.is_some());
}

#[tokio::test(flavor = "multi_thread")]
async fn two_people_on_one_text_choose_and_nothing_is_lost() {
    let boards = on_card().await;
    let card = boards.cards[0];
    boards.server(|server| {
        server.card(card, |detail| {
            detail.description = Some("Theirs".to_owned());
            detail.version = "77".to_owned();
        });
        // The hub has not said so yet.
        server.take_events();
    });

    boards.act(BoardIntent::SaveDescription {
        text: "Mine".to_owned(),
    });

    let screen = boards
        .until(
            |b| card_of(b).is_some_and(|card| card.conflict.is_some()),
            "the choice",
        )
        .await;
    let view = card_of(&screen).unwrap();
    let conflict = view.conflict.clone().unwrap();
    assert_eq!(
        (conflict.mine.as_str(), conflict.theirs.as_str()),
        ("Mine", "Theirs")
    );
    assert_eq!(view.description, "Theirs");

    boards.act(BoardIntent::Resolve {
        text: Some("Both".to_owned()),
    });
    boards
        .until(
            |b| card_of(b).is_some_and(|c| c.description == "Both" && c.conflict.is_none()),
            "the text that was kept",
        )
        .await;
    let saved = || boards.server(|s| s.detail(card).unwrap().description);
    for _ in 0..200 {
        if saved().as_deref() == Some("Both") {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    }
    panic!("not saved: {:?}", saved());
}

#[tokio::test(flavor = "multi_thread")]
async fn labels_people_dates_and_fields_go_on_a_card() {
    let boards = on_card().await;
    let id = boards.cards[0];
    boards.act(BoardIntent::AddLabel {
        name: String::new(),
        color: "red".to_owned(),
    });
    boards.act(BoardIntent::AddField {
        name: "Size".to_owned(),
        kind: "select".to_owned(),
        options: vec!["Big".to_owned(), " ".to_owned(), "Small".to_owned()],
        on_card: true,
    });
    let screen = boards
        .until(
            |b| {
                let board = b.board.as_ref().unwrap();
                !board.labels.is_empty() && !board.fields.is_empty()
            },
            "the label and the field",
        )
        .await;
    let board = screen.board.unwrap();
    assert_eq!(board.labels[0].name, "Red");
    assert_eq!(board.fields[0].options.len(), 2);

    boards.act(BoardIntent::LabelCard {
        id,
        label_id: board.labels[0].id,
        on: true,
    });
    boards.act(BoardIntent::AssignCard {
        id,
        user_id: -1,
        on: true,
    });
    boards.act(BoardIntent::SetField {
        field_id: board.fields[0].id,
        value: Some(board.fields[0].options[0].value.clone()),
    });
    boards.act(BoardIntent::SetDates {
        start_date: String::new(),
        due_date: "2031-05-02".to_owned(),
        due_time: "10:30".to_owned(),
        remind_minutes: Some(120),
        repeat_unit: Some("week".to_owned()),
        repeat_every: 2,
    });

    let screen = boards
        .until(
            |b| {
                card_of(b).is_some_and(|card| {
                    let tile = card.tile.as_ref().unwrap();
                    tile.labels.len() == 1
                        && tile.people.len() == 1
                        && tile.fields.len() == 1
                        && card.dates.repeat_label.is_some()
                })
            },
            "everything on the card",
        )
        .await;
    let card = card_of(&screen).unwrap();
    let tile = card.tile.as_ref().unwrap();
    assert_eq!(tile.fields, ["Size: Big"]);
    assert_eq!(tile.due.as_ref().unwrap().text, "May 2, 2031");
    assert_eq!(card.dates.due_time, "10:30");
    assert_eq!(card.dates.repeat_label.as_deref(), Some("Every 2 weeks"));
    assert_eq!(card.dates.remind_label.as_deref(), Some("2 hours before"));
    let sent = boards.sent("PATCH", &format!("/cards/{id}")).await;
    assert_eq!(
        sent[0].as_ref().unwrap()["dueAt"],
        "2031-05-02T08:30:00.000Z"
    );
    assert!(tile.spoken.contains("labels Red"), "{}", tile.spoken);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_start_after_the_due_date_is_not_sent() {
    let boards = on_card().await;

    boards.act(BoardIntent::SetDates {
        start_date: "2031-05-03".to_owned(),
        due_date: "2031-05-02".to_owned(),
        due_time: "10:30".to_owned(),
        remind_minutes: None,
        repeat_unit: None,
        repeat_every: 1,
    });

    boards
        .error("The card would be due before it starts.")
        .await;
    assert!(
        boards
            .asked("PATCH", &format!("/cards/{}", boards.cards[0]))
            .is_empty()
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_checklist_is_written_ticked_and_counted_on_the_board() {
    let boards = on_card().await;
    boards.act(BoardIntent::AddChecklist {
        name: "Steps".to_owned(),
    });
    let screen = boards
        .until(
            |b| card_of(b).is_some_and(|card| card.checklists.len() == 1),
            "the checklist",
        )
        .await;
    let checklist_id = card_of(&screen).unwrap().checklists[0].id;
    for text in ["One", "Two"] {
        boards.act(BoardIntent::AddItem {
            checklist_id,
            text: text.to_owned(),
        });
    }
    let ready = |b: &BoardsScreen| {
        card_of(b).is_some_and(|card| {
            let items = &card.checklists[0].items;
            items.len() == 2 && items.iter().all(|item| !item.saving)
        })
    };
    let screen = boards.until(ready, "the items").await;
    let items = &card_of(&screen).unwrap().checklists[0].items;

    boards.act(BoardIntent::TickItem {
        id: items[0].id,
        on: true,
    });
    boards
        .until(
            |b| card_of(b).is_some_and(|card| card.checklists[0].progress == "1 of 2"),
            "the tick",
        )
        .await;
    boards.hub();

    let screen = boards
        .until(
            |b| {
                let card = &b.board.as_ref().unwrap().lists[0].cards[0];
                card.checklist.as_deref() == Some("1/2")
            },
            "the count on the board",
        )
        .await;
    assert!(!screen.board.unwrap().lists[0].cards[0].checklist_done);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_comment_names_people_and_takes_reactions() {
    let boards = on_card().await;
    boards.act(BoardIntent::AddComment {
        text: "@maya lindqvist ready?".to_owned(),
    });
    let screen = boards
        .until(
            |b| card_of(b).is_some_and(|card| card.comments.first().is_some_and(|c| !c.saving)),
            "the comment",
        )
        .await;
    let comment = card_of(&screen).unwrap().comments[0].clone();
    let sent = boards.sent("POST", "/comments").await;
    assert_eq!(
        sent,
        [Some(json!({"text": "@[Maya Lindqvist](user:-2) ready?"}))]
    );
    assert_eq!(comment.text, "@Maya Lindqvist ready?");

    boards.act(BoardIntent::React {
        comment_id: comment.id,
        name: "party".to_owned(),
        on: true,
    });
    let screen = boards
        .until(
            |b| card_of(b).is_some_and(|card| !card.comments[0].reactions.is_empty()),
            "the reaction",
        )
        .await;
    let reaction = &card_of(&screen).unwrap().comments[0].reactions[0];
    assert_eq!((reaction.count, reaction.name.as_str()), (1, "party"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_goes_up_and_comes_back_down() {
    let boards = on_card().await;
    boards
        .world
        .engine
        .board_attach("cat.png".to_owned(), "image/png".to_owned(), vec![7; 2_500]);

    let screen = boards
        .until(
            |b| {
                card_of(b).is_some_and(|card| card.attachments.len() == 1) && !b.pictures.is_empty()
            },
            "the file and its picture",
        )
        .await;
    let file = &card_of(&screen).unwrap().attachments[0];
    assert!(file.detail.starts_with("2 KB, You, "), "{}", file.detail);
    let picture = file.picture.clone().unwrap();
    assert_eq!(
        boards.world.engine.board_picture(picture).map(|b| b.len()),
        Some(2_500)
    );

    boards.act(BoardIntent::FetchAttachment { id: file.id });
    let screen = boards.until(|b| b.file.is_some(), "the download").await;
    assert_eq!(screen.file.unwrap().name, "cat.png");
    assert_eq!(
        boards.world.engine.take_board_file().map(|b| b.len()),
        Some(2_500)
    );
    assert_eq!(boards.world.engine.take_board_file(), None);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_that_is_too_large_never_leaves_the_phone() {
    let boards = on_card().await;

    boards.world.engine.board_attach(
        "film.mov".to_owned(),
        "video/quicktime".to_owned(),
        vec![0; 25 * 1024 * 1024 + 1],
    );

    boards.error("That file is larger than 25 MB.").await;
    assert_eq!(card_of(&boards.screen()).unwrap().uploading, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn my_work_is_grouped_and_ticked_off_from_there() {
    let boards = boards().await;
    let card = boards.cards[0];
    let me = boards.world.engine.clone();
    boards.server(|server| {
        server.card(card, |detail| {
            detail.card.member_ids = vec![-1];
            detail.card.due_at = Some("2020-01-01T10:00:00Z".to_owned());
        });
    });

    me.boards(BoardIntent::Open {
        place: BoardsPlace::Work,
    });

    let screen = boards
        .until(
            |b| b.work.as_ref().is_some_and(|w| !w.is_empty()),
            "my work",
        )
        .await;
    let group = &screen.work.unwrap()[0];
    assert_eq!((group.label.as_str(), group.late), ("Overdue", true));
    assert_eq!(group.rows[0].detail, "Launch, To do");

    boards.act(BoardIntent::CompleteCard {
        id: card,
        done: true,
    });
    boards
        .until(|b| b.work.as_ref().is_some_and(Vec::is_empty), "it done")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_search_waits_for_the_last_letter_and_opens_the_card_over_itself() {
    let boards = boards().await;
    boards.act(BoardIntent::Open {
        place: BoardsPlace::Search,
    });
    for query in ["v", "ve", "venue"] {
        boards.act(BoardIntent::Search {
            query: query.to_owned(),
        });
    }

    let screen = boards
        .until(|b| b.search.total_label.is_some(), "what was found")
        .await;
    assert_eq!(screen.search.total_label.as_deref(), Some("1 card"));
    assert_eq!(boards.asked("GET", "q=venue&page=1&pageSize=30").len(), 1);
    assert!(boards.asked("GET", "q=v&page=1&pageSize=30").is_empty());

    boards.act(BoardIntent::OpenCard {
        id: screen.search.rows[0].card_id,
    });
    let screen = boards.until(|b| card_of(b).is_some(), "the card").await;
    assert!(screen.board.is_none(), "the search stays under it");
    boards.act(BoardIntent::LeaveCard);
    let screen = boards.until(|b| b.card.is_none(), "the search").await;
    assert_eq!(screen.search.rows.len(), 1);

    boards.act(BoardIntent::SearchHint {
        insert: "is:open".to_owned(),
    });
    let screen = boards
        .until(|b| b.search.hints.iter().any(|hint| hint.on), "the hint on")
        .await;
    assert_eq!(screen.search.query, "venue is:open ");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_message_opens_the_card_it_is_about() {
    let boards = boards().await;
    boards.world.feed.notification(json!({
        "id": 5, "title": "Maya put you on Write the post", "body": "", "kind": "board-assigned",
        "category": "boards", "itemId": format!("card-{}", boards.cards[0]),
    }));
    let view = boards
        .world
        .until(|v| v.notifications.banner.is_some(), "the message")
        .await;
    let item = view.notifications.banner.unwrap();
    assert_eq!(item.destination, NotificationDestination::Boards);
    boards
        .world
        .backend
        .answer("/api/v1/notifications/5", Value::Null);

    boards.world.engine.notification_open(5);

    let screen = boards.until(|b| card_of(b).is_some(), "the card").await;
    assert_eq!(
        card_of(&screen).unwrap().tile.as_ref().unwrap().title,
        "Write the post"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_rule_is_made_from_fields_and_says_what_is_missing() {
    let boards = on_board().await;
    boards.act(BoardIntent::ShowPanel {
        panel: Some(BoardPanel::Rules),
    });
    boards.act(BoardIntent::StartRule { ready: None });
    boards.act(BoardIntent::PickRuleKind {
        role: RuleRole::Action,
        index: 0,
        kind: "comment".to_owned(),
    });
    boards.act(BoardIntent::SaveRule);

    let editor = |b: &BoardsScreen| b.board.as_ref().unwrap().rules.editor.clone();
    let screen = boards
        .until(
            |b| editor(b).is_some_and(|editor| editor.problem.is_some()),
            "what is missing",
        )
        .await;
    let rule = editor(&screen).unwrap();
    assert_eq!(rule.problem.as_deref(), Some("Give the rule a name."));
    assert_eq!(rule.actions[0].problem.as_deref(), Some("Write the text."));
    assert_eq!(rule.trigger.fields[0].options[0].label, "Any list");

    boards.act(BoardIntent::NameRule {
        name: "Cheer".to_owned(),
    });
    for (role, key, value) in [
        (RuleRole::Action, "text", "Well done!".to_owned()),
        (RuleRole::Trigger, "listId", boards.lists[2].to_string()),
    ] {
        boards.act(BoardIntent::SetRuleField {
            role,
            index: 0,
            key: key.to_owned(),
            value,
        });
    }
    let screen = boards
        .until(
            |b| editor(b).is_some_and(|editor| editor.problem.is_none()),
            "nothing missing",
        )
        .await;
    assert_eq!(
        editor(&screen).unwrap().sentence,
        "When a card gets to \"Done\", comment \"Well done!\""
    );

    boards.act(BoardIntent::SaveRule);
    let screen = boards
        .until(
            |b| {
                let rules = &b.board.as_ref().unwrap().rules;
                rules.editor.is_none() && rules.rules.len() == 1
            },
            "the rule",
        )
        .await;
    let rules = screen.board.unwrap().rules;
    assert_eq!(rules.rules[0].detail, "Has not run yet");
    assert!(!rules.ready.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn deleting_asks_first() {
    let boards = on_board().await;
    boards.act(BoardIntent::ShowPanel {
        panel: Some(BoardPanel::Archive),
    });
    let id = boards.cards[0];

    boards.act(BoardIntent::DeleteCard { id });
    let view = boards
        .world
        .until(|v| v.confirm.is_some(), "the question")
        .await;
    assert_eq!(view.confirm.unwrap().title, "Delete this card?");
    assert!(boards.asked("DELETE", &format!("/cards/{id}")).is_empty());

    boards.world.engine.confirm();
    for _ in 0..200 {
        if boards.server(|server| server.detail(id).is_none()) {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    }
    panic!("the card is still there");
}

#[tokio::test(flavor = "multi_thread")]
async fn signing_out_takes_the_boards_along() {
    let boards = on_card().await;

    boards.world.engine.sign_out();

    let view = boards
        .world
        .until(
            |v| v.boards.card.is_none() && v.boards.sections.is_empty(),
            "nothing",
        )
        .await;
    assert!(view.boards.board.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn the_demo_has_boards_that_change_and_are_gone_afterwards() {
    let demo = in_demo().await;
    let world = &demo.world;
    world.backend.answer(
        TEAMS,
        json!({"items": [{"id": -21, "name": "Northwind", "role": "owner"}]}),
    );
    world.engine.open_section(Some(Section::Boards));
    let view = world
        .until(|v| v.boards.sections.len() > 1, "the demo's boards")
        .await;
    let launch = view.boards.sections[0].boards[0].clone();
    assert_eq!(launch.name, "Spring launch");

    world
        .engine
        .boards(BoardIntent::OpenBoard { id: launch.id });
    let view = world.until(|v| v.boards.board.is_some(), "the board").await;
    let list = view.boards.board.unwrap().lists[0].clone();
    world.engine.boards(BoardIntent::AddCard {
        list_id: list.id,
        title: "Try it".to_owned(),
        description: String::new(),
        top: false,
    });
    world
        .until(
            |v| {
                let cards = &v.boards.board.as_ref().unwrap().lists[0].cards;
                cards.len() == list.cards.len() + 1 && cards.iter().all(|card| !card.saving)
            },
            "the new card",
        )
        .await;
    // Nothing of it went to the website.
    assert!(
        world
            .backend
            .asked
            .lock()
            .unwrap()
            .iter()
            .all(|(_, path, _)| path == TEAMS)
    );

    world.engine.boards(BoardIntent::ShareBoard { on: true });
    let view = world.until(|v| v.error.is_some(), "the refusal").await;
    assert!(view.error.unwrap().starts_with("This is the demo account"));
}
