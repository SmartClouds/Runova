//! Writing, saving and sending letters (E164).

mod common;

use common::mailbox::{DRAFTS, TRASH, mail};
use common::{App, FakeServer, Phone, SAM, State, problem};
use runova_mail::acts::Action;
use runova_mail::compose::PersonInput;
use runova_mail::letter::Paper;
use runova_mail::rich::{Line, LineKind, RichText, Run};
use runova_mail::view::{AnswerKind, ComposerView, Doubt, Field, Going, MailView, SaveState};
use serde_json::{Value, json};

fn composer(view: &MailView) -> &ComposerView {
    view.composer.as_ref().expect("somebody writes")
}

fn text(lines: &[&str]) -> RichText {
    let line = |text: &&str| Line {
        kind: LineKind::Plain,
        runs: vec![Run {
            text: (*text).to_owned(),
            ..Run::default()
        }],
    };
    RichText {
        lines: lines.iter().map(line).collect(),
    }
}

fn to(address: &str) -> Vec<PersonInput> {
    vec![PersonInput {
        name: None,
        address: address.to_owned(),
    }]
}

fn paper() -> Paper {
    Paper {
        is_dark: false,
        ink: "#111".to_owned(),
        link: "#00f".to_owned(),
    }
}

/// The one draft on the server.
fn draft(state: &mut State) -> Option<(String, Value)> {
    let kept = state.sam().messages.iter().find(|m| m.draft.is_some())?;
    let body = kept.draft.as_ref()?.body.clone();
    Some((kept.about["id"].as_str()?.to_owned(), body))
}

async fn state(app: &mut App, state: SaveState) -> MailView {
    app.until(&format!("{state:?}"), |v| {
        v.composer.as_ref().is_some_and(|c| c.state == state)
    })
    .await
}

/// A new empty letter, opened once the app knows who writes. The identities of an account come a
/// moment after it signed in, and a letter that is opened before has no sender for good.
async fn write_empty(app: &mut App) -> MailView {
    for _ in 0..500 {
        app.core.write(Vec::new(), String::new(), String::new());
        let view = state(app, SaveState::New).await;
        if composer(&view).from.is_some() {
            return view;
        }
        app.core.close_composer();
        app.until("the letter closed", |v| v.composer.is_none())
            .await;
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    panic!("the app never knew who writes");
}

/// A letter to Kim that is on the server.
async fn written(server: &FakeServer, app: &mut App) -> String {
    app.core
        .write(to("kim@x.org"), "Plans".to_owned(), String::new());
    app.core.set_text(text(&["Hello"]));
    state(app, SaveState::Saved).await;
    server.edit_quietly(|s| draft(s).unwrap().0)
}

fn mailbox_subjects(view: &MailView) -> Vec<&str> {
    let rows = &view.mailbox.as_ref().unwrap().rows;
    rows.iter().map(|row| row.subject.as_str()).collect()
}

#[tokio::test]
async fn what_is_typed_is_saved_by_itself() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;

    let view = write_empty(&mut app).await;
    assert_eq!(composer(&view).from.as_deref(), Some("sam@example.com"));
    assert!(composer(&view).has_kept, "the signature");
    assert!(!composer(&view).has_quote);

    app.core.set_people(Field::To, to("Kim@X.org"));
    app.core.set_people(Field::Bcc, to("lee@x.org"));
    app.core.set_subject("Plans".to_owned());
    app.core.set_text(text(&["Hello", "", "Bye"]));
    let view = state(&mut app, SaveState::Saved).await;

    assert_eq!(composer(&view).to[0].address, "kim@x.org");
    let revision = composer(&view).revision;
    assert_eq!(revision, 1, "nothing changes under somebody's fingers");
    let (_, body) = server.edit(|s| draft(s).unwrap());
    assert_eq!(
        body["to"],
        json!([{ "name": null, "address": "kim@x.org" }])
    );
    assert_eq!(body["bcc"][0]["address"], "lee@x.org");
    assert_eq!(body["subject"], "Plans");
    assert_eq!(
        body["html"],
        "<div>Hello</div><div><br></div><div>Bye</div><div class=\"runova_signature\"><p>Sam</p></div>"
    );
    server.assert_understood();
}

#[tokio::test]
async fn one_that_nobody_wrote_anything_in_leaves_nothing() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;

    app.core.write(Vec::new(), String::new(), String::new());
    state(&mut app, SaveState::New).await;
    app.core.set_text(text(&["x"]));
    app.core.set_text(text(&[""]));
    app.core.close_composer();
    app.until("the list", |v| v.composer.is_none()).await;
    app.core.open_place("drafts".to_owned());
    app.until("drafts", |v| v.mailbox.as_ref().unwrap().place == "drafts")
        .await;

    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    assert!(mailbox_subjects(&app.view()).is_empty());
    assert!(server.edit(|s| draft(s).is_none()));
}

#[tokio::test]
async fn a_draft_is_in_the_list_and_can_be_gone_on_with() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    let id = written(&server, &mut app).await;
    app.core.close_composer();

    app.core.open_place("drafts".to_owned());
    let view = app
        .until("the draft", |v| {
            v.composer.is_none() && mailbox_subjects(v) == ["Plans"]
        })
        .await;
    let row = &view.mailbox.as_ref().unwrap().rows[0];
    assert_eq!(row.who, "To kim@x.org");
    assert_eq!(row.going, Some(Going::Draft));
    assert_eq!(row.draft.as_deref(), Some(id.as_str()));
    let drafts = |v: &MailView| v.mailbox.as_ref().unwrap().places[2].count;
    assert_eq!(drafts(&view), 1);

    app.core.edit_draft(SAM.to_owned(), id.clone());
    let view = app
        .until("the text", |v| {
            v.composer.as_ref().is_some_and(|c| !c.is_loading)
        })
        .await;
    assert_eq!(composer(&view).text, text(&["Hello"]));
    assert_eq!(composer(&view).subject, "Plans");
    app.core.set_subject("New plans".to_owned());
    server
        .until("the new subject", |s| {
            draft(s).is_some_and(|(one, body)| one == id && body["subject"] == "New plans")
        })
        .await;
    server.assert_understood();
}

#[tokio::test]
async fn an_answer_goes_out_with_what_it_answers() {
    let server = FakeServer::start();
    let id = server.edit(|s| {
        let html = "<p>Is it <b>today</b>?</p><table><tr><td>1</td></tr></table>";
        let more = json!({ "cc": [{ "name": null, "address": "lee@x.org" }] });
        let letter = mail("kim@x.org", "Lunch").named("Kim Moss");
        s.sam().add(letter.saying(html).with(more))
    });
    let mut app = App::signed_in(&server).await;

    app.core
        .answer(SAM.to_owned(), id.clone(), AnswerKind::ReplyAll);
    let view = app
        .until("the answer", |v| {
            v.composer.as_ref().is_some_and(|c| !c.is_loading)
        })
        .await;
    let open = composer(&view);
    assert!(open.is_answer && open.has_quote);
    assert_eq!(open.subject, "Re: Lunch");
    assert_eq!(
        (open.to[0].address.as_str(), open.cc[0].address.as_str()),
        ("kim@x.org", "lee@x.org")
    );
    assert_eq!(open.state, SaveState::New);

    let below = app.core.below(paper()).await.unwrap();
    assert!(below.document.contains("Kim Moss &lt;kim@x.org&gt; wrote:"));
    assert!(below.document.contains("<td>1</td>"));

    app.core.set_text(text(&["Yes"]));
    state(&mut app, SaveState::Saved).await;
    let (_, body) = server.edit(|s| draft(s).unwrap());
    let html = body["html"].as_str().unwrap();
    assert!(
        html.starts_with("<div>Yes</div><div class=\"runova_signature\">"),
        "{html}"
    );
    assert!(
        html.contains("<table><tr><td>1</td></tr></table></blockquote></div>"),
        "{html}"
    );
    assert_eq!(body["answersId"], id);

    app.core.remove_quote();
    server
        .until("no quote", |s| {
            draft(s).is_some_and(|(_, body)| !body["html"].as_str().unwrap().contains("Is it"))
        })
        .await;
    server.assert_understood();
}

#[tokio::test]
async fn passing_on_takes_the_files_along() {
    let server = FakeServer::start();
    let id = server.edit(|s| {
        let file = json!({ "attachments": [{
            "index": 3, "fileName": "plan.pdf", "contentType": "application/pdf", "size": 9,
            "contentId": null, "inline": false,
        }] });
        s.sam().add(mail("kim@x.org", "Plans").with(file))
    });
    let mut app = App::signed_in(&server).await;

    app.core.answer(SAM.to_owned(), id, AnswerKind::Forward);
    let view = app
        .until("the letter", |v| {
            v.composer.as_ref().is_some_and(|c| !c.is_loading)
        })
        .await;
    assert!(composer(&view).takes_files_along);
    app.core.set_people(Field::To, to("lee@x.org"));

    let view = app
        .until("the file", |v| {
            let open = composer(v);
            open.files.len() == 1 && open.state == SaveState::Saved
        })
        .await;
    assert_eq!(composer(&view).files[0].name, "plan.pdf");
    assert!(!composer(&view).takes_files_along);
    assert_eq!(composer(&view).subject, "Fwd: Plans");
    server.assert_understood();
}

#[tokio::test]
async fn files_are_put_on_the_server_and_taken_off() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    app.core
        .write(to("kim@x.org"), "Plans".to_owned(), String::new());
    let file = app.phone.data.0.join("picked");
    std::fs::write(&file, b"12345").unwrap();

    app.core.attach(
        file.to_string_lossy().into_owned(),
        "a&b=?.txt".to_owned(),
        "text/plain".to_owned(),
    );
    // The app's own copy goes out, so the picked one may go away at once.
    app.until("the file", |v| {
        v.composer.as_ref().is_some_and(|c| c.files.len() == 1)
    })
    .await;
    std::fs::remove_file(&file).unwrap();
    let view = app
        .until("it is there", |v| {
            !composer(v).files[0].is_waiting && composer(v).state == SaveState::Saved
        })
        .await;
    let shown = &composer(&view).files[0];
    assert_eq!((shown.name.as_str(), shown.size), ("a&b=_.txt", 5));
    let files = |s: &mut State| {
        let kept = s.sam().messages.iter().find(|m| m.draft.is_some());
        kept.unwrap().draft.as_ref().unwrap().files.clone()
    };
    assert_eq!(server.edit(files)[0]["fileName"], "a&b=_.txt");

    app.core.detach(shown.key.clone());
    server.until("no file", |s| files(s).is_empty()).await;
    let outbox = std::fs::read_dir(app.phone.data.0.join("outbox")).unwrap();
    assert_eq!(outbox.count(), 0);

    app.core.attach(
        "nowhere".to_owned(),
        "x.txt".to_owned(),
        "text/plain".to_owned(),
    );
    let view = app.until("a complaint", |v| v.notice.is_some()).await;
    assert_eq!(view.notice.unwrap().text, "x.txt could not be read.");
    server.assert_understood();
}

// Sending

#[tokio::test]
async fn a_letter_is_sent_and_can_be_taken_back() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    let id = written(&server, &mut app).await;

    app.core.send(None);
    let view = app
        .until("it went", |v| {
            v.composer.is_none() && v.notice.as_ref().is_some_and(|n| n.text == "Sent.")
        })
        .await;
    let notice = view.notice.unwrap();
    assert!(notice.can_undo);
    assert_eq!(notice.seconds, 10);
    assert_eq!(
        server.edit(|s| s.sam().about(&id)["sendState"].clone()),
        "scheduled"
    );

    app.core.undo();
    let view = app
        .until("the text again", |v| {
            v.composer.as_ref().is_some_and(|c| !c.is_loading)
        })
        .await;
    assert_eq!(composer(&view).text, text(&["Hello"]));
    assert_eq!(
        server.edit(|s| s.sam().about(&id)["sendState"].clone()),
        "draft"
    );

    app.core.set_undo_seconds(0);
    app.core.send(None);
    let view = app
        .until("it went again", |v| {
            v.notice.as_ref().is_some_and(|n| n.text == "Sent.")
        })
        .await;
    assert!(!view.notice.unwrap().can_undo);
    server.edit(|s| s.sam().send_out(&id));
    app.core.open_place("sent".to_owned());
    app.until("in Sent", |v| mailbox_subjects(v) == ["Plans"])
        .await;
    server.assert_understood();
}

#[tokio::test]
async fn the_last_word_typed_goes_out_too() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    let id = written(&server, &mut app).await;

    // Send is pressed before the pause after typing was over.
    app.core.set_text(text(&["Hello", "One more thing"]));
    app.core.send(None);

    server
        .until("the whole letter", |s| {
            s.sam().about(&id)["sendState"] == "scheduled"
        })
        .await;
    let (_, body) = server.edit(|s| draft(s).unwrap());
    assert!(body["html"].as_str().unwrap().contains("One more thing"));
}

#[tokio::test]
async fn what_looks_forgotten_is_asked_about() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    app.core.write(Vec::new(), String::new(), String::new());

    app.core.send(None);
    let wrong = |v: &MailView| v.composer.as_ref().and_then(|c| c.problem.clone());
    let view = app.until("nobody", |v| wrong(v).is_some()).await;
    assert_eq!(wrong(&view).unwrap(), "Say who it is for.");

    app.core.set_people(Field::To, to("kim@"));
    app.until("no complaint", |v| wrong(v).is_none()).await;
    app.core.send(None);
    let view = app.until("no address", |v| wrong(v).is_some()).await;
    assert_eq!(wrong(&view).unwrap(), "kim@ is not an address.");

    app.core.set_people(Field::To, to("kim@x.org"));
    app.core.set_text(text(&["The plan is attached"]));
    app.core.send(None);
    app.until("no file", |v| composer(v).doubt == Some(Doubt::NoFile))
        .await;
    app.core.set_text(text(&["The plan"]));
    app.core.send(None);
    app.until("no subject", |v| {
        composer(v).doubt == Some(Doubt::NoSubject)
    })
    .await;
    app.core.answer_doubt(false);
    app.until("back to writing", |v| composer(v).doubt.is_none())
        .await;
    app.core.send(None);
    app.until("no subject again", |v| composer(v).doubt.is_some())
        .await;
    app.core.answer_doubt(true);
    app.until("it goes", |v| v.composer.is_none()).await;
    server
        .until("the letter", |s| {
            draft(s).is_some_and(|(id, _)| s.sam().about(&id)["sendState"] == "scheduled")
        })
        .await;
}

#[tokio::test]
async fn a_letter_that_can_still_be_taken_back_is_on_its_way() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    written(&server, &mut app).await;
    app.core.send(None);
    app.until("it went", |v| v.notice.is_some()).await;

    // The server calls it scheduled for these seconds. Nobody chose a time for it.
    app.core.open_place("drafts".to_owned());
    app.until("on its way", |v| {
        let rows = &v.mailbox.as_ref().unwrap().rows;
        rows.first()
            .is_some_and(|r| r.going == Some(Going::Sending))
    })
    .await;
}

#[tokio::test]
async fn a_letter_can_wait_for_its_time() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    let id = written(&server, &mut app).await;
    let monday = common::now_ms() + 86_400_000;

    app.core.send(Some(monday));
    app.until("it waits", |v| {
        v.notice.as_ref().is_some_and(|n| n.text == "Scheduled.")
    })
    .await;
    assert_eq!(
        server.edit(|s| s.sam().about(&id)["sendAt"].clone()),
        monday
    );
    app.core.open_place("drafts".to_owned());
    app.until("with its time", |v| {
        let rows = &v.mailbox.as_ref().unwrap().rows;
        rows.first()
            .is_some_and(|r| r.going == Some(Going::Scheduled))
    })
    .await;

    app.core.cancel_sending(SAM.to_owned(), id);
    let view = app
        .until("a draft again", |v| {
            let rows = &v.mailbox.as_ref().unwrap().rows;
            rows.first().is_some_and(|r| r.going == Some(Going::Draft))
        })
        .await;
    assert_eq!(view.composer, None);
    server.assert_understood();
}

#[tokio::test]
async fn a_letter_written_without_a_network_goes_out_later() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    server.edit(|s| s.is_down = true);
    app.core.refresh();
    app.until("no network", |v| v.mailbox.as_ref().unwrap().is_offline)
        .await;

    app.core
        .write(to("kim@x.org"), "Plans".to_owned(), String::new());
    app.core.set_text(text(&["From the train"]));
    state(&mut app, SaveState::OnPhone).await;
    app.core.send(None);
    let view = app.until("it waits", |v| v.notice.is_some()).await;
    assert_eq!(
        view.notice.unwrap().text,
        "It goes out when you are online again."
    );
    app.core.open_place("drafts".to_owned());
    app.until("in the list", |v| {
        let rows = &v.mailbox.as_ref().unwrap().rows;
        rows.first()
            .is_some_and(|r| r.going == Some(Going::Waiting))
    })
    .await;
    let phone = app.phone.clone();
    drop(app);

    // The phone was off, and the train left the tunnel.
    let again = App::on(&server, phone);
    server.edit(|s| s.is_down = false);
    again.core.resume();
    server
        .until("the letter", |s| {
            draft(s).is_some_and(|(id, body)| {
                s.sam().about(&id)["sendState"] == "scheduled"
                    && body["html"].as_str().unwrap().contains("From the train")
            })
        })
        .await;
    server.assert_understood();
}

#[tokio::test]
async fn a_letter_that_waits_can_be_taken_back_without_a_network() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    let id = written(&server, &mut app).await;
    server.edit(|s| s.is_down = true);
    app.core.set_text(text(&["Hello again"]));
    app.core.send(None);
    app.until("it waits", |v| v.composer.is_none() && v.notice.is_some())
        .await;

    app.core.undo();
    let view = app
        .until("the text", |v| {
            v.composer.as_ref().is_some_and(|c| !c.is_loading)
        })
        .await;
    assert_eq!(composer(&view).text, text(&["Hello again"]));

    server.edit(|s| s.is_down = false);
    server
        .until("only the text", |s| {
            draft(s).is_some_and(|(_, body)| body["html"].as_str().unwrap().contains("again"))
        })
        .await;
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    assert_eq!(
        server.edit(|s| s.sam().about(&id)["sendState"].clone()),
        "draft"
    );
}

#[tokio::test]
async fn what_cannot_be_sent_comes_back_with_the_reason() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    let id = written(&server, &mut app).await;
    server.edit(|s| {
        s.trouble = Some(Box::new(|call| {
            call.template.ends_with("/send").then(|| {
                let detail = "No provider is set up.";
                problem(409, "sending-not-set-up", detail, json!({}))
            })
        }));
    });

    app.core.send(None);
    let view = app
        .until("the reason", |v| {
            v.notice.as_ref().is_some_and(|n| n.is_problem)
        })
        .await;
    assert_eq!(
        view.notice.unwrap().text,
        "It was not sent. No provider is set up."
    );
    app.core.edit_draft(SAM.to_owned(), id);
    let view = app.until("the draft", |v| v.composer.is_some()).await;
    assert_eq!(composer(&view).text, text(&["Hello"]));
    assert_eq!(
        composer(&view).problem.as_deref(),
        Some("No provider is set up.")
    );
}

// Other devices

#[tokio::test]
async fn two_devices_at_one_draft_are_asked_which_counts() {
    for keeps_mine in [true, false] {
        let server = FakeServer::start();
        let mut app = App::signed_in(&server).await;
        let id = written(&server, &mut app).await;
        let elsewhere = |html: &'static str| {
            server.edit_quietly(|s| {
                s.sam().change(&id, |m| {
                    let writing = m.draft.as_mut().unwrap();
                    writing.version += 1;
                    writing.body["html"] = json!(html);
                });
            });
        };
        elsewhere("<div>Theirs</div>");

        app.core.set_text(text(&["Mine"]));
        state(&mut app, SaveState::Conflict).await;
        let html = |s: &mut State| draft(s).unwrap().1["html"].as_str().unwrap().to_owned();
        assert_eq!(server.edit(html), "<div>Theirs</div>");

        if keeps_mine {
            app.core.keep_mine();
            state(&mut app, SaveState::Saved).await;
            assert!(server.edit(html).starts_with("<div>Mine</div>"));
        } else {
            app.core.take_theirs();
            let view = state(&mut app, SaveState::Saved).await;
            assert_eq!(composer(&view).text, text(&["Theirs"]));
            assert_eq!(
                composer(&view).revision,
                2,
                "the fields are filled in again"
            );
        }
        server.assert_understood();
    }
}

#[tokio::test]
async fn what_was_thrown_away_elsewhere_can_go_on_as_a_new_one() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    let id = written(&server, &mut app).await;
    server.edit_quietly(|s| s.sam().remove(&id));

    app.core.set_text(text(&["Still here"]));
    state(&mut app, SaveState::Gone).await;
    app.core.start_anew();

    let view = state(&mut app, SaveState::Saved).await;
    assert_ne!(composer(&view).id, id);
    let (_, body) = server.edit(|s| draft(s).unwrap());
    assert!(body["html"].as_str().unwrap().contains("Still here"));
    server.assert_understood();
}

#[tokio::test]
async fn a_draft_that_is_thrown_away_can_come_back() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    let id = written(&server, &mut app).await;

    app.core.discard_draft();
    let view = app
        .until("it is gone", |v| v.composer.is_none() && v.notice.is_some())
        .await;
    assert_eq!(view.notice.unwrap().text, "Draft thrown away.");
    server
        .until("the trash", |s| s.sam().about(&id)["folderId"] == TRASH)
        .await;
    app.core.undo();
    server
        .until("it is back", |s| s.sam().about(&id)["folderId"] == DRAFTS)
        .await;

    // And one that never left the phone.
    server.edit(|s| s.is_down = true);
    app.core
        .write(to("lee@x.org"), "Short".to_owned(), String::new());
    app.core.set_text(text(&["Only here"]));
    app.until("the letter", |v| {
        v.composer
            .as_ref()
            .is_some_and(|c| c.state != SaveState::New)
    })
    .await;
    server.assert_understood();
}

#[tokio::test]
async fn drafts_can_be_thrown_away_from_the_list() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    let id = written(&server, &mut app).await;
    app.core.close_composer();
    app.core.open_place("drafts".to_owned());
    let view = app
        .until("the draft", |v| mailbox_subjects(v) == ["Plans"])
        .await;

    let row = &view.mailbox.as_ref().unwrap().rows[0];
    let at = runova_mail::mailbox::ThreadRef {
        account: row.account.clone(),
        thread: row.thread.clone(),
    };
    // The server's copy comes in before the tap on the row as it was shown.
    app.core.refresh();
    app.until("the server's copy", |v| {
        !v.mailbox.as_ref().unwrap().is_refreshing
            && v.mailbox.as_ref().unwrap().rows[0].thread == id
    })
    .await;
    app.core.act(Action::Trash, vec![at], None, None);

    app.until("no draft", |v| mailbox_subjects(v).is_empty())
        .await;
    server
        .until("the trash", |s| s.sam().about(&id)["folderId"] == TRASH)
        .await;
}

#[tokio::test]
async fn a_restart_in_the_middle_loses_nothing() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    app.core
        .write(to("kim@x.org"), "Plans".to_owned(), String::new());
    app.core.set_text(text(&["Half a sen"]));
    // The app leaves the screen, and the phone ends it.
    app.core.pause();
    server.until("the draft", |s| draft(s).is_some()).await;
    app.until("the letter", |v| v.composer.is_some()).await;
    let phone: Phone = app.phone.clone();
    drop(app);

    let mut again = App::on(&server, phone);
    again.core.resume();
    again.core.open_place("drafts".to_owned());
    let view = again
        .until("the draft", |v| {
            v.mailbox.is_some() && mailbox_subjects(v) == ["Plans"]
        })
        .await;
    let id = view.mailbox.as_ref().unwrap().rows[0]
        .draft
        .clone()
        .unwrap();
    again.core.edit_draft(SAM.to_owned(), id);
    let view = again
        .until("the text", |v| {
            v.composer.as_ref().is_some_and(|c| !c.is_loading)
        })
        .await;
    assert_eq!(composer(&view).text, text(&["Half a sen"]));
}

#[tokio::test]
async fn people_are_suggested_from_the_mail_on_the_phone() {
    let server = FakeServer::start();
    server.edit(|s| {
        s.sam().add(mail("kim@x.org", "A").named("Kim Moss"));
        s.sam().add(mail("lee@x.org", "B").named("Lee Wong"));
    });
    let app = App::signed_in(&server).await;

    let names = |found: Vec<runova_mail::view::PersonView>| -> Vec<String> {
        found.into_iter().map(|p| p.name).collect()
    };
    assert_eq!(
        names(app.core.suggest("mos".to_owned()).await.unwrap()),
        ["Kim Moss"]
    );
    assert_eq!(
        names(app.core.suggest("lee@".to_owned()).await.unwrap()),
        ["Lee Wong"]
    );
    assert!(app.core.suggest("%".to_owned()).await.unwrap().is_empty());
}

#[tokio::test]
async fn a_link_to_an_address_starts_a_letter() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;

    app.core
        .write_to_link("mailto:kim@x.org?subject=Hi&body=One%0ATwo".to_owned());

    let view = app.until("the letter", |v| v.composer.is_some()).await;
    assert_eq!(composer(&view).to[0].address, "kim@x.org");
    assert_eq!(composer(&view).subject, "Hi");
    assert_eq!(composer(&view).text, text(&["One", "Two"]));
}

#[tokio::test]
async fn the_address_it_comes_from_brings_its_signature() {
    let server = FakeServer::start();
    server.edit(|s| {
        s.sam().identities.push(json!({
            "addressId": "a0000000-0000-4000-8000-000000000002", "address": "sales@example.com",
            "name": "Sales", "signature": "<p>The sales team</p>", "isDefault": false,
        }));
    });
    let mut app = App::signed_in(&server).await;
    app.core
        .write(to("kim@x.org"), "Offer".to_owned(), String::new());
    app.until("both addresses", |v| {
        v.composer.as_ref().is_some_and(|c| c.identities.len() == 2)
    })
    .await;

    app.core.set_from("sales@example.com".to_owned());

    let view = state(&mut app, SaveState::Saved).await;
    assert_eq!(composer(&view).from.as_deref(), Some("sales@example.com"));
    let (_, body) = server.edit(|s| draft(s).unwrap());
    assert_eq!(body["from"], "sales@example.com");
    let html = body["html"].as_str().unwrap();
    assert!(
        html.contains("The sales team") && !html.contains("<p>Sam</p>"),
        "{html}"
    );
}

/// The server takes its time with one route.
fn is_slow_with(server: &FakeServer, method: &'static str, end: &'static str) {
    server.edit(|s| {
        s.trouble = Some(Box::new(move |call| {
            if call.method == method && call.template.ends_with(end) {
                std::thread::sleep(std::time::Duration::from_millis(150));
            }
            None
        }));
    });
}

#[tokio::test]
async fn one_is_taken_back_while_the_server_has_it_in_its_hands() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    let id = written(&server, &mut app).await;
    is_slow_with(&server, "POST", "/send");

    app.core.send(None);
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    app.core.undo();

    let view = app
        .until("the text", |v| {
            v.composer.as_ref().is_some_and(|c| !c.is_loading)
        })
        .await;
    assert_eq!(composer(&view).text, text(&["Hello"]));
    assert!(server.count(&format!("POST /api/v1/mail/drafts/{id}/cancel")) == 1);
    assert_eq!(
        server.edit(|s| s.sam().about(&id)["sendState"].clone()),
        "draft"
    );
}

#[tokio::test]
async fn one_thrown_away_while_it_was_being_saved_does_not_stay_on_the_server() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    is_slow_with(&server, "PUT", "/drafts/{id}");

    app.core
        .write(to("kim@x.org"), "Plans".to_owned(), String::new());
    app.core.set_text(text(&["Hello"]));
    state(&mut app, SaveState::Saving).await;
    app.core.discard_draft();

    server
        .until("the trash", |s| {
            draft(s).is_some_and(|(id, _)| s.sam().about(&id)["folderId"] == TRASH)
        })
        .await;
    app.core.open_place("drafts".to_owned());
    app.until("no draft", |v| {
        v.mailbox
            .as_ref()
            .is_some_and(|m| m.place == "drafts" && m.rows.is_empty())
    })
    .await;
}

#[tokio::test]
async fn a_word_typed_while_the_one_before_is_saved_is_saved_too() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    is_slow_with(&server, "PUT", "/drafts/{id}");
    app.core
        .write(to("kim@x.org"), "Plans".to_owned(), String::new());
    app.core.set_text(text(&["One"]));
    state(&mut app, SaveState::Saving).await;

    app.core.set_text(text(&["One two"]));

    server
        .until("both words", |s| {
            draft(s).is_some_and(|(_, b)| b["html"].as_str().unwrap().contains("One two"))
        })
        .await;
    state(&mut app, SaveState::Saved).await;
}

#[tokio::test]
async fn what_another_program_wrote_is_not_rewritten_by_looking_at_it() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    let id = written(&server, &mut app).await;
    app.core.close_composer();
    app.until("the list", |v| v.composer.is_none()).await;
    let theirs = "<p>Hello <strong>there</strong></p>";
    server.edit(|s| {
        s.sam().change(&id, |m| {
            let writing = m.draft.as_mut().unwrap();
            writing.version += 1;
            writing.body["html"] = json!(theirs);
        });
    });

    app.core.edit_draft(SAM.to_owned(), id);
    let view = app
        .until("the text", |v| {
            v.composer
                .as_ref()
                .is_some_and(|c| c.text.words() == "Hello there")
        })
        .await;
    // An editor says what is in it when it opens.
    app.core.set_text(composer(&view).text.clone());
    app.core.set_subject("New plans".to_owned());

    server
        .until("the subject", |s| {
            draft(s).is_some_and(|(_, b)| b["subject"] == "New plans")
        })
        .await;
    assert_eq!(server.edit(|s| draft(s).unwrap().1["html"].clone()), theirs);
}

#[tokio::test]
async fn a_letter_that_waited_goes_out_when_the_network_is_back() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    server.edit(|s| s.is_down = true);
    app.core
        .write(to("kim@x.org"), "Plans".to_owned(), String::new());
    app.core.set_text(text(&["From the train"]));
    state(&mut app, SaveState::OnPhone).await;
    app.core.send(None);
    app.until("it waits", |v| v.composer.is_none()).await;

    server.edit(|s| s.is_down = false);

    server
        .until("the letter", |s| {
            draft(s).is_some_and(|(id, _)| s.sam().about(&id)["sendState"] == "scheduled")
        })
        .await;
}
