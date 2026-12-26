//! Secure access on the phone (E187): a name and one button, the computer's steps as they happen,
//! and what to do when one stops.

mod common;

use common::{World, connected};
use runova_ffi::view::{
    AppView, CloudflareSecureAccessView, CloudflareSecureStage, CloudflareStepState,
    CloudflareTone, Section,
};
use serde_json::{Value, json};

const READ: &str = "cloudflare.secureAccess";
const START: &str = "cloudflare.secureAccessStart";

fn plan(over: Value) -> Value {
    let mut plan = json!({
        "state": "off", "cloudflare": "ready", "zones": ["example.com", "example.org"],
        "suggestedLabel": "runova-prod", "sshWay": "cloudflare", "risks": [],
        "canCloseSsh": true, "problem": null, "now": null,
    });
    for (key, value) in over.as_object().unwrap() {
        plan[key] = value.clone();
    }
    plan
}

fn now(over: Value) -> Value {
    let mut now = json!({
        "domain": "runova-prod.example.com", "connected": true, "portsClosed": true,
        "ssh": "cloudflare", "reopensSsh": true, "sshReopened": false, "warnings": [],
        "check": {"ok": true, "message": null, "checkedAt": 1},
    });
    for (key, value) in over.as_object().unwrap() {
        now[key] = value.clone();
    }
    now
}

fn run(state: &str, steps: &[(&str, &str)], error: Value) -> Value {
    json!({
        "kind": "on", "state": state, "domain": "runova-prod.example.com", "ssh": "cloudflare",
        "error": error,
        "steps": steps.iter()
            .map(|(id, state)| json!({"id": id, "state": state, "note": null}))
            .collect::<Vec<_>>(),
    })
}

fn read(role: &str, plan: Value, run: Value) -> Value {
    json!({"role": role, "signedIn": true, "plan": plan, "problem": null, "run": run})
}

fn secure(view: &AppView) -> Option<&CloudflareSecureAccessView> {
    view.cloudflare.origin.as_ref()?.secure.as_ref()
}

async fn world_with(answer: Option<Value>) -> World {
    let world = connected().await;
    world.computer.answer(
        "cloudflare.status",
        json!({"configured": true, "locked": false, "accounts": []}),
    );
    world.computer.answer(
        "cloudflare.servers",
        json!([{"id": "srv-1", "name": "prod"}]),
    );
    world.computer.answer(
        "cloudflare.origin",
        json!({"role": "owner", "signedIn": true, "lock": null, "lockProblem": null,
               "tunnel": null, "tunnelProblem": null, "pending": null}),
    );
    world.computer.answer(
        "cloudflare.secureAccessName",
        json!({"state": "free", "message": null}),
    );
    match answer {
        Some(answer) => world.computer.answer(READ, answer),
        None => world.computer.refuse(
            READ,
            "unknown-method",
            "This computer does not know that command.",
        ),
    }
    world.engine.open_section(Some(Section::Cloudflare));
    world
        .until(|v| !v.cloudflare.servers.is_empty(), "the servers")
        .await;
    world.engine.cloudflare_open_origin("srv-1".into());
    world
}

/// The card once it has been at this stage. Looks at every view so far, not only the latest: the
/// computer here knows of no run when it is read again, so a run that starts is only on show until
/// the next read, 20 ms later.
async fn at(world: &World, stage: CloudflareSecureStage) -> CloudflareSecureAccessView {
    let shown = || {
        let views = world.views.0.lock().unwrap();
        let mut cards = views.iter().rev().filter_map(secure);
        cards.find(|s| s.stage == stage).cloned()
    };
    world
        .until(|_| shown().is_some(), &format!("{stage:?}"))
        .await;
    shown().unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn one_press_turns_it_on_with_the_name_filled_in() {
    let world = world_with(Some(read("owner", plan(json!({})), Value::Null))).await;
    let shown = at(&world, CloudflareSecureStage::Form).await;
    let form = shown.form.unwrap();
    assert_eq!(form.label, "runova-prod");
    assert_eq!(form.zone, "example.com");
    assert!(form.close_ssh && form.can_close_ssh);
    assert_eq!(shown.domain, "runova-prod.example.com");
    let doors: Vec<_> = shown.doors.iter().map(|d| d.label.as_str()).collect();
    assert_eq!(doors, ["80 closed", "443 closed", "SSH closed"]);
    assert_eq!(
        shown.primary_label.as_deref(),
        Some("Turn on secure access")
    );
    world
        .until(
            |v| {
                secure(v)
                    .and_then(|s| s.form.as_ref())
                    .is_some_and(|f| f.name_text.contains("is free"))
            },
            "the name",
        )
        .await;

    world.computer.answer(
        START,
        json!({"run": run("running", &[("check", "running"), ("ports", "waiting")], Value::Null), "proof": null}),
    );
    world.engine.cloudflare_secure_go();
    let running = at(&world, CloudflareSecureStage::Running).await;

    assert_eq!(
        world.computer.params_of(START)[0],
        Some(
            json!({"serverId": "srv-1", "zone": "example.com", "label": "runova-prod",
                    "closeSsh": true, "acceptRisks": false})
        )
    );
    assert_eq!(running.steps.len(), 2);
    assert_eq!(running.steps[0].state, CloudflareStepState::Running);
    assert_eq!(running.steps[1].label, "Close ports 80 and 443");
    assert!(running.primary_label.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn what_is_typed_and_picked_is_what_starts() {
    let risks = json!([{"kind": "mail", "name": "mail.example.com"}]);
    let world = world_with(Some(read(
        "owner",
        plan(json!({"risks": risks})),
        Value::Null,
    )))
    .await;
    let shown = at(&world, CloudflareSecureStage::Form).await;
    assert_eq!(shown.risks.len(), 1);
    assert_eq!(shown.risks[0].label, "mail.example.com");
    // The ports stay open, and SSH with them, until the person says otherwise.
    assert!(shown.doors.iter().all(|d| d.open));

    world.engine.cloudflare_secure_name("Core".into());
    world.engine.cloudflare_secure_zone("example.org".into());
    world.engine.cloudflare_secure_accept(true);
    world.engine.cloudflare_secure_close_ssh(false);
    let view = world
        .until(
            |v| secure(v).is_some_and(|s| s.accepted && s.domain == "core.example.org"),
            "the choices",
        )
        .await;
    let doors: Vec<_> = secure(&view)
        .unwrap()
        .doors
        .iter()
        .map(|d| d.open)
        .collect();
    assert_eq!(doors, [false, false, true]);

    world.computer.answer(
        START,
        json!({"run": run("running", &[], Value::Null), "proof": null}),
    );
    world.engine.cloudflare_secure_go();
    at(&world, CloudflareSecureStage::Running).await;
    assert_eq!(
        world.computer.params_of(START)[0],
        Some(
            json!({"serverId": "srv-1", "zone": "example.org", "label": "core",
                    "closeSsh": false, "acceptRisks": true})
        )
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_read_from_before_the_start_does_not_bring_the_form_back() {
    let before = read("owner", plan(json!({})), Value::Null);
    let world = world_with(Some(before.clone())).await;
    at(&world, CloudflareSecureStage::Form).await;

    // The page reads the server again now and then, and the button is pressed before the answer.
    world.computer.keep_silent_on(READ);
    let asked = world.computer.params_of(READ).len();
    world
        .until(
            |_| world.computer.params_of(READ).len() > asked,
            "a read on its way",
        )
        .await;
    world.computer.answer(
        START,
        json!({"run": run("running", &[], Value::Null), "proof": null}),
    );
    world.engine.cloudflare_secure_go();
    at(&world, CloudflareSecureStage::Running).await;
    let steps = |count: usize| move |v: &AppView| secure(v).is_some_and(|s| s.steps.len() == count);
    let going =
        |steps: &[(&str, &str)]| read("owner", plan(json!({})), run("running", steps, Value::Null));
    world.computer.answer(READ, going(&[("check", "running")]));
    world.until(steps(1), "the first step").await;

    let since = world.views.0.lock().unwrap().len();
    world.computer.answer_first_late(READ, before);
    world
        .computer
        .answer(READ, going(&[("check", "done"), ("nginx", "running")]));
    world.until(steps(2), "the second step").await;

    let views = world.views.0.lock().unwrap();
    assert!(
        views[since..]
            .iter()
            .filter_map(secure)
            .all(|s| s.stage == CloudflareSecureStage::Running)
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_taken_name_stops_the_button() {
    let world = world_with(Some(read("owner", plan(json!({})), Value::Null))).await;
    at(&world, CloudflareSecureStage::Form).await;
    world.computer.answer(
        "cloudflare.secureAccessName",
        json!({"state": "taken", "message": "blog.example.com already has a DNS record."}),
    );

    world.engine.cloudflare_secure_name("blog".into());

    let view = world
        .until(
            |v| {
                secure(v)
                    .and_then(|s| s.form.as_ref())
                    .is_some_and(|f| f.name_bad)
            },
            "the refusal",
        )
        .await;
    assert!(!secure(&view).unwrap().can_primary);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_password_is_asked_for_only_when_the_server_wants_it() {
    let world = world_with(Some(read("owner", plan(json!({})), Value::Null))).await;
    at(&world, CloudflareSecureStage::Form).await;
    world.computer.answer(
        START,
        json!({"run": null, "proof": "Confirm your password."}),
    );
    world.engine.cloudflare_secure_go();
    world
        .until(
            |v| secure(v).is_some_and(|s| s.proof.is_some()),
            "the question",
        )
        .await;

    world.computer.answer(
        START,
        json!({"run": run("running", &[], Value::Null), "proof": null}),
    );
    world
        .engine
        .cloudflare_secure_prove("hunter2".into(), String::new());

    let running = at(&world, CloudflareSecureStage::Running).await;
    assert!(running.proof.is_none());
    let sent = world.computer.params_of(START);
    assert_eq!(sent[1].as_ref().unwrap()["password"], "hunter2");
    assert!(sent[1].as_ref().unwrap().get("totpCode").is_none());
    assert_eq!(sent[1].as_ref().unwrap()["label"], "runova-prod");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_run_that_stopped_is_tried_again_or_undone() {
    let failed = run(
        "failed",
        &[("check", "done"), ("proof", "failed"), ("ssh", "skipped")],
        json!("It did not answer. No port was closed."),
    );
    let world = world_with(Some(read("owner", plan(json!({})), failed))).await;
    let shown = at(&world, CloudflareSecureStage::Failed).await;
    assert_eq!(shown.tone, CloudflareTone::Bad);
    assert_eq!(
        shown.problem.as_deref(),
        Some("It did not answer. No port was closed.")
    );
    assert_eq!(shown.steps[1].state, CloudflareStepState::Failed);
    assert_eq!(shown.steps[2].state, CloudflareStepState::Skipped);
    assert_eq!(shown.primary_label.as_deref(), Some("Try again"));
    assert!(shown.can_undo);

    let going = json!({"run": run("running", &[], Value::Null), "proof": null});
    world
        .computer
        .answer("cloudflare.secureAccessRetry", going.clone());
    world.computer.answer("cloudflare.secureAccessOff", going);
    world.engine.cloudflare_secure_go();
    at(&world, CloudflareSecureStage::Running).await;
    assert_eq!(
        world.computer.params_of("cloudflare.secureAccessRetry")[0],
        Some(json!({"serverId": "srv-1"}))
    );
    assert!(world.computer.params_of(START).is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn once_on_it_shows_the_doors_and_turns_off_after_a_question() {
    let on = plan(json!({"state": "on", "now": now(json!({}))}));
    let world = world_with(Some(read("owner", on, Value::Null))).await;
    let shown = at(&world, CloudflareSecureStage::On).await;
    assert_eq!(shown.tone, CloudflareTone::Good);
    assert_eq!(shown.headline, "On: only your own name leads in");
    assert!(shown.works && shown.can_check && shown.can_turn_off);
    assert!(shown.doors.iter().all(|d| !d.open));
    assert!(shown.primary_label.is_none());

    world.computer.answer(
        "cloudflare.secureAccessOff",
        json!({"run": run("running", &[("reopen", "running")], Value::Null), "proof": null}),
    );
    world.engine.cloudflare_secure_turn_off();
    world.until(|v| v.confirm.is_some(), "the question").await;
    assert!(
        world
            .computer
            .params_of("cloudflare.secureAccessOff")
            .is_empty()
    );
    world.engine.confirm();
    at(&world, CloudflareSecureStage::Running).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_name_that_does_not_answer_is_said_and_checked_again() {
    let down = now(json!({"check": {"ok": false, "message": "No answer.", "checkedAt": 1}}));
    let world = world_with(Some(read(
        "owner",
        plan(json!({"state": "on", "now": down})),
        Value::Null,
    )))
    .await;
    let shown = at(&world, CloudflareSecureStage::On).await;
    assert!(!shown.works);
    assert_eq!(shown.problem.as_deref(), Some("No answer."));

    world.computer.answer(
        "cloudflare.secureAccessCheck",
        json!({"plan": plan(json!({"state": "on", "now": now(json!({}))}))}),
    );
    world.engine.cloudflare_secure_check();
    world
        .until(|v| secure(v).is_some_and(|s| s.works), "the answer")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn ports_left_open_can_be_closed_from_here() {
    let open = now(json!({"portsClosed": false, "ssh": "open"}));
    let world = world_with(Some(read(
        "owner",
        plan(json!({"state": "partial", "now": open})),
        Value::Null,
    )))
    .await;
    let shown = at(&world, CloudflareSecureStage::On).await;
    assert_eq!(shown.tone, CloudflareTone::Warning);
    assert_eq!(shown.primary_label.as_deref(), Some("Close the ports"));

    world.computer.answer(
        START,
        json!({"run": run("running", &[], Value::Null), "proof": null}),
    );
    world.engine.cloudflare_secure_go();
    at(&world, CloudflareSecureStage::Running).await;
    let sent = world.computer.params_of(START)[0].clone().unwrap();
    assert_eq!(sent["label"], "runova-prod");
    assert_eq!(sent["zone"], "example.com");
}

#[tokio::test(flavor = "multi_thread")]
async fn others_only_look_and_a_missing_account_is_said() {
    let world = world_with(Some(read("admin", plan(json!({})), Value::Null))).await;
    let shown = at(&world, CloudflareSecureStage::Blocked).await;
    assert!(shown.text.unwrap().contains("Only an Owner"));
    assert!(shown.primary_label.is_none());

    let world = world_with(Some(read(
        "owner",
        plan(json!({"cloudflare": "no-account", "zones": []})),
        Value::Null,
    )))
    .await;
    let shown = at(&world, CloudflareSecureStage::Blocked).await;
    assert!(shown.text.unwrap().contains("Cloudflare account"));
}

#[tokio::test(flavor = "multi_thread")]
async fn an_older_computer_shows_no_card() {
    let world = world_with(None).await;

    let view = world
        .until(
            |v| {
                !world.computer.params_of(READ).is_empty()
                    && v.cloudflare
                        .origin
                        .as_ref()
                        .is_some_and(|o| !o.loading && o.secure.is_none())
            },
            "the page without the card",
        )
        .await;
    assert_eq!(view.error, None);
}
