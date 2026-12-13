//! Teams of agents on the phone (E170). What the computer answers comes from
//! `packages/protocol/test-vectors/teams-v1.json`, which the desktop's own tests write.

mod common;

use common::{World, connected, connected_demo, signed_in};
use runova_ffi::engine::Engine;
use runova_ffi::notifications::notification_destination;
use runova_ffi::view::{
    AppView, ConnectionPhase, NotificationDestination, Section, TeamCardKind, TeamMark,
    TeamRunView, TeamStage, TeamStep, TeamTone,
};
use serde_json::{Value, json};

fn example(name: &str) -> Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../../../packages/protocol/test-vectors/teams-v1.json"
    );
    let all: Value = serde_json::from_str(&std::fs::read_to_string(path).expect("teams-v1.json"))
        .expect("the shared examples");
    all[name].clone()
}

async fn on_teams() -> World {
    let world = connected().await;
    world.engine.set_time_zone("UTC".to_owned());
    world.computer.answer("teams.runs", example("runs"));
    world.engine.open_section(Some(Section::Teams));
    world.until(|v| !v.teams.runs.is_empty(), "the runs").await;
    world
}

/// Opens run1 with one of the shared examples on screen.
async fn on_run(name: &str) -> (World, TeamRunView) {
    let world = on_teams().await;
    world.computer.answer("teams.run", example(name));
    world.engine.teams_open_run("run1".to_owned());
    let view = world.until(|v| v.teams.run.is_some(), "the run").await;
    (world, view.teams.run.unwrap())
}

async fn until_called(world: &World, method: &str, times: usize) -> Vec<Option<Value>> {
    for _ in 0..400 {
        let calls = world.computer.params_of(method);
        if calls.len() >= times {
            return calls;
        }
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    }
    panic!("{method} was not called {times} times");
}

fn done() -> Value {
    json!({"ok": true, "message": "Done."})
}

// ---------------------------------------------------------------------------------------------
// What is on screen
// ---------------------------------------------------------------------------------------------

#[tokio::test(flavor = "multi_thread")]
async fn the_runs_say_what_waits_how_far_they_are_and_where_they_belong() {
    let world = on_teams().await;
    let runs = world.latest().unwrap().teams.runs;

    assert_eq!(runs[0].title, "Pay by card");
    assert_eq!(runs[0].project, "Shop");
    assert_eq!(
        runs[0].waiting_label.as_deref(),
        Some("1 thing waits for you")
    );
    assert_eq!(runs[0].progress_label, "0 of 2 tasks done");
    assert!(runs[0].status.live && !runs[0].over);
    assert_eq!(runs[0].meta, "Opus and 2 agents · 132.8K tokens");

    assert_eq!(runs[1].title, "An old one");
    assert!(runs[1].over);
    assert_eq!(runs[1].percent, 100);
    assert_eq!(runs[1].waiting_label, None);
    assert_eq!(runs[1].status.tone, TeamTone::Success);
    assert!(!runs[1].when.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_question_shows_who_asks_why_it_was_passed_on_and_the_options() {
    let (_world, run) = on_run("question").await;

    let card = &run.cards[0];
    assert_eq!(card.title, "Sonnet 1 asks about T001");
    assert_eq!(
        card.description.as_deref(),
        Some("Opus passed this on: Only you know.")
    );
    assert_eq!(card.detail.as_deref(), Some("Euros or dollars?"));
    assert_eq!(
        card.kind,
        TeamCardKind::Question {
            options: vec!["Euros".to_owned(), "Dollars".to_owned()]
        }
    );
    assert_eq!(run.goal.as_deref(), Some("Let customers pay."));
    assert_eq!(run.tasks[0].who, "Sonnet builds, Opus reviews");
    assert_eq!(run.tasks[0].status.label, "Asks you");
    assert_eq!(
        run.tasks[0].steps,
        vec![
            TeamStep::Done,
            TeamStep::Now,
            TeamStep::Next,
            TeamStep::Next
        ]
    );
    assert_eq!(
        run.tasks[0].steps_label,
        "Tests done, build under way, review and merge to come"
    );
    assert!(run.can_pause && !run.can_resume && run.can_stop && run.can_write);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_timeline_is_ready_to_draw_and_to_be_read_out_loud() {
    let (_world, run) = on_run("question").await;
    let timeline = run.timeline;

    assert!(timeline.live);
    let sonnet = &timeline.rows[1];
    assert_eq!(sonnet.name, "Sonnet 1");
    assert_eq!(sonnet.status.label, "Building T001");
    assert_eq!(sonnet.terminal.as_deref(), Some("tab-1"));
    assert_eq!((sonnet.bars[0].from, sonnet.bars[0].to), (667, 2000));
    assert_eq!(sonnet.bars[0].stage, TeamStage::Tests);
    assert_eq!(sonnet.bars[1].stage, TeamStage::Build);
    assert!(sonnet.bars[1].live);
    assert_eq!(sonnet.marks[0].kind, TeamMark::Red);
    // In the order it happened, with the time where the phone is.
    assert_eq!(
        sonnet.spoken,
        "Sonnet 1, Claude Code, Sonnet 5.5, Medium. Building T001. Tests T001, 4 min. \
         20:33, Step 7. 20:34, Which port? Build T001, 20 min so far."
    );
    assert_eq!(timeline.times[0].label, "20:26");
    assert!(timeline.rows[2].spoken.ends_with("Free."));
}

#[tokio::test(flavor = "multi_thread")]
async fn the_talk_with_the_head_says_who_said_what_and_when() {
    let (_world, run) = on_run("question").await;

    assert_eq!(run.head.name, "Opus");
    assert_eq!(run.head.status, "Listening");
    let talk: Vec<_> = run
        .head
        .talk
        .iter()
        .map(|line| (line.mine, line.by.as_str(), line.text.as_str()))
        .collect();
    assert_eq!(
        talk,
        vec![(true, "You", "Hurry"), (false, "Opus", "Will do.")]
    );
    assert!(run.head.talk[0].when.ends_with("20:28"));
    assert_eq!(run.feed[0].source, "Opus");
}

#[tokio::test(flavor = "multi_thread")]
async fn each_kind_of_thing_that_waits_has_what_it_needs() {
    let (_world, plan) = on_run("plan").await;
    let TeamCardKind::Plan {
        together,
        why,
        tasks,
    } = &plan.cards[0].kind
    else {
        panic!("not a plan: {:?}", plan.cards[0]);
    };
    assert_eq!(together.as_deref(), Some("Up to 2 tasks run side by side."));
    assert_eq!(why.as_deref(), Some("No shared files."));
    assert_eq!(tasks[0].who, "Tests Sonnet · Builds Sonnet · Reviews Opus");
    assert_eq!(tasks[0].why.as_deref(), Some("Small."));

    let (_world, session) = on_run("session").await;
    assert_eq!(
        session.cards[0].kind,
        TeamCardKind::Session {
            task: "T001".to_owned(),
            terminal: Some("tab-1".to_owned()),
            can_start_again: true,
        }
    );

    let (_world, paused) = on_run("paused").await;
    assert_eq!(
        paused.cards[0].kind,
        TeamCardKind::Paused {
            action: "Try again".to_owned(),
            without_tests: true,
        }
    );
    assert!(paused.can_resume && !paused.can_pause);

    let (_world, ready) = on_run("ready").await;
    assert_eq!(
        ready.cards[0].kind,
        TeamCardKind::Ready {
            action: "Land the work".to_owned(),
            refused: true,
        }
    );
    assert_eq!(ready.cards[0].detail.as_deref(), Some("Commit first."));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_plan_without_tests_says_so() {
    let world = on_teams().await;
    let mut plan = example("plan");
    plan["cards"][0]["plan"]["tasks"][0]["tests"] = Value::Null;
    plan["cards"][0]["plan"]["tasks"][0]["after"] = json!(["T002", "T003"]);
    world.computer.answer("teams.run", plan);
    world.engine.teams_open_run("run1".to_owned());
    let view = world.until(|v| v.teams.run.is_some(), "the run").await;
    let TeamCardKind::Plan { tasks, .. } = &view.teams.run.unwrap().cards[0].kind else {
        panic!("not a plan");
    };
    assert_eq!(
        tasks[0].who,
        "No tests of its own · Builds Sonnet · Reviews Opus"
    );
    assert_eq!(tasks[0].after.as_deref(), Some("after T002, T003"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_run_from_the_past_can_be_looked_at_and_not_touched() {
    let (_world, run) = on_run("past").await;
    assert!(run.row.over && run.cards.is_empty());
    assert!(!run.can_pause && !run.can_resume && !run.can_stop && !run.can_write);
    assert_eq!(run.tasks[0].steps_label, "Done");
    assert_eq!(run.head.status, "The run is over");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_timeline_with_nothing_on_it_is_left_out() {
    let world = on_teams().await;
    let mut past = example("past");
    for row in past["timeline"]["rows"].as_array_mut().unwrap() {
        row["bars"] = json!([]);
        row["marks"] = json!([]);
    }
    world.computer.answer("teams.run", past);
    world.engine.teams_open_run("old1".to_owned());
    let view = world.until(|v| v.teams.run.is_some(), "the run").await;
    assert!(view.teams.run.unwrap().timeline.rows.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn something_newer_than_the_phone_is_left_out_and_not_an_error() {
    let world = on_teams().await;
    let mut run = example("question");
    run["cards"].as_array_mut().unwrap().push(
        json!({"id": "x", "taskId": null, "kind": "hologram", "tone": "warning",
                     "title": "New", "description": null, "detail": null}),
    );
    run["timeline"]["rows"][1]["marks"][0]["kind"] = json!("sparkle");
    run["tasks"][0]["status"]["tone"] = json!("plaid");
    world.computer.answer("teams.run", run);
    world.engine.teams_open_run("run1".to_owned());

    let view = world.until(|v| v.teams.run.is_some(), "the run").await;
    let run = view.teams.run.unwrap();
    assert_eq!(view.error, None);
    assert_eq!(run.cards.len(), 1);
    assert_eq!(run.timeline.rows[1].marks[0].kind, TeamMark::Other);
    assert_eq!(run.tasks[0].status.tone, TeamTone::Neutral);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_screen_keeps_up_by_itself() {
    let (world, _) = on_run("question").await;
    world.computer.answer("teams.run", example("ready"));
    world
        .until(
            |v| {
                v.teams
                    .run
                    .as_ref()
                    .is_some_and(|r| matches!(r.cards[0].kind, TeamCardKind::Ready { .. }))
            },
            "the next state",
        )
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn an_answer_for_a_run_that_was_closed_is_not_shown() {
    let (world, _) = on_run("question").await;
    world.engine.teams_close_run();
    world
        .until(
            |v| v.teams.run.is_none() && v.teams.open_run.is_none(),
            "closed",
        )
        .await;
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    assert!(world.latest().unwrap().teams.run.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_computer_that_is_too_old_says_so_in_place_of_an_empty_list() {
    let world = connected().await;
    world.computer.refuse(
        "teams.runs",
        "unknown-method",
        "This computer does not know that command.",
    );
    world.engine.open_section(Some(Section::Teams));
    let view = world
        .until(|v| v.teams.unavailable.is_some(), "the reason")
        .await;
    assert_eq!(
        view.teams.unavailable.as_deref(),
        Some("Update Runova on this computer to follow its teams from here.")
    );
    assert_eq!(view.error, None);

    world.computer.refuse(
        "teams.runs",
        "forbidden",
        "This phone is not allowed to do that on this computer.",
    );
    world
        .until(
            |v| {
                v.teams.unavailable.as_deref()
                    == Some(
                        "This phone may not see tasks and plans on this computer. Allow it in \
                         Runova there, under Remote.",
                    )
            },
            "what to change",
        )
        .await;
}

// ---------------------------------------------------------------------------------------------
// What can be done
// ---------------------------------------------------------------------------------------------

#[tokio::test(flavor = "multi_thread")]
async fn answering_writing_pausing_and_setting_aside_go_right_away() {
    type Act = fn(&Engine);
    let cases: [(&str, Act, Value); 5] = [
        (
            "teams.answer",
            |e| e.teams_answer("Q2".into(), " Dollars ".into()),
            json!({"runId": "run1", "questionId": "Q2", "text": "Dollars"}),
        ),
        (
            "teams.message",
            |e| e.teams_message("Hurry".into()),
            json!({"runId": "run1", "text": "Hurry"}),
        ),
        (
            "teams.rejectPlan",
            |e| e.teams_reject_plan("Less.".into()),
            json!({"runId": "run1", "note": "Less."}),
        ),
        ("teams.pause", |e| e.teams_pause(), json!({"runId": "run1"})),
        (
            "teams.skip",
            |e| e.teams_skip("T001".into()),
            json!({"runId": "run1", "taskId": "T001"}),
        ),
    ];
    for (method, act, params) in cases {
        let (world, _) = on_run("question").await;
        world.computer.answer(method, done());
        act(&world.engine);
        assert_eq!(until_called(&world, method, 1).await, vec![Some(params)]);
        let view = world
            .until(|v| v.notice.as_deref() == Some("Done."), "the notice")
            .await;
        assert_eq!(view.confirm, None, "{method} asked first");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn what_starts_or_ends_work_asks_first_and_does_nothing_on_no() {
    type Act = fn(&Engine);
    let cases: [(&str, &str, Act, &str, Value); 6] = [
        (
            "teams.approve",
            "plan",
            |e| e.teams_approve(),
            "Approve this plan?",
            json!({"runId": "run1", "key": example("plan")["key"]}),
        ),
        (
            "teams.land",
            "ready",
            |e| e.teams_land(),
            "Land the work?",
            json!({"runId": "run1", "key": example("ready")["key"]}),
        ),
        (
            "teams.resume",
            "paused",
            |e| e.teams_resume(false),
            "Go on?",
            json!({"runId": "run1"}),
        ),
        (
            "teams.resume",
            "paused",
            |e| e.teams_resume(true),
            "Go on without checking tests?",
            json!({"runId": "run1", "withoutTests": true}),
        ),
        (
            "teams.retry",
            "stuck",
            |e| e.teams_retry("T001".into(), " Use a fake. ".into()),
            "Try T001 again?",
            json!({"runId": "run1", "taskId": "T001", "note": "Use a fake."}),
        ),
        (
            "teams.stop",
            "question",
            |e| e.teams_stop(),
            "Stop the run?",
            json!({"runId": "run1"}),
        ),
    ];
    for (method, shown, act, title, params) in cases {
        let (world, _) = on_run(shown).await;
        world.computer.answer(method, done());

        act(&world.engine);
        let view = world.until(|v| v.confirm.is_some(), "the question").await;
        assert_eq!(view.confirm.unwrap().title, title);
        world.engine.dismiss_confirm();
        world.until(|v| v.confirm.is_none(), "no").await;
        tokio::time::sleep(std::time::Duration::from_millis(30)).await;
        assert!(
            world.computer.params_of(method).is_empty(),
            "{method} went on a no"
        );

        act(&world.engine);
        world
            .until(|v| v.confirm.is_some(), "the question again")
            .await;
        world.engine.confirm();
        assert_eq!(until_called(&world, method, 1).await, vec![Some(params)]);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_yes_is_to_what_was_on_screen_when_the_button_was_pressed() {
    let (world, _) = on_run("plan").await;
    let pressed = example("plan")["key"].clone();
    world.computer.answer(
        "teams.approve",
        json!({"ok": false, "message": "The plan changed since you opened it. Look at it again."}),
    );
    world.engine.teams_approve();
    world.until(|v| v.confirm.is_some(), "the question").await;

    // The plan changes while the question is on screen.
    let mut other = example("plan");
    other["key"] = json!("somethingelse");
    other["run"]["title"] = json!("Changed");
    world.computer.answer("teams.run", other);
    world
        .until(
            |v| {
                v.teams
                    .run
                    .as_ref()
                    .is_some_and(|r| r.row.title == "Changed")
            },
            "the new plan",
        )
        .await;
    world.engine.confirm();

    let calls = until_called(&world, "teams.approve", 1).await;
    assert_eq!(calls[0].as_ref().unwrap()["key"], pressed);
    let view = world.until(|v| v.error.is_some(), "the refusal").await;
    assert_eq!(
        view.error.as_deref(),
        Some("The plan changed since you opened it. Look at it again.")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn empty_words_and_a_run_that_is_not_open_send_nothing() {
    let (world, _) = on_run("question").await;
    world.engine.teams_answer("Q2".into(), "  ".into());
    world.engine.teams_message(String::new());
    world.engine.teams_reject_plan(" ".into());
    world.engine.teams_close_run();
    world.engine.teams_pause();
    world.engine.teams_stop();
    world.until(|v| v.teams.run.is_none(), "closed").await;
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    for method in [
        "teams.answer",
        "teams.message",
        "teams.rejectPlan",
        "teams.pause",
        "teams.stop",
    ] {
        assert!(world.computer.params_of(method).is_empty(), "{method}");
    }
    assert_eq!(world.latest().unwrap().confirm, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_run_is_read_again_right_after_something_was_done() {
    let (world, _) = on_run("question").await;
    world.computer.answer("teams.answer", done());
    world.computer.answer("teams.run", example("stuck"));
    world.engine.teams_answer("Q2".into(), "Euros".into());
    world
        .until(
            |v| v.teams.run.as_ref().is_some_and(|r| r.cards.is_empty()),
            "the question gone",
        )
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn an_agents_terminal_opens_among_the_others() {
    let (world, _) = on_run("session").await;
    world.computer.answer(
        "terminals.list",
        json!([{"sessionId": "tab-1", "title": "T001 · Sonnet 1", "projectId": "p1",
                "cliId": "claude-code", "status": "needs-input"}]),
    );
    world.engine.teams_open_terminal("tab-1".to_owned());
    let view = world.until(|v| v.terminal.is_some(), "the terminal").await;
    assert_eq!(view.terminal.unwrap().session_id, "tab-1");
    // Going back leads to the run again.
    assert_eq!(view.teams.open_run.as_deref(), Some("run1"));
}

// ---------------------------------------------------------------------------------------------
// When the connection drops
// ---------------------------------------------------------------------------------------------

#[tokio::test(flavor = "multi_thread")]
async fn words_that_never_arrived_are_kept_and_can_be_sent_again() {
    let (world, _) = on_run("question").await;
    world.computer.keep_silent_on("teams.answer");
    world
        .engine
        .teams_answer("Q2".into(), "Dollars, please".into());
    until_called(&world, "teams.answer", 1).await;
    world.engine.disconnect();
    let view = world
        .until(|v| v.teams.unsent.is_some(), "what did not arrive")
        .await;
    assert_eq!(view.teams.unsent.as_deref(), Some("Dollars, please"));
    assert!(view.teams.run.is_none());

    // Connected again: it is still there, and goes out once when asked to.
    world.computer.answer("teams.answer", done());
    world.engine.connect(5);
    world
        .until(
            |v| {
                v.connection
                    .as_ref()
                    .is_some_and(|c| c.phase == ConnectionPhase::Connected)
                    && v.teams.unsent.is_some()
            },
            "connected again",
        )
        .await;
    world.engine.teams_send_again();
    let calls = until_called(&world, "teams.answer", 2).await;
    assert_eq!(calls[0], calls[1]);
    world
        .until(|v| v.teams.unsent.is_none(), "nothing left")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn unsent_words_can_be_thrown_away_and_never_outlive_the_account() {
    let (world, _) = on_run("question").await;
    world.computer.keep_silent_on("teams.message");
    world.engine.teams_message("My secret".into());
    until_called(&world, "teams.message", 1).await;
    world.engine.disconnect();
    world.until(|v| v.teams.unsent.is_some(), "kept").await;
    world.engine.teams_forget_unsent();
    world.until(|v| v.teams.unsent.is_none(), "gone").await;

    let (world, _) = on_run("question").await;
    world.computer.keep_silent_on("teams.message");
    world.engine.teams_message("My secret".into());
    until_called(&world, "teams.message", 1).await;
    world.engine.sign_out();
    let view = world.until(|v| v.connection.is_none(), "signed out").await;
    assert_eq!(view.teams.unsent, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn an_answer_that_arrived_is_not_offered_again() {
    let (world, _) = on_run("question").await;
    world.computer.answer("teams.answer", done());
    world.engine.teams_answer("Q2".into(), "Euros".into());
    world
        .until(|v| v.notice.as_deref() == Some("Done."), "arrived")
        .await;
    world.engine.disconnect();
    let view = world.until(|v| v.connection.is_none(), "gone").await;
    assert_eq!(view.teams.unsent, None);
}

// ---------------------------------------------------------------------------------------------
// From a notification
// ---------------------------------------------------------------------------------------------

#[test]
fn a_team_has_a_screen_of_its_own_and_a_relay_stays_in_the_inbox() {
    let of = |category: &str, item: Option<&str>| {
        notification_destination(category.to_owned(), item.map(str::to_owned))
    };
    assert_eq!(
        of("relay", Some("team:f6d852a4")),
        NotificationDestination::Teams
    );
    assert_eq!(of("relay", Some("p1")), NotificationDestination::Inbox);
    assert_eq!(of("relay", None), NotificationDestination::Inbox);
    // Only a relay's category may name a team.
    assert_eq!(
        of("monitors", Some("team:x")),
        NotificationDestination::Monitors
    );
}

fn tapped(view: &AppView) -> Option<&str> {
    view.teams.open_run.as_deref()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_tap_opens_the_run() {
    let world = connected().await;
    world.computer.answer("teams.runs", example("runs"));
    world.computer.answer("teams.run", example("question"));
    world
        .engine
        .notification_tapped(None, "relay".into(), Some("team:run1".into()), None);
    world.engine.open_section(Some(Section::Teams));
    let view = world.until(|v| v.teams.run.is_some(), "the run").await;
    assert_eq!(tapped(&view), Some("run1"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_tap_waits_for_a_computer() {
    let world = signed_in().await;
    world.computer.answer("teams.runs", example("runs"));
    world.computer.answer("teams.run", example("question"));
    world
        .engine
        .notification_tapped(None, "relay".into(), Some("team:run1".into()), None);
    world.engine.connect(5);
    world
        .until(
            |v| {
                v.connection
                    .as_ref()
                    .is_some_and(|c| c.phase == ConnectionPhase::Connected)
            },
            "connected",
        )
        .await;
    world.engine.open_section(Some(Section::Teams));
    let view = world.until(|v| v.teams.run.is_some(), "the run").await;
    assert_eq!(tapped(&view), Some("run1"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_run_that_is_gone_says_so_and_leads_back_to_the_list() {
    let world = on_teams().await;
    world
        .computer
        .refuse("teams.run", "failed", "That run is gone.");
    world.engine.teams_open_run("gone".to_owned());
    let view = world.until(|v| v.error.is_some(), "the reason").await;
    assert_eq!(view.error.as_deref(), Some("That run is gone."));
    assert_eq!(tapped(&view), None);
}

// ---------------------------------------------------------------------------------------------
// The demo
// ---------------------------------------------------------------------------------------------

#[tokio::test(flavor = "multi_thread")]
async fn the_demo_has_a_team_at_work_that_can_be_answered() {
    let world = connected_demo().await.world;
    world.engine.open_section(Some(Section::Teams));
    let view = world
        .until(|v| v.teams.runs.len() >= 2, "the demo's runs")
        .await;
    let first = &view.teams.runs[0];
    assert!(first.waiting_label.is_some(), "{first:?}");
    // It started about an hour ago, whenever the demo is looked at.
    assert!(
        first.when.starts_with("Today") || first.when.starts_with("Yesterday"),
        "{}",
        first.when
    );
    world.engine.teams_open_run(first.id.clone());
    let view = world.until(|v| v.teams.run.is_some(), "the run").await;
    let run = view.teams.run.unwrap();
    assert!(matches!(run.cards[0].kind, TeamCardKind::Question { .. }));
    assert!(run.timeline.rows.len() >= 4);
    world
        .engine
        .teams_answer(run.cards[0].id.clone(), "orders@shop.example".into());
    world.until(|v| v.notice.is_some(), "a kind word").await;
}

/// The screens both apps test against are drawn by the core, from the demo's team on a fixed day.
#[test]
fn there_is_a_sample_of_every_screen() {
    use runova_ffi::teams::{TeamSample, demo_teams_sample};

    let runs = demo_teams_sample(TeamSample::Runs);
    assert_eq!(runs.runs.len(), 4);
    assert_eq!(runs.runs[0].when, "Today 19:22");
    assert!(runs.open_run.is_none() && runs.run.is_none());

    let kind = |sample| {
        let screen = demo_teams_sample(sample);
        assert!(screen.open_run.is_some());
        let run = screen.run.expect("a run");
        assert!(run.timeline.rows.len() >= 6);
        run.cards.into_iter().next().map(|card| card.kind)
    };
    assert!(matches!(
        kind(TeamSample::Question),
        Some(TeamCardKind::Question { .. })
    ));
    let Some(TeamCardKind::Plan { tasks, .. }) = kind(TeamSample::Plan) else {
        panic!("no plan");
    };
    assert_eq!(tasks.len(), 5);
    assert!(matches!(
        kind(TeamSample::Session),
        Some(TeamCardKind::Session {
            can_start_again: true,
            ..
        })
    ));
    assert!(matches!(
        kind(TeamSample::Paused),
        Some(TeamCardKind::Paused {
            without_tests: true,
            ..
        })
    ));
    assert!(matches!(
        kind(TeamSample::Ready),
        Some(TeamCardKind::Ready { refused: false, .. })
    ));
    assert!(matches!(
        kind(TeamSample::Refused),
        Some(TeamCardKind::Ready { refused: true, .. })
    ));
    let says = |sample| demo_teams_sample(sample).run.unwrap().row.status.label;
    assert_eq!(says(TeamSample::Question), "Working");
    assert_eq!(says(TeamSample::Plan), "The plan waits for you");
    assert_eq!(says(TeamSample::Paused), "Paused");
    assert_eq!(says(TeamSample::Ready), "Ready to land");
    let past = demo_teams_sample(TeamSample::Past).run.unwrap();
    assert!(past.row.over && past.cards.is_empty());

    assert!(
        demo_teams_sample(TeamSample::Unavailable)
            .unavailable
            .is_some()
    );
    assert!(demo_teams_sample(TeamSample::Empty).runs.is_empty());
    assert!(demo_teams_sample(TeamSample::Unsent).unsent.is_some());
}
