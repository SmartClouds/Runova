//! The project page: one project with its CLIs, Git, pipelines and tasks side by side, a way to
//! switch to another project without going back, and what is running in each project.

mod common;

use common::{World, signed_in};
use runova_ffi::project_page::ProjectSection;
use runova_ffi::view::AppView;
use serde_json::{Value, json};

fn projects() -> Value {
    json!([
        {"id": "shop", "name": "Shop", "tags": [], "pinned": false, "archived": false,
         "hasRepository": true},
        {"id": "api", "name": "API", "tags": [], "pinned": true, "archived": false,
         "hasRepository": true},
        {"id": "notes", "name": "Notes", "tags": [], "pinned": false, "archived": false},
        {"id": "old", "name": "Old", "tags": [], "pinned": false, "archived": true}
    ])
}

fn terminals() -> Value {
    json!([
        {"sessionId": "t1", "title": "Claude", "projectId": "shop", "cliId": "claude-code",
         "status": "working", "createdAt": 1},
        {"sessionId": "t2", "title": "Codex", "projectId": "api", "cliId": "codex-cli",
         "status": "needs-input", "createdAt": 2},
        {"sessionId": "t3", "title": "Terminal", "projectId": "shop", "cliId": null,
         "status": null, "createdAt": 3},
        {"sessionId": "t4", "title": "Gemini", "projectId": "shop", "cliId": "gemini-cli",
         "status": "needs-input", "createdAt": 4},
        {"sessionId": "t5", "title": "Aider", "projectId": "api", "cliId": "aider",
         "status": "needs-input", "createdAt": 5},
        {"sessionId": "t6", "title": "Loose", "projectId": null, "cliId": null,
         "status": null, "createdAt": 6}
    ])
}

async fn connected() -> World {
    let world = signed_in().await;
    world.computer.answer("projects.list", projects());
    world.computer.answer("terminals.list", terminals());
    world.engine.connect(5);
    world.until(|v| v.projects.len() == 3, "the projects").await;
    world.engine.load_terminals();
    world
        .until(|v| v.project_page.activity.len() == 2, "what runs where")
        .await;
    world
}

fn sections(view: &AppView) -> Vec<ProjectSection> {
    view.project_page
        .sections
        .iter()
        .map(|s| s.section)
        .collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn with_no_project_open_there_is_only_the_switcher_and_what_runs_where() {
    let world = connected().await;
    let view = world.latest().unwrap();
    let page = &view.project_page;

    assert!(page.project.is_none());
    assert!(page.sections.is_empty());
    // Pinned first, then the rest in the computer's order. The archive is not offered.
    let names: Vec<&str> = page.switcher.iter().map(|p| p.name.as_str()).collect();
    assert_eq!(names, ["API", "Shop", "Notes"]);

    let shop = page
        .activity
        .iter()
        .find(|a| a.project_id == "shop")
        .unwrap();
    assert_eq!((shop.clis, shop.waiting), (3, 1));
    assert_eq!(shop.label, "1 needs input");
    assert_eq!(shop.description, "3 CLIs, 1 needs your input");
    let api = page
        .activity
        .iter()
        .find(|a| a.project_id == "api")
        .unwrap();
    assert_eq!(api.label, "2 need input");
    // A CLI outside any project, and a project with nothing running, have no activity.
    assert!(page.activity.iter().all(|a| a.project_id != "notes"));
}

#[tokio::test(flavor = "multi_thread")]
async fn opening_a_project_lays_out_its_sections_with_the_clis_counted() {
    let world = connected().await;

    world.engine.open_project(Some("shop".into()));
    let view = world
        .until(|v| v.project_page.project.is_some(), "the page")
        .await;

    assert_eq!(view.selected_project.as_deref(), Some("shop"));
    let page = &view.project_page;
    assert_eq!(page.project.as_ref().unwrap().name, "Shop");
    assert_eq!(
        sections(&view),
        [
            ProjectSection::Clis,
            ProjectSection::Git,
            ProjectSection::Pipelines,
            ProjectSection::Tasks,
        ]
    );
    let clis = &page.sections[0];
    assert_eq!(clis.label, "CLIs");
    assert_eq!(clis.badge.as_deref(), Some("3"));
    assert!(clis.attention);
    assert_eq!(clis.description, "CLIs, 3 CLIs, 1 needs your input");
    let git = &page.sections[1];
    assert_eq!((git.badge.as_deref(), git.attention), (None, false));
    assert_eq!(git.description, "Git");
    // The CLIs list is narrowed to it, as the page shows only its own.
    assert_eq!(view.cli_list.project_name.as_deref(), Some("Shop"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_project_without_a_repository_has_no_pipelines_and_nothing_running_has_no_badge() {
    let world = connected().await;

    world.engine.open_project(Some("notes".into()));
    let view = world
        .until(|v| v.project_page.project.is_some(), "the page")
        .await;

    assert_eq!(
        sections(&view),
        [
            ProjectSection::Clis,
            ProjectSection::Git,
            ProjectSection::Tasks
        ]
    );
    assert_eq!(view.project_page.sections[0].badge, None);
    assert_eq!(view.project_page.sections[0].description, "CLIs");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_page_shows_the_projects_own_pipelines_even_after_the_overview() {
    let world = connected().await;
    world.engine.pipelines_show_all(true);
    world.until(|v| v.pipelines.show_all, "the overview").await;

    world.engine.open_project(Some("api".into()));
    let view = world
        .until(|v| v.project_page.project.is_some(), "the page")
        .await;

    assert!(!view.pipelines.show_all);
}

#[tokio::test(flavor = "multi_thread")]
async fn switching_keeps_the_page_and_closing_it_lets_the_project_go() {
    let world = connected().await;
    world.engine.open_project(Some("shop".into()));
    world
        .until(|v| v.project_page.project.is_some(), "the page")
        .await;

    world.engine.open_project(Some("api".into()));
    let view = world
        .until(
            |v| {
                v.project_page
                    .project
                    .as_ref()
                    .is_some_and(|p| p.id == "api")
            },
            "the other project",
        )
        .await;
    assert_eq!(view.project_page.sections[0].badge.as_deref(), Some("2"));

    world.engine.open_project(None);
    let view = world
        .until(|v| v.project_page.project.is_none(), "the list")
        .await;
    assert_eq!(view.selected_project, None);
    assert_eq!(view.cli_list.project_name, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn an_archived_project_opens_too() {
    let world = connected().await;

    world.engine.open_project(Some("old".into()));
    let view = world
        .until(|v| v.project_page.project.is_some(), "the page")
        .await;

    assert_eq!(view.project_page.project.as_ref().unwrap().name, "Old");
}
