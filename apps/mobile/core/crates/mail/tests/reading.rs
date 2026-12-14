//! Opening conversations and letters, their files, and searching (E164).

mod common;

use common::mailbox::{INBOX, SENT, SPAM, TRASH, mail};
use common::{App, FakeServer, SAM};
use runova_mail::acts::Action;
use runova_mail::letter::Paper;
use runova_mail::letters::MailError;
use runova_mail::mailbox::ThreadRef;
use runova_mail::view::{FileKind, LetterView, MailView, ReaderView, SearchView};
use serde_json::{Value, json};

fn at(thread: &str) -> ThreadRef {
    ThreadRef {
        account: SAM.to_owned(),
        thread: thread.to_owned(),
    }
}

fn reader(view: &MailView) -> &ReaderView {
    view.reader.as_ref().expect("a conversation is open")
}

fn found(view: &MailView) -> &SearchView {
    view.search.as_ref().expect("somebody searches")
}

fn ids(view: &ReaderView) -> Vec<&str> {
    view.letters.iter().map(|l| l.id.as_str()).collect()
}

fn opens(view: &ReaderView) -> Vec<bool> {
    view.letters.iter().map(|l| l.opens).collect()
}

async fn open(app: &mut App, thread: &str) -> MailView {
    app.core.open_thread(at(thread));
    app.until("the conversation", |v| {
        v.reader
            .as_ref()
            .is_some_and(|r| r.thread == thread && !r.is_loading)
    })
    .await
}

fn paper() -> Paper {
    Paper {
        is_dark: false,
        ink: "#111".to_owned(),
        link: "#00f".to_owned(),
    }
}

async fn letter(app: &App, id: &str) -> Result<LetterView, MailError> {
    app.core
        .letter(SAM.to_owned(), id.to_owned(), paper(), false)
        .await
}

fn picture(index: i64) -> Value {
    json!({
        "index": index, "fileName": "logo.png", "contentType": "image/png", "size": 4,
        "contentId": "logo", "inline": true,
    })
}

#[tokio::test]
async fn opening_a_conversation_reads_it() {
    let server = FakeServer::start();
    let (first, mine, last) = server.edit(|s| {
        let sam = s.sam();
        let first = sam.add(mail("kim@x.org", "Plans").named("Kim Moss").read());
        let mine = mail("sam@example.com", "Re: Plans").answering(&first);
        let mine = sam.add(mine.in_folder(SENT).to(&["kim@x.org", "lee@x.org"]).read());
        let last = mail("kim@x.org", "Re: Plans").answering(&first);
        (
            first.clone(),
            mine,
            sam.add(last.to(&["sam@example.com", "lee@x.org"])),
        )
    });
    let mut app = App::signed_in(&server).await;

    let view = open(&mut app, &first).await;

    let reader = reader(&view);
    assert_eq!(reader.subject, "Plans");
    assert_eq!(ids(reader), [first.as_str(), &mine, &last]);
    assert_eq!(opens(reader), [false, false, true]);
    assert_eq!(reader.letters[0].from.name, "Kim Moss");
    assert!(reader.letters[1].from.is_me);
    assert_eq!(reader.letters[2].to, "me, lee");
    assert_eq!(reader.answers.as_deref(), Some(last.as_str()));
    assert!(reader.can.archive);
    app.until("read", |v| {
        v.mailbox.as_ref().is_some_and(|m| !m.rows[0].is_unread)
    })
    .await;
    server
        .until("that it was read", |s| {
            s.sam().about(&last)["isRead"] == true
        })
        .await;

    // One more comes in while somebody looks.
    let next = server.edit(|s| {
        s.sam()
            .add(mail("lee@x.org", "Re: Plans").answering(&first))
    });
    let view = app.until("the next one", |v| reader_has(v, &next)).await;
    assert!(self::reader(&view).letters[3].opens);
    server
        .until("that it was read too", |s| {
            s.sam().about(&next)["isRead"] == true
        })
        .await;
    server.assert_understood();
}

fn reader_has(view: &MailView, id: &str) -> bool {
    let letters = view.reader.iter().flat_map(|r| &r.letters);
    letters.into_iter().any(|l| l.id == id && l.is_read)
}

#[tokio::test]
async fn what_was_thrown_away_is_shown_when_asked_for() {
    let server = FakeServer::start();
    let (first, gone) = server.edit(|s| {
        let first = s.sam().add(mail("kim@x.org", "Plans"));
        let gone = mail("kim@x.org", "Re: Plans").answering(&first);
        (first, s.sam().add(gone.in_folder(TRASH)))
    });
    let mut app = App::signed_in(&server).await;

    let view = open(&mut app, &first).await;
    assert_eq!(
        (ids(reader(&view)), reader(&view).elsewhere),
        (vec![first.as_str()], 1)
    );
    app.core.show_elsewhere();
    app.until("both", |v| reader(v).letters.len() == 2).await;

    app.core.open_place("trash".to_owned());
    app.until("the trash", |v| v.reader.is_none()).await;
    let view = open(&mut app, &first).await;
    assert_eq!(ids(reader(&view)), [gone.as_str()]);
    assert!(reader(&view).can.restore);
}

#[tokio::test]
async fn the_next_conversation_is_one_swipe_away() {
    let server = FakeServer::start();
    let all: Vec<String> = server.edit(|s| {
        ["A", "B", "C"]
            .iter()
            .map(|subject| s.sam().add(mail("kim@x.org", subject)))
            .collect()
    });
    let mut app = App::signed_in(&server).await;

    let view = open(&mut app, &all[1]).await;
    assert_eq!(reader(&view).newer.as_deref(), Some(all[2].as_str()));
    assert_eq!(reader(&view).older.as_deref(), Some(all[0].as_str()));
    let view = open(&mut app, &all[2]).await;
    assert_eq!(reader(&view).newer, None);

    // Taking it away closes it.
    app.core.act(Action::Archive, vec![at(&all[2])], None, None);
    app.until("the list", |v| v.reader.is_none()).await;
    // And so does somebody else who deletes it.
    open(&mut app, &all[0]).await;
    server.edit(|s| s.sam().remove(&all[0]));
    app.until("the list again", |v| v.reader.is_none()).await;
}

#[tokio::test]
async fn one_letter_can_be_marked_and_thrown_away() {
    let server = FakeServer::start();
    let (first, last) = server.edit(|s| {
        let first = s.sam().add(mail("kim@x.org", "Plans"));
        let last = mail("kim@x.org", "Re: Plans").answering(&first);
        (first, s.sam().add(last))
    });
    let mut app = App::signed_in(&server).await;
    open(&mut app, &first).await;

    app.core
        .act_on_letter(SAM.to_owned(), last.clone(), Action::Star);
    app.until("a star", |v| reader(v).letters[1].is_starred)
        .await;
    app.core
        .act_on_letter(SAM.to_owned(), last.clone(), Action::Trash);
    let view = app
        .until("one is left", |v| {
            v.reader.as_ref().is_some_and(|r| r.letters.len() == 1)
        })
        .await;
    assert_eq!(view.notice.unwrap().text, "Message moved to the trash.");
    app.core
        .act_on_letter(SAM.to_owned(), first.clone(), Action::Trash);
    app.until("nothing is left", |v| v.reader.is_none()).await;
    app.core.undo();
    server
        .until("the first is back", |s| {
            s.sam().about(&first)["folderId"] == INBOX && s.sam().about(&last)["folderId"] == TRASH
        })
        .await;

    // Unread closes it, as it would be read again at once.
    open(&mut app, &first).await;
    app.core
        .act_on_letter(SAM.to_owned(), first.clone(), Action::Unread);
    app.until("unread", |v| {
        v.reader.is_none() && v.mailbox.as_ref().is_some_and(|m| m.rows[0].is_unread)
    })
    .await;
    server.assert_understood();
}

// Letters

#[tokio::test]
async fn a_letter_is_drawn_and_kept() {
    let server = FakeServer::start();
    let id = server.edit(|s| {
        let html =
            "<p>Hello</p><img src=\"cid:logo\"><img src=\"https://x.org/a.png\" alt=\"Shop\">";
        let plan = json!({
            "index": 1, "fileName": "plan.pdf", "contentType": "application/pdf", "size": 9,
            "contentId": null, "inline": false,
        });
        let more = json!({ "cc": [{ "name": "Lee", "address": "lee@x.org" }],
            "attachments": [picture(0), plan] });
        s.sam()
            .add(mail("kim@x.org", "Plans").saying(html).with(more))
    });
    let mut app = App::signed_in(&server).await;

    let view = letter(&app, &id).await.unwrap();

    assert_eq!(view.subject, "Plans");
    assert_eq!(view.cc[0].name, "Lee");
    assert!(view.has_hidden_pictures);
    assert!(
        view.document
            .contains(&format!("runova-mail://file/{SAM}/{id}/0"))
    );
    assert!(!view.document.contains("https://x.org/a.png"));
    assert_eq!(
        view.files.len(),
        1,
        "a picture in the text is no file below it"
    );
    assert_eq!(
        (view.files[0].name.as_str(), view.files[0].kind),
        ("plan.pdf", FileKind::Pdf)
    );

    let shown = app
        .core
        .letter(SAM.to_owned(), id.clone(), paper(), true)
        .await
        .unwrap();
    assert!(shown.document.contains("https://x.org/a.png"));
    assert!(!shown.has_hidden_pictures);

    // From now on for this sender, without asking.
    app.core.set_pictures_from("Kim@x.org ".to_owned(), true);
    app.until("the choice", |v| {
        v.preferences.pictures_from == ["kim@x.org"]
    })
    .await;
    assert!(!letter(&app, &id).await.unwrap().has_hidden_pictures);

    // Once when it was opened, and maybe once at the same moment by the app itself.
    let fetched = format!("GET /api/v1/mail/messages/{id}?");
    assert!(server.count(&fetched) <= 2, "one copy does for all");
    server.edit(|s| s.is_down = true);
    assert!(letter(&app, &id).await.is_ok(), "it is on the phone");
    server.assert_understood();
}

#[tokio::test]
async fn spam_is_shown_with_a_warning_and_without_pictures() {
    let server = FakeServer::start();
    let id = server.edit(|s| {
        let offer = mail("bad@x.org", "Offer").in_folder(SPAM);
        let id = s
            .sam()
            .add(offer.saying("<img src=\"https://x.org/a.png\" alt=\"a\">"));
        s.sam().change(&id, |m| {
            m.about["spamReasons"] = json!(["misleadingLink", "other"])
        });
        id
    });
    let mut app = App::signed_in(&server).await;
    app.core.set_loads_pictures(true);
    app.until("the choice", |v| v.preferences.loads_pictures)
        .await;

    let view = letter(&app, &id).await.unwrap();

    assert!(view.has_hidden_pictures);
    assert_eq!(
        view.warning.as_deref(),
        Some("This is in spam. A link in it leads somewhere else than it says.")
    );
}

#[tokio::test]
async fn what_became_of_a_letter_is_looked_up_each_time() {
    let server = FakeServer::start();
    let id = server.edit(|s| {
        let mine = mail("sam@example.com", "Hi").in_folder(SENT);
        s.sam().add(mine.to(&["kim@x.org"]))
    });
    let app = App::signed_in(&server).await;
    assert!(!letter(&app, &id).await.unwrap().is_delivered);

    let say = |state: &'static str, detail: Value| {
        server.edit(|s| {
            s.sam().change(&id, |m| {
                m.letter["deliveries"] = json!([
                    { "address": "kim@x.org", "state": state, "detail": detail, "at": 1 }
                ]);
            });
        });
    };
    say("delivered", Value::Null);
    assert!(letter(&app, &id).await.unwrap().is_delivered);
    say("bounced", json!("No such person."));
    let view = letter(&app, &id).await.unwrap();
    assert_eq!(view.failures[0].text, "came back: No such person.");
}

#[tokio::test]
async fn the_newest_letters_are_fetched_before_anybody_asks() {
    let server = FakeServer::start();
    let id = server.edit(|s| s.sam().add(mail("kim@x.org", "Early")));
    let app = App::signed_in(&server).await;

    let fetched = format!("GET /api/v1/mail/messages/{id}?");
    server
        .until("a fetch", |s| {
            s.calls.iter().any(|c| c.starts_with(&fetched))
        })
        .await;
    // Kept a moment after the answer came.
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    server.edit(|s| s.is_down = true);

    assert!(letter(&app, &id).await.unwrap().document.contains("Early"));
}

#[tokio::test]
async fn a_letter_that_is_gone_says_so() {
    let server = FakeServer::start();
    let app = App::signed_in(&server).await;

    let MailError::Refused { text, slug, .. } =
        letter(&app, "e0000000-0000-4000-8000-999999999999")
            .await
            .unwrap_err();

    assert_eq!(slug, "not-found");
    assert_eq!(text, "That message is not in your mailbox.");
}

// Files

#[tokio::test]
async fn a_file_comes_to_the_phone_once() {
    let server = FakeServer::start();
    let id = server.edit(|s| {
        let file = json!({ "attachments": [{
            "index": 0, "fileName": "../../plan.pdf", "contentType": "application/pdf",
            "size": 9, "contentId": null, "inline": false,
        }] });
        s.sam().add(mail("kim@x.org", "Plans").with(file))
    });
    let app = App::signed_in(&server).await;

    for _ in 0..2 {
        let file = app.core.file(SAM.to_owned(), id.clone(), 0).await.unwrap();
        assert_eq!(file.name, "plan.pdf");
        assert!(std::path::Path::new(&file.path).starts_with(app.phone.data.0.join("files")));
        let bytes = std::fs::read_to_string(&file.path).unwrap();
        assert_eq!(bytes, format!("\"file 0 of {id}\""));
    }
    let path = format!("GET /api/v1/mail/messages/{id}/attachments/0");
    assert_eq!(server.count(&path), 1);

    let original = app.core.original(SAM.to_owned(), id.clone()).await.unwrap();
    assert_eq!(original.name, "Plans.eml");
    assert_eq!(original.content_type, "message/rfc822");
    assert!(app.core.file(SAM.to_owned(), id, 7).await.is_err());
    assert!(
        app.core
            .original("../x".to_owned(), "..".to_owned())
            .await
            .is_err()
    );
    server.assert_understood();
}

// Searching

#[tokio::test]
async fn a_search_answers_from_the_phone_and_then_from_the_server() {
    let server = FakeServer::start();
    server.edit(|s| {
        s.sam()
            .add(mail("kim@x.org", "Rome").saying("<p>The train</p>"));
        s.sam()
            .add(mail("lee@x.org", "Lunch").saying("<p>Pizza in rome</p>"));
        s.sam().add(mail("lee@x.org", "Other"));
    });
    let mut app = App::signed_in(&server).await;

    app.core.search(String::new());
    let view = app.until("an empty search", |v| v.search.is_some()).await;
    assert!(found(&view).rows.is_empty() && !found(&view).is_searching);

    app.core.search("rome".to_owned());
    let view = app
        .until("everything", |v| {
            found(v).text == "rome" && !found(v).is_searching
        })
        .await;
    let subjects: Vec<&str> = found(&view)
        .rows
        .iter()
        .map(|r| r.subject.as_str())
        .collect();
    assert_eq!(subjects, ["Lunch", "Rome"]);
    assert!(!found(&view).is_phone_only);

    app.core.search("from:kim".to_owned());
    app.until("the phone alone", |v| {
        found(v).text == "from:kim" && found(v).rows.len() == 1
    })
    .await;

    app.core.close_search();
    app.until("the list", |v| v.search.is_none()).await;
    server.assert_understood();
}

#[tokio::test]
async fn without_a_network_the_phone_searches_alone() {
    let server = FakeServer::start();
    server.edit(|s| s.sam().add(mail("kim@x.org", "Rome")));
    let mut app = App::signed_in(&server).await;
    server.edit(|s| s.is_down = true);

    app.core.search("rom".to_owned());

    let view = app
        .until("it says so", |v| {
            v.search.as_ref().is_some_and(|s| s.is_phone_only)
        })
        .await;
    assert_eq!(found(&view).rows.len(), 1);
}

#[tokio::test]
async fn what_only_the_server_has_can_be_opened() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    app.core.pause();
    let id = server.edit_quietly(|s| s.sam().add(mail("kim@x.org", "Unseen").named("Kim Moss")));

    app.core.search("unseen".to_owned());
    let view = app
        .until("the server's find", |v| {
            v.search.as_ref().is_some_and(|s| !s.rows.is_empty())
        })
        .await;
    assert_eq!(found(&view).rows[0].who, "Kim Moss");
    assert!(found(&view).rows[0].is_unread);

    let view = open(&mut app, &id).await;
    assert_eq!(ids(reader(&view)), [id.as_str()]);
}

#[tokio::test]
async fn a_conversation_that_is_nowhere_says_why() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;

    let view = open(&mut app, "e0000000-0000-4000-8000-999999999999").await;

    let why = "That conversation is not in your mailbox.";
    assert_eq!(reader(&view).problem.as_deref(), Some(why));

    // News about something else does not close it.
    server.edit(|s| s.sam().add(mail("kim@x.org", "Other")));
    let view = app
        .until("the other", |v| {
            v.mailbox.as_ref().is_some_and(|m| !m.rows.is_empty())
        })
        .await;
    assert_eq!(reader(&view).problem.as_deref(), Some(why));
}

#[tokio::test]
async fn a_hostile_search_finds_only_what_it_names() {
    let server = FakeServer::start();
    let subject = "100%_sure' OR '1'='1\"; DROP TABLE message; --";
    server.edit(|s| {
        s.sam().add(mail("kim@x.org", subject));
        s.sam().add(mail("kim@x.org", "Harmless"));
    });
    let mut app = App::signed_in(&server).await;
    server.edit(|s| s.is_down = true);

    for (text, finds) in [
        (subject, 1),
        ("'; DROP TABLE message; --", 1),
        // No word at all, so there is nothing to leave out. The server reads it the same way.
        ("%", 2),
        ("\" OR 2=2", 0),
        ("in:\"' OR '1'='1\"", 0),
        ("label:%", 0),
        ("harmless", 1),
    ] {
        app.core.search(text.to_owned());
        let view = app
            .until(text, |v| {
                v.search
                    .as_ref()
                    .is_some_and(|s| s.text == text && s.is_phone_only)
            })
            .await;
        assert_eq!(found(&view).rows.len(), finds, "{text}");
    }
    assert_eq!(app.view().mailbox.unwrap().rows.len(), 2);
}

#[tokio::test]
async fn the_last_words_typed_are_what_is_found() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    app.core.pause();
    server.edit_quietly(|s| {
        s.sam().add(mail("kim@x.org", "Apples"));
        s.sam().add(mail("kim@x.org", "Bananas"));
        s.trouble = Some(Box::new(|call| {
            if call.target.contains("apples") {
                std::thread::sleep(std::time::Duration::from_millis(250));
            }
            None
        }));
    });

    app.core.search("apples".to_owned());
    tokio::time::sleep(std::time::Duration::from_millis(80)).await;
    app.core.search("bananas".to_owned());
    app.until("bananas", |v| {
        v.search.as_ref().is_some_and(|s| s.rows.len() == 1)
    })
    .await;
    tokio::time::sleep(std::time::Duration::from_millis(350)).await;

    assert_eq!(found(&app.view()).rows[0].subject, "Bananas");
}
