//! Who did what on a task, the log with its search, and starting a team from the phone (E171).

mod common;

use common::{World, connected_demo, signed_in, team_example as example};
use runova_ffi::engine::Engine;
use runova_ffi::teams::{TeamSample, demo_teams_sample};
use runova_ffi::view::{AppView, Section, TeamOption, TeamStartView};
use serde_json::{Value, json};
use std::time::Duration;

async fn on_teams() -> World {
    let world = signed_in().await;
    world.engine.set_time_zone("UTC".to_owned());
    for (method, name) in [
        ("teams.runs", "runs"),
        ("teams.run", "question"),
        ("teams.task", "task"),
        ("teams.log", "log"),
        ("teams.people", "people"),
        ("teams.setup", "setup"),
    ] {
        world.computer.answer(method, example(name));
    }
    world.computer.answer(
        "projects.list",
        json!([
            {"id": "p1", "name": "Shop", "tags": [], "pinned": false, "archived": false,
             "iconBgColor": null, "iconColor": null, "hasRepository": true},
            {"id": "p2", "name": "Blog", "tags": [], "pinned": false, "archived": false,
             "iconBgColor": null, "iconColor": null, "hasRepository": true}
        ]),
    );
    world.engine.connect(5);
    world
        .until(|v| v.projects.len() == 2, "the computer and its projects")
        .await;
    world.engine.open_section(Some(Section::Teams));
    world.until(|v| !v.teams.runs.is_empty(), "the runs").await;
    world
}

async fn on_task(task: Value) -> (World, AppView) {
    let world = on_teams().await;
    world.computer.answer("teams.task", task);
    world.engine.teams_open_run("run1".to_owned());
    world
        .engine
        .teams_open_task("run1".to_owned(), "T001".to_owned());
    let view = world.until(|v| v.teams.task.is_some(), "the task").await;
    (world, view)
}

async fn until_called(world: &World, method: &str, times: usize) -> Vec<Value> {
    for _ in 0..400 {
        let calls = world.computer.params_of(method);
        if calls.len() >= times {
            return calls.into_iter().map(Option::unwrap_or_default).collect();
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    panic!("{method} was not called {times} times");
}

/// Waits for a call with these fields among its own.
async fn until_asked(world: &World, method: &str, fields: Value) {
    let has = |call: &Option<Value>| {
        let call = call.as_ref().and_then(Value::as_object);
        fields
            .as_object()
            .unwrap()
            .iter()
            .all(|(key, value)| call.and_then(|c| c.get(key)).unwrap_or(&Value::Null) == value)
    };
    for _ in 0..400 {
        if world.computer.params_of(method).iter().any(has) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    panic!(
        "{method} was never asked with {fields}; calls: {:?}",
        world.computer.params_of(method)
    );
}

fn done() -> Value {
    json!({"ok": true, "message": "Done."})
}

// ---------------------------------------------------------------------------------------------
// A task
// ---------------------------------------------------------------------------------------------

#[tokio::test(flavor = "multi_thread")]
async fn a_task_tells_who_did_what() {
    let mut story = example("task");
    story["reviews"] = json!([
        {"by": "Opus", "pick": "Claude Code, Opus 5.6, High", "accepted": false,
         "summary": "Two tabs lose an item.", "at": 1_780_001_500_000_i64},
        {"by": "Opus", "pick": "Claude Code, Opus 5.6, High", "accepted": true,
         "summary": "Good.", "at": 1_780_001_900_000_i64}
    ]);
    story["mergedAt"] = json!(1_780_002_000_000_i64);
    story["decisions"] = json!([{"by": "Sonnet 1", "text": "No cache", "why": "It is small."}]);
    let (_world, view) = on_task(story).await;
    let task = view.teams.task.unwrap();

    assert_eq!((task.id.as_str(), task.title.as_str()), ("T001", "Task 1"));
    assert_eq!(task.why.as_deref(), Some("Small."));
    let people: Vec<_> = task
        .people
        .iter()
        .map(|line| {
            format!(
                "{}: {} ({})",
                line.label,
                line.name,
                line.pick.as_deref().unwrap_or("")
            )
        })
        .collect();
    assert_eq!(
        people,
        vec![
            "Planned by: Opus (Claude Code, Opus 5.6, High)",
            "Tests by: Sonnet 1 (Claude Code, Sonnet 5.6, Medium)",
            "Built by: Sonnet 1 (Claude Code, Sonnet 5.6, Medium)",
        ]
    );
    assert_eq!(task.reviews[0].verdict, "Sent back");
    assert!(!task.reviews[0].accepted);
    assert_eq!(task.reviews[1].verdict, "Accepted");
    assert!(task.reviews[1].when.ends_with("20:58"));
    assert!(task.merged.unwrap().ends_with("21:00"));
    assert_eq!(task.questions[0].text, "Which port?");
    assert_eq!(task.questions[0].answers[0].text, "Use 8080.");
    assert_eq!(task.decisions[0].why.as_deref(), Some("It is small."));
    assert_eq!(task.terminal.as_deref(), Some("tab-1"));
    assert!(task.can_skip && task.can_correct && !task.can_retry && !task.can_reopen);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_task_without_tests_of_its_own_says_so() {
    let mut story = example("task");
    story["noTests"] = json!(true);
    story["testsBy"] = json!([]);
    story["builtBy"] = json!([]);
    let (_world, view) = on_task(story).await;
    let people = view.teams.task.unwrap().people;
    assert_eq!(people.len(), 2);
    assert_eq!(people[1].label, "Tests");
    assert_eq!(people[1].name, "None of its own");
}

#[tokio::test(flavor = "multi_thread")]
async fn an_answer_of_the_head_can_be_changed() {
    let (world, _) = on_task(example("task")).await;
    world.computer.answer("teams.answer", done());
    world
        .engine
        .teams_answer("Q1".to_owned(), "Use 9090.".to_owned());
    let calls = until_called(&world, "teams.answer", 1).await;
    assert_eq!(
        calls[0],
        json!({"runId": "run1", "questionId": "Q1", "text": "Use 9090."})
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn opening_a_finished_task_again_is_asked_in_its_own_words() {
    let mut story = example("task");
    story["can"] = json!({"retry": false, "reopen": true, "skip": false, "correct": true});
    let (world, _) = on_task(story).await;
    world.computer.answer("teams.retry", done());
    world
        .engine
        .teams_retry("T001".to_owned(), "It breaks on Safari.".to_owned());
    let view = world.until(|v| v.confirm.is_some(), "the question").await;
    assert_eq!(view.confirm.unwrap().title, "Open T001 again?");
    world.engine.confirm();
    let calls = until_called(&world, "teams.retry", 1).await;
    assert_eq!(calls[0]["note"], "It breaks on Safari.");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_task_keeps_up_by_itself_and_an_old_answer_is_not_shown() {
    let (world, _) = on_task(example("task")).await;
    let mut next = example("task");
    next["title"] = json!("Renamed");
    world.computer.answer("teams.task", next);
    world
        .until(
            |v| v.teams.task.as_ref().is_some_and(|t| t.title == "Renamed"),
            "the next state",
        )
        .await;

    world.engine.teams_back();
    let view = world.until(|v| v.teams.open_task.is_none(), "closed").await;
    assert!(view.teams.task.is_none());
    assert_eq!(view.teams.open_run.as_deref(), Some("run1"));
    tokio::time::sleep(Duration::from_millis(80)).await;
    assert!(world.latest().unwrap().teams.task.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_task_that_can_not_be_read_is_closed_with_the_reason() {
    let world = on_teams().await;
    world
        .computer
        .refuse("teams.task", "failed", "T099 is not part of that run.");
    world.engine.teams_open_run("run1".to_owned());
    world
        .engine
        .teams_open_task("run1".to_owned(), "T099".to_owned());
    let view = world.until(|v| v.error.is_some(), "the reason").await;
    assert_eq!(view.error.as_deref(), Some("T099 is not part of that run."));
    assert_eq!(view.teams.open_task, None);
}

// ---------------------------------------------------------------------------------------------
// The log
// ---------------------------------------------------------------------------------------------

async fn on_history(run: Option<&str>) -> (World, AppView) {
    let world = on_teams().await;
    if let Some(run) = run {
        world.engine.teams_open_run(run.to_owned());
        world.until(|v| v.teams.run.is_some(), "the run").await;
    }
    world.engine.teams_open_log(run.map(str::to_owned));
    let view = world
        .until(
            |v| v.teams.log.as_ref().is_some_and(|l| !l.entries.is_empty()),
            "the log",
        )
        .await;
    (world, view)
}

#[tokio::test(flavor = "multi_thread")]
async fn the_log_says_who_did_what_and_when() {
    let (world, _) = on_history(None).await;
    // Who is in it comes in an answer of its own.
    let view = world
        .until(
            |v| v.teams.log.as_ref().is_some_and(|l| !l.people.is_empty()),
            "the people",
        )
        .await;
    let log = view.teams.log.unwrap();

    assert_eq!(log.title, "History");
    assert_eq!(log.entries[0].summary, "T001: Sonnet builds.");
    assert_eq!(log.entries[0].meta, "Opus · Assignment · T001 · Shop");
    assert!(log.entries[0].when.ends_with("20:27"));
    assert_eq!(log.entries[4].task.as_deref(), Some("T001"));
    assert!(log.more);
    let labels: Vec<_> = log.filters.iter().map(|one| one.label.as_str()).collect();
    assert_eq!(
        labels,
        vec![
            "All",
            "Decisions",
            "Questions",
            "Work",
            "Tests",
            "Reviews",
            "Problems"
        ]
    );
    assert!(log.filters[0].picked);
    assert_eq!(log.people, vec!["Sonnet 1"]);
    let projects: Vec<_> = log.projects.iter().map(|one| one.name.as_str()).collect();
    assert_eq!(projects, vec!["Shop", "Blog"]);
    until_asked(&world, "teams.log", json!({"filter": "all", "runId": null})).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_log_of_one_run_stays_with_it() {
    let (world, view) = on_history(Some("run1")).await;
    let log = view.teams.log.unwrap();
    assert_eq!(log.title, "Pay by card");
    // It belongs to one project already.
    assert!(log.projects.is_empty());
    assert_eq!(log.entries[0].meta, "Opus · Assignment · T001");
    until_asked(&world, "teams.log", json!({"runId": "run1"})).await;
    until_asked(&world, "teams.people", json!({"runId": "run1"})).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_search_goes_to_the_computer_as_it_was_typed() {
    let (world, _) = on_history(None).await;
    let hostile = "'; DROP TABLE activity; -- 100%_";
    world.engine.teams_log_filter("tests".to_owned());
    world.engine.teams_log_project(Some("p2".to_owned()));
    world.engine.teams_log_person(Some("Sonnet 1".to_owned()));
    world.engine.teams_log_search(hostile.to_owned());
    until_asked(
        &world,
        "teams.log",
        json!({"filter": "tests", "projectId": "p2", "actor": "Sonnet 1", "text": hostile}),
    )
    .await;
    let view = world
        .until(
            |v| v.teams.log.as_ref().is_some_and(|l| l.text == hostile),
            "what is searched for",
        )
        .await;
    let log = view.teams.log.unwrap();
    assert!(log.filters[4].picked && !log.filters[0].picked);
    assert_eq!(log.person.as_deref(), Some("Sonnet 1"));
    assert_eq!(log.project.as_deref(), Some("p2"));

    // Nothing to search for is no search.
    world.engine.teams_log_search("   ".to_owned());
    world.engine.teams_log_person(None);
    until_asked(
        &world,
        "teams.log",
        json!({"filter": "tests", "projectId": "p2", "actor": null, "text": null}),
    )
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn older_entries_come_after_the_ones_on_screen() {
    let (world, view) = on_history(None).await;
    let first = view.teams.log.unwrap().entries;
    let mut older = example("log");
    older["next"] = Value::Null;
    older["entries"] = json!([{"id": "old1:1", "runId": "old1", "projectName": "Blog", "taskId": null,
        "at": 1_779_900_000_000_i64, "by": "You", "kind": "Run", "summary": "Started.", "detail": "More."}]);
    world.computer.answer("teams.log", older);
    world.engine.teams_log_more();
    let view = world
        .until(
            |v| {
                v.teams
                    .log
                    .as_ref()
                    .is_some_and(|l| l.entries.len() == first.len() + 1)
            },
            "older entries",
        )
        .await;
    let log = view.teams.log.unwrap();
    assert!(!log.more);
    assert_eq!(log.entries.last().unwrap().detail.as_deref(), Some("More."));
    assert_eq!(log.entries.last().unwrap().meta, "You · Run · Blog");
    until_asked(&world, "teams.log", json!({"before": 4})).await;

    // Reading on is not undone by the list looking for news.
    tokio::time::sleep(Duration::from_millis(100)).await;
    let now = world.latest().unwrap().teams.log.unwrap().entries.len();
    assert_eq!(now, first.len() + 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_answer_to_an_older_search_is_dropped() {
    let (world, _) = on_history(None).await;
    world.computer.keep_silent_on("teams.log");
    world.engine.teams_log_search("first".to_owned());
    until_asked(&world, "teams.log", json!({"text": "first"})).await;
    let mut empty = example("log");
    empty["entries"] = json!([]);
    empty["next"] = Value::Null;
    world.computer.answer("teams.log", empty);
    world.engine.teams_log_search("second".to_owned());
    world
        .until(
            |v| {
                v.teams
                    .log
                    .as_ref()
                    .is_some_and(|l| l.entries.is_empty() && !l.loading)
            },
            "nothing found",
        )
        .await;
    world.computer.answer_late("teams.log", example("log"));
    tokio::time::sleep(Duration::from_millis(60)).await;
    assert!(
        world
            .latest()
            .unwrap()
            .teams
            .log
            .unwrap()
            .entries
            .is_empty()
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn an_entry_leads_to_its_task_and_back_to_the_log() {
    let (world, _) = on_history(None).await;
    world
        .engine
        .teams_open_task("run1".to_owned(), "T001".to_owned());
    world.until(|v| v.teams.task.is_some(), "the task").await;
    // What is done there goes to that run, though it was never opened itself.
    world.computer.answer("teams.skip", done());
    world.engine.teams_skip("T001".to_owned());
    let calls = until_called(&world, "teams.skip", 1).await;
    assert_eq!(calls[0], json!({"runId": "run1", "taskId": "T001"}));

    world.engine.teams_back();
    let view = world.until(|v| v.teams.open_task.is_none(), "back").await;
    assert!(view.teams.log.is_some());
    world.engine.teams_back();
    let view = world.until(|v| v.teams.log.is_none(), "back again").await;
    assert_eq!(view.teams.open_run, None);
}

// ---------------------------------------------------------------------------------------------
// Starting a team
// ---------------------------------------------------------------------------------------------

fn setup_with_tasks() -> Value {
    let mut setup = example("setup");
    setup["tasks"] = json!([
        {"id": "T001", "title": "One", "depends": ["T000"]},
        {"id": "T002", "title": "Two", "depends": ["T001"]},
        {"id": "T003", "title": "Three", "depends": ["T002", "T001"]},
        {"id": "T004", "title": "Four", "depends": []}
    ]);
    setup
}

async fn on_start() -> (World, TeamStartView) {
    let world = on_teams().await;
    world.computer.answer("teams.setup", setup_with_tasks());
    world.engine.teams_open_start(Some("p1".to_owned()));
    let view = world
        .until(
            |v| v.teams.start.as_ref().is_some_and(|s| !s.teams.is_empty()),
            "the choices",
        )
        .await;
    (world, view.teams.start.unwrap())
}

async fn start_where(
    world: &World,
    check: impl Fn(&TeamStartView) -> bool,
    label: &str,
) -> TeamStartView {
    let view = world
        .until(|v| v.teams.start.as_ref().is_some_and(&check), label)
        .await;
    view.teams.start.unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_start_offers_what_the_computer_last_used() {
    let (world, start) = on_start().await;
    assert_eq!(start.project.as_deref(), Some("p1"));
    assert_eq!(start.project_name, "Shop");
    assert_eq!(start.teams.len(), 4);
    assert!(start.teams[0].picked && !start.teams[1].picked);
    assert_eq!(start.teams[0].members, "Opus leads Sonnet ×2");
    assert!(start.notes[0].contains("does not see 1 changed file"));
    assert_eq!(start.tests_label, "Runova checks the work with pnpm test.");
    assert!(start.parallel && start.approve_plan && start.test_first && !start.auto_land);
    assert_eq!(start.max_parallel, 3);
    assert_eq!(start.parallel_blocker, None);

    world.engine.teams_start_team("preset-full-team".to_owned());
    let start = start_where(&world, |s| s.teams[3].picked, "another team").await;
    assert!(!start.teams[0].picked);
}

#[tokio::test(flavor = "multi_thread")]
async fn without_a_test_command_it_says_what_that_means() {
    let world = on_teams().await;
    let mut setup = example("setup");
    setup["testCommand"] = Value::Null;
    setup["parallelBlocker"] = json!("This project is not a git repository.");
    world.computer.answer("teams.setup", setup);
    world.engine.teams_open_start(Some("p1".to_owned()));
    let start = start_where(&world, |s| !s.teams.is_empty(), "the choices").await;
    assert_eq!(
        start.tests_label,
        "No test command is set, so the agents are taken at their word. Set one when you start a team on the computer."
    );
    assert_eq!(
        start.parallel_blocker.as_deref(),
        Some("This project is not a git repository.")
    );
    assert!(!start.parallel);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_team_starts_on_a_goal_after_a_yes_and_its_run_opens() {
    let (world, _) = on_start().await;
    world.computer.answer("teams.start", example("started"));
    world
        .engine
        .teams_start_option(TeamOption::ApprovePlan, false);
    world.engine.teams_start_parallel(2);
    start_where(&world, |s| s.max_parallel == 2, "two at once").await;
    world.engine.teams_start(Some("  A shop  ".to_owned()));
    let view = world.until(|v| v.confirm.is_some(), "the question").await;
    let confirm = view.confirm.unwrap();
    assert_eq!(confirm.title, "Start this team?");
    assert!(confirm.detail.contains("Shop"), "{}", confirm.detail);
    assert!(world.computer.params_of("teams.start").is_empty());
    world.engine.confirm();

    let calls = until_called(&world, "teams.start", 1).await;
    assert_eq!(
        calls[0],
        json!({
            "projectId": "p1", "teamId": "mine", "goal": "A shop",
            "options": {"headDecidesParallel": true, "maxParallel": 2, "approvePlan": false,
                        "testFirst": true, "autoLand": false},
        })
    );
    let view = world.until(|v| v.teams.open_run.is_some(), "its run").await;
    assert_eq!(view.teams.open_run.as_deref(), Some("new1"));
    assert!(view.teams.start.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn tasks_come_with_what_they_need_and_leave_with_what_needs_them() {
    let (world, _) = on_start().await;
    let picked = |start: &TeamStartView| -> Vec<String> {
        start
            .tasks
            .iter()
            .filter(|task| task.picked)
            .map(|task| task.id.clone())
            .collect()
    };
    world.engine.teams_start_from_tasks(true);
    // All of them to begin with, as on the computer.
    let start = start_where(&world, |s| s.from_tasks, "the tasks").await;
    assert_eq!(picked(&start).len(), 4);
    assert_eq!(start.tasks_label, "4 of 4 open tasks");
    assert_eq!(start.tasks[2].needs.as_deref(), Some("needs T001, T002"));
    // T000 is done, so it is nothing to wait for.
    assert_eq!(start.tasks[0].needs, None);

    world.engine.teams_start_task("T001".to_owned());
    let start = start_where(&world, |s| !s.tasks[0].picked, "without T001").await;
    assert_eq!(picked(&start), vec!["T004"]);
    world.engine.teams_start_task("T003".to_owned());
    let start = start_where(&world, |s| s.tasks[2].picked, "with T003").await;
    assert_eq!(picked(&start), vec!["T001", "T002", "T003", "T004"]);
    world.engine.teams_start_task("T004".to_owned());
    start_where(&world, |s| !s.tasks[3].picked, "without T004").await;

    world.computer.answer("teams.start", example("started"));
    world.engine.teams_start(None);
    world.until(|v| v.confirm.is_some(), "the question").await;
    world.engine.confirm();
    let calls = until_called(&world, "teams.start", 1).await;
    assert_eq!(calls[0]["taskIds"], json!(["T001", "T002", "T003"]));
    assert_eq!(calls[0].get("goal"), None);
}

#[tokio::test(flavor = "multi_thread")]
async fn nothing_to_do_starts_nothing() {
    let (world, _) = on_start().await;
    world.engine.teams_start(Some("   ".to_owned()));
    world.engine.teams_start_from_tasks(true);
    for id in ["T001", "T004"] {
        world.engine.teams_start_task(id.to_owned());
    }
    let start = start_where(&world, |s| s.tasks.iter().all(|t| !t.picked), "no tasks").await;
    assert!(!start.can_start);
    world.engine.teams_start(None);
    tokio::time::sleep(Duration::from_millis(40)).await;
    assert_eq!(world.latest().unwrap().confirm, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_refusal_keeps_the_form_as_it_was() {
    let (world, _) = on_start().await;
    world.computer.answer(
        "teams.start",
        json!({"ok": false, "message": "A team is already working on this project."}),
    );
    world.engine.teams_start(Some("A shop".to_owned()));
    world.until(|v| v.confirm.is_some(), "the question").await;
    world.engine.confirm();
    let view = world.until(|v| v.error.is_some(), "the reason").await;
    assert_eq!(
        view.error.as_deref(),
        Some("A team is already working on this project.")
    );
    assert!(view.teams.start.is_some() && view.teams.open_run.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn with_several_projects_it_asks_for_one_and_changing_it_reads_again() {
    let world = on_teams().await;
    world.engine.teams_open_start(None);
    let start = start_where(&world, |s| !s.loading, "no project yet").await;
    assert_eq!(start.project, None);
    assert!(start.teams.is_empty() && !start.can_start);
    assert!(world.computer.params_of("teams.setup").is_empty());

    world.engine.teams_start_project("p2".to_owned());
    let start = start_where(&world, |s| !s.teams.is_empty(), "its choices").await;
    assert_eq!(start.project_name, "Blog");
    assert_eq!(
        until_called(&world, "teams.setup", 1).await[0],
        json!({"projectId": "p2"})
    );
    world.engine.teams_back();
    world.until(|v| v.teams.start.is_none(), "left").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_goal_that_never_arrived_is_kept() {
    let (world, _) = on_start().await;
    world.computer.keep_silent_on("teams.start");
    world
        .engine
        .teams_start(Some("Let customers pay by card".to_owned()));
    world.until(|v| v.confirm.is_some(), "the question").await;
    world.engine.confirm();
    until_called(&world, "teams.start", 1).await;
    world.engine.disconnect();
    let view = world.until(|v| v.teams.unsent.is_some(), "the goal").await;
    assert_eq!(
        view.teams.unsent.as_deref(),
        Some("Let customers pay by card")
    );
}

// ---------------------------------------------------------------------------------------------
// Everything together
// ---------------------------------------------------------------------------------------------

#[tokio::test(flavor = "multi_thread")]
async fn a_notification_comes_before_whatever_is_open() {
    let (world, _) = on_history(None).await;
    world
        .engine
        .teams_open_task("run1".to_owned(), "T001".to_owned());
    world.until(|v| v.teams.task.is_some(), "the task").await;
    world
        .engine
        .notification_tapped(None, "relay".into(), Some("team:run9".into()), None);
    let view = world
        .until(
            |v| v.teams.open_run.as_deref() == Some("run9"),
            "the run of the message",
        )
        .await;
    assert!(view.teams.open_task.is_none() && view.teams.log.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn back_with_nothing_open_does_nothing() {
    let world = on_teams().await;
    let before = world.latest().unwrap();
    let back: fn(&Engine) = |e| e.teams_back();
    back(&world.engine);
    tokio::time::sleep(Duration::from_millis(30)).await;
    assert_eq!(world.latest().unwrap().teams, before.teams);
}

#[test]
fn there_is_a_sample_of_every_one_of_these_screens() {
    let task = demo_teams_sample(TeamSample::Task).task.unwrap();
    assert_eq!(task.id, "T012");
    assert_eq!(task.reviews.len(), 2);
    assert!(!task.decisions.is_empty() && task.merged.is_some());
    let asked = demo_teams_sample(TeamSample::TaskAsked).task.unwrap();
    assert!(asked.questions.iter().any(|q| !q.answers.is_empty()));
    let stuck = demo_teams_sample(TeamSample::TaskStuck).task.unwrap();
    assert!(stuck.stuck.is_some() && stuck.can_retry);

    let log = demo_teams_sample(TeamSample::Log).log.unwrap();
    assert!(log.entries.len() > 20 && !log.people.is_empty());
    let goal = demo_teams_sample(TeamSample::StartGoal).start.unwrap();
    assert!(!goal.from_tasks && !goal.teams.is_empty());
    let tasks = demo_teams_sample(TeamSample::StartTasks).start.unwrap();
    assert!(tasks.from_tasks && tasks.tasks.len() == 3 && tasks.can_start);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_demo_has_a_story_for_every_task_and_can_start_a_team() {
    let world = connected_demo().await.world;
    world.engine.open_section(Some(Section::Teams));
    let view = world.until(|v| v.teams.runs.len() > 3, "the runs").await;
    for run in view.teams.runs {
        world.engine.teams_open_run(run.id.clone());
        let view = world
            .until(
                |v| v.teams.run.as_ref().is_some_and(|r| r.row.id == run.id),
                "the run",
            )
            .await;
        for task in view.teams.run.unwrap().tasks {
            world
                .engine
                .teams_open_task(run.id.clone(), task.id.clone());
            let view = world
                .until(
                    |v| v.teams.task.as_ref().is_some_and(|t| t.id == task.id),
                    "the task",
                )
                .await;
            assert_eq!(view.teams.task.unwrap().title, task.title);
            world.engine.teams_back();
        }
    }
    world
        .engine
        .teams_open_start(Some("northwind-shop".to_owned()));
    start_where(&world, |s| !s.teams.is_empty(), "the choices").await;
    world.engine.teams_start(Some("A gift shop".to_owned()));
    world.until(|v| v.confirm.is_some(), "the question").await;
    world.engine.confirm();
    world
        .until(
            |v| v.teams.run.is_some() && v.teams.start.is_none(),
            "a run",
        )
        .await;
}
