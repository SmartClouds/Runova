mod common;

use common::{World, signed_in};
use runova_ffi::view::{AppView, ProjectView};
use serde_json::{Value, json};

/// Enough of a PNG for the core, which only carries the bytes to the screen.
const PNG: &[u8] = b"\x89PNG\r\n\x1a\nnot really";

fn png_url() -> String {
    use base64::Engine as _;
    format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(PNG)
    )
}

fn projects() -> Value {
    json!([
        {"id": "shop", "name": "Shop", "description": "The storefront", "tags": ["web"],
         "agentType": "claude-code", "agentLabel": "Claude Code", "pinned": true,
         "archived": false, "icon": png_url(), "iconBgColor": "#2563eb40", "iconColor": "#fff",
         "hasRepository": true},
        {"id": "api", "name": "API", "description": "", "tags": ["backend", "go"],
         "agentType": "codex", "agentLabel": "Codex", "pinned": false, "archived": false,
         "icon": null, "iconBgColor": null, "iconColor": null, "hasRepository": true},
        {"id": "docs", "name": "Docs", "description": "Guides for the shop", "tags": [],
         "agentType": "claude-code", "agentLabel": "Claude Code", "pinned": false,
         "archived": false, "hasRepository": false},
        {"id": "old", "name": "Old site", "description": "", "tags": ["web"],
         "agentType": "gemini", "agentLabel": "Gemini CLI", "pinned": false, "archived": true,
         "hasRepository": true}
    ])
}

async fn with_projects(list: Value) -> World {
    let world = signed_in().await;
    world.computer.answer("projects.list", list);
    world.engine.connect(5);
    world
        .until(|v| !v.projects.is_empty(), "the projects")
        .await;
    world
}

fn ids(projects: &[ProjectView]) -> Vec<&str> {
    projects.iter().map(|p| p.id.as_str()).collect()
}

fn shown(view: &AppView) -> Vec<&str> {
    let list = &view.project_list;
    ids(&list.pinned)
        .into_iter()
        .chain(ids(&list.others))
        .collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn archived_projects_wait_in_their_own_pile() {
    let world = with_projects(projects()).await;
    let view = world.latest().unwrap();

    // Every other screen still sees only the projects in use.
    assert_eq!(ids(&view.projects), ["shop", "api", "docs"]);
    assert_eq!(ids(&view.archived_projects), ["old"]);
    let list = &view.project_list;
    assert!(!list.archived);
    assert_eq!(list.archived_count, 1);
    assert_eq!(ids(&list.pinned), ["shop"]);
    assert_eq!(ids(&list.others), ["api", "docs"]);
    assert_eq!(list.count_label.as_deref(), Some("3 projects"));
    assert_eq!(list.no_match, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_project_carries_what_the_desktop_shows_of_it() {
    let world = with_projects(projects()).await;
    let view = world.latest().unwrap();
    let shop = &view.projects[0];
    let api = &view.projects[1];
    let docs = &view.projects[2];

    assert_eq!(shop.agent_type, "claude-code");
    assert_eq!(shop.agent_label, "Claude Code");
    assert_eq!(shop.icon_bg_color.as_deref(), Some("#2563eb40"));
    assert_eq!(shop.icon_color.as_deref(), Some("#ffffffff"));
    // The description says most, then the tags, then nothing.
    assert_eq!(shop.detail.as_deref(), Some("The storefront"));
    assert_eq!(api.detail.as_deref(), Some("backend, go"));
    assert_eq!(docs.detail.as_deref(), Some("Guides for the shop"));
    assert!(!shop.archived);
    assert!(view.archived_projects[0].archived);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_projects_icon_is_fetched_by_its_key_and_not_carried_in_the_view() {
    let world = with_projects(projects()).await;
    let view = world.latest().unwrap();

    let key = view.projects[0].icon.clone().expect("the shop has an icon");
    assert_eq!(world.engine.project_icon(key.clone()), Some(PNG.to_vec()));
    assert_eq!(view.projects[1].icon, None);
    assert_eq!(world.engine.project_icon("nothing".into()), None);
    // The same picture keeps its key, so a screen can keep what it decoded.
    let mut renamed = projects();
    renamed[0]["name"] = json!("Shop front");
    world.computer.answer("projects.list", renamed);
    world.engine.refresh_projects();
    let again = world
        .until(|v| v.projects[0].name == "Shop front", "the list again")
        .await;
    assert_eq!(again.projects[0].icon, Some(key.clone()));
    assert_eq!(world.engine.project_icon(key), Some(PNG.to_vec()));
}

#[tokio::test(flavor = "multi_thread")]
async fn an_icon_a_phone_can_not_draw_falls_back_to_the_folder() {
    let world = with_projects(json!([
        {"id": "a", "name": "A", "icon": "data:image/svg+xml;base64,PHN2Zy8+"},
        {"id": "b", "name": "B", "icon": "https://example.com/icon.png"},
        {"id": "c", "name": "C", "icon": "data:image/png;base64,***"}
    ]))
    .await;
    let view = world.latest().unwrap();

    assert!(
        view.projects.iter().all(|p| p.icon.is_none()),
        "{:?}",
        view.projects
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn an_older_desktop_s_list_still_reads() {
    let world = with_projects(json!([
        {"id": "p1", "name": "Website", "tags": ["web"], "pinned": true, "archived": false,
         "iconBgColor": "#102030", "iconColor": "#ffffff", "hasRepository": true}
    ]))
    .await;
    let view = world.latest().unwrap();
    let project = &view.projects[0];

    assert_eq!(project.agent_type, "generic");
    assert_eq!(project.agent_label, "Generic");
    assert_eq!(project.icon, None);
    assert_eq!(project.detail.as_deref(), Some("web"));
}

#[tokio::test(flavor = "multi_thread")]
async fn search_reads_names_descriptions_and_tags_in_any_case() {
    let world = with_projects(projects()).await;

    world.engine.projects_search("SHOP".into());
    let view = world
        .until(|v| v.project_list.query == "SHOP", "the search")
        .await;
    assert_eq!(shown(&view), ["shop", "docs"]);
    assert_eq!(view.project_list.count_label.as_deref(), Some("2 of 3"));

    world.engine.projects_search("  go ".into());
    let view = world
        .until(|v| v.project_list.query == "  go ", "a tag")
        .await;
    assert_eq!(shown(&view), ["api"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_search_that_finds_nothing_says_what_was_looked_for() {
    let world = with_projects(projects()).await;

    world.engine.projects_search("billing".into());
    let view = world
        .until(|v| v.project_list.no_match.is_some(), "nothing found")
        .await;

    assert!(shown(&view).is_empty());
    assert_eq!(
        view.project_list.no_match.as_deref(),
        Some("Nothing matches \u{201c}billing\u{201d}.")
    );
    assert_eq!(view.project_list.count_label.as_deref(), Some("0 of 3"));

    world.engine.projects_clear_filters();
    let view = world
        .until(|v| v.project_list.query.is_empty(), "cleared")
        .await;
    assert_eq!(shown(&view), ["shop", "api", "docs"]);
    assert_eq!(view.project_list.no_match, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn agents_to_filter_by_are_the_ones_in_the_pile_on_show() {
    let world = with_projects(projects()).await;
    let view = world.latest().unwrap();

    let agents: Vec<_> = view
        .project_list
        .agents
        .iter()
        .map(|a| (a.agent_type.as_str(), a.label.as_str(), a.count))
        .collect();
    // In the desktop's order, not the list's.
    assert_eq!(
        agents,
        [("claude-code", "Claude Code", 2), ("codex", "Codex", 1)]
    );
    assert_eq!(view.project_list.agent, None);

    world.engine.projects_agent(Some("claude-code".into()));
    let view = world
        .until(|v| v.project_list.agent.is_some(), "the filter")
        .await;
    assert_eq!(shown(&view), ["shop", "docs"]);
    assert_eq!(view.project_list.count_label.as_deref(), Some("2 of 3"));

    world.engine.projects_search("guides".into());
    let view = world
        .until(|v| v.project_list.query == "guides", "both at once")
        .await;
    assert_eq!(shown(&view), ["docs"]);

    world.engine.projects_search("zzz".into());
    let view = world
        .until(|v| v.project_list.query == "zzz", "nothing")
        .await;
    assert_eq!(
        view.project_list.no_match.as_deref(),
        Some("Nothing matches \u{201c}zzz\u{201d} in Claude Code.")
    );

    world.engine.projects_agent(None);
    let view = world
        .until(|v| v.project_list.agent.is_none(), "all agents")
        .await;
    assert_eq!(view.project_list.query, "zzz");
}

#[tokio::test(flavor = "multi_thread")]
async fn one_agent_alone_offers_nothing_to_filter() {
    let world = with_projects(json!([
        {"id": "a", "name": "A", "agentType": "codex", "agentLabel": "Codex"},
        {"id": "b", "name": "B", "agentType": "codex", "agentLabel": "Codex"}
    ]))
    .await;

    assert!(world.latest().unwrap().project_list.agents.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn the_archive_is_its_own_pile_with_its_own_agents() {
    let world = with_projects(projects()).await;
    world.engine.projects_agent(Some("codex".into()));
    world
        .until(|v| v.project_list.agent.is_some(), "a filter")
        .await;

    world.engine.projects_show_archived(true);
    let view = world
        .until(|v| v.project_list.archived, "the archive")
        .await;

    assert_eq!(shown(&view), ["old"]);
    assert!(view.project_list.pinned.is_empty());
    // Moving between piles starts the agent filter over, as the desktop does.
    assert_eq!(view.project_list.agent, None);
    assert_eq!(view.project_list.count_label.as_deref(), Some("1 project"));
    assert!(view.project_list.agents.is_empty());

    world.engine.projects_show_archived(false);
    let view = world.until(|v| !v.project_list.archived, "back").await;
    assert_eq!(shown(&view), ["shop", "api", "docs"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn an_empty_archive_can_not_be_opened() {
    let world = with_projects(json!([{"id": "a", "name": "A"}])).await;

    world.engine.projects_show_archived(true);
    world.engine.projects_search("a".into());
    let view = world
        .until(|v| v.project_list.query == "a", "the search")
        .await;

    assert!(!view.project_list.archived);
}

#[tokio::test(flavor = "multi_thread")]
async fn archiving_a_project_moves_it_to_the_archive_and_drops_its_pin() {
    let world = with_projects(projects()).await;
    world.computer.answer("projects.setArchived", json!(null));

    world.engine.project_set_archived("shop".into(), true);
    let view = world
        .until(|v| v.archived_projects.len() == 2, "the shop archived")
        .await;

    assert_eq!(
        world.computer.params_of("projects.setArchived"),
        [Some(json!({"projectId": "shop", "archived": true}))]
    );
    assert_eq!(ids(&view.projects), ["api", "docs"]);
    let shop = view
        .archived_projects
        .iter()
        .find(|p| p.id == "shop")
        .unwrap();
    assert!(shop.archived);
    assert!(!shop.pinned);
    assert!(view.project_list.pinned.is_empty());
    assert_eq!(view.project_list.archived_count, 2);
    assert!(view.project_list.moving.is_empty());
    assert_eq!(
        view.notice.as_deref(),
        Some("Archived \u{201c}Shop\u{201d}.")
    );
    assert_eq!(view.error, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_project_on_its_way_is_marked_until_the_computer_answers() {
    let world = with_projects(projects()).await;
    world.computer.keep_silent_on("projects.setArchived");

    world.engine.project_set_archived("api".into(), true);
    let view = world
        .until(|v| !v.project_list.moving.is_empty(), "on its way")
        .await;
    assert_eq!(view.project_list.moving, ["api"]);
    assert_eq!(ids(&view.projects), ["shop", "api", "docs"]);

    world
        .computer
        .answer_late("projects.setArchived", json!(null));
    let view = world
        .until(|v| v.project_list.moving.is_empty(), "arrived")
        .await;
    assert_eq!(ids(&view.projects), ["shop", "docs"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn restoring_the_last_archived_project_goes_back_to_the_list() {
    let world = with_projects(projects()).await;
    world.computer.answer("projects.setArchived", json!(null));
    world.engine.projects_show_archived(true);
    world
        .until(|v| v.project_list.archived, "the archive")
        .await;

    world.engine.project_set_archived("old".into(), false);
    let view = world
        .until(|v| v.archived_projects.is_empty(), "restored")
        .await;

    assert!(!view.project_list.archived);
    assert_eq!(view.project_list.archived_count, 0);
    assert_eq!(ids(&view.projects), ["shop", "api", "docs", "old"]);
    assert_eq!(
        view.notice.as_deref(),
        Some("Restored \u{201c}Old site\u{201d}.")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_refused_archive_leaves_the_project_where_it_was() {
    let world = with_projects(projects()).await;
    world.computer.refuse(
        "projects.setArchived",
        "failed",
        "That project is no longer on this computer.",
    );

    world.engine.project_set_archived("api".into(), true);
    let view = world.until(|v| v.error.is_some(), "the refusal").await;

    assert_eq!(
        view.error.as_deref(),
        Some("That project is no longer on this computer.")
    );
    assert_eq!(ids(&view.projects), ["shop", "api", "docs"]);
    assert!(view.project_list.moving.is_empty());
    assert_eq!(view.notice, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_filter_that_lost_its_last_project_lets_go() {
    let world = with_projects(projects()).await;
    world.computer.answer("projects.setArchived", json!(null));
    world.engine.projects_agent(Some("codex".into()));
    world
        .until(|v| v.project_list.agent.is_some(), "a filter")
        .await;

    world.engine.project_set_archived("api".into(), true);
    let view = world
        .until(|v| v.archived_projects.len() == 2, "archived")
        .await;

    // With no Codex project left, its chip is gone, and so is the filter nobody could clear.
    assert_eq!(view.project_list.agent, None);
    assert_eq!(shown(&view), ["shop", "docs"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn leaving_the_computer_forgets_its_projects_and_filters() {
    let world = with_projects(projects()).await;
    world.engine.projects_search("shop".into());
    world
        .until(|v| !v.project_list.query.is_empty(), "a search")
        .await;

    world.engine.disconnect();
    let view = world.until(|v| v.connection.is_none(), "gone").await;

    assert!(view.archived_projects.is_empty());
    assert_eq!(view.project_list, Default::default());
}

#[tokio::test(flavor = "multi_thread")]
async fn an_archive_a_refresh_already_showed_is_still_announced() {
    let world = with_projects(projects()).await;
    world.computer.keep_silent_on("projects.setArchived");
    world.engine.project_set_archived("api".into(), true);
    world
        .until(|v| !v.project_list.moving.is_empty(), "on its way")
        .await;

    // The desktop archived it, and a refresh brought the news first.
    let mut archived = projects();
    archived[1]["archived"] = json!(true);
    world.computer.answer("projects.list", archived);
    world.engine.refresh_projects();
    world
        .until(|v| v.archived_projects.len() == 2, "the refresh")
        .await;
    world
        .computer
        .answer_late("projects.setArchived", json!(null));
    let view = world
        .until(|v| v.project_list.moving.is_empty(), "the answer")
        .await;

    // In the order the desktop keeps them.
    assert_eq!(ids(&view.archived_projects), ["api", "old"]);
    assert_eq!(
        view.notice.as_deref(),
        Some("Archived \u{201c}API\u{201d}.")
    );
}
