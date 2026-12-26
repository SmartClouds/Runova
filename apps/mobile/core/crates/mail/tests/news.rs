//! What a notification says about new mail, and what its buttons do (E167).

mod common;

use common::mailbox::{ARCHIVE, INBOX, SENT, SPAM, TRASH, mail};
use common::{App, FakeServer, KIM, SAM, Signed, Vault, problem};
use runova_mail::accounts::{tag_of, tone};
use runova_mail::acts::Action;
use runova_mail::letter::Paper;
use runova_mail::letters::MailError;
use runova_mail::news::{MailNews, NewLetter, News, ReplyState};
use serde_json::json;
use std::sync::Arc;
use std::time::Duration;

fn text_of(error: MailError) -> String {
    let MailError::Refused { text, .. } = error;
    text
}

fn subjects(news: &News) -> Vec<&str> {
    news.letters
        .iter()
        .map(|one| one.subject.as_str())
        .collect()
}

/// An app that has seen all the mail there is, and went to sleep.
async fn asleep(server: &FakeServer) -> App {
    let app = App::signed_in(server).await;
    app.core.pause();
    app
}

async fn look(app: &App) -> News {
    app.core.news(tag_of(SAM)).await.unwrap()
}

/// Opens a letter until it is on the phone. It is only kept once the list has caught up with it, and
/// from then on it opens without a word to the server.
async fn keep(app: &App, server: &FakeServer, id: &str) {
    let path = format!("GET /api/v1/mail/messages/{id}?");
    for _ in 0..1_000 {
        let asked = server.count(&path);
        let paper = Paper {
            ink: "#111".to_owned(),
            link: "#00f".to_owned(),
            is_dark: false,
        };
        app.core
            .letter(SAM.to_owned(), id.to_owned(), paper, false)
            .await
            .unwrap();
        if server.count(&path) == asked {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("the letter was never kept")
}

/// What the notification extension of iOS has: the sign-ins, and nothing else of the app.
fn extension(server: &FakeServer, vault: &Arc<Vault>) -> Arc<MailNews> {
    let url = server.url.clone();
    MailNews::start(vault.clone(), Arc::new(move |_| url.clone())).unwrap()
}

#[tokio::test]
async fn a_new_letter_is_told_once() {
    let server = FakeServer::start();
    server.edit(|s| s.sam().add(mail("old@example.org", "Old")));
    let app = asleep(&server).await;
    let id = server.edit(|s| {
        s.sam().add(
            mail("noor@example.org", "The keys")
                .named("Noor Haddad")
                .saying("<p>They are   in the <b>box</b>.</p>"),
        )
    });

    let news = look(&app).await;

    assert_eq!(news.account, SAM);
    assert_eq!(news.email, "sam@example.com");
    assert!(news.is_only_account);
    // The old one was never read either.
    assert_eq!(news.badge, 2);
    let [one] = news.letters.as_slice() else {
        panic!("{:?}", news.letters);
    };
    assert_eq!(
        (one.message.as_str(), one.sender.as_str()),
        (id.as_str(), "Noor Haddad")
    );
    assert_eq!(one.address, "noor@example.org");
    assert_eq!(
        (one.initials.as_str(), one.tone),
        ("NH", tone("noor@example.org"))
    );
    assert_eq!(
        (one.subject.as_str(), one.preview.as_str()),
        ("The keys", "They are in the box .")
    );
    assert_eq!(look(&app).await.letters, Vec::<NewLetter>::new());
    server.assert_understood();
}

#[tokio::test]
async fn a_burst_is_told_as_the_letters_it_was() {
    let server = FakeServer::start();
    let app = asleep(&server).await;
    server.edit(|s| {
        let first = s.sam().add(mail("noor@example.org", "Keys"));
        let thread = s.sam().about(&first)["threadId"]
            .as_str()
            .unwrap()
            .to_owned();
        s.sam().add(mail("shop@example.org", "Your order"));
        s.sam()
            .add(mail("lee@example.org", "Re: Keys").answering(&thread));
        s.sam().add(mail("spam@example.net", "Win").in_folder(SPAM));
        s.sam()
            .add(mail("list@example.org", "Digest").in_folder(ARCHIVE));
    });

    // One for a conversation, by its newest letter, and the newest first.
    assert_eq!(subjects(&look(&app).await), ["Re: Keys", "Your order"]);
}

#[tokio::test]
async fn many_at_once_are_not_a_wall_of_them() {
    let server = FakeServer::start();
    let app = asleep(&server).await;
    server.edit(|s| {
        for number in 0..9 {
            s.sam()
                .add(mail("noor@example.org", &format!("Letter {number}")));
        }
    });

    let news = look(&app).await;
    assert_eq!((news.letters.len(), news.more), (5, 4));
    assert_eq!(subjects(&look(&app).await), Vec::<&str>::new());
}

#[tokio::test]
async fn what_was_read_elsewhere_is_no_news() {
    let server = FakeServer::start();
    let app = asleep(&server).await;
    server.edit(|s| s.sam().add(mail("noor@example.org", "Keys").read()));

    let news = look(&app).await;
    assert_eq!((news.letters.len(), news.badge), (0, 0));
}

#[tokio::test]
async fn what_came_while_the_app_was_open_is_no_news() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    server.edit(|s| s.sam().add(mail("noor@example.org", "Seen")));
    app.until("the letter", |v| {
        v.mailbox.as_ref().is_some_and(|m| !m.rows.is_empty())
    })
    .await;
    app.core.pause();

    assert_eq!(look(&app).await.letters, Vec::<NewLetter>::new());
}

#[tokio::test]
async fn what_is_on_the_screen_is_not_told() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    server.edit_quietly(|s| s.sam().add(mail("noor@example.org", "Keys")));
    assert_eq!(look(&app).await.letters, Vec::<NewLetter>::new());

    // Somebody who reads their other mail hears of it.
    app.sign_in("kim@example.com").await;
    server.edit_quietly(|s| s.sam().add(mail("noor@example.org", "More keys")));
    assert_eq!(subjects(&look(&app).await), ["More keys"]);
}

#[tokio::test]
async fn two_pushes_at_once_tell_it_once() {
    let server = FakeServer::start();
    let app = asleep(&server).await;
    server.edit(|s| s.sam().add(mail("noor@example.org", "Keys")));
    let (one, other) = tokio::join!(look(&app), look(&app));
    assert_eq!(one.letters.len() + other.letters.len(), 1);

    server.edit(|s| s.sam().add(mail("noor@example.org", "More keys")));
    let news = extension(&server, &app.vault);
    let (one, other) = tokio::join!(news.look(tag_of(SAM)), news.look(tag_of(SAM)));
    assert_eq!(one.unwrap().letters.len() + other.unwrap().letters.len(), 1);
}

#[tokio::test]
async fn an_extension_tells_the_same_without_the_database() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    app.sign_in("kim@example.com").await;
    server.edit_quietly(|s| {
        s.sam().add(mail("noor@example.org", "Keys"));
    });
    let news = extension(&server, &app.vault);

    assert_eq!(news.look("someone-else".to_owned()).await, None);
    let found = news.look(tag_of(SAM)).await.unwrap();
    assert_eq!(subjects(&found), ["Keys"]);
    assert!(!found.is_only_account);
    // The app knows that it was told.
    assert!(look(&app).await.letters.is_empty());
}

#[tokio::test]
async fn an_old_mailbox_is_no_news() {
    let server = FakeServer::start();
    server.edit(|s| {
        s.sam().add(mail("a@example.org", "First"));
        s.sam().add(mail("b@example.org", "Second"));
    });
    let app = asleep(&server).await;
    let extension = extension(&server, &app.vault);
    let news = extension.look(tag_of(SAM)).await;
    assert_eq!(subjects(&news.unwrap()), Vec::<&str>::new());

    // The app goes away first. A sync of its own that is still on its way would note what it saw
    // again, right after the extension was made to forget.
    let vault = app.vault.clone();
    drop(app);

    // Whoever does not know what was seen says only what came last.
    vault.0.lock().unwrap().remove("news");
    let news = extension.look(tag_of(SAM)).await;
    assert_eq!(subjects(&news.unwrap()), ["Second"]);
}

#[tokio::test]
async fn nothing_is_told_without_an_answer() {
    let server = FakeServer::start();
    let app = asleep(&server).await;
    server.edit(|s| {
        s.sam().add(mail("noor@example.org", "Keys"));
        s.is_down = true;
    });
    let news = look(&app).await;
    assert!(!news.has_answer && news.letters.is_empty());
    assert_eq!((news.email.as_str(), news.badge), ("sam@example.com", 0));
    let news = extension(&server, &app.vault).look(tag_of(SAM)).await;
    assert!(!news.unwrap().has_answer);

    server.edit(|s| s.is_down = false);
    assert_eq!(subjects(&look(&app).await), ["Keys"]);
}

#[tokio::test]
async fn two_that_refresh_at_once_both_stay_signed_in() {
    let server = FakeServer::start();
    let app = asleep(&server).await;
    server.edit(common::State::expire);
    // The answer of the extension arrives while the one to the app is on its way, and is the later one.
    let vault = app.vault.clone();
    let later = json!({ "access": "later", "refresh": "refresh-later", "expires_at": i64::MAX });
    server.edit(|s| {
        s.sessions.push(Signed {
            person: SAM.to_owned(),
            access: "later".to_owned(),
            refresh: "refresh-later".to_owned(),
            before: String::new(),
        });
        s.trouble = Some(Box::new(move |call| {
            if call.template == "/api/v1/auth/refresh" {
                let mut there = vault.0.lock().unwrap();
                there.insert(format!("tokens:{SAM}"), later.to_string());
            }
            None
        }));
    });

    assert!(app.core.news(tag_of(SAM)).await.is_some());

    let there = app.vault.0.lock().unwrap()[&format!("tokens:{SAM}")].clone();
    assert!(there.contains("refresh-later"), "{there}");
}

// The buttons

/// A conversation with a letter that came, one that was sent, and another that came.
fn talk(server: &FakeServer) -> (String, [String; 3]) {
    server.edit(|s| {
        let first = s.sam().add(mail("noor@example.org", "Keys").read());
        let thread = s.sam().about(&first)["threadId"]
            .as_str()
            .unwrap()
            .to_owned();
        let mine = mail("sam@example.com", "Re: Keys");
        let mine = s.sam().add(mine.answering(&thread).in_folder(SENT).read());
        let last = s
            .sam()
            .add(mail("noor@example.org", "Re: Keys").answering(&thread));
        (thread, [first, mine, last])
    })
}

fn place(server: &FakeServer, id: &str) -> String {
    server.edit(|s| s.sam().about(id)["folderId"].as_str().unwrap().to_owned())
}

fn is_read(server: &FakeServer, id: &str) -> bool {
    server.edit(|s| s.sam().about(id)["isRead"] == true)
}

#[tokio::test]
async fn a_button_puts_the_conversation_away() {
    let server = FakeServer::start();
    let app = asleep(&server).await;
    let (_, [first, mine, last]) = talk(&server);
    let letter = look(&app).await.letters.remove(0);

    app.core
        .act_on_news(letter.clone(), Action::Read)
        .await
        .unwrap();
    assert!(is_read(&server, &last));
    app.core
        .act_on_news(letter.clone(), Action::Archive)
        .await
        .unwrap();
    let places = [&first, &mine, &last].map(|id| place(&server, id));
    assert_eq!(places, [ARCHIVE, SENT, ARCHIVE]);
    server.assert_understood();
}

#[tokio::test]
async fn the_trash_takes_the_whole_conversation() {
    let server = FakeServer::start();
    let app = asleep(&server).await;
    let (_, [first, _, last]) = talk(&server);
    let letter = look(&app).await.letters.remove(0);

    app.core.act_on_news(letter, Action::Trash).await.unwrap();

    assert_eq!([&first, &last].map(|id| place(&server, id)), [TRASH, TRASH]);
}

#[tokio::test]
async fn a_button_without_a_connection_is_done_later() {
    let server = FakeServer::start();
    let app = asleep(&server).await;
    let (_, [_, _, last]) = talk(&server);
    let letter = look(&app).await.letters.remove(0);
    server.edit(|s| s.is_down = true);

    app.core.act_on_news(letter, Action::Archive).await.unwrap();
    assert_eq!(place(&server, &last), INBOX);

    server.edit(|s| s.is_down = false);
    app.core.resume();
    let id = last.clone();
    server
        .until("that it was archived", move |s| {
            s.sam().about(&id)["folderId"] == ARCHIVE
        })
        .await;
}

#[tokio::test]
async fn a_refusal_is_said() {
    let server = FakeServer::start();
    let app = asleep(&server).await;
    talk(&server);
    let letter = look(&app).await.letters.remove(0);
    server.edit(|s| {
        s.trouble = Some(Box::new(|call| {
            (call.template == "/api/v1/mail/actions")
                .then(|| problem(403, "forbidden", "Not yours.", json!({})))
        }));
    });

    let refused = app.core.act_on_news(letter, Action::Trash).await;
    assert_eq!(text_of(refused.unwrap_err()), "Not yours.");
}

#[tokio::test]
async fn an_answer_goes_out_as_a_letter() {
    let server = FakeServer::start();
    let app = asleep(&server).await;
    let (_, [_, _, last]) = talk(&server);
    let letter = look(&app).await.letters.remove(0);

    let answered = app
        .core
        .reply_to_news(letter, "Found them,\nthank you <3".to_owned())
        .await
        .unwrap();

    assert_eq!(answered, ReplyState::Sent);
    assert!(is_read(&server, &last));
    server.edit(|s| {
        let sent = s.sam().messages.last().unwrap();
        let body = &sent.draft.as_ref().unwrap().body;
        assert_eq!(sent.about["sendState"], "scheduled");
        assert_eq!(body["answersId"], last);
        assert_eq!(body["subject"], "Re: Keys");
        assert_eq!(body["to"][0]["address"], "noor@example.org");
        let html = body["html"].as_str().unwrap();
        assert!(html.contains("thank you &lt;3"), "{html}");
        assert!(
            html.contains("<p>Sam</p>") && html.contains("blockquote"),
            "{html}"
        );
    });
    // The app did nothing that it would have to take back or talk about.
    assert_eq!(app.view().notice, None);
    server.assert_understood();
}

#[tokio::test]
async fn an_answer_without_a_connection_stays_a_draft() {
    let server = FakeServer::start();
    let mut app = asleep(&server).await;
    talk(&server);
    let letter = look(&app).await.letters.remove(0);
    server.edit(|s| s.is_down = true);

    let answered = app
        .core
        .reply_to_news(letter, "Found them".to_owned())
        .await;

    assert_eq!(answered.unwrap(), ReplyState::Draft);
    server.edit(|s| s.is_down = false);
    app.core.resume();
    app.core.open_place("drafts".to_owned());
    let view = app
        .until("the draft", |v| {
            v.mailbox.as_ref().is_some_and(|m| {
                m.kind == runova_mail::view::PlaceKind::Drafts && !m.rows.is_empty()
            })
        })
        .await;
    assert_eq!(view.mailbox.unwrap().rows[0].subject, "Re: Keys");
    // It is only sent when somebody does that.
    server.edit(|s| assert!(s.calls.iter().all(|c| !c.ends_with("/send"))));
}

#[tokio::test]
async fn an_answer_to_a_letter_that_is_here_goes_out_later() {
    let server = FakeServer::start();
    let app = asleep(&server).await;
    let (_, [_, _, last]) = talk(&server);
    let letter = look(&app).await.letters.remove(0);
    keep(&app, &server, &last).await;
    server.edit(|s| s.is_down = true);

    let answered = app
        .core
        .reply_to_news(letter, "Found them".to_owned())
        .await;

    assert_eq!(answered.unwrap(), ReplyState::Waiting);
    server.edit(|s| s.is_down = false);
    app.core.resume();
    server
        .until("the answer", |s| {
            s.calls.iter().any(|c| c.ends_with("/send"))
        })
        .await;
}

#[tokio::test]
async fn an_answer_the_server_refuses_says_why() {
    let server = FakeServer::start();
    let app = asleep(&server).await;
    talk(&server);
    let letter = look(&app).await.letters.remove(0);
    server.edit(|s| {
        s.trouble = Some(Box::new(|call| {
            let detail = "This server can not send yet.";
            call.template
                .ends_with("/send")
                .then(|| problem(409, "sending-not-set-up", detail, json!({})))
        }));
    });

    let refused = app.core.reply_to_news(letter, "Hello".to_owned()).await;
    assert_eq!(
        text_of(refused.unwrap_err()),
        "This server can not send yet."
    );
}

#[tokio::test]
async fn an_account_that_is_gone_has_no_news() {
    let server = FakeServer::start();
    let app = asleep(&server).await;
    assert_eq!(app.core.news(tag_of(KIM)).await, None);
    let vault = Arc::new(Vault::default());
    assert_eq!(extension(&server, &vault).look(tag_of(SAM)).await, None);
}
