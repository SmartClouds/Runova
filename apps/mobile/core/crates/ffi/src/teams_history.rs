//! Who did what (E171): the story of one task, and the log of a run or of every run, with a search.

use crate::engine::{Engine, Runner};
use crate::teams::{StatusDto, When, filled, status};
use crate::view::{
    TeamAnswerView, TeamDecisionView, TeamFilterChoice, TeamLogEntry, TeamLogView, TeamPersonLine,
    TeamProjectChoice, TeamQuestionView, TeamReviewView, TeamTaskView,
};
use serde::Deserialize;
use serde_json::{Value, json};

const FILTERS: [(&str, &str); 7] = [
    ("all", "All"),
    ("decisions", "Decisions"),
    ("questions", "Questions"),
    ("work", "Work"),
    ("tests", "Tests"),
    ("reviews", "Reviews"),
    ("problems", "Problems"),
];

/// What the runner keeps of the log between calls.
#[derive(Default)]
pub(crate) struct LogState {
    /// Only this run, or every run.
    pub(crate) run: Option<String>,
    /// Bumped by every question, so the answer to an older one is dropped.
    asked: u64,
    waiting: bool,
    next: Option<i64>,
    pages: u32,
}

// ---------------------------------------------------------------------------------------------
// What the computer sends
// ---------------------------------------------------------------------------------------------

#[derive(Deserialize)]
struct PersonDto {
    name: String,
    pick: Option<String>,
}

#[derive(Deserialize)]
struct ReviewDto {
    by: String,
    pick: Option<String>,
    accepted: bool,
    summary: String,
    at: i64,
}

#[derive(Deserialize)]
struct AnswerDto {
    by: String,
    text: String,
    #[serde(default)]
    correction: bool,
}

#[derive(Deserialize)]
struct QuestionDto {
    id: String,
    by: String,
    text: String,
    answers: Vec<AnswerDto>,
}

#[derive(Deserialize)]
struct DecisionDto {
    by: String,
    text: String,
    #[serde(default)]
    why: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
pub(crate) struct TaskCanDto {
    pub retry: bool,
    reopen: bool,
    skip: bool,
    correct: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StoryDto {
    id: String,
    title: String,
    status: StatusDto,
    why: Option<String>,
    pub stuck: Option<String>,
    #[serde(default)]
    no_tests: bool,
    planned_by: Option<PersonDto>,
    tests_by: Vec<PersonDto>,
    built_by: Vec<PersonDto>,
    reviews: Vec<ReviewDto>,
    merged_at: Option<i64>,
    questions: Vec<QuestionDto>,
    decisions: Vec<DecisionDto>,
    tab_id: Option<String>,
    pub can: TaskCanDto,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EntryDto {
    id: String,
    run_id: String,
    project_name: String,
    task_id: Option<String>,
    at: i64,
    by: String,
    kind: String,
    summary: String,
    detail: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct PageDto {
    entries: Vec<EntryDto>,
    next: Option<i64>,
}

#[derive(Deserialize)]
pub(crate) struct NameDto {
    pub name: String,
}

// ---------------------------------------------------------------------------------------------
// What the screens draw
// ---------------------------------------------------------------------------------------------

fn person(label: &str, dto: PersonDto) -> TeamPersonLine {
    TeamPersonLine {
        label: label.to_owned(),
        name: dto.name,
        pick: dto.pick,
    }
}

pub(crate) fn story_view(dto: StoryDto, when: &When) -> TeamTaskView {
    let no_tests = dto.no_tests && dto.tests_by.is_empty();
    let people = dto
        .planned_by
        .map(|by| person("Planned by", by))
        .into_iter()
        .chain(dto.tests_by.into_iter().map(|by| person("Tests by", by)))
        .chain(no_tests.then(|| TeamPersonLine {
            label: "Tests".to_owned(),
            name: "None of its own".to_owned(),
            pick: None,
        }))
        .chain(dto.built_by.into_iter().map(|by| person("Built by", by)))
        .collect();
    TeamTaskView {
        id: dto.id,
        title: dto.title,
        status: status(dto.status),
        why: dto.why.and_then(filled),
        stuck: dto.stuck,
        people,
        reviews: dto
            .reviews
            .into_iter()
            .map(|review| TeamReviewView {
                verdict: if review.accepted {
                    "Accepted"
                } else {
                    "Sent back"
                }
                .to_owned(),
                by: review.by,
                pick: review.pick,
                accepted: review.accepted,
                summary: review.summary,
                when: when.day_and_time(review.at),
            })
            .collect(),
        merged: dto.merged_at.map(|at| when.day_and_time(at)),
        questions: dto
            .questions
            .into_iter()
            .map(|question| TeamQuestionView {
                id: question.id,
                by: question.by,
                text: question.text,
                answers: question
                    .answers
                    .into_iter()
                    .map(|answer| TeamAnswerView {
                        by: answer.by,
                        text: answer.text,
                        correction: answer.correction,
                    })
                    .collect(),
            })
            .collect(),
        decisions: dto
            .decisions
            .into_iter()
            .map(|decision| TeamDecisionView {
                by: decision.by,
                text: decision.text,
                why: filled(decision.why),
            })
            .collect(),
        terminal: dto.tab_id,
        can_retry: dto.can.retry,
        can_reopen: dto.can.reopen,
        can_skip: dto.can.skip,
        can_correct: dto.can.correct,
    }
}

/// `one_run`: the log is of one run, so it does not say the project with every entry.
pub(crate) fn entries_view(page: PageDto, when: &When, one_run: bool) -> Vec<TeamLogEntry> {
    page.entries
        .into_iter()
        .map(|entry| {
            let project = (!one_run).then_some(entry.project_name);
            TeamLogEntry {
                meta: [
                    Some(entry.by),
                    Some(entry.kind),
                    entry.task_id.clone(),
                    project,
                ]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(" · "),
                when: when.day_and_time(entry.at),
                id: entry.id,
                run: entry.run_id,
                task: entry.task_id,
                summary: entry.summary,
                detail: entry.detail,
            }
        })
        .collect()
}

fn filters(picked: &str) -> Vec<TeamFilterChoice> {
    FILTERS
        .iter()
        .map(|(id, label)| TeamFilterChoice {
            id: (*id).to_owned(),
            label: (*label).to_owned(),
            picked: *id == picked,
        })
        .collect()
}

pub(crate) fn empty_log(title: String, projects: Vec<TeamProjectChoice>) -> TeamLogView {
    TeamLogView {
        title,
        filters: filters("all"),
        text: String::new(),
        people: Vec::new(),
        person: None,
        projects,
        project: None,
        entries: Vec::new(),
        loading: true,
        more: false,
    }
}

impl Runner {
    pub(crate) fn load_team_task(&mut self) {
        let (Some(run), Some(task)) = (
            self.teams.task_run.clone(),
            self.view.teams.open_task.clone(),
        ) else {
            return;
        };
        let clock = self.boards.clock();
        let params = json!({"runId": run, "taskId": task});
        self.ask_teams("teams.task", params, move |r, outcome| {
            let still_open = r.view.teams.open_task.as_deref() == Some(task.as_str())
                && r.teams.task_run.as_deref() == Some(run.as_str());
            if !still_open {
                return;
            }
            match outcome {
                Ok(dto) => r.view.teams.task = Some(story_view(dto, &When(&clock))),
                Err(None) => {}
                Err(Some(reason)) => {
                    if r.view.teams.task.is_none() {
                        r.view.teams.open_task = None;
                        r.teams.task_run = None;
                    }
                    r.view.error = Some(reason);
                }
            }
        });
    }

    /// Looks for news at the top of the log, unless somebody is reading further down.
    pub(crate) fn refresh_team_log(&mut self) {
        let log = &self.teams.log;
        if self.view.teams.log.is_some() && !log.waiting && log.pages == 1 {
            self.load_team_log(None);
        }
    }

    fn ask_team_log(&mut self) {
        if let Some(log) = self.view.teams.log.as_mut() {
            log.loading = true;
            self.load_team_log(None);
        }
    }

    /// One page of what is asked for now. `before`: the entries older than that one.
    fn load_team_log(&mut self, before: Option<i64>) {
        let Some(log) = self.view.teams.log.as_ref() else {
            return;
        };
        let filter = log.filters.iter().find(|one| one.picked);
        let mut params = json!({
            "filter": filter.map_or("all", |one| one.id.as_str()),
            "projectId": log.project,
            "runId": self.teams.log.run,
            "actor": log.person,
            "text": filled(log.text.clone()),
        });
        if let Some(before) = before {
            params["before"] = json!(before);
        }
        self.teams.log.asked += 1;
        self.teams.log.waiting = true;
        let number = self.teams.log.asked;
        let one_run = self.teams.log.run.is_some();
        let clock = self.boards.clock();
        self.ask_teams(
            "teams.log",
            params,
            move |r, outcome: Result<PageDto, _>| {
                let Some(log) = r.view.teams.log.as_mut() else {
                    return;
                };
                if r.teams.log.asked != number {
                    return;
                }
                r.teams.log.waiting = false;
                log.loading = false;
                match outcome {
                    Ok(page) => {
                        r.teams.log.next = page.next;
                        log.more = page.next.is_some();
                        let entries = entries_view(page, &When(&clock), one_run);
                        if before.is_some() {
                            log.entries.extend(entries);
                            r.teams.log.pages += 1;
                        } else {
                            log.entries = entries;
                            r.teams.log.pages = 1;
                        }
                    }
                    Err(None) => {}
                    Err(Some(reason)) => r.view.error = Some(reason),
                }
            },
        );
    }

    fn load_team_people(&mut self) {
        let Some(log) = self.view.teams.log.as_ref() else {
            return;
        };
        let (run, project) = (self.teams.log.run.clone(), log.project.clone());
        let params = json!({"runId": run, "projectId": project});
        self.ask_teams(
            "teams.people",
            params,
            move |r, outcome: Result<Vec<NameDto>, _>| {
                let Some(log) = r.view.teams.log.as_mut() else {
                    return;
                };
                if r.teams.log.run == run
                    && log.project == project
                    && let Ok(people) = outcome
                {
                    log.people = people.into_iter().map(|one| one.name).collect();
                }
            },
        );
    }

    pub(crate) fn open_team_task(&mut self, run_id: String, task_id: String) {
        self.view.error = None;
        self.view.teams.task = None;
        self.view.teams.open_task = Some(task_id);
        self.teams.task_run = Some(run_id);
        self.load_team_task();
    }

    pub(crate) fn open_team_log(&mut self, run: Option<String>) {
        let teams = &self.view.teams;
        let title = run.as_ref().map(|id| {
            teams
                .run
                .iter()
                .map(|one| &one.row)
                .chain(&teams.runs)
                .find(|row| row.id == *id)
                .map_or_else(|| "Log".to_owned(), |row| row.title.clone())
        });
        // With one project there is nothing to choose, and a run has only one.
        let choose = run.is_none() && self.view.projects.len() > 1;
        let projects = if choose {
            self.view
                .projects
                .iter()
                .map(|project| TeamProjectChoice {
                    id: project.id.clone(),
                    name: project.name.clone(),
                })
                .collect()
        } else {
            Vec::new()
        };
        self.view.teams.log = Some(empty_log(
            title.unwrap_or_else(|| "History".to_owned()),
            projects,
        ));
        self.teams.log = LogState {
            run,
            asked: self.teams.log.asked,
            ..LogState::default()
        };
        self.load_team_log(None);
        self.load_team_people();
    }

    pub(crate) fn close_team_log(&mut self) {
        self.view.teams.log = None;
        self.teams.log = LogState {
            asked: self.teams.log.asked + 1,
            ..LogState::default()
        };
    }

    pub(crate) fn close_team_task(&mut self) {
        self.view.teams.open_task = None;
        self.view.teams.task = None;
        self.teams.task_run = None;
    }
}

#[uniffi::export]
impl Engine {
    /// Opens the story of a task, over the run or the log it was tapped in.
    pub fn teams_open_task(&self, run_id: String, task_id: String) {
        self.run(move |r| r.open_team_task(run_id, task_id));
    }

    /// Opens the log of one run, or of every run.
    pub fn teams_open_log(&self, run_id: Option<String>) {
        self.run(move |r| {
            r.view.error = None;
            r.open_team_log(run_id);
        });
    }

    pub fn teams_log_filter(&self, id: String) {
        self.run(move |r| {
            if let Some(log) = r.view.teams.log.as_mut() {
                log.filters = filters(&id);
                r.ask_team_log();
            }
        });
    }

    pub fn teams_log_search(&self, text: String) {
        self.run(move |r| {
            if let Some(log) = r.view.teams.log.as_mut()
                && log.text != text
            {
                log.text = text;
                r.ask_team_log();
            }
        });
    }

    /// Only what this one did, or what everyone did.
    pub fn teams_log_person(&self, name: Option<String>) {
        self.run(move |r| {
            if let Some(log) = r.view.teams.log.as_mut() {
                log.person = name;
                r.ask_team_log();
            }
        });
    }

    pub fn teams_log_project(&self, id: Option<String>) {
        self.run(move |r| {
            if let Some(log) = r.view.teams.log.as_mut() {
                log.project = id;
                // Somebody of another project would find nothing in this one.
                log.person = None;
                r.ask_team_log();
                r.load_team_people();
            }
        });
    }

    /// The entries older than the last one on screen.
    pub fn teams_log_more(&self) {
        self.run(|r| {
            let next = r.teams.log.next;
            if let Some(log) = r.view.teams.log.as_mut()
                && next.is_some()
                && !log.loading
            {
                log.loading = true;
                r.load_team_log(next);
            }
        });
    }
}

/// A story that is stuck, for the samples.
pub(crate) fn stuck_story(mut story: Value) -> Value {
    story["status"] = json!({"label": "Stuck", "tone": "warning", "live": false});
    story["stuck"] = json!(
        "The reviewer sent it back three times over the same thing: the receipt is sent before the payment is confirmed."
    );
    story["can"] = json!({"retry": true, "reopen": false, "skip": true, "correct": true});
    story
}
