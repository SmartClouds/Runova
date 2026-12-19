//! The CLIs screen: a search, a filter by what each CLI is doing, and a choice of order.

mod common;

use common::{World, signed_in};
use runova_ffi::view::{AgentState, AppView, CliFilter, CliSort};
use serde_json::{Value, json};
use std::time::{SystemTime, UNIX_EPOCH};

const MINUTE: i64 = 60_000;

fn now_ms() -> i64 {
    i64::try_from(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis(),
    )
    .unwrap()
}

fn projects() -> Value {
    json!([
        {"id": "shop", "name": "Shop", "tags": [], "pinned": false, "archived": false},
        {"id": "api", "name": "API", "tags": [], "pinned": false, "archived": false}
    ])
}

/// Started one after another, the first an hour ago and the last a minute ago.
fn terminals() -> Value {
    let now = now_ms();
    json!([
        {"sessionId": "t1", "title": "Claude", "projectId": "shop", "cliId": "claude-code",
         "status": "working", "createdAt": now - 60 * MINUTE},
        {"sessionId": "t2", "title": "Codex", "projectId": "api", "cliId": "codex-cli",
         "status": "needs-input", "createdAt": now - 30 * MINUTE},
        {"sessionId": "t3", "title": "Terminal", "projectId": "shop", "cliId": null,
         "status": null, "createdAt": now - 20 * MINUTE},
        {"sessionId": "t4", "title": "Gemini", "projectId": "shop", "cliId": "gemini-cli",
         "status": "needs-input", "createdAt": now - 5 * MINUTE},
        {"sessionId": "t5", "title": "Aider", "projectId": null, "cliId": "aider",
         "status": "done", "createdAt": now - MINUTE}
    ])
}

async fn with_clis(list: Value) -> World {
    let world = signed_in().await;
    world.computer.answer("projects.list", projects());
    world.computer.answer("terminals.list", list);
    world.engine.connect(5);
    world.until(|v| v.projects.len() == 2, "the projects").await;
    world.engine.load_terminals();
    world
        .until(|v| !v.cli_list.groups.is_empty(), "the CLIs")
        .await;
    world
}

/// The sessions on show, group by group.
fn shown(view: &AppView) -> Vec<Vec<&str>> {
    view.cli_list
        .groups
        .iter()
        .map(|g| g.rows.iter().map(|r| r.session_id.as_str()).collect())
        .collect()
}

fn titles(view: &AppView) -> Vec<Option<&str>> {
    view.cli_list
        .groups
        .iter()
        .map(|g| g.title.as_deref())
        .collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn the_clis_are_grouped_by_what_they_are_doing_with_the_ones_waiting_first() {
    let world = with_clis(terminals()).await;
    let view = world.latest().unwrap();
    let list = &view.cli_list;

    assert_eq!(list.sort, CliSort::Status);
    assert_eq!(
        titles(&view),
        [
            Some("Needs input"),
            Some("Working"),
            Some("Done"),
            Some("Shells")
        ]
    );
    // The newest first inside a group.
    assert_eq!(
        shown(&view),
        [vec!["t4", "t2"], vec!["t1"], vec!["t5"], vec!["t3"]]
    );
    assert_eq!(list.count_label.as_deref(), Some("5 CLIs"));
    assert_eq!(list.no_match, None);
    assert_eq!(
        list.attention_label.as_deref(),
        Some("2 CLIs need your input")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_row_says_which_project_and_cli_it_is_and_when_it_started() {
    let world = with_clis(terminals()).await;
    let view = world.latest().unwrap();
    let rows: Vec<_> = view.cli_list.groups.iter().flat_map(|g| &g.rows).collect();
    let row = |id: &str| *rows.iter().find(|r| r.session_id == id).unwrap();

    let gemini = row("t4");
    assert_eq!(gemini.title, "Gemini");
    assert_eq!(gemini.kind_label, "Gemini CLI");
    assert_eq!(gemini.project_name.as_deref(), Some("Shop"));
    assert_eq!(gemini.detail, "Shop \u{b7} Gemini CLI");
    assert_eq!(gemini.status, Some(AgentState::NeedsInput));
    assert_eq!(gemini.status_label.as_deref(), Some("Needs input"));
    assert_eq!(gemini.started_label, "5m ago");

    assert_eq!(row("t1").kind_label, "Claude Code");
    assert_eq!(row("t2").kind_label, "Codex");
    // A plain shell has no CLI and no status.
    let shell = row("t3");
    assert_eq!(shell.kind_label, "Shell");
    assert_eq!(shell.status, None);
    assert_eq!(shell.status_label, None);
    // With no project, the CLI alone.
    assert_eq!(row("t5").detail, "Aider");
    assert_eq!(row("t1").started_label, "1h ago");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_filters_count_what_each_would_show_and_offer_only_what_there_is() {
    let world = with_clis(terminals()).await;
    let view = world.latest().unwrap();
    let filters: Vec<_> = view
        .cli_list
        .filters
        .iter()
        .map(|f| (f.filter, f.label.as_str(), f.count, f.chosen))
        .collect();

    assert_eq!(
        filters,
        [
            (CliFilter::All, "All", 5, true),
            (CliFilter::NeedsInput, "Needs input", 2, false),
            (CliFilter::Working, "Working", 1, false),
            (CliFilter::Done, "Done", 1, false),
            (CliFilter::Shells, "Shells", 1, false),
        ]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_filter_narrows_the_list_and_keeps_its_tab_when_it_empties() {
    let world = with_clis(terminals()).await;

    world.engine.clis_filter(CliFilter::NeedsInput);
    let view = world
        .until(|v| v.cli_list.filter == CliFilter::NeedsInput, "the filter")
        .await;
    // One group needs no heading over it.
    assert_eq!(titles(&view), [None]);
    assert_eq!(shown(&view), [vec!["t4", "t2"]]);
    assert_eq!(view.cli_list.count_label.as_deref(), Some("2 of 5"));

    // Both answered: the tab stays where it is, empty, rather than jumping back to All.
    let mut answered = terminals();
    answered[1]["status"] = json!("working");
    answered[3]["status"] = json!("working");
    world.computer.answer("terminals.list", answered);
    world.engine.load_terminals();
    let view = world
        .until(|v| v.cli_list.groups.is_empty(), "nothing waiting")
        .await;
    assert_eq!(view.cli_list.filter, CliFilter::NeedsInput);
    let chosen = view.cli_list.filters.iter().find(|f| f.chosen).unwrap();
    assert_eq!((chosen.filter, chosen.count), (CliFilter::NeedsInput, 0));
    assert_eq!(
        view.cli_list.no_match.as_deref(),
        Some("No CLI needs your input right now.")
    );
    assert_eq!(view.cli_list.attention_label, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_search_looks_at_the_title_the_project_and_the_cli() {
    let world = with_clis(terminals()).await;

    world.engine.clis_search("  SHOP ".into());
    let view = world
        .until(|v| v.cli_list.query == "  SHOP ", "the search")
        .await;
    assert_eq!(shown(&view), [vec!["t4"], vec!["t1"], vec!["t3"]]);
    assert_eq!(view.cli_list.count_label.as_deref(), Some("3 of 5"));

    world.engine.clis_search("codex".into());
    let view = world
        .until(|v| v.cli_list.query == "codex", "by the CLI")
        .await;
    assert_eq!(shown(&view), [vec!["t2"]]);

    world.engine.clis_search("zzz".into());
    let view = world.until(|v| v.cli_list.query == "zzz", "nothing").await;
    assert!(view.cli_list.groups.is_empty());
    assert_eq!(
        view.cli_list.no_match.as_deref(),
        Some("Nothing matches \u{201c}zzz\u{201d}.")
    );
    // The tabs count what the search leaves.
    assert!(view.cli_list.filters.iter().all(|f| f.count == 0));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_search_inside_a_filter_says_both_when_nothing_matches() {
    let world = with_clis(terminals()).await;

    world.engine.clis_filter(CliFilter::Working);
    world.engine.clis_search("aider".into());
    let view = world.until(|v| v.cli_list.query == "aider", "both").await;

    assert_eq!(
        view.cli_list.no_match.as_deref(),
        Some("Nothing in Working matches \u{201c}aider\u{201d}.")
    );

    world.engine.clis_clear_filters();
    let view = world
        .until(|v| v.cli_list.query.is_empty(), "cleared")
        .await;
    assert_eq!(view.cli_list.filter, CliFilter::All);
    assert_eq!(view.cli_list.count_label.as_deref(), Some("5 CLIs"));
}

#[tokio::test(flavor = "multi_thread")]
async fn the_order_can_be_by_project_newest_or_name() {
    let world = with_clis(terminals()).await;
    let sorts: Vec<_> = world
        .latest()
        .unwrap()
        .cli_list
        .sorts
        .iter()
        .map(|s| (s.sort, s.label.clone(), s.chosen))
        .collect();
    assert_eq!(
        sorts,
        [
            (CliSort::Status, "Status".to_owned(), true),
            (CliSort::Project, "Project".to_owned(), false),
            (CliSort::Newest, "Newest".to_owned(), false),
            (CliSort::Name, "Name".to_owned(), false),
        ]
    );

    world.engine.clis_sort(CliSort::Project);
    let view = world
        .until(|v| v.cli_list.sort == CliSort::Project, "by project")
        .await;
    // Projects by name, then the CLIs with none.
    assert_eq!(
        titles(&view),
        [Some("API"), Some("Shop"), Some("No project")]
    );
    assert_eq!(
        shown(&view),
        [vec!["t2"], vec!["t4", "t3", "t1"], vec!["t5"]]
    );
    assert!(view.cli_list.groups[1].count_label == "3");

    world.engine.clis_sort(CliSort::Newest);
    let view = world
        .until(|v| v.cli_list.sort == CliSort::Newest, "newest")
        .await;
    assert_eq!(titles(&view), [None]);
    assert_eq!(shown(&view), [vec!["t5", "t4", "t3", "t2", "t1"]]);

    world.engine.clis_sort(CliSort::Name);
    let view = world
        .until(|v| v.cli_list.sort == CliSort::Name, "by name")
        .await;
    assert_eq!(shown(&view), [vec!["t5", "t1", "t2", "t4", "t3"]]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_chosen_project_narrows_everything_and_its_rows_leave_out_its_name() {
    let world = with_clis(terminals()).await;

    world.engine.select_project(Some("shop".into()));
    let view = world
        .until(|v| v.cli_list.project_name.is_some(), "the project")
        .await;

    assert_eq!(view.cli_list.project_name.as_deref(), Some("Shop"));
    assert_eq!(shown(&view), [vec!["t4"], vec!["t1"], vec!["t3"]]);
    assert_eq!(view.cli_list.count_label.as_deref(), Some("3 CLIs"));
    assert_eq!(
        view.cli_list.attention_label.as_deref(),
        Some("1 CLI needs your input")
    );
    let gemini = &view.cli_list.groups[0].rows[0];
    assert_eq!(gemini.detail, "Gemini CLI");
    let all = view
        .cli_list
        .filters
        .iter()
        .find(|f| f.filter == CliFilter::All);
    assert_eq!(all.map(|f| f.count), Some(3));
}

#[tokio::test(flavor = "multi_thread")]
async fn one_cli_is_counted_as_one() {
    let world = with_clis(json!([
        {"sessionId": "t1", "title": "Claude", "projectId": "shop", "cliId": "claude-code",
         "status": "idle", "createdAt": now_ms()}
    ]))
    .await;
    let view = world.latest().unwrap();

    assert_eq!(view.cli_list.count_label.as_deref(), Some("1 CLI"));
    // A single status needs no heading.
    assert_eq!(titles(&view), [None]);
    assert_eq!(view.cli_list.groups[0].rows[0].started_label, "just now");
}

#[tokio::test(flavor = "multi_thread")]
async fn an_unknown_cli_is_named_from_its_id() {
    let world = with_clis(json!([
        {"sessionId": "t1", "title": "Mine", "projectId": null, "cliId": "my-tool-cli",
         "status": null, "createdAt": now_ms()}
    ]))
    .await;
    let view = world.latest().unwrap();

    assert_eq!(view.cli_list.groups[0].rows[0].kind_label, "My tool");
}

#[tokio::test(flavor = "multi_thread")]
async fn an_open_terminal_says_which_project_and_cli_it_is() {
    let world = with_clis(terminals()).await;

    world.engine.open_terminal("t4".into());
    let view = world.until(|v| v.terminal.is_some(), "the terminal").await;
    let terminal = view.terminal.unwrap();

    assert_eq!(terminal.title, "Gemini");
    assert_eq!(terminal.detail.as_deref(), Some("Shop \u{b7} Gemini CLI"));
}

#[tokio::test(flavor = "multi_thread")]
async fn showing_the_waiting_ones_drops_a_search_that_would_hide_them() {
    let world = with_clis(terminals()).await;
    world.engine.clis_search("zzz".into());
    world
        .until(|v| v.cli_list.no_match.is_some(), "nothing found")
        .await;

    world.engine.clis_show_waiting();
    let view = world
        .until(
            |v| v.cli_list.filter == CliFilter::NeedsInput,
            "the waiting ones",
        )
        .await;

    assert_eq!(view.cli_list.query, "");
    assert_eq!(shown(&view), [vec!["t4", "t2"]]);
}
