//! The projects on the connected computer, as the desktop's Projects page has them: the ones in
//! use and the archive, a search, a filter by agent, and moving a project in or out of the archive.
//! Every screen picks from `AppView::projects`, the ones in use. The Projects screen draws
//! `AppView::project_list`, which `draw` works out again after every change.

use crate::engine::{Done, Engine, Runner};
use crate::view::{AppView, ProjectAgentView, ProjectListView, ProjectView};
use base64::Engine as _;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

/// The desktop's order of agents, which its filter shows them in. Any other comes after, by name.
const AGENT_ORDER: &[&str] = &[
    "claude-code",
    "gemini",
    "opencode",
    "codex",
    "cursor",
    "generic",
];
const GENERIC: &str = "generic";
const GENERIC_LABEL: &str = "Generic";
/// Pictures both phones decode on their own. The desktop sends small PNGs, so this is a guard.
const DRAWABLE: &[&str] = &["image/png", "image/jpeg", "image/webp", "image/gif"];
const ICON_MAX_BYTES: usize = 64 * 1024;

/// Project pictures by key. They live here, not in the view, which is copied on every change.
pub(crate) type SharedProjectIcons = Arc<Mutex<HashMap<String, Vec<u8>>>>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProjectDto {
    id: String,
    name: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    agent_type: Option<String>,
    #[serde(default)]
    agent_label: Option<String>,
    #[serde(default)]
    pinned: bool,
    #[serde(default)]
    archived: bool,
    #[serde(default)]
    has_repository: bool,
    #[serde(default)]
    icon: Option<String>,
    #[serde(default)]
    icon_bg_color: Option<String>,
    #[serde(default)]
    icon_color: Option<String>,
}

/// A list as the computer sent it, with the pictures apart.
pub(crate) struct LoadedProjects {
    pub(crate) projects: Vec<ProjectView>,
    pub(crate) icons: HashMap<String, Vec<u8>>,
}

/// The bytes of a `data:image/...;base64,` picture a phone can draw, or `None`.
fn icon_bytes(data_url: &str) -> Option<Vec<u8>> {
    let rest = data_url.trim().strip_prefix("data:")?;
    let (header, data) = rest.split_once(',')?;
    let mut parts = header.split(';').map(|p| p.trim().to_ascii_lowercase());
    let mime = parts.next()?;
    if !DRAWABLE.contains(&mime.as_str()) || !parts.any(|p| p == "base64") {
        return None;
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.trim())
        .ok()?;
    (!bytes.is_empty() && bytes.len() <= ICON_MAX_BYTES).then_some(bytes)
}

/// Named after what the picture is, so the same picture keeps its key and a screen its decoding.
fn icon_key(bytes: &[u8]) -> String {
    Sha256::digest(bytes)[..8]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// A colour picked on the desktop as `#rrggbbaa`, the one form both phones read, or `None` for
/// anything that is not a hex colour. The desktop writes `#rrggbb`, and `#rrggbbaa` once an
/// opacity is dialled in; the short forms are what CSS allows, so a hand-edited file may hold them.
fn colour_of(value: Option<String>) -> Option<String> {
    let value = value?;
    let digits = value.trim().strip_prefix('#')?;
    if !digits.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let digits = digits.to_ascii_lowercase();
    let long = match digits.len() {
        3 | 4 => digits.chars().flat_map(|c| [c, c]).collect(),
        6 | 8 => digits,
        _ => return None,
    };
    Some(if long.len() == 6 {
        format!("#{long}ff")
    } else {
        format!("#{long}")
    })
}

fn detail_of(description: &str, tags: &[String]) -> Option<String> {
    let description = description.trim();
    if !description.is_empty() {
        return Some(description.to_owned());
    }
    (!tags.is_empty()).then(|| tags.join(", "))
}

pub(crate) fn read_projects(value: Value) -> Result<LoadedProjects, String> {
    let items = serde_json::from_value::<Vec<ProjectDto>>(value)
        .map_err(|_| "This computer sent an unreadable project list.".to_owned())?;
    let mut icons = HashMap::new();
    let projects = items
        .into_iter()
        .map(|p| {
            let icon = p.icon.as_deref().and_then(icon_bytes).map(|bytes| {
                let key = icon_key(&bytes);
                icons.insert(key.clone(), bytes);
                key
            });
            let agent_type = p
                .agent_type
                .filter(|a| !a.is_empty())
                .unwrap_or_else(|| GENERIC.to_owned());
            let agent_label = p.agent_label.filter(|l| !l.is_empty()).unwrap_or_else(|| {
                if agent_type == GENERIC {
                    GENERIC_LABEL.to_owned()
                } else {
                    agent_type.clone()
                }
            });
            let description = p.description.unwrap_or_default();
            ProjectView {
                detail: detail_of(&description, &p.tags),
                id: p.id,
                name: p.name,
                tags: p.tags,
                pinned: p.pinned && !p.archived,
                has_repository: p.has_repository,
                icon_bg_color: colour_of(p.icon_bg_color),
                icon_color: colour_of(p.icon_color),
                ci: None,
                description,
                agent_type,
                agent_label,
                archived: p.archived,
                icon,
            }
        })
        .collect();
    Ok(LoadedProjects { projects, icons })
}

/// A fresh list from the computer, split into the projects in use and the archive.
pub(crate) fn show(view: &mut AppView, projects: Vec<ProjectView>) {
    let (archived, active): (Vec<_>, Vec<_>) = projects.into_iter().partition(|p| p.archived);
    view.projects = active;
    view.archived_projects = archived;
    draw(view);
}

fn matches(project: &ProjectView, query: &str) -> bool {
    query.is_empty()
        || std::iter::once(&project.name)
            .chain(std::iter::once(&project.description))
            .chain(project.tags.iter())
            .any(|text| text.to_lowercase().contains(query))
}

fn agents_of(pile: &[ProjectView], chosen: Option<&str>) -> Vec<ProjectAgentView> {
    let mut agents: Vec<ProjectAgentView> = Vec::new();
    for project in pile {
        match agents
            .iter_mut()
            .find(|a| a.agent_type == project.agent_type)
        {
            Some(agent) => agent.count += 1,
            None => agents.push(ProjectAgentView {
                chosen: chosen == Some(project.agent_type.as_str()),
                agent_type: project.agent_type.clone(),
                label: project.agent_label.clone(),
                count: 1,
            }),
        }
    }
    let rank = |agent: &ProjectAgentView| {
        AGENT_ORDER
            .iter()
            .position(|known| *known == agent.agent_type)
            .unwrap_or(AGENT_ORDER.len())
    };
    agents.sort_by(|a, b| rank(a).cmp(&rank(b)).then_with(|| a.label.cmp(&b.label)));
    // One agent alone narrows nothing.
    if agents.len() < 2 {
        agents.clear();
    }
    agents
}

fn plural(count: usize) -> String {
    format!(
        "{count} {}",
        if count == 1 { "project" } else { "projects" }
    )
}

/// Works the Projects screen out again from the lists and what is searched for.
pub(crate) fn draw(view: &mut AppView) {
    let list = &mut view.project_list;
    // Restoring the last archived project would leave an empty archive with no way out.
    if view.archived_projects.is_empty() {
        list.archived = false;
    }
    let pile = if list.archived {
        &view.archived_projects
    } else {
        &view.projects
    };
    list.archived_count = u32::try_from(view.archived_projects.len()).unwrap_or(u32::MAX);
    list.agents = agents_of(pile, list.agent.as_deref());
    // A filter whose chip has gone could not be cleared, so it goes too.
    if list.agent.is_some() && !list.agents.iter().any(|a| a.chosen) {
        list.agent = None;
    }
    let query = list.query.trim().to_lowercase();
    let agent = list.agent.as_deref();
    let (pinned, others): (Vec<_>, Vec<_>) = pile
        .iter()
        .filter(|p| agent.is_none_or(|a| p.agent_type == a) && matches(p, &query))
        .cloned()
        .partition(|p| p.pinned);
    let found = pinned.len() + others.len();
    list.count_label = match pile.len() {
        0 => None,
        all if found == all => Some(plural(all)),
        all => Some(format!("{found} of {all}")),
    };
    let agent_label = list
        .agents
        .iter()
        .find(|a| a.chosen)
        .map(|a| a.label.clone());
    list.no_match = (found == 0 && !pile.is_empty()).then(|| {
        let within = agent_label
            .as_ref()
            .map(|label| format!(" in {label}"))
            .unwrap_or_default();
        if query.is_empty() {
            format!(
                "No {} projects yet.",
                agent_label.as_deref().unwrap_or("such")
            )
        } else {
            format!(
                "Nothing matches \u{201c}{}\u{201d}{within}.",
                list.query.trim()
            )
        }
    });
    list.pinned = pinned;
    list.others = others;
}

/// The project has gone in or out of the archive on the computer.
fn moved(view: &mut AppView, id: &str, archived: bool) {
    view.project_list.moving.retain(|m| m != id);
    let (from, to) = if archived {
        (&mut view.projects, &mut view.archived_projects)
    } else {
        (&mut view.archived_projects, &mut view.projects)
    };
    if let Some(at) = from.iter().position(|p| p.id == id) {
        let mut project = from.remove(at);
        project.archived = archived;
        // As on the desktop, an archived project gives up its pin.
        if archived {
            project.pinned = false;
        }
        to.push(project);
    }
    // A refresh may have moved it already, and it is still worth saying.
    if let Some(project) = to.iter().find(|p| p.id == id) {
        view.notice = Some(format!(
            "{} \u{201c}{}\u{201d}.",
            if archived { "Archived" } else { "Restored" },
            project.name
        ));
    }
    draw(view);
}

impl Runner {
    /// Asks the computer for its projects. `quiet` for a refresh nobody asked for.
    pub(crate) fn load_projects(&mut self, quiet: bool) {
        let Some(client) = self.client() else {
            return;
        };
        if !quiet {
            self.view.projects_loading = true;
        }
        let attempt = self.attempt;
        let done = self.done_tx.clone();
        tokio::spawn(async move {
            let result = match client.call("projects.list", None).await {
                Ok(value) => read_projects(value),
                Err(error) => Err(error.to_string()),
            };
            let _ = done.send(Done::Projects {
                attempt,
                quiet,
                result,
            });
        });
    }

    pub(crate) fn projects_loaded(&mut self, quiet: bool, result: Result<LoadedProjects, String>) {
        self.view.projects_loading = false;
        match result {
            Ok(loaded) => {
                *self.project_icons.lock().expect("project icons") = loaded.icons;
                show(&mut self.view, loaded.projects);
                // A project still on its way keeps its place until the computer answers.
                crate::ops::badge_projects(&mut self.view);
            }
            Err(_) if quiet => {}
            Err(message) => self.view.error = Some(message),
        }
    }

    pub(crate) fn clear_projects(&mut self) {
        self.view.projects.clear();
        self.view.archived_projects.clear();
        self.view.project_list = ProjectListView::default();
        self.view.projects_loading = false;
        self.project_icons.lock().expect("project icons").clear();
    }

    fn set_project_archived(&mut self, id: String, archived: bool) {
        let pile = if archived {
            &self.view.projects
        } else {
            &self.view.archived_projects
        };
        if self.view.project_list.moving.contains(&id) || !pile.iter().any(|p| p.id == id) {
            return;
        }
        self.view.project_list.moving.push(id.clone());
        self.view.error = None;
        self.view.notice = None;
        draw(&mut self.view);
        let landed = id.clone();
        self.call(
            "projects.setArchived",
            Some(json!({"projectId": id, "archived": archived})),
            move |view: &mut AppView, _: Value| moved(view, &landed, archived),
            move |view: &mut AppView| {
                view.project_list.moving.retain(|m| *m != id);
                draw(view);
            },
        );
    }
}

#[uniffi::export]
impl Engine {
    /// Asks the computer for its projects again, as pulling the list down does.
    pub fn refresh_projects(&self) {
        self.run(|runner| runner.load_projects(true));
    }

    /// What the search field holds, as typed.
    pub fn projects_search(&self, query: String) {
        self.run(move |runner| {
            runner.view.project_list.query = query;
            draw(&mut runner.view);
        });
    }

    /// Narrows the list to one agent's projects, or `None` for every agent.
    pub fn projects_agent(&self, agent_type: Option<String>) {
        self.run(move |runner| {
            runner.view.project_list.agent = agent_type;
            draw(&mut runner.view);
        });
    }

    /// Shows the archive, or the projects in use. Each pile starts with every agent.
    pub fn projects_show_archived(&self, archived: bool) {
        self.run(move |runner| {
            let list = &mut runner.view.project_list;
            if list.archived != archived {
                list.archived = archived;
                list.agent = None;
            }
            draw(&mut runner.view);
        });
    }

    /// Empties the search and lets go of the agent.
    pub fn projects_clear_filters(&self) {
        self.run(|runner| {
            runner.view.project_list.query.clear();
            runner.view.project_list.agent = None;
            draw(&mut runner.view);
        });
    }

    /// Puts a project in the archive on the computer, or takes it back out.
    pub fn project_set_archived(&self, project_id: String, archived: bool) {
        self.run(move |runner| runner.set_project_archived(project_id, archived));
    }

    /// A project's picture, by the key in `ProjectView::icon`.
    pub fn project_icon(&self, key: String) -> Option<Vec<u8>> {
        self.project_icons
            .lock()
            .expect("project icons")
            .get(&key)
            .cloned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_is_read_only_when_a_phone_can_draw_it() {
        assert_eq!(
            icon_bytes("data:image/png;base64,iVBORw=="),
            Some(vec![0x89, 0x50, 0x4e, 0x47])
        );
        assert!(icon_bytes("data:IMAGE/JPEG;charset=x;base64, iVBORw== ").is_some());
        assert_eq!(icon_bytes("data:image/svg+xml;base64,PHN2Zy8+"), None);
        assert_eq!(icon_bytes("data:image/png,plain"), None);
        assert_eq!(icon_bytes("data:image/png;base64,"), None);
        assert_eq!(icon_bytes("https://example.com/a.png"), None);
        let huge = base64::engine::general_purpose::STANDARD.encode(vec![1u8; ICON_MAX_BYTES + 1]);
        assert_eq!(icon_bytes(&format!("data:image/png;base64,{huge}")), None);
    }

    #[test]
    fn a_colour_reaches_the_phone_with_its_opacity() {
        // The desktop stores a colour with an opacity as eight digits: almost every project
        // picked one, and both phones read only six, so they all fell back to the theme green.
        assert_eq!(
            colour_of(Some("#eab30840".into())).as_deref(),
            Some("#eab30840")
        );
        assert_eq!(
            colour_of(Some("#2563eb".into())).as_deref(),
            Some("#2563ebff")
        );
        assert_eq!(
            colour_of(Some(" #2563EB ".into())).as_deref(),
            Some("#2563ebff")
        );
        assert_eq!(colour_of(Some("#f80".into())).as_deref(), Some("#ff8800ff"));
        assert_eq!(
            colour_of(Some("#f808".into())).as_deref(),
            Some("#ff880088")
        );
        assert_eq!(
            colour_of(Some("#00000000".into())).as_deref(),
            Some("#00000000")
        );
        for bad in [
            "",
            "#",
            "2563eb",
            "#25",
            "#2563e",
            "#2563ebf",
            "#zzzzzz",
            "#2563eb4000",
            "#+12345",
            "red",
            "rgb(1, 2, 3)",
        ] {
            assert_eq!(colour_of(Some(bad.into())), None, "{bad}");
        }
        assert_eq!(colour_of(None), None);
    }

    #[test]
    fn the_same_picture_keeps_its_key() {
        assert_eq!(icon_key(b"one"), icon_key(b"one"));
        assert_ne!(icon_key(b"one"), icon_key(b"two"));
        assert_eq!(icon_key(b"one").len(), 16);
    }

    #[test]
    fn an_agent_the_desktop_did_not_name_is_shown_by_its_id() {
        let loaded = read_projects(json!([
            {"id": "a", "name": "A", "agentType": "new-cli"},
            {"id": "b", "name": "B", "agentType": "", "agentLabel": ""}
        ]))
        .unwrap();

        let agents: Vec<_> = loaded
            .projects
            .iter()
            .map(|p| (p.agent_type.as_str(), p.agent_label.as_str()))
            .collect();
        assert_eq!(agents, [("new-cli", "new-cli"), ("generic", "Generic")]);
    }

    #[test]
    fn an_archived_project_is_never_pinned() {
        let loaded = read_projects(json!([
            {"id": "a", "name": "A", "pinned": true, "archived": true}
        ]))
        .unwrap();

        assert!(!loaded.projects[0].pinned);
    }

    #[test]
    fn agents_the_desktop_does_not_order_come_last_by_name() {
        let project = |agent: &str, label: &str| ProjectView {
            id: agent.into(),
            name: agent.into(),
            tags: vec![],
            pinned: false,
            has_repository: false,
            icon_bg_color: None,
            icon_color: None,
            ci: None,
            description: String::new(),
            detail: None,
            agent_type: agent.into(),
            agent_label: label.into(),
            archived: false,
            icon: None,
        };
        let pile = [
            project("zed", "Zed"),
            project("generic", "Generic"),
            project("aider", "Aider"),
            project("claude-code", "Claude Code"),
        ];

        let order: Vec<_> = agents_of(&pile, None)
            .into_iter()
            .map(|a| a.agent_type)
            .collect();
        assert_eq!(order, ["claude-code", "generic", "aider", "zed"]);
    }

    #[test]
    fn narrowing_to_one_agent_counts_what_is_left() {
        let mut view = AppView::starting();
        let project = |id: &str, agent: &str| ProjectView {
            id: id.into(),
            name: id.into(),
            tags: vec![],
            pinned: false,
            has_repository: false,
            icon_bg_color: None,
            icon_color: None,
            ci: None,
            description: String::new(),
            detail: None,
            agent_type: agent.into(),
            agent_label: agent.to_uppercase(),
            archived: false,
            icon: None,
        };
        show(&mut view, vec![project("a", "x"), project("b", "y")]);
        view.project_list.agent = Some("x".into());
        draw(&mut view);
        assert_eq!(view.project_list.count_label.as_deref(), Some("1 of 2"));
        assert_eq!(view.project_list.no_match, None);
    }
}
