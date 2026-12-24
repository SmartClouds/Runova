//! The project page: one project opened from the list, with its CLIs, Git, pipelines and tasks as
//! sections of one screen, the projects it can switch to without going back, and what is running
//! in each project. `draw` works it out again before every publish, as the CLIs list is.

use crate::engine::Engine;
use crate::view::{AgentState, AppView, PipelineRunState, ProjectView};

/// A part of the project page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ProjectSection {
    Clis,
    Git,
    Pipelines,
    Tasks,
}

/// One section's tab, with what is going on in it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ProjectSectionView {
    pub section: ProjectSection,
    pub label: String,
    /// A count beside the label, as "3", when there is something to count.
    pub badge: Option<String>,
    /// Something in it waits for an answer.
    pub attention: bool,
    /// How the project's pipelines stand, for the mark beside Pipelines.
    pub ci: Option<PipelineRunState>,
    /// All of it in words, for a screen reader: "CLIs, 3 CLIs, 1 needs your input".
    pub description: String,
}

/// What runs in one project, for its row in the list and in the switcher.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ProjectActivityView {
    pub project_id: String,
    pub clis: u32,
    /// The CLIs that wait for an answer.
    pub waiting: u32,
    /// Short, for the row: "1 needs input", else "3 CLIs".
    pub label: String,
    /// "3 CLIs, 1 needs your input".
    pub description: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct ProjectPageView {
    /// The project open, from the projects in use or the archive. `None` while none is.
    pub project: Option<ProjectView>,
    /// Its sections in order. Pipelines only for a project with a repository.
    pub sections: Vec<ProjectSectionView>,
    /// The projects in use to switch to, pinned first.
    pub switcher: Vec<ProjectView>,
    /// Each project with any CLI open.
    pub activity: Vec<ProjectActivityView>,
}

fn clis_words(clis: u32) -> String {
    if clis == 1 {
        "1 CLI".to_owned()
    } else {
        format!("{clis} CLIs")
    }
}

fn describe(clis: u32, waiting: u32) -> String {
    match waiting {
        0 => clis_words(clis),
        1 => format!("{}, 1 needs your input", clis_words(clis)),
        n => format!("{}, {n} need your input", clis_words(clis)),
    }
}

fn activity_of(view: &AppView) -> Vec<ProjectActivityView> {
    let mut activity: Vec<ProjectActivityView> = Vec::new();
    for terminal in &view.terminals {
        let Some(project) = terminal.project_id.as_deref() else {
            continue;
        };
        let waiting = u32::from(terminal.status == Some(AgentState::NeedsInput));
        match activity.iter_mut().find(|a| a.project_id == project) {
            Some(found) => {
                found.clis += 1;
                found.waiting += waiting;
            }
            None => activity.push(ProjectActivityView {
                project_id: project.to_owned(),
                clis: 1,
                waiting,
                label: String::new(),
                description: String::new(),
            }),
        }
    }
    for found in &mut activity {
        found.label = match found.waiting {
            0 => clis_words(found.clis),
            1 => "1 needs input".to_owned(),
            n => format!("{n} need input"),
        };
        found.description = describe(found.clis, found.waiting);
    }
    activity
}

fn section(section: ProjectSection, label: &str) -> ProjectSectionView {
    ProjectSectionView {
        section,
        label: label.to_owned(),
        badge: None,
        attention: false,
        ci: None,
        description: label.to_owned(),
    }
}

fn sections_of(project: &ProjectView, activity: &[ProjectActivityView]) -> Vec<ProjectSectionView> {
    let mut clis = section(ProjectSection::Clis, "CLIs");
    if let Some(running) = activity.iter().find(|a| a.project_id == project.id) {
        clis.badge = Some(running.clis.to_string());
        clis.attention = running.waiting > 0;
        clis.description = format!("CLIs, {}", running.description);
    }
    let mut sections = vec![clis, section(ProjectSection::Git, "Git")];
    if project.has_repository {
        let mut pipelines = section(ProjectSection::Pipelines, "Pipelines");
        if let Some(ci) = &project.ci {
            pipelines.ci = Some(ci.state);
            pipelines.description = format!("Pipelines, {}", ci.label);
        }
        sections.push(pipelines);
    }
    sections.push(section(ProjectSection::Tasks, "Tasks"));
    sections
}

/// Works the page out again from the projects, the terminals and the chosen project.
pub(crate) fn draw(view: &mut AppView) {
    let activity = activity_of(view);
    let project = view.selected_project.as_deref().and_then(|id| {
        view.projects
            .iter()
            .chain(&view.archived_projects)
            .find(|p| p.id == id)
            .cloned()
    });
    let (pinned, others): (Vec<_>, Vec<_>) = view.projects.iter().cloned().partition(|p| p.pinned);
    let page = &mut view.project_page;
    page.sections = project
        .as_ref()
        .map(|p| sections_of(p, &activity))
        .unwrap_or_default();
    page.project = project;
    page.switcher = pinned.into_iter().chain(others).collect();
    page.activity = activity;
}

/// The page for the given projects and terminals, for the screen tests of both phones.
#[uniffi::export]
pub fn project_page_sample(
    projects: Vec<ProjectView>,
    terminals: Vec<crate::view::TerminalItem>,
    selected_project: Option<String>,
) -> ProjectPageView {
    let mut view = AppView::starting();
    let (archived, active): (Vec<_>, Vec<_>) = projects.into_iter().partition(|p| p.archived);
    view.projects = active;
    view.archived_projects = archived;
    view.terminals = terminals;
    view.selected_project = selected_project;
    draw(&mut view);
    view.project_page
}

#[uniffi::export]
impl Engine {
    /// Opens a project's page, or closes it with `None`. Its pipelines are its own, not the
    /// overview's, and every section follows the project chosen.
    pub fn open_project(&self, project_id: Option<String>) {
        self.run(move |r| {
            r.place_left();
            r.view.pipelines.show_all = false;
            r.select_project(project_id);
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::view::{ProjectCiView, TerminalItem};

    fn project(id: &str, pinned: bool, has_repository: bool) -> ProjectView {
        ProjectView {
            id: id.to_owned(),
            name: id.to_uppercase(),
            tags: Vec::new(),
            pinned,
            has_repository,
            icon_bg_color: None,
            icon_color: None,
            ci: None,
            description: String::new(),
            detail: None,
            agent_type: "claude-code".to_owned(),
            agent_label: "Claude Code".to_owned(),
            archived: false,
            icon: None,
        }
    }

    fn terminal(id: &str, project: Option<&str>, status: Option<AgentState>) -> TerminalItem {
        TerminalItem {
            session_id: id.to_owned(),
            title: id.to_owned(),
            project_id: project.map(str::to_owned),
            cli_id: None,
            status,
            created_at: 0,
            chat: false,
        }
    }

    #[test]
    fn pipelines_carry_the_projects_run_state_into_the_words() {
        let mut view = AppView::starting();
        let mut shop = project("shop", false, true);
        shop.ci = Some(ProjectCiView {
            state: PipelineRunState::Failed,
            label: "Failed".to_owned(),
        });
        view.projects = vec![shop];
        view.selected_project = Some("shop".to_owned());

        draw(&mut view);

        let pipelines = &view.project_page.sections[2];
        assert_eq!(pipelines.section, ProjectSection::Pipelines);
        assert_eq!(pipelines.ci, Some(PipelineRunState::Failed));
        assert_eq!(pipelines.description, "Pipelines, Failed");
    }

    #[test]
    fn one_cli_and_many_waiting_read_right() {
        let mut view = AppView::starting();
        view.projects = vec![project("a", false, false), project("b", false, false)];
        view.terminals = vec![
            terminal("1", Some("a"), Some(AgentState::Working)),
            terminal("2", Some("b"), Some(AgentState::NeedsInput)),
            terminal("3", Some("b"), Some(AgentState::NeedsInput)),
        ];

        draw(&mut view);

        let a = &view.project_page.activity[0];
        assert_eq!(
            (a.label.as_str(), a.description.as_str()),
            ("1 CLI", "1 CLI")
        );
        let b = &view.project_page.activity[1];
        assert_eq!(b.label, "2 need input");
        assert_eq!(b.description, "2 CLIs, 2 need your input");
    }

    #[test]
    fn a_chosen_project_that_has_gone_closes_the_page() {
        let mut view = AppView::starting();
        view.projects = vec![project("a", false, false)];
        view.selected_project = Some("gone".to_owned());

        draw(&mut view);

        assert!(view.project_page.project.is_none());
        assert!(view.project_page.sections.is_empty());
    }
}
