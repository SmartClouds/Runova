//! What somebody sets for their account, and for the app on this phone (E164).

mod common;

use common::{App, FakeServer, PASSWORD, SAM, problem};
use runova_mail::letters::MailError;
use runova_mail::rich::{Line, RichText, Run};
use runova_mail::settings::Rule;
use runova_mail::view::MailView;
use serde_json::json;

fn sam() -> String {
    SAM.to_owned()
}

fn slug(error: MailError) -> String {
    let MailError::Refused { slug, .. } = error;
    slug
}

fn place_named<'a>(view: &'a MailView, title: &str) -> Option<&'a runova_mail::view::PlaceView> {
    let places = &view.mailbox.as_ref()?.places;
    places.iter().find(|p| p.title == title)
}

#[tokio::test]
async fn the_account_and_its_name() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;

    let profile = app.core.profile(sam()).await.unwrap();
    assert_eq!(profile.email, "sam@example.com");
    assert_eq!((profile.used_bytes, profile.quota_bytes), (1000, 5000));
    assert!(!profile.has_two_factor);

    app.core
        .set_name(sam(), " Sam R. ".to_owned())
        .await
        .unwrap();
    app.until("the new name", |v| v.accounts[0].name == "Sam R.")
        .await;
    server.assert_understood();
}

#[tokio::test]
async fn a_password_is_changed_with_the_old_one() {
    let server = FakeServer::start();
    let app = App::signed_in(&server).await;
    let change = |current: &str, new: &str| {
        app.core
            .change_password(sam(), current.to_owned(), new.to_owned())
    };

    let MailError::Refused { fields, .. } = change("wrong", "a much longer one").await.unwrap_err();
    assert_eq!(
        fields["currentPassword"],
        "That is not your current password."
    );
    change(PASSWORD, "a much longer one").await.unwrap();
    assert_eq!(
        server.edit(|s| s.people[0].password.clone()),
        "a much longer one"
    );
    server.assert_understood();
}

#[tokio::test]
async fn two_factor_asks_who_is_there_first() {
    let server = FakeServer::start();
    let app = App::signed_in(&server).await;
    server.edit(|s| {
        s.trouble = Some(Box::new(|call| {
            let is_asked = call.method == "POST" && call.template.ends_with("/two-factor");
            is_asked.then(|| problem(403, "step-up-required", "Enter your password.", json!({})))
        }));
    });
    let error = app.core.start_two_factor(sam()).await.unwrap_err();
    assert_eq!(slug(error), "step-up-required");

    server.edit(|s| s.trouble = None);
    server.api.handle(|call| {
        Some(match (call.method.as_str(), call.template.as_str()) {
            ("POST", "/api/v1/auth/step-up") => {
                let body = call.body.as_ref().unwrap();
                assert_eq!(body["password"], PASSWORD);
                assert_eq!(body["recoveryCode"], "rescue-me-1");
                (204, json!(null))
            }
            ("POST", "/api/v1/me/two-factor") => {
                (200, json!({ "key": "ABCD", "uri": "otpauth://totp/x" }))
            }
            ("PUT", "/api/v1/me/two-factor") => {
                assert_eq!(call.body.as_ref().unwrap()["code"], "123456");
                (200, json!({ "recoveryCodes": ["one", "two"] }))
            }
            ("DELETE", "/api/v1/me/two-factor") => (204, json!(null)),
            _ => return None,
        })
    });
    app.core
        .step_up(sam(), PASSWORD.to_owned(), " rescue-me-1 ".to_owned())
        .await
        .unwrap();
    assert_eq!(app.core.start_two_factor(sam()).await.unwrap().key, "ABCD");
    let codes = app.core.confirm_two_factor(sam(), "123 456".to_owned());
    assert_eq!(codes.await.unwrap(), ["one", "two"]);
    app.core.stop_two_factor(sam()).await.unwrap();
    server.assert_understood();
}

#[tokio::test]
async fn other_sign_ins_can_be_ended() {
    let server = FakeServer::start();
    let app = App::signed_in(&server).await;
    let id = "c0000000-0000-4000-8000-000000000001";
    server.api.handle(move |call| {
        Some(match (call.method.as_str(), call.template.as_str()) {
            ("GET", "/api/v1/me/sessions") => {
                let one = json!({ "id": id, "client": "web", "name": "Firefox",
                    "createdAt": 1, "lastSeenAt": 2, "current": false });
                (200, json!([one]))
            }
            ("DELETE", path) if path.starts_with("/api/v1/me/sessions") => (204, json!(null)),
            _ => return None,
        })
    });

    let all = app.core.sign_ins(sam()).await.unwrap();
    assert_eq!((all[0].name.as_str(), all[0].current), ("Firefox", false));
    app.core
        .end_sign_in(sam(), all[0].id.clone())
        .await
        .unwrap();
    app.core.end_other_sign_ins(sam()).await.unwrap();

    assert!(server.api.was_called("DELETE", "/api/v1/me/sessions/{id}"));
    assert!(server.api.was_called("DELETE", "/api/v1/me/sessions"));
    server.assert_understood();
}

#[tokio::test]
async fn a_signature_keeps_what_the_phone_cannot_show() {
    let server = FakeServer::start();
    let table = "<table><tr><td>Runova</td></tr></table>";
    server.edit(|s| s.sam().identities[0]["signature"] = json!(format!("<p>Sam</p>{table}")));
    let app = App::signed_in(&server).await;

    let one = app.core.identities(sam()).await.unwrap().remove(0);
    assert_eq!(one.signature.words(), "Sam");
    assert!(one.has_kept);
    let saved = |server: &FakeServer| {
        server.edit(|s| {
            s.sam().identities[0]["signature"]
                .as_str()
                .unwrap()
                .to_owned()
        })
    };

    // Only the name changes, and the signature stays as another program wrote it.
    app.core
        .set_identity(
            sam(),
            one.id.clone(),
            "Sam".to_owned(),
            one.signature,
            true,
            true,
        )
        .await
        .unwrap();
    assert_eq!(saved(&server), format!("<p>Sam</p>{table}"));

    let new = RichText {
        lines: vec![Line {
            runs: vec![Run {
                text: "Best, Sam".to_owned(),
                bold: true,
                ..Run::default()
            }],
            ..Line::default()
        }],
    };
    let all = app
        .core
        .set_identity(sam(), one.id.clone(), "Sam".to_owned(), new, true, true)
        .await
        .unwrap();
    assert_eq!(
        saved(&server),
        format!("<div><b>Best, Sam</b></div>{table}")
    );
    assert_eq!(all[0].name, "Sam");
    app.core
        .set_identity(
            sam(),
            one.id,
            "Sam".to_owned(),
            RichText::default(),
            false,
            true,
        )
        .await
        .unwrap();
    assert_eq!(saved(&server), "");
    server.assert_understood();
}

#[tokio::test]
async fn folders_and_labels_are_made_changed_and_deleted() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;

    app.core
        .add_folder(sam(), " Trips ".to_owned(), None)
        .await
        .unwrap();
    let view = app
        .until("the folder", |v| place_named(v, "Trips").is_some())
        .await;
    let trips = place_named(&view, "Trips")
        .unwrap()
        .move_to
        .clone()
        .unwrap();
    app.core
        .add_folder(sam(), "Rome".to_owned(), Some(trips.clone()))
        .await
        .unwrap();
    app.until("below it", |v| {
        place_named(v, "Rome").is_some_and(|p| p.depth == 1)
    })
    .await;
    app.core
        .rename_folder(sam(), trips.clone(), "Travel".to_owned())
        .await
        .unwrap();
    app.until("its new name", |v| place_named(v, "Travel").is_some())
        .await;
    app.core.delete_folder(sam(), trips).await.unwrap();
    app.until("nothing", |v| place_named(v, "Travel").is_none())
        .await;

    let label = |v: &MailView| v.mailbox.as_ref()?.labels.first().cloned();
    let save = |id: &str, name: &str, color: &str| {
        app.core
            .save_label(sam(), id.to_owned(), name.to_owned(), color.to_owned())
    };
    let MailError::Refused { fields, .. } = save("", "  ", "red").await.unwrap_err();
    assert_eq!(fields["name"], "Give the label a name.");
    save("", "Urgent", "red").await.unwrap();
    server
        .until("the label", |s| !s.sam().labels.is_empty())
        .await;
    let id = server.edit(|s| s.sam().labels[0]["id"].as_str().unwrap().to_owned());
    save(&id, "Soon", "blue").await.unwrap();
    app.until("the new name", |v| {
        label(v).is_some_and(|l| l.name == "Soon" && l.color == "blue")
    })
    .await;
    app.core.delete_label(sam(), id).await.unwrap();
    app.until("no label", |v| label(v).is_none()).await;
    server.assert_understood();
}

#[tokio::test]
async fn the_trash_is_emptied() {
    use common::mailbox::{TRASH, mail};
    let server = FakeServer::start();
    server.edit(|s| {
        s.sam().add(mail("kim@x.org", "Gone").in_folder(TRASH));
        s.sam().add(mail("kim@x.org", "Stays"));
    });
    let mut app = App::signed_in(&server).await;
    app.core.open_place("trash".to_owned());
    let rows = |v: &MailView| v.mailbox.as_ref().unwrap().rows.len();
    app.until("the trash", |v| {
        v.mailbox.as_ref().unwrap().place == "trash" && rows(v) == 1
    })
    .await;

    app.core
        .empty_folder(sam(), "trash".to_owned())
        .await
        .unwrap();

    app.until("nothing", |v| rows(v) == 0).await;
    assert_eq!(server.edit(|s| s.sam().messages.len()), 1);
    server.assert_understood();
}

#[tokio::test]
async fn senders_and_rules() {
    let server = FakeServer::start();
    let app = App::signed_in(&server).await;

    app.core
        .save_sender(sam(), " bad@x.org ".to_owned(), false)
        .await
        .unwrap();
    let senders = app.core.senders(sam()).await.unwrap();
    assert_eq!(
        (senders[0].sender.as_str(), senders[0].allow),
        ("bad@x.org", false)
    );
    app.core
        .delete_sender(sam(), senders[0].id.clone())
        .await
        .unwrap();
    assert!(app.core.senders(sam()).await.unwrap().is_empty());

    let rule = Rule {
        id: String::new(),
        name: "Bills".to_owned(),
        from_contains: Some("bank".to_owned()),
        to_contains: None,
        subject_contains: Some(" ".to_owned()),
        has_attachment: Some(true),
        move_to_folder_id: None,
        add_label_id: None,
        mark_read: false,
        star: true,
    };
    app.core.save_rule(sam(), rule).await.unwrap();
    let mut saved = app.core.rules(sam()).await.unwrap().remove(0);
    assert_eq!(saved.subject_contains, None);
    saved.star = false;
    app.core.save_rule(sam(), saved.clone()).await.unwrap();
    let all = app.core.rules(sam()).await.unwrap();
    assert_eq!(all, [saved.clone()]);
    app.core.delete_rule(sam(), saved.id).await.unwrap();
    assert!(app.core.rules(sam()).await.unwrap().is_empty());
    server.assert_understood();
}

#[tokio::test]
async fn how_the_app_behaves_stays_on_the_phone() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    assert_eq!(app.view().preferences.undo_seconds, 10);

    app.core.set_undo_seconds(500);
    app.core.set_loads_pictures(true);
    app.core.set_pictures_from("a@x.org".to_owned(), true);
    app.core.set_pictures_from("b@x.org".to_owned(), true);
    app.core.set_pictures_from("a@x.org".to_owned(), false);
    let as_set = |v: &MailView| {
        let p = &v.preferences;
        p.undo_seconds == 60 && p.loads_pictures && p.pictures_from == ["b@x.org"]
    };
    app.until("the choices", as_set).await;
    let phone = app.phone.clone();
    drop(app);
    App::on(&server, phone)
        .until("the choices again", as_set)
        .await;
}

#[tokio::test]
async fn an_ended_sign_in_shows_wherever_it_is_noticed() {
    let server = FakeServer::start();
    let mut app = App::signed_in(&server).await;
    server.edit(|s| s.sessions.clear());

    assert!(app.core.rules(sam()).await.is_err());

    app.until("it is over", |v| v.accounts[0].is_signed_out)
        .await;
    let MailError::Refused { text, .. } = app.core.senders(sam()).await.unwrap_err();
    assert_eq!(text, "You've been signed out. Sign in again.");
}
