//! The Codes page (E183): one-time codes kept on the phone, synced end to end with the account's
//! other devices and its teams, against the website's sync routes.

mod common;

use common::sync_server::{
    GITHUB, MINE, PASSPHRASE, Scope, SyncServer, TEAM, TEAM_PASSPHRASE, entry,
};
use common::{CODES_ACCOUNT, World, signed_in_with_codes, start_with_codes};
use runova_ffi::authenticator::view::{
    CodeGroupState, CodeGroupView, CodeRowView, CodesIntent, CodesScreen,
};
use runova_ffi::engine::AppLifecycle;
use runova_ffi::view::{AppView, Section};
use runova_otp::{otp_code, read_otp};
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;

const EXAMPLE: &str = "otpauth://totp/Example:alice@example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Example";

fn codes(view: &AppView) -> &CodesScreen {
    &view.codes
}

fn group(view: &AppView, scope_id: i64) -> Option<&CodeGroupView> {
    codes(view).groups.iter().find(|g| g.scope_id == scope_id)
}

fn rows(view: &AppView) -> Vec<CodeRowView> {
    codes(view)
        .groups
        .iter()
        .flat_map(|g| g.rows.clone())
        .collect()
}

fn row(view: &AppView, issuer: &str) -> Option<CodeRowView> {
    rows(view).into_iter().find(|r| r.issuer == issuer)
}

/// The code the link gives while the row's code is good.
fn expected(link: &str, row: &CodeRowView) -> String {
    let at = row.valid_until_ms.map_or(0, |until| until - 1);
    otp_code(&read_otp(link).unwrap(), at).unwrap().code
}

async fn eventually(check: impl Fn() -> bool, label: &str) {
    for _ in 0..800 {
        if check() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    panic!("timed out waiting for {label}");
}

async fn on_codes(server: Arc<SyncServer>) -> World {
    let world = signed_in_with_codes(server).await;
    world.engine.open_section(Some(Section::Codes));
    world
        .until(
            |v| codes(v).on_show && !codes(v).loading && group(v, MINE).is_some(),
            "the codes page",
        )
        .await;
    world
}

async fn unlock(world: &World, scope_id: i64, text: &str) {
    world
        .until(
            |v| group(v, scope_id).is_some_and(|g| g.state == CodeGroupState::NeedsKey),
            "a group asking for its key",
        )
        .await;
    world.engine.codes(CodesIntent::AskUnlock { scope_id });
    world
        .until(|v| codes(v).unlock.is_some(), "the unlock sheet")
        .await;
    world.engine.codes(CodesIntent::Unlock {
        text: text.to_owned(),
    });
    world
        .until(
            |v| {
                codes(v).unlock.is_none()
                    && group(v, scope_id).is_some_and(|g| g.state == CodeGroupState::Open)
            },
            "the group open",
        )
        .await;
}

async fn unlocked(server: Arc<SyncServer>) -> World {
    let world = on_codes(server).await;
    unlock(&world, MINE, PASSPHRASE).await;
    world
}

fn slot(world: &World) -> String {
    world
        .store
        .0
        .lock()
        .unwrap()
        .get(&format!("vault-sync:{CODES_ACCOUNT}"))
        .cloned()
        .unwrap_or_default()
}

#[tokio::test(flavor = "multi_thread")]
async fn codes_from_a_computer_show_here_and_still_show_with_no_network() {
    let server = Arc::new(SyncServer::new(vec![Scope::mine()]));
    server.put(MINE, "a", &entry("a", "GitHub", GITHUB));
    let world = on_codes(server.clone()).await;
    let view = world
        .until(
            |v| {
                group(v, MINE)
                    .is_some_and(|g| g.state == CodeGroupState::NeedsKey && g.waiting == 1)
            },
            "the key asked for",
        )
        .await;
    assert!(rows(&view).is_empty());

    world
        .engine
        .codes(CodesIntent::AskUnlock { scope_id: MINE });
    world
        .until(|v| codes(v).unlock.is_some(), "the sheet")
        .await;
    world.engine.codes(CodesIntent::Unlock {
        text: "not the passphrase at all".into(),
    });
    let view = world
        .until(
            |v| codes(v).unlock.as_ref().is_some_and(|u| u.error.is_some()),
            "a wrong passphrase said",
        )
        .await;
    assert_eq!(
        codes(&view).unlock.as_ref().unwrap().error.as_deref(),
        Some("That passphrase or recovery phrase is not right.")
    );

    world.engine.codes(CodesIntent::Unlock {
        text: PASSPHRASE.into(),
    });
    let view = world
        .until(
            |v| rows(v).len() == 1 && codes(v).unlock.is_none(),
            "the code",
        )
        .await;
    let github = row(&view, "GitHub").expect("the GitHub row");
    assert_eq!(github.account, "octocat");
    assert_eq!(github.initial, "G");
    assert_eq!((github.digits, github.period, github.hotp), (6, 30, false));
    assert_eq!(github.code, expected(GITHUB, &github));
    assert!(github.next_code.is_some());
    assert!(!github.broken);
    assert!(codes(&view).sync_line.starts_with("Synced"));

    // The phone alone: a cold start with no network still shows the code.
    let store = world.store.clone();
    drop(world);
    server.down.store(true, Ordering::SeqCst);
    let again = start_with_codes(store, server.clone()).await;
    again.engine.open_section(Some(Section::Codes));
    let view = again
        .until(
            |v| rows(v).len() == 1 && codes(v).offline,
            "the code offline",
        )
        .await;
    assert_eq!(codes(&view).sync_line, "Offline. Codes still work.");
    let github = row(&view, "GitHub").unwrap();
    assert_eq!(github.code, expected(GITHUB, &github));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_code_added_on_the_phone_reaches_the_account_sealed() {
    let server = Arc::new(SyncServer::new(vec![Scope::mine()]));
    let world = unlocked(server.clone()).await;

    world.engine.codes(CodesIntent::Read {
        text: EXAMPLE.into(),
    });
    let view = world
        .until(|v| codes(v).adding.is_some(), "the add sheet")
        .await;
    let adding = codes(&view).adding.clone().unwrap();
    assert_eq!(adding.items.len(), 1);
    assert_eq!(adding.items[0].issuer, "Example");
    assert_eq!(adding.items[0].account, "alice@example.com");
    assert_eq!(adding.items[0].code.len(), 6);
    assert_eq!(adding.target, Some(MINE));
    assert_eq!(adding.targets.len(), 1);
    assert_eq!(adding.targets[0].name, "Mine");

    world.engine.codes(CodesIntent::SaveAdding);
    let view = world
        .until(
            |v| row(v, "Example").is_some() && codes(v).adding.is_none(),
            "the new row",
        )
        .await;
    assert_eq!(codes(&view).notice.as_deref(), Some("Code saved."));
    eventually(|| server.items(MINE).len() == 1, "the code on the server").await;
    let id = server.items(MINE)[0].clone();
    let stored = server.opened(MINE, &id).expect("a computer opens it");
    assert_eq!(stored["type"], "login");
    assert_eq!(stored["title"], "Example");
    assert_eq!(stored["username"], "alice@example.com");
    assert_eq!(stored["password"], "");
    let kept = read_otp(stored["totpSecret"].as_str().unwrap()).unwrap();
    assert_eq!(kept, read_otp(EXAMPLE).unwrap());
    // Nothing of it went over in the clear.
    for body in &server.state.lock().unwrap().bodies {
        for secret in ["alice@example.com", "GEZDGNBV", "Example"] {
            assert!(!body.contains(secret), "{secret} in {body}");
        }
    }

    // Read again, it is said to be there already, and saving keeps one.
    world.engine.codes(CodesIntent::Read {
        text: EXAMPLE.into(),
    });
    let view = world
        .until(|v| codes(v).adding.is_some(), "the add sheet")
        .await;
    assert!(codes(&view).adding.as_ref().unwrap().items[0].duplicate);
    world.engine.codes(CodesIntent::SaveAdding);
    world
        .until(|v| codes(v).adding.is_none(), "the sheet closed")
        .await;
    assert_eq!(server.items(MINE).len(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_typed_key_becomes_a_code_and_a_bad_one_is_said_to_be() {
    let server = Arc::new(SyncServer::new(vec![Scope::mine()]));
    let world = unlocked(server.clone()).await;
    world.engine.codes(CodesIntent::Type {
        issuer: "Bank".into(),
        account: "erin".into(),
        key: "jbsw y3dp ehpk 3pxp".into(),
        hotp: false,
        digits: 8,
        period: 60,
        algorithm: "SHA256".into(),
    });
    let view = world
        .until(|v| codes(v).adding.is_some(), "the add sheet")
        .await;
    assert_eq!(codes(&view).adding.as_ref().unwrap().items[0].code.len(), 8);
    world.engine.codes(CodesIntent::SaveAdding);
    let view = world
        .until(|v| row(v, "Bank").is_some(), "the typed code")
        .await;
    let bank = row(&view, "Bank").unwrap();
    assert_eq!((bank.digits, bank.period), (8, 60));

    world.engine.codes(CodesIntent::Type {
        issuer: "Bank".into(),
        account: "erin".into(),
        key: "not a key!".into(),
        hotp: false,
        digits: 6,
        period: 30,
        algorithm: "SHA1".into(),
    });
    let view = world
        .until(|v| codes(v).error.is_some(), "the problem said")
        .await;
    assert_eq!(
        codes(&view).error.as_deref(),
        Some("That key can't be read. Check it and try again.")
    );
    assert!(codes(&view).adding.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn what_is_not_a_sign_in_code_is_said_to_be_one_and_never_opened() {
    let server = Arc::new(SyncServer::new(vec![Scope::mine()]));
    let world = unlocked(server).await;
    for text in [
        "https://example.com/login?next=/",
        "WIFI:S:home;T:WPA;P:secret;;",
        "otpauth://totp/Bad?secret=1",
    ] {
        world.engine.codes(CodesIntent::Read { text: text.into() });
        let view = world
            .until(|v| codes(v).error.is_some(), "the problem said")
            .await;
        let error = codes(&view).error.clone().unwrap();
        assert!(!error.contains(text));
        assert!(codes(&view).adding.is_none());
        world.engine.codes(CodesIntent::Search {
            text: String::new(),
        });
        world.until(|v| codes(v).error.is_none(), "cleared").await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_google_export_brings_every_code_it_can() {
    let file: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../../../packages/protocol/test-vectors/otp-v1.json"
        ))
        .unwrap(),
    )
    .unwrap();
    let case = file["migration"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| {
            c["note"]
                .as_str()
                .unwrap()
                .starts_with("entries Runova can not use")
        })
        .unwrap()
        .clone();
    let server = Arc::new(SyncServer::new(vec![Scope::mine()]));
    let world = unlocked(server.clone()).await;
    world.engine.codes(CodesIntent::Read {
        text: case["input"].as_str().unwrap().into(),
    });
    let view = world
        .until(|v| codes(v).adding.is_some(), "the add sheet")
        .await;
    let adding = codes(&view).adding.clone().unwrap();
    assert_eq!(
        adding.items.len(),
        case["entries"].as_array().unwrap().len()
    );
    assert_eq!(u64::from(adding.skipped), case["skipped"].as_u64().unwrap());
    world.engine.codes(CodesIntent::SaveAdding);
    let count = adding.items.len();
    world.until(|v| rows(v).len() == count, "every code").await;
    eventually(
        || server.items(MINE).len() == count,
        "every code on the server",
    )
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_key_reaches_native_code_only_after_the_phones_check() {
    let server = Arc::new(SyncServer::new(vec![Scope::mine()]));
    server.put(MINE, "a", &entry("a", "GitHub", GITHUB));
    let world = unlocked(server).await;
    world.until(|v| rows(v).len() == 1, "the code").await;

    world.engine.codes(CodesIntent::Reveal {
        scope_id: MINE,
        id: "a".into(),
    });
    let view = world
        .until(|v| codes(v).biometric.is_some(), "the check asked for")
        .await;
    assert!(codes(&view).revealed.is_none());
    let check = codes(&view).biometric.clone().unwrap();
    assert!(!check.reason.contains("octocat"));
    world.engine.biometric_result(check.id, false);
    let view = world
        .until(
            |v| codes(v).biometric.is_none() && codes(v).error.is_some(),
            "the check refused",
        )
        .await;
    assert!(codes(&view).revealed.is_none());
    // No view so far held the key, in any field.
    for view in world.views.0.lock().unwrap().iter() {
        assert!(codes(view).revealed.is_none());
        assert!(!format!("{view:?}").contains("JBSWY3DP"));
    }

    world.engine.codes(CodesIntent::Reveal {
        scope_id: MINE,
        id: "a".into(),
    });
    let view = world
        .until(|v| codes(v).biometric.is_some(), "the check asked for")
        .await;
    world
        .engine
        .biometric_result(codes(&view).biometric.as_ref().unwrap().id, true);
    let view = world
        .until(|v| codes(v).revealed.is_some(), "the key shown")
        .await;
    let shown = codes(&view).revealed.clone().unwrap();
    assert_eq!(shown.key, "JBSW Y3DP EHPK 3PXP");
    assert_eq!(read_otp(&shown.link).unwrap(), read_otp(GITHUB).unwrap());
    assert!(!format!("{view:?}").contains("JBSWY3DP"));

    world.engine.codes(CodesIntent::HideKey);
    world
        .until(|v| codes(v).revealed.is_none(), "the key hidden")
        .await;

    // Leaving the app hides it too.
    world.engine.codes(CodesIntent::Reveal {
        scope_id: MINE,
        id: "a".into(),
    });
    let view = world
        .until(|v| codes(v).biometric.is_some(), "the check asked for")
        .await;
    world
        .engine
        .biometric_result(codes(&view).biometric.as_ref().unwrap().id, true);
    world
        .until(|v| codes(v).revealed.is_some(), "the key shown")
        .await;
    world
        .engine
        .lifecycle(AppLifecycle::Backgrounded { grace_ms: 60_000 });
    world
        .until(|v| codes(v).revealed.is_none(), "the key hidden")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn deleting_takes_the_phones_check_and_a_yes() {
    let server = Arc::new(SyncServer::new(vec![Scope::mine()]));
    server.put(MINE, "a", &entry("a", "GitHub", GITHUB));
    let world = unlocked(server.clone()).await;
    world.until(|v| rows(v).len() == 1, "the code").await;
    let delete = || {
        world.engine.codes(CodesIntent::Delete {
            scope_id: MINE,
            id: "a".into(),
        })
    };

    delete();
    let view = world
        .until(|v| codes(v).biometric.is_some(), "the check")
        .await;
    world
        .engine
        .biometric_result(codes(&view).biometric.as_ref().unwrap().id, false);
    let view = world
        .until(|v| codes(v).biometric.is_none(), "refused")
        .await;
    assert!(codes(&view).confirm_delete.is_none());

    delete();
    let view = world
        .until(|v| codes(v).biometric.is_some(), "the check")
        .await;
    world
        .engine
        .biometric_result(codes(&view).biometric.as_ref().unwrap().id, true);
    world
        .until(|v| codes(v).confirm_delete.is_some(), "Delete it?")
        .await;
    world.engine.codes(CodesIntent::DeleteAnswer { yes: false });
    let view = world
        .until(|v| codes(v).confirm_delete.is_none(), "kept")
        .await;
    assert_eq!(rows(&view).len(), 1);

    delete();
    let view = world
        .until(|v| codes(v).biometric.is_some(), "the check")
        .await;
    world
        .engine
        .biometric_result(codes(&view).biometric.as_ref().unwrap().id, true);
    world
        .until(|v| codes(v).confirm_delete.is_some(), "Delete it?")
        .await;
    world.engine.codes(CodesIntent::DeleteAnswer { yes: true });
    world.until(|v| rows(v).is_empty(), "the code gone").await;
    eventually(|| server.items(MINE).is_empty(), "gone from the server").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_next_hotp_code_is_kept_before_it_shows() {
    let hotp = |c: u32| {
        format!("otpauth://hotp/Bank:erin?secret=JBSWY3DPEHPK3PXP&issuer=Bank&counter={c}")
    };
    let server = Arc::new(SyncServer::new(vec![Scope::mine()]));
    server.put(MINE, "h", &entry("h", "Bank", &hotp(5)));
    let world = unlocked(server.clone()).await;
    let view = world.until(|v| row(v, "Bank").is_some(), "the code").await;
    let bank = row(&view, "Bank").unwrap();
    assert!(bank.hotp);
    assert_eq!(bank.valid_until_ms, None);
    assert_eq!(bank.code, expected(&hotp(5), &bank));

    world.engine.codes(CodesIntent::Next {
        scope_id: MINE,
        id: "h".into(),
    });
    let six = expected(&hotp(6), &bank);
    world
        .until(
            |v| row(v, "Bank").is_some_and(|r| r.code == six),
            "the next code",
        )
        .await;
    assert!(slot(&world).contains("counter=6"), "kept before shown");
    eventually(
        || {
            server
                .opened(MINE, "h")
                .is_some_and(|e| e["totpSecret"].as_str().unwrap().contains("counter=6"))
        },
        "the counter on the server",
    )
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn sharing_with_a_team_moves_the_code_there_and_only_then_out_of_mine() {
    let server = Arc::new(SyncServer::new(vec![Scope::mine(), Scope::team(true)]));
    server.put(MINE, "a", &entry("a", "GitHub", GITHUB));
    let world = unlocked(server.clone()).await;
    let view = world
        .until(|v| group(v, TEAM).is_some(), "the team asking for its key")
        .await;
    assert_eq!(group(&view, TEAM).unwrap().name, "Design team");
    unlock(&world, TEAM, TEAM_PASSPHRASE).await;

    world.engine.codes(CodesIntent::Open {
        scope_id: MINE,
        id: "a".into(),
    });
    let view = world
        .until(|v| codes(v).detail.is_some(), "the detail")
        .await;
    let detail = codes(&view).detail.clone().unwrap();
    assert_eq!(detail.place, "Mine");
    assert!(detail.can_edit && detail.has_password);
    assert_eq!(detail.move_to.len(), 1);
    assert_eq!(detail.move_to[0].scope_id, TEAM);

    world.engine.codes(CodesIntent::Move {
        scope_id: MINE,
        id: "a".into(),
        to: TEAM,
    });
    eventually(
        || server.items(TEAM) == ["a"] && server.items(MINE).is_empty(),
        "the code in the team only",
    )
    .await;
    {
        let state = server.state.lock().unwrap();
        let written = state.records.iter().find(|r| r.scope == TEAM).unwrap();
        let removed = state.records.iter().find(|r| r.scope == MINE).unwrap();
        assert!(removed.deleted && written.revision < removed.revision);
    }
    let view = world
        .until(
            |v| group(v, TEAM).is_some_and(|g| g.rows.len() == 1),
            "the code under the team",
        )
        .await;
    assert!(group(&view, MINE).unwrap().rows.is_empty());
    assert_eq!(
        server.opened(TEAM, "a").unwrap()["password"],
        "S3ntinel-pass"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_viewer_sees_a_teams_codes_and_changes_none() {
    let server = Arc::new(SyncServer::new(vec![Scope::mine(), Scope::team(false)]));
    server.put(
        TEAM,
        "t",
        &entry(
            "t",
            "Shared",
            "otpauth://totp/Shared:team?secret=JBSWY3DPEHPK3PXP&issuer=Shared",
        ),
    );
    server.put(MINE, "a", &entry("a", "GitHub", GITHUB));
    let world = unlocked(server.clone()).await;
    unlock(&world, TEAM, TEAM_PASSPHRASE).await;
    let view = world
        .until(|v| row(v, "Shared").is_some(), "the team's code")
        .await;
    assert!(!group(&view, TEAM).unwrap().can_write);

    world.engine.codes(CodesIntent::Open {
        scope_id: TEAM,
        id: "t".into(),
    });
    let view = world
        .until(|v| codes(v).detail.is_some(), "the detail")
        .await;
    let detail = codes(&view).detail.clone().unwrap();
    assert!(!detail.can_edit);
    assert!(detail.move_to.is_empty());
    world.engine.codes(CodesIntent::Rename {
        scope_id: TEAM,
        id: "t".into(),
        issuer: "Mine now".into(),
        account: String::new(),
    });
    let view = world.until(|v| codes(v).error.is_some(), "refused").await;
    assert_eq!(
        codes(&view).error.as_deref(),
        Some("You can only view this team's codes.")
    );

    // Nor can one of the person's own codes be moved there.
    world.engine.codes(CodesIntent::Open {
        scope_id: MINE,
        id: "a".into(),
    });
    let view = world
        .until(
            |v| codes(v).detail.as_ref().is_some_and(|d| d.scope_id == MINE),
            "the detail",
        )
        .await;
    assert!(codes(&view).detail.as_ref().unwrap().move_to.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn the_accounts_first_key_is_made_here_and_its_phrase_shown_once() {
    let server = Arc::new(SyncServer::new(vec![Scope::keyless()]));
    let world = on_codes(server.clone()).await;
    world
        .until(
            |v| group(v, MINE).is_some_and(|g| g.state == CodeGroupState::NoKeyYet),
            "no key yet",
        )
        .await;
    world.engine.codes(CodesIntent::AskSetUp);
    world
        .until(|v| codes(v).set_up.is_some(), "the set up sheet")
        .await;

    world.engine.codes(CodesIntent::SetUp {
        passphrase: "too short".into(),
        again: "too short".into(),
    });
    let view = world
        .until(
            |v| codes(v).set_up.as_ref().is_some_and(|s| s.error.is_some()),
            "too short",
        )
        .await;
    assert_eq!(
        codes(&view).set_up.as_ref().unwrap().error.as_deref(),
        Some("Use at least 12 characters. A few unrelated words work well.")
    );
    world.engine.codes(CodesIntent::SetUp {
        passphrase: "password1234".into(),
        again: "password1234".into(),
    });
    world
        .until(
            |v| {
                codes(v).set_up.as_ref().is_some_and(|s| {
                    s.error.as_deref()
                        == Some("That passphrase is too easy to guess. Add more words or make it longer.")
                })
            },
            "too easy",
        )
        .await;
    world.engine.codes(CodesIntent::SetUp {
        passphrase: PASSPHRASE.into(),
        again: "violet lantern orbit 24".into(),
    });
    let view = world
        .until(
            |v| {
                codes(v).set_up.as_ref().is_some_and(|s| {
                    s.error.as_deref() == Some("The two passphrases are not the same.")
                })
            },
            "not the same",
        )
        .await;
    assert!(server.state.lock().unwrap().scopes[0].envelope.is_none());
    drop(view);

    world.engine.codes(CodesIntent::SetUp {
        passphrase: PASSPHRASE.into(),
        again: PASSPHRASE.into(),
    });
    let view = world
        .until(
            |v| {
                codes(v)
                    .set_up
                    .as_ref()
                    .is_some_and(|s| !s.phrase.is_empty())
            },
            "the phrase",
        )
        .await;
    let phrase = codes(&view).set_up.as_ref().unwrap().phrase.clone();
    assert_eq!(phrase.len(), 24);
    assert!(!format!("{view:?}").contains(&phrase.join(" ")));
    assert_eq!(group(&view, MINE).unwrap().state, CodeGroupState::Open);
    // Kept with the other recovery phrases on this phone, behind the same check.
    assert!(
        view.recovery_phrases
            .items
            .iter()
            .any(|p| p.opens == "Synced data (recovery key)")
    );
    world.engine.codes(CodesIntent::SetUpDone);
    world
        .until(|v| codes(v).set_up.is_none(), "the phrase gone")
        .await;

    // Codes made now go out under the new key, which another device opens.
    world.engine.codes(CodesIntent::Read {
        text: EXAMPLE.into(),
    });
    world
        .until(|v| codes(v).adding.is_some(), "the add sheet")
        .await;
    world.engine.codes(CodesIntent::SaveAdding);
    eventually(|| server.items(MINE).len() == 1, "the code on the server").await;
    let id = server.items(MINE)[0].clone();
    assert_eq!(server.opened(MINE, &id).unwrap()["title"], "Example");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_sync_that_ends_after_sign_out_keeps_nothing() {
    let server = Arc::new(SyncServer::new(vec![Scope::mine()]));
    server.put(MINE, "a", &entry("a", "GitHub", GITHUB));
    let world = unlocked(server.clone()).await;
    world.until(|v| rows(v).len() == 1, "the code").await;
    assert!(slot(&world).contains("JBSWY3DP"));

    server.hold();
    world.engine.codes(CodesIntent::Sync);
    tokio::time::sleep(Duration::from_millis(50)).await;
    world.engine.sign_out();
    world
        .until(
            |v| v.auth == runova_ffi::view::AuthState::SignedOut,
            "signed out",
        )
        .await;
    server.release();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(slot(&world), "");
    let view = world.latest().unwrap();
    assert!(rows(&view).is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_phone_clock_far_from_the_servers_is_warned_about() {
    let server = Arc::new(SyncServer::new(vec![Scope::mine()]));
    server.with(|s| s.clock_ahead_ms = Some(5 * 60 * 1000));
    let world = on_codes(server.clone()).await;
    let view = world
        .until(|v| codes(v).clock_warning.is_some(), "the warning")
        .await;
    assert_eq!(
        codes(&view).clock_warning.as_deref(),
        Some(
            "This phone's clock is 5 minutes behind, so sites may refuse its codes. Set the time automatically in the phone's settings."
        )
    );
    server.with(|s| s.clock_ahead_ms = Some(10_000));
    world.engine.codes(CodesIntent::Sync);
    world
        .until(|v| codes(v).clock_warning.is_none(), "no warning")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn an_edit_made_elsewhere_meanwhile_asks_which_to_keep() {
    let server = Arc::new(SyncServer::new(vec![Scope::mine()]));
    server.put(MINE, "a", &entry("a", "GitHub", GITHUB));
    let world = unlocked(server.clone()).await;
    world.until(|v| rows(v).len() == 1, "the code").await;
    server.down.store(true, Ordering::SeqCst);
    world.engine.codes(CodesIntent::Rename {
        scope_id: MINE,
        id: "a".into(),
        issuer: "GitHub work".into(),
        account: "octocat".into(),
    });
    world
        .until(|v| row(v, "GitHub work").is_some(), "renamed here")
        .await;
    server.put(MINE, "a", &entry("a", "GitHub home", GITHUB));
    server.down.store(false, Ordering::SeqCst);
    world.engine.codes(CodesIntent::Sync);
    let view = world
        .until(|v| codes(v).conflicts.len() == 1, "the conflict")
        .await;
    let conflict = codes(&view).conflicts[0].clone();
    assert!(conflict.readable && !conflict.theirs_deleted);
    world.engine.codes(CodesIntent::KeepMine {
        scope_id: MINE,
        id: "a".into(),
    });
    world
        .until(|v| codes(v).conflicts.is_empty(), "settled")
        .await;
    eventually(
        || {
            server
                .opened(MINE, "a")
                .is_some_and(|e| e["title"] == "GitHub work")
        },
        "mine on the server",
    )
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn codes_roll_over_on_their_own_while_the_page_shows() {
    let quick = "otpauth://totp/Fast:erin?secret=JBSWY3DPEHPK3PXP&issuer=Fast&period=1";
    let server = Arc::new(SyncServer::new(vec![Scope::mine()]));
    server.put(MINE, "f", &entry("f", "Fast", quick));
    let world = unlocked(server).await;
    let view = world.until(|v| row(v, "Fast").is_some(), "the code").await;
    let first = row(&view, "Fast").unwrap().valid_until_ms.unwrap();
    let view = world
        .until(
            |v| row(v, "Fast").is_some_and(|r| r.valid_until_ms.unwrap() > first),
            "the next code",
        )
        .await;
    let next = row(&view, "Fast").unwrap();
    assert_eq!(next.code, expected(quick, &next));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_search_keeps_the_codes_that_match() {
    let server = Arc::new(SyncServer::new(vec![Scope::mine()]));
    server.put(MINE, "a", &entry("a", "GitHub", GITHUB));
    server.put(MINE, "b", &entry("b", "Bank", "JBSWY3DPEHPK3PXP"));
    let world = unlocked(server).await;
    let view = world.until(|v| rows(v).len() == 2, "both").await;
    // In order of name, and a bare key takes the entry's own title and username.
    let names: Vec<String> = rows(&view).into_iter().map(|r| r.issuer).collect();
    assert_eq!(names, ["Bank", "GitHub"]);
    assert_eq!(row(&view, "Bank").unwrap().account, "erin");

    world
        .engine
        .codes(CodesIntent::Search { text: "git".into() });
    let view = world.until(|v| rows(v).len() == 1, "one").await;
    assert_eq!(rows(&view)[0].issuer, "GitHub");
    world.engine.codes(CodesIntent::Favorite {
        scope_id: MINE,
        id: "b".into(),
        on: true,
    });
    world.engine.codes(CodesIntent::Search {
        text: String::new(),
    });
    let view = world
        .until(
            |v| rows(v).len() == 2 && rows(v)[0].favorite,
            "the favorite first",
        )
        .await;
    assert_eq!(rows(&view)[0].issuer, "Bank");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_demo_has_codes_and_sends_nothing() {
    let demo = common::in_demo().await;
    let world = &demo.world;
    world.engine.open_section(Some(Section::Codes));
    let view = world
        .until(|v| rows(v).len() >= 3, "the sample codes")
        .await;
    assert!(group(&view, rows(&view)[0].scope_id).is_some());
    for row in rows(&view) {
        assert_eq!(row.code.len(), row.digits as usize);
    }
}

/// The same code under a new key, as a computer would write it after the site's 2FA was set up again.
const GITHUB_NEW_KEY: &str =
    "otpauth://totp/GitHub:octocat?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=GitHub";

#[tokio::test(flavor = "multi_thread")]
async fn a_tap_made_while_a_sync_runs_never_undoes_what_it_brought() {
    let server = Arc::new(SyncServer::new(vec![Scope::mine()]));
    server.put(MINE, "a", &entry("a", "GitHub", GITHUB));
    let world = unlocked(server.clone()).await;
    world.until(|v| rows(v).len() == 1, "the code").await;

    // A computer sets the code up again under a new key while the phone's sync waits at the door.
    server.put(MINE, "a", &entry("a", "GitHub", GITHUB_NEW_KEY));
    server.hold();
    world.engine.codes(CodesIntent::Sync);
    tokio::time::sleep(Duration::from_millis(50)).await;
    world.engine.codes(CodesIntent::Favorite {
        scope_id: MINE,
        id: "a".into(),
        on: true,
    });
    server.release();

    eventually(
        || {
            server
                .opened(MINE, "a")
                .is_some_and(|e| e["favorite"] == true)
        },
        "the favorite on the server",
    )
    .await;
    let held = server.opened(MINE, "a").unwrap();
    assert_eq!(held["totpSecret"], GITHUB_NEW_KEY);
    let view = world
        .until(
            |v| row(v, "GitHub").is_some_and(|r| r.favorite),
            "the favorite here",
        )
        .await;
    let shown = row(&view, "GitHub").unwrap();
    assert_eq!(shown.code, expected(GITHUB_NEW_KEY, &shown));
}

async fn set_up_sheet(server: Arc<SyncServer>) -> World {
    let world = on_codes(server).await;
    world
        .until(
            |v| group(v, MINE).is_some_and(|g| g.state == CodeGroupState::NoKeyYet),
            "no key yet",
        )
        .await;
    world.engine.codes(CodesIntent::AskSetUp);
    world
        .until(|v| codes(v).set_up.is_some(), "the set up sheet")
        .await;
    world
}

fn kept_sync_phrases(world: &World) -> usize {
    world
        .store
        .0
        .lock()
        .unwrap()
        .get("recovery-phrases")
        .map_or(0, |index| index.matches("sync-recovery").count())
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_keys_phrase_is_kept_before_the_key_leaves_the_phone() {
    let server = Arc::new(SyncServer::new(vec![Scope::keyless()]));
    let world = set_up_sheet(server.clone()).await;
    server.hold_keys();
    world.engine.codes(CodesIntent::SetUp {
        passphrase: PASSPHRASE.into(),
        again: PASSPHRASE.into(),
    });
    eventually(|| kept_sync_phrases(&world) == 1, "the phrase kept").await;
    assert!(server.envelope(MINE).is_none());
    server.release_keys();
    world
        .until(
            |v| {
                codes(v)
                    .set_up
                    .as_ref()
                    .is_some_and(|s| !s.phrase.is_empty())
            },
            "the phrase shown",
        )
        .await;
    // Kept once, not again when it shows.
    assert_eq!(kept_sync_phrases(&world), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_key_stored_whose_answer_was_lost_still_counts() {
    let server = Arc::new(SyncServer::new(vec![Scope::keyless()]));
    server.with(|s| s.lose_key_answer = true);
    let world = set_up_sheet(server.clone()).await;
    world.engine.codes(CodesIntent::SetUp {
        passphrase: PASSPHRASE.into(),
        again: PASSPHRASE.into(),
    });
    let view = world
        .until(
            |v| {
                codes(v)
                    .set_up
                    .as_ref()
                    .is_some_and(|s| !s.phrase.is_empty())
            },
            "the phrase shown",
        )
        .await;
    assert!(server.envelope(MINE).is_some());
    assert_eq!(group(&view, MINE).unwrap().state, CodeGroupState::Open);
    assert_eq!(kept_sync_phrases(&world), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_key_the_server_refused_leaves_no_phrase_behind() {
    let server = Arc::new(SyncServer::new(vec![Scope::keyless()]));
    let world = set_up_sheet(server.clone()).await;
    server.hold_keys();
    world.engine.codes(CodesIntent::SetUp {
        passphrase: PASSPHRASE.into(),
        again: PASSPHRASE.into(),
    });
    eventually(|| kept_sync_phrases(&world) == 1, "the phrase kept").await;
    // Another device stores its key first.
    let theirs = Scope::mine().envelope;
    server.with(|s| {
        s.scopes[0].envelope = theirs;
        s.scopes[0].key_version = Some(1);
    });
    server.release_keys();
    let view = world
        .until(
            |v| codes(v).set_up.as_ref().is_some_and(|s| s.error.is_some()),
            "refused",
        )
        .await;
    assert!(codes(&view).set_up.as_ref().unwrap().phrase.is_empty());
    eventually(|| kept_sync_phrases(&world) == 0, "the phrase gone").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn closing_a_codes_sheet_hides_its_key() {
    let server = Arc::new(SyncServer::new(vec![Scope::mine()]));
    server.put(MINE, "a", &entry("a", "GitHub", GITHUB));
    let world = unlocked(server).await;
    world.until(|v| rows(v).len() == 1, "the code").await;
    world.engine.codes(CodesIntent::Open {
        scope_id: MINE,
        id: "a".into(),
    });
    world.engine.codes(CodesIntent::Reveal {
        scope_id: MINE,
        id: "a".into(),
    });
    let view = world
        .until(|v| codes(v).biometric.is_some(), "the check asked for")
        .await;
    world
        .engine
        .biometric_result(codes(&view).biometric.as_ref().unwrap().id, true);
    world
        .until(|v| codes(v).revealed.is_some(), "the key shown")
        .await;
    world.engine.codes(CodesIntent::CloseDetail);
    world
        .until(
            |v| codes(v).detail.is_none() && codes(v).revealed.is_none(),
            "the sheet and key gone",
        )
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn codes_cross_to_native_code_only_while_their_page_shows() {
    let server = Arc::new(SyncServer::new(vec![Scope::mine()]));
    server.put(MINE, "a", &entry("a", "GitHub", GITHUB));
    let world = unlocked(server).await;
    world.until(|v| rows(v).len() == 1, "the code").await;
    world.engine.open_section(Some(Section::Boards));
    let view = world.until(|v| !codes(v).on_show, "another page").await;
    assert!(codes(&view).groups.is_empty());
    assert!(!format!("{view:?}").contains("octocat"));
    world.engine.open_section(Some(Section::Codes));
    world.until(|v| rows(v).len() == 1, "the code again").await;
}
