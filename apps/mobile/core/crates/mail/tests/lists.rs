//! The mail on the phone: catching up with the server, the lists, and what is done to mail (E164).

mod common;

use common::mailbox::{ARCHIVE, DRAFTS, INBOX, SENT, SPAM, TRASH, mail};
use common::{App, FakeServer, SAM, problem};
use runova_mail::acts::Action;
use runova_mail::mailbox::ThreadRef;
use runova_mail::view::{MailView, MailboxView, PlaceKind, RowView};
use serde_json::json;
use std::time::Duration;

fn mailbox(view: &MailView) -> &MailboxView {
    view.mailbox.as_ref().expect("a mailbox is open")
}

fn subjects(view: &MailView) -> Vec<&str> {
    let rows = &mailbox(view).rows;
    rows.iter().map(|row| row.subject.as_str()).collect()
}

fn row<'a>(view: &'a MailView, subject: &str) -> &'a RowView {
    let rows = &mailbox(view).rows;
    let found = rows.iter().find(|row| row.subject == subject);
    found.unwrap_or_else(|| panic!("no {subject} in {rows:#?}"))
}

fn at(thread: &str) -> ThreadRef {
    ThreadRef {
        account: SAM.to_owned(),
        thread: thread.to_owned(),
    }
}

fn count(view: &MailView, place: &str) -> u32 {
    let places = &mailbox(view).places;
    places.iter().find(|p| p.id == place).unwrap().count
}

async fn shows(app: &mut App, what: &[&str]) -> MailView {
    app.until(&format!("{what:?}"), |v| {
        v.mailbox.is_some() && subjects(v) == what
    })
    .await
}

// Catching up

#[tokio::test]
async fn the_newest_mail_is_there_first_and_all_of_it_in_the_end() {
    let server = FakeServer::start();
    server.edit(|s| {
        for number in 0..1_250 {
            s.sam().add(mail("kim@x.org", &format!("Letter {number}")));
        }
    });
    let mut app = App::start(&server);

    app.sign_in("sam@example.com").await;
    let first = app
        .until("some mail", |v| {
            v.mailbox.as_ref().is_some_and(|m| !m.rows.is_empty())
        })
        .await;
    assert_eq!(subjects(&first)[0], "Letter 1249");
    assert_eq!(mailbox(&first).rows.len(), 50);
    assert!(mailbox(&first).has_more);

    let whole = app
        .until("everything", |v| !mailbox(v).is_catching_up)
        .await;
    assert_eq!(count(&whole, "inbox"), 1_250);
    assert_eq!(whole.accounts[0].unread, 1_250);

    app.core.load_more();
    app.until("the next rows", |v| mailbox(v).rows.len() == 100)
        .await;
    server.assert_understood();
}

#[tokio::test]
async fn what_changes_on_the_server_shows_at_once() {
    let server = FakeServer::start();
    let old = server.edit(|s| s.sam().add(mail("kim@x.org", "Old")));
    let mut app = App::signed_in(&server).await;
    shows(&mut app, &["Old"]).await;

    let new = server.edit(|s| s.sam().add(mail("lee@x.org", "New").named("Lee Wong")));
    let view = shows(&mut app, &["New", "Old"]).await;
    assert_eq!(row(&view, "New").who, "Lee Wong");
    assert_eq!(row(&view, "New").initials, "LW");
    assert!(row(&view, "New").is_unread);

    server.edit(|s| s.sam().change(&new, |m| m.about["isRead"] = json!(true)));
    app.until("read elsewhere", |v| !row(v, "New").is_unread)
        .await;
    server.edit(|s| s.sam().remove(&old));
    shows(&mut app, &["New"]).await;
    server.assert_understood();
}

#[tokio::test]
async fn without_the_hub_the_app_looks_by_itself() {
    let server = FakeServer::start();
    let mut app = App::start(&server);
    app.sign_in("sam@example.com").await;
    app.until("everything", |v| !mailbox(v).is_catching_up)
        .await;

    // Nobody looks at the app, so there is no hub and no minute.
    server.edit(|s| s.sam().add(mail("kim@x.org", "Quiet")));
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(subjects(&app.view()).is_empty());

    app.core.resume();
    shows(&mut app, &["Quiet"]).await;
}

#[tokio::test]
async fn somebody_who_was_away_too_long_reads_everything_again() {
    let server = FakeServer::start();
    let gone = server.edit(|s| s.sam().add(mail("kim@x.org", "Gone")));
    server.edit(|s| s.sam().add(mail("kim@x.org", "There")));
    let mut app = App::signed_in(&server).await;
    shows(&mut app, &["There", "Gone"]).await;
    app.core.pause();

    server.edit_quietly(|s| {
        let sam = s.sam();
        sam.remove(&gone);
        sam.deleted.clear();
        sam.add(mail("kim@x.org", "Newest"));
        sam.forgotten_before = sam.revision;
    });
    app.core.resume();

    shows(&mut app, &["Newest", "There"]).await;
    server.assert_understood();
}

#[tokio::test]
async fn the_mail_is_there_without_a_network_after_a_restart() {
    let server = FakeServer::start();
    server.edit(|s| s.sam().add(mail("kim@x.org", "Kept")));
    let app = App::signed_in(&server).await;
    let phone = app.phone.clone();
    drop(app);
    server.edit(|s| s.is_down = true);

    let mut again = App::on(&server, phone);
    shows(&mut again, &["Kept"]).await;
    again.core.resume();
    again.until("it says so", |v| mailbox(v).is_offline).await;
    assert_eq!(subjects(&again.view()), ["Kept"]);

    server.edit(|s| {
        s.is_down = false;
        s.sam().add(mail("kim@x.org", "Back"))
    });
    let view = shows(&mut again, &["Back", "Kept"]).await;
    assert!(!mailbox(&view).is_offline);
}

#[tokio::test]
async fn pulling_the_list_down_asks_the_server() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    server.edit_quietly(|s| s.sam().add(mail("kim@x.org", "Pulled")));

    app.core.refresh();

    let view = shows(&mut app, &["Pulled"]).await;
    let is_over = |v: &MailView| !mailbox(v).is_refreshing;
    assert!(is_over(&view) || is_over(&app.until("it is over", is_over).await));
}

#[tokio::test]
async fn signing_out_leaves_nothing_on_the_phone() {
    let server = FakeServer::start();
    server.edit(|s| s.sam().add(mail("kim@x.org", "Secret")));
    let mut app = App::signed_in(&server).await;
    shows(&mut app, &["Secret"]).await;
    let phone = app.phone.clone();
    let is_kept = || {
        let files = std::fs::read_dir(&phone.data.0).unwrap().flatten();
        files
            .filter_map(|file| std::fs::read(file.path()).ok())
            .any(|bytes| bytes.windows(6).any(|w| w == b"Secret"))
    };
    assert!(is_kept());

    app.core.sign_out(SAM.to_owned());
    let view = app.until("nobody", |v| v.accounts.is_empty()).await;
    assert_eq!(view.mailbox, None);

    drop(app);
    // Closing the database can still put something in its file.
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(!is_kept());
}

// Places

#[tokio::test]
async fn places_have_their_numbers_and_their_order() {
    let server = FakeServer::start();
    let label = server.edit(|s| {
        let sam = s.sam();
        let trips = sam.add_folder("Trips", None);
        sam.add_folder("Rome", Some(&trips));
        sam.add_folder("Bills", None);
        sam.add(mail("kim@x.org", "Unread"));
        sam.add(mail("kim@x.org", "Read").read());
        sam.add(mail("bad@x.org", "Offer").in_folder(SPAM));
        sam.add_label("Urgent", "red")
    });
    let app = App::signed_in(&server).await;

    let view = app.view();
    let places: Vec<(&str, u32, u32)> = mailbox(&view)
        .places
        .iter()
        .map(|p| (p.title.as_str(), p.depth, p.count))
        .collect();
    assert_eq!(
        places,
        [
            ("Inbox", 0, 1),
            ("Starred", 0, 0),
            ("Drafts", 0, 0),
            ("Sent", 0, 0),
            ("Archive", 0, 0),
            ("Spam", 0, 1),
            ("Trash", 0, 0),
            ("All mail", 0, 0),
            ("Bills", 0, 0),
            ("Trips", 0, 0),
            ("Rome", 1, 0),
        ]
    );
    assert_eq!(mailbox(&view).title, "Inbox");
    assert!(mailbox(&view).places[0].is_active);
    let labels = &mailbox(&view).labels;
    assert_eq!(labels[0].place, format!("l-{label}"));
    assert_eq!(
        (labels[0].name.as_str(), labels[0].color.as_str()),
        ("Urgent", "red")
    );
}

#[tokio::test]
async fn every_place_shows_what_is_in_it() {
    let server = FakeServer::start();
    let (trips, label) = server.edit(|s| {
        let sam = s.sam();
        let (trips, label) = (
            sam.add_folder("Trips", None),
            sam.add_label("Urgent", "red"),
        );
        let marked = sam.add(mail("kim@x.org", "Marked").read());
        sam.change(&marked, |m| {
            m.about["isStarred"] = json!(true);
            m.about["labelIds"] = json!([label]);
        });
        sam.add(mail("kim@x.org", "Kept").in_folder(ARCHIVE));
        sam.add(
            mail("sam@example.com", "Mine")
                .in_folder(SENT)
                .to(&["kim@x.org"]),
        );
        sam.add(mail("bad@x.org", "Offer").in_folder(SPAM));
        sam.add(mail("kim@x.org", "Thrown away").in_folder(TRASH));
        let ticket = sam.add(mail("kim@x.org", "Ticket"));
        sam.change(&ticket, |m| m.about["folderId"] = json!(trips));
        (trips, label)
    });
    let mut app = App::signed_in(&server).await;

    for (place, title, shown) in [
        ("starred", "Starred", vec!["Marked"]),
        ("archive", "Archive", vec!["Kept"]),
        ("sent", "Sent", vec!["Mine"]),
        ("spam", "Spam", vec!["Offer"]),
        ("trash", "Trash", vec!["Thrown away"]),
        ("all", "All mail", vec!["Ticket", "Mine", "Kept", "Marked"]),
        (&format!("f-{trips}"), "Trips", vec!["Ticket"]),
        (&format!("l-{label}"), "Urgent", vec!["Marked"]),
        ("inbox", "Inbox", vec!["Marked"]),
    ] {
        app.core.open_place(place.to_owned());
        let view = app
            .until(place, |v| mailbox(v).place == place && subjects(v) == shown)
            .await;
        assert_eq!(mailbox(&view).title, title);
    }

    app.core.open_place("sent".to_owned());
    let view = shows(&mut app, &["Mine"]).await;
    assert_eq!(row(&view, "Mine").who, "To kim@x.org");

    // It is deleted on another device while it is open.
    app.core.open_place(format!("f-{trips}"));
    shows(&mut app, &["Ticket"]).await;
    server.edit(|s| s.sam().drop_one(&trips));
    app.until("the inbox", |v| mailbox(v).kind == PlaceKind::Inbox)
        .await;
}

#[tokio::test]
async fn only_unread_ones_can_be_shown() {
    let server = FakeServer::start();
    server.edit(|s| {
        s.sam().add(mail("kim@x.org", "Read").read());
        s.sam().add(mail("kim@x.org", "Unread"));
    });
    let mut app = App::signed_in(&server).await;

    app.core.show_unread_only(true);
    shows(&mut app, &["Unread"]).await;
    app.core.show_unread_only(false);
    shows(&mut app, &["Unread", "Read"]).await;
}

#[tokio::test]
async fn a_conversation_is_one_row() {
    let server = FakeServer::start();
    let mut first = String::new();
    server.edit(|s| {
        let sam = s.sam();
        first = sam.add(mail("kim@x.org", "Plans").named("Kim Moss").read());
        let mine = mail("sam@example.com", "Re: Plans").answering(&first);
        sam.add(mine.in_folder(SENT).to(&["kim@x.org"]).read());
        let last = mail("lee@x.org", "Re: Plans").named("Lee Wong");
        sam.add(last.answering(&first).saying("<p>See you</p>"));
        sam.add(
            mail("bad@x.org", "Re: Plans")
                .answering(&first)
                .in_folder(TRASH),
        );
    });
    let app = App::signed_in(&server).await;

    let view = app.view();
    let row = row(&view, "Re: Plans");
    assert_eq!(row.who, "Kim, me, Lee");
    assert_eq!((row.count, row.is_unread), (3, true));
    assert_eq!(row.snippet, "See you");
    assert_eq!(mailbox(&view).rows.len(), 1);
}

#[tokio::test]
async fn a_row_has_the_time_it_is_sorted_by() {
    let server = FakeServer::start();
    server.edit(|s| {
        let sam = s.sam();
        let first = sam.add(mail("kim@x.org", "Plans"));
        sam.add(mail("lee@x.org", "News"));
        let mine = mail("sam@example.com", "Re: Plans").answering(&first);
        sam.add(mine.in_folder(SENT).read());
    });
    let app = App::signed_in(&server).await;

    // An answer of one's own moves nothing up. With its time the list would jump back and forth.
    let view = app.view();
    assert_eq!(subjects(&view), ["News", "Re: Plans"]);
    let rows = &mailbox(&view).rows;
    assert!(rows[0].at > rows[1].at);
}

#[tokio::test]
async fn the_inboxes_of_all_accounts_are_one_list() {
    let server = FakeServer::start();
    server.edit(|s| {
        s.sam().add(mail("a@x.org", "For Sam"));
        s.kim().add(mail("a@x.org", "Hello"));
        s.kim().add(mail("a@x.org", "For Kim"));
    });
    let mut app = App::signed_in(&server).await;
    app.sign_in("kim@example.com").await;
    let view = shows(&mut app, &["For Kim", "Hello"]).await;
    assert_eq!(mailbox(&view).places[0].id, "inboxes");
    assert_eq!(mailbox(&view).rows[0].of, None);

    app.core.open_place("inboxes".to_owned());
    let view = app.until("both", |v| mailbox(v).rows.len() == 3).await;
    assert_eq!(row(&view, "For Sam").of.as_deref(), Some("sam@example.com"));
    assert_eq!(row(&view, "For Kim").of.as_deref(), Some("kim@example.com"));

    // One of each is taken away, and both servers hear of their own.
    let both: Vec<ThreadRef> = ["For Sam", "For Kim"]
        .iter()
        .map(|s| ThreadRef {
            account: row(&view, s).account.clone(),
            thread: row(&view, s).thread.clone(),
        })
        .collect();
    app.core.act(Action::Archive, both, None, None);
    let view = shows(&mut app, &["Hello"]).await;
    assert_eq!(view.notice.unwrap().text, "2 conversations archived.");
    server
        .until("both", |s| {
            let in_archive = |m: &common::mailbox::Mailbox| {
                m.messages.iter().any(|m| m.about["folderId"] == ARCHIVE)
            };
            in_archive(s.sam()) && in_archive(s.kim())
        })
        .await;
    server.assert_understood();
}

// Doing things

#[tokio::test]
async fn a_tap_shows_at_once_and_reaches_the_server() {
    let server = FakeServer::start();
    let (label, trips) = server.edit(|s| {
        (
            s.sam().add_label("Urgent", "red"),
            s.sam().add_folder("Trips", None),
        )
    });
    let id = server.edit(|s| s.sam().add(mail("kim@x.org", "Ticket")));
    let mut app = App::signed_in(&server).await;

    app.core.act(Action::Star, vec![at(&id)], None, None);
    app.until("a star", |v| row(v, "Ticket").is_starred).await;
    app.core.act(Action::Read, vec![at(&id)], None, None);
    app.until("read", |v| {
        !row(v, "Ticket").is_unread && count(v, "inbox") == 0
    })
    .await;
    app.core
        .act(Action::Label, vec![at(&id)], None, Some(label.clone()));
    let view = app
        .until("a label", |v| !row(v, "Ticket").labels.is_empty())
        .await;
    assert_eq!(view.notice, None, "what shows by itself is not said too");

    app.core
        .act(Action::Move, vec![at(&id)], Some(trips.clone()), None);
    let view = shows(&mut app, &[]).await;
    assert_eq!(view.notice.unwrap().text, "Conversation moved.");

    server
        .until("all of it", |s| {
            let about = s.sam().about(&id);
            about["isStarred"] == true
                && about["isRead"] == true
                && about["labelIds"] == json!([label])
                && about["folderId"] == trips
        })
        .await;
    server.assert_understood();
}

#[tokio::test]
async fn what_was_moved_can_be_taken_back() {
    let server = FakeServer::start();
    let (first, second) = server.edit(|s| {
        let sam = s.sam();
        let first = sam.add(mail("kim@x.org", "First"));
        (first, sam.add(mail("kim@x.org", "Second")))
    });
    let mut app = App::signed_in(&server).await;

    for (action, place) in [
        (Action::Archive, ARCHIVE),
        (Action::Trash, TRASH),
        (Action::Spam, SPAM),
    ] {
        app.core
            .act(action, vec![at(&first), at(&second)], None, None);
        let view = shows(&mut app, &[]).await;
        assert!(view.notice.as_ref().unwrap().can_undo);
        server
            .until("away", |s| s.sam().about(&first)["folderId"] == place)
            .await;

        app.core.undo();
        let view = shows(&mut app, &["Second", "First"]).await;
        assert_eq!(view.notice, None);
        server
            .until("back", |s| {
                s.sam().about(&first)["folderId"] == INBOX
                    && s.sam().about(&second)["folderId"] == INBOX
            })
            .await;
    }
    server.assert_understood();
}

#[tokio::test]
async fn a_tap_without_a_network_waits_and_stays() {
    let server = FakeServer::start();
    let id = server.edit(|s| s.sam().add(mail("kim@x.org", "Later")));
    server.edit(|s| s.sam().add(mail("kim@x.org", "Other")));
    let mut app = App::signed_in(&server).await;
    server.edit(|s| s.is_down = true);

    app.core.act(Action::Archive, vec![at(&id)], None, None);
    shows(&mut app, &["Other"]).await;
    let phone = app.phone.clone();
    drop(app);

    // The phone was off in between.
    let mut again = App::on(&server, phone);
    shows(&mut again, &["Other"]).await;
    server.edit(|s| {
        s.is_down = false;
        // The server says it is still in the inbox, in a page that comes first.
        s.sam().change(&id, |m| m.about["isRead"] = json!(true));
    });
    again.core.resume();
    server
        .until("the tap", |s| s.sam().about(&id)["folderId"] == ARCHIVE)
        .await;
    assert_eq!(subjects(&again.view()), ["Other"]);
    server.assert_understood();
}

#[tokio::test]
async fn what_the_server_refuses_is_taken_back_with_words() {
    let server = FakeServer::start();
    let id = server.edit(|s| s.sam().add(mail("kim@x.org", "Stubborn")));
    let mut app = App::signed_in(&server).await;
    server.edit(|s| {
        s.trouble = Some(Box::new(|call| {
            (call.template == "/api/v1/mail/actions").then(|| {
                let detail = "That folder is not there.";
                problem(400, "validation-failed", detail, json!({}))
            })
        }));
    });

    app.core.act(Action::Archive, vec![at(&id)], None, None);

    let view = app
        .until("the reason", |v| {
            v.notice.as_ref().is_some_and(|n| n.is_problem)
        })
        .await;
    assert_eq!(view.notice.unwrap().text, "That folder is not there.");
    shows(&mut app, &["Stubborn"]).await;
}

#[tokio::test]
async fn in_spam_and_trash_only_what_is_there_is_meant() {
    let server = FakeServer::start();
    let (first, offer) = server.edit(|s| {
        let sam = s.sam();
        let first = sam.add(mail("kim@x.org", "Plans"));
        let offer = mail("kim@x.org", "Re: Plans").answering(&first);
        let offer = sam.add(offer.in_folder(TRASH));
        (first, offer)
    });
    let mut app = App::signed_in(&server).await;
    app.core.open_place("trash".to_owned());
    let view = shows(&mut app, &["Re: Plans"]).await;
    assert!(mailbox(&view).can.delete && !mailbox(&view).can.archive);

    app.core.act(Action::Delete, vec![at(&first)], None, None);

    let view = shows(&mut app, &[]).await;
    assert!(!view.notice.unwrap().can_undo, "for good is for good");
    server
        .until("one is gone", |s| s.sam().kept(&offer).is_none())
        .await;
    assert!(server.edit(|s| s.sam().kept(&first).is_some()));
}

#[tokio::test]
async fn archiving_leaves_what_was_sent_where_it_is() {
    let server = FakeServer::start();
    let (first, mine) = server.edit(|s| {
        let first = s.sam().add(mail("kim@x.org", "Plans"));
        let mine = mail("sam@example.com", "Re: Plans").answering(&first);
        (first, s.sam().add(mine.in_folder(SENT).read()))
    });
    let mut app = App::signed_in(&server).await;

    app.core.act(Action::Archive, vec![at(&first)], None, None);

    shows(&mut app, &[]).await;
    server
        .until("the archive", |s| {
            s.sam().about(&first)["folderId"] == ARCHIVE
        })
        .await;
    assert_eq!(
        server.edit(|s| s.sam().about(&mine)["folderId"].clone()),
        SENT
    );
    assert_ne!(DRAFTS, SENT);
}

#[tokio::test]
async fn hostile_text_is_only_text() {
    let server = FakeServer::start();
    let subject = "'; DROP TABLE message; -- <script>alert(1)</script> %_\" OR \"1\"=\"1";
    server.edit(|s| {
        s.sam().add_folder(subject, None);
        s.sam().add(mail("kim@x.org", subject));
        s.sam().add(mail("kim@x.org", "Other"));
    });
    let mut app = App::signed_in(&server).await;

    shows(&mut app, &["Other", subject]).await;
    assert!(
        mailbox(&app.view())
            .places
            .iter()
            .any(|p| p.title == subject)
    );
    app.core.open_place(subject.to_owned());
    app.core.open_place("f-' OR '1'='1".to_owned());
    app.until("the inbox", |v| mailbox(v).place == "inbox")
        .await;
    shows(&mut app, &["Other", subject]).await;
}

#[tokio::test]
async fn a_tap_holds_while_older_news_comes_in() {
    let server = FakeServer::start();
    let id = server.edit(|s| s.sam().add(mail("kim@x.org", "Starred")));
    let mut app = App::signed_in(&server).await;
    shows(&mut app, &["Starred"]).await;
    server.edit(|s| {
        s.trouble = Some(Box::new(|call| {
            if call.template == "/api/v1/mail/changes" {
                std::thread::sleep(Duration::from_millis(200));
            }
            // The star never gets there, so only the phone knows of it.
            (call.template == "/api/v1/mail/actions")
                .then(|| problem(503, "unavailable", "Not now.", json!({})))
        }));
    });

    // The page is on its way, without the star, when somebody taps it.
    server.edit(|s| {
        s.sam()
            .change(&id, |m| m.about["subject"] = json!("Renamed"))
    });
    tokio::time::sleep(Duration::from_millis(60)).await;
    app.core.act(Action::Star, vec![at(&id)], None, None);

    let view = shows(&mut app, &["Renamed"]).await;
    assert!(mailbox(&view).rows[0].is_starred);
}

#[tokio::test]
async fn only_what_is_in_the_open_folder_is_moved() {
    let server = FakeServer::start();
    let (first, filed) = server.edit(|s| {
        let trips = s.sam().add_folder("Trips", None);
        let first = s.sam().add(mail("kim@x.org", "Plans"));
        let filed = mail("kim@x.org", "Re: Plans").answering(&first);
        (first, s.sam().add(filed.in_folder(trips.leak())))
    });
    let mut app = App::signed_in(&server).await;

    app.core.act(Action::Archive, vec![at(&first)], None, None);

    shows(&mut app, &[]).await;
    server
        .until("the archive", |s| {
            s.sam().about(&first)["folderId"] == ARCHIVE
        })
        .await;
    assert_ne!(
        server.edit(|s| s.sam().about(&filed)["folderId"].clone()),
        ARCHIVE
    );
}

#[tokio::test]
async fn archiving_from_all_mail_leaves_what_was_sent() {
    let server = FakeServer::start();
    let (first, mine) = server.edit(|s| {
        let first = s.sam().add(mail("kim@x.org", "Plans"));
        let mine = mail("sam@example.com", "Re: Plans").answering(&first);
        (first, s.sam().add(mine.in_folder(SENT).read()))
    });
    let mut app = App::signed_in(&server).await;
    app.core.open_place("all".to_owned());
    app.until("all mail", |v| mailbox(v).place == "all").await;

    app.core.act(Action::Archive, vec![at(&first)], None, None);

    server
        .until("the archive", |s| {
            s.sam().about(&first)["folderId"] == ARCHIVE
        })
        .await;
    assert_eq!(
        server.edit(|s| s.sam().about(&mine)["folderId"].clone()),
        SENT
    );
}

#[tokio::test]
async fn a_list_says_when_the_server_is_gone_and_back() {
    let server = FakeServer::start();
    server.edit(|s| s.sam().add(mail("kim@x.org", "Here")));
    let mut app = App::signed_in(&server).await;
    shows(&mut app, &["Here"]).await;

    server.edit_quietly(|s| s.is_down = true);
    app.core.refresh();
    let view = app.until("no server", |v| mailbox(v).is_offline).await;
    assert_eq!(subjects(&view), ["Here"]);
    server.edit_quietly(|s| s.is_down = false);
    app.until("the server", |v| !mailbox(v).is_offline).await;
}
