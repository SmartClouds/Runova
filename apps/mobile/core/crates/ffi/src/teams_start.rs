//! Starting a team from the phone (E171). The computer offers its teams, its open tasks and the last
//! choices for a project. The phone picks among them and never sends a command or a team of its own.

use crate::engine::{Engine, Runner};
use crate::ops::asking;
use crate::view::{TeamChoice, TeamOption, TeamStartTask, TeamStartView};
use serde::Deserialize;
use serde_json::json;
use std::collections::BTreeSet;

/// The same as `PARALLEL_LIMIT` on the computer, which refuses more.
const PARALLEL_LIMIT: u8 = 8;

#[derive(Deserialize, Clone)]
struct ChoiceDto {
    id: String,
    name: String,
    #[serde(default)]
    description: String,
    members: String,
    #[serde(default)]
    notes: Vec<String>,
}

#[derive(Deserialize, Clone)]
struct OpenTaskDto {
    id: String,
    title: String,
    #[serde(default)]
    depends: Vec<String>,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
struct OptionsDto {
    head_decides_parallel: bool,
    max_parallel: u8,
    approve_plan: bool,
    test_first: bool,
    auto_land: bool,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SetupDto {
    team_id: Option<String>,
    teams: Vec<ChoiceDto>,
    tasks: Vec<OpenTaskDto>,
    test_command: Option<String>,
    parallel_blocker: Option<String>,
    options: OptionsDto,
}

/// The form as it is filled in so far. What is typed as a goal stays with the screen.
#[derive(Default)]
pub(crate) struct StartState {
    project: Option<(String, String)>,
    /// Bumped by every project chosen, so the choices of an older one are dropped.
    asked: u64,
    loading: bool,
    setup: Option<SetupDto>,
    team: Option<String>,
    from_tasks: bool,
    picked: BTreeSet<String>,
}

impl StartState {
    pub(crate) fn of(project: (String, String), setup: SetupDto, from_tasks: bool) -> Self {
        let mut state = Self {
            project: Some(project),
            from_tasks,
            ..Self::default()
        };
        state.fill(setup);
        state
    }

    fn fill(&mut self, setup: SetupDto) {
        self.loading = false;
        self.team = setup
            .team_id
            .clone()
            .or_else(|| setup.teams.first().map(|team| team.id.clone()));
        self.picked = setup.tasks.iter().map(|task| task.id.clone()).collect();
        self.setup = Some(setup);
    }

    /// The open tasks this one waits for. What is done already is nothing to wait for.
    fn needs<'a>(&'a self, task: &'a OpenTaskDto) -> impl Iterator<Item = &'a OpenTaskDto> {
        self.setup
            .iter()
            .flat_map(|setup| &setup.tasks)
            .filter(|other| task.depends.contains(&other.id))
    }

    /// Ticks a task with everything it needs, or takes it out with everything that needs it.
    fn toggle(&mut self, id: &str) {
        let Some(setup) = self.setup.as_ref() else {
            return;
        };
        if !setup.tasks.iter().any(|task| task.id == id) {
            return;
        }
        let out = self.picked.contains(id);
        let mut open = vec![id.to_owned()];
        let mut changed = BTreeSet::new();
        while let Some(id) = open.pop() {
            if !changed.insert(id.clone()) {
                continue;
            }
            if out {
                let after = setup.tasks.iter().filter(|task| task.depends.contains(&id));
                open.extend(after.map(|task| task.id.clone()));
            } else if let Some(task) = setup.tasks.iter().find(|task| task.id == id) {
                open.extend(self.needs(task).map(|other| other.id.clone()));
            }
        }
        for id in changed {
            if out {
                self.picked.remove(&id);
            } else {
                self.picked.insert(id);
            }
        }
    }

    fn set(&mut self, option: TeamOption, on: bool) {
        if let Some(setup) = self.setup.as_mut() {
            let options = &mut setup.options;
            match option {
                TeamOption::Parallel => options.head_decides_parallel = on,
                TeamOption::ApprovePlan => options.approve_plan = on,
                TeamOption::TestFirst => options.test_first = on,
                TeamOption::AutoLand => options.auto_land = on,
            }
        }
    }

    pub(crate) fn view(&self) -> TeamStartView {
        let (project, project_name) = self
            .project
            .clone()
            .map_or((None, String::new()), |(id, name)| (Some(id), name));
        let Some(setup) = self.setup.as_ref() else {
            return TeamStartView {
                project,
                project_name,
                loading: self.loading,
                ..TeamStartView::default()
            };
        };
        let picked_team = setup
            .teams
            .iter()
            .find(|team| Some(&team.id) == self.team.as_ref());
        TeamStartView {
            project,
            project_name,
            loading: false,
            teams: setup
                .teams
                .iter()
                .map(|team| TeamChoice {
                    id: team.id.clone(),
                    name: team.name.clone(),
                    description: team.description.clone(),
                    members: team.members.clone(),
                    picked: Some(&team.id) == self.team.as_ref(),
                })
                .collect(),
            notes: picked_team.map_or_else(Vec::new, |team| team.notes.clone()),
            from_tasks: self.from_tasks,
            tasks_label: format!(
                "{} of {} open {}",
                self.picked.len(),
                setup.tasks.len(),
                if setup.tasks.len() == 1 {
                    "task"
                } else {
                    "tasks"
                }
            ),
            tasks: setup
                .tasks
                .iter()
                .map(|task| {
                    let needs: Vec<&str> = self.needs(task).map(|one| one.id.as_str()).collect();
                    TeamStartTask {
                        id: task.id.clone(),
                        title: task.title.clone(),
                        picked: self.picked.contains(&task.id),
                        needs: (!needs.is_empty()).then(|| format!("needs {}", needs.join(", "))),
                    }
                })
                .collect(),
            tests_label: match &setup.test_command {
                Some(command) => format!("Runova checks the work with {command}."),
                None => "No test command is set, so the agents are taken at their word. Set one when you start a team on the computer."
                    .to_owned(),
            },
            parallel: setup.options.head_decides_parallel && setup.parallel_blocker.is_none(),
            parallel_blocker: setup.parallel_blocker.clone(),
            max_parallel: setup.options.max_parallel,
            parallel_limit: PARALLEL_LIMIT,
            approve_plan: setup.options.approve_plan,
            test_first: setup.options.test_first,
            auto_land: setup.options.auto_land,
            can_start: picked_team.is_some() && !(self.from_tasks && self.picked.is_empty()),
        }
    }
}

impl Runner {
    fn draw_team_start(&mut self) {
        if self.view.teams.start.is_some() {
            self.view.teams.start = Some(self.teams.start.view());
        }
    }

    fn open_team_start(&mut self, project: Option<String>) {
        let projects = &self.view.projects;
        let wanted = project
            .or_else(|| self.view.selected_project.clone())
            .or_else(|| match projects.as_slice() {
                [only] => Some(only.id.clone()),
                _ => None,
            });
        self.teams.start = StartState {
            asked: self.teams.start.asked,
            ..StartState::default()
        };
        self.view.teams.start = Some(TeamStartView::default());
        match wanted {
            Some(id) => self.choose_team_project(id),
            None => self.draw_team_start(),
        }
    }

    fn choose_team_project(&mut self, id: String) {
        let name = self
            .view
            .projects
            .iter()
            .find(|project| project.id == id)
            .map_or_else(|| id.clone(), |project| project.name.clone());
        let from_tasks = self.teams.start.from_tasks;
        self.teams.start = StartState {
            project: Some((id.clone(), name)),
            asked: self.teams.start.asked + 1,
            loading: true,
            from_tasks,
            ..StartState::default()
        };
        let number = self.teams.start.asked;
        self.draw_team_start();
        self.ask_teams(
            "teams.setup",
            json!({"projectId": id}),
            move |r, outcome: Result<SetupDto, _>| {
                if r.view.teams.start.is_none() || r.teams.start.asked != number {
                    return;
                }
                match outcome {
                    Ok(setup) => r.teams.start.fill(setup),
                    Err(reason) => {
                        r.teams.start.loading = false;
                        if reason.is_some() {
                            r.view.error = reason;
                        }
                    }
                }
                r.draw_team_start();
            },
        );
    }

    pub(crate) fn close_team_start(&mut self) {
        self.view.teams.start = None;
        self.teams.start = StartState {
            asked: self.teams.start.asked + 1,
            ..StartState::default()
        };
    }

    fn change_team_start(&mut self, change: impl FnOnce(&mut StartState)) {
        change(&mut self.teams.start);
        self.draw_team_start();
    }

    fn start_team(&mut self, goal: Option<String>) {
        let start = self.teams.start.view();
        let (Some(project), Some(team)) =
            (start.project, start.teams.into_iter().find(|t| t.picked))
        else {
            return;
        };
        let goal = goal
            .map(|goal| goal.trim().to_owned())
            .filter(|goal| !goal.is_empty() && !start.from_tasks);
        if !start.can_start || (goal.is_none() && !start.from_tasks) {
            return;
        }
        let mut params = json!({
            "projectId": project,
            "teamId": team.id,
            "options": {
                "headDecidesParallel": start.parallel,
                "maxParallel": start.max_parallel,
                "approvePlan": start.approve_plan,
                "testFirst": start.test_first,
                "autoLand": start.auto_land,
            },
        });
        match &goal {
            Some(goal) => params["goal"] = json!(goal),
            None => params["taskIds"] = json!(self.teams.start.picked),
        }
        self.ask(
            asking(
                "Start this team?",
                format!(
                    "{} starts working in {} on your computer.",
                    team.name, start.project_name
                ),
                "Start",
            ),
            move |r| r.send_to_team("teams.start", params, goal),
        );
    }
}

#[uniffi::export]
impl Engine {
    /// Opens the form for a new team. Without a project it takes the one in use, or the only one.
    pub fn teams_open_start(&self, project_id: Option<String>) {
        self.run(move |r| {
            r.view.error = None;
            r.open_team_start(project_id);
        });
    }

    pub fn teams_start_project(&self, id: String) {
        self.run(move |r| {
            if r.view.teams.start.is_some() {
                r.choose_team_project(id);
            }
        });
    }

    pub fn teams_start_team(&self, id: String) {
        self.run(move |r| r.change_team_start(|start| start.team = Some(id)));
    }

    /// Takes open tasks of the project, or a goal the head turns into tasks.
    pub fn teams_start_from_tasks(&self, on: bool) {
        self.run(move |r| r.change_team_start(|start| start.from_tasks = on));
    }

    pub fn teams_start_task(&self, id: String) {
        self.run(move |r| r.change_team_start(|start| start.toggle(&id)));
    }

    pub fn teams_start_option(&self, option: TeamOption, on: bool) {
        self.run(move |r| r.change_team_start(|start| start.set(option, on)));
    }

    /// How many tasks may run at once at most.
    pub fn teams_start_parallel(&self, at_most: u8) {
        self.run(move |r| {
            r.change_team_start(|start| {
                if let Some(setup) = start.setup.as_mut() {
                    setup.options.max_parallel = at_most.clamp(1, PARALLEL_LIMIT);
                }
            });
        });
    }

    /// Starts the team after a yes. `goal` is what was typed, when it does not take tasks.
    pub fn teams_start(&self, goal: Option<String>) {
        self.run(move |r| {
            if r.view.teams.start.is_some() {
                r.start_team(goal);
            }
        });
    }
}
