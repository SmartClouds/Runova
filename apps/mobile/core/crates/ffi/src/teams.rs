//! Teams of agents on the phone (E170, E171). The runs live on the computer, which sends finished views.
//! What a person does here goes back as a method the computer checks. Words that were on their way
//! when the connection dropped are kept, so an answer is never lost without saying so.

use crate::boards::time::{Clock, iso};
use crate::demo::answers::DEMO_NOW;
use crate::engine::{Done, Engine, Runner, Task, UNREADABLE};
use crate::ops::asking;
use crate::teams_history::{
    LogState, NameDto, PageDto, StoryDto, empty_log, entries_view, story_view, stuck_story,
};
use crate::teams_start::{SetupDto, StartState};
use crate::view::{
    AppView, ConfirmView, Section, TeamBar, TeamCardKind, TeamCardView, TeamFeedLine, TeamHeadView,
    TeamMark, TeamMarkView, TeamPlanTask, TeamProjectChoice, TeamRunRow, TeamRunView, TeamSpan,
    TeamStage, TeamStatusView, TeamStep, TeamTalkLine, TeamTaskRow, TeamTime, TeamTimelineRow,
    TeamTimelineView, TeamTone, TeamsScreen,
};
use jiff::Timestamp;
use runova_rpc::RpcError;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

const TOO_OLD: &str = "Update Runova on this computer to follow its teams from here.";
const NOT_ALLOWED: &str = "This phone may not see tasks and plans on this computer. Allow it in Runova there, under Remote.";
/// How a notification names a run, so that it is told apart from a relay's project.
const TARGET: &str = "team:";

/// Something said to a run, until the computer has answered that it arrived.
#[derive(Clone)]
struct Said {
    method: &'static str,
    params: Value,
    words: String,
}

/// What the runner keeps between calls.
#[derive(Default)]
pub(crate) struct TeamsState {
    /// The mark of what is on screen to decide on. It goes back with a yes.
    key: Option<String>,
    /// On its way. Each has a number, so a late answer clears only its own.
    sending: Option<(u64, Said)>,
    sent: u64,
    /// Never arrived.
    unsent: Option<Said>,
    /// The run a notification asked for, before there was a computer to ask.
    pending: Option<String>,
    /// The run the open task belongs to, which need not be the open one.
    pub(crate) task_run: Option<String>,
    pub(crate) log: LogState,
    pub(crate) start: StartState,
}

// ---------------------------------------------------------------------------------------------
// What the computer sends
// ---------------------------------------------------------------------------------------------

#[derive(Deserialize, Default)]
#[serde(default)]
pub(crate) struct StatusDto {
    label: String,
    tone: String,
    live: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RowDto {
    id: String,
    project_name: String,
    title: String,
    team: String,
    status: StatusDto,
    over: bool,
    waiting: u32,
    done: u32,
    total: u32,
    tokens: Option<String>,
    created_at: i64,
}

#[derive(Deserialize)]
struct RunsDto {
    runs: Vec<RowDto>,
}

#[derive(Deserialize)]
struct PlanTaskDto {
    id: String,
    title: String,
    #[serde(default)]
    after: Vec<String>,
    #[serde(default)]
    why: String,
    tests: Option<String>,
    build: String,
    review: String,
}

#[derive(Deserialize)]
struct PlanDto {
    together: Option<String>,
    why: Option<String>,
    tasks: Vec<PlanTaskDto>,
}

/// One card, with the fields of every kind. A kind this phone does not know is left out.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CardDto {
    id: String,
    kind: String,
    #[serde(default)]
    tone: String,
    title: String,
    task_id: Option<String>,
    description: Option<String>,
    detail: Option<String>,
    plan: Option<PlanDto>,
    #[serde(default)]
    options: Vec<String>,
    tab_id: Option<String>,
    #[serde(default)]
    can_start_again: bool,
    #[serde(default)]
    action: String,
    #[serde(default)]
    without_tests: bool,
    #[serde(default)]
    error: bool,
}

#[derive(Deserialize)]
struct TaskDto {
    id: String,
    title: String,
    who: String,
    status: StatusDto,
    #[serde(default)]
    steps: Vec<String>,
}

#[derive(Deserialize)]
struct SpanDto {
    from: u32,
    to: u32,
}

#[derive(Deserialize)]
struct TimeDto {
    at: u32,
    time: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BarDto {
    task_id: String,
    stage: String,
    from: u32,
    to: u32,
    live: bool,
    label: String,
}

#[derive(Deserialize)]
struct MarkDto {
    at: u32,
    kind: String,
    time: i64,
    label: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TimelineRowDto {
    id: String,
    name: String,
    pick: Option<String>,
    status: StatusDto,
    tab_id: Option<String>,
    bars: Vec<BarDto>,
    marks: Vec<MarkDto>,
}

#[derive(Deserialize)]
struct TimelineDto {
    live: bool,
    rests: Vec<SpanDto>,
    times: Vec<TimeDto>,
    rows: Vec<TimelineRowDto>,
}

#[derive(Deserialize)]
struct TalkDto {
    id: String,
    at: i64,
    mine: bool,
    by: String,
    text: String,
    #[serde(default)]
    waiting: bool,
}

#[derive(Deserialize)]
struct HeadDto {
    name: String,
    status: String,
    live: bool,
    summary: Option<String>,
    talk: Vec<TalkDto>,
}

#[derive(Deserialize)]
struct FeedDto {
    source: String,
    line: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct CanDto {
    pause: bool,
    resume: bool,
    stop: bool,
    write: bool,
}

#[derive(Deserialize)]
struct RunDto {
    run: RowDto,
    goal: Option<String>,
    key: Option<String>,
    cards: Vec<CardDto>,
    tasks: Vec<TaskDto>,
    timeline: TimelineDto,
    head: HeadDto,
    feed: Vec<FeedDto>,
    can: CanDto,
}

// ---------------------------------------------------------------------------------------------
// What the screens draw
// ---------------------------------------------------------------------------------------------

fn plural(count: u32, one: &str, many: &str) -> String {
    format!("{count} {}", if count == 1 { one } else { many })
}

pub(crate) fn filled(text: String) -> Option<String> {
    (!text.trim().is_empty()).then_some(text)
}

fn tone(name: &str) -> TeamTone {
    match name {
        "primary" => TeamTone::Primary,
        "success" => TeamTone::Success,
        "warning" => TeamTone::Warning,
        "destructive" => TeamTone::Danger,
        _ => TeamTone::Neutral,
    }
}

pub(crate) fn status(dto: StatusDto) -> TeamStatusView {
    TeamStatusView {
        tone: tone(&dto.tone),
        label: dto.label,
        live: dto.live,
    }
}

/// A moment the computer gave in milliseconds, where the phone is.
pub(crate) struct When<'a>(pub(crate) &'a Clock);

impl When<'_> {
    fn iso(ms: i64) -> String {
        Timestamp::from_millisecond(ms).map_or_else(|_| String::new(), iso)
    }

    fn time(&self, ms: i64) -> String {
        self.0.time_text(&Self::iso(ms))
    }

    pub(crate) fn day_and_time(&self, ms: i64) -> String {
        self.0.due_text(&Self::iso(ms)).trim().to_owned()
    }
}

fn run_row(dto: RowDto, when: &When) -> TeamRunRow {
    let percent = if dto.total == 0 {
        0
    } else {
        (u64::from(dto.done) * 100 / u64::from(dto.total)) as u8
    };
    TeamRunRow {
        waiting_label: (dto.waiting > 0).then(|| {
            let what = plural(dto.waiting, "thing waits", "things wait");
            format!("{what} for you")
        }),
        progress_label: format!(
            "{} of {} done",
            dto.done,
            plural(dto.total, "task", "tasks")
        ),
        percent,
        meta: [Some(dto.team), dto.tokens]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" · "),
        when: when.day_and_time(dto.created_at),
        id: dto.id,
        title: dto.title,
        project: dto.project_name,
        status: status(dto.status),
        over: dto.over,
    }
}

fn plan_task(dto: PlanTaskDto) -> TeamPlanTask {
    let tests = dto.tests.map_or_else(
        || "No tests of its own".to_owned(),
        |by| format!("Tests {by}"),
    );
    TeamPlanTask {
        who: format!("{tests} · Builds {} · Reviews {}", dto.build, dto.review),
        after: (!dto.after.is_empty()).then(|| format!("after {}", dto.after.join(", "))),
        why: filled(dto.why),
        id: dto.id,
        title: dto.title,
    }
}

fn card(dto: CardDto) -> Option<TeamCardView> {
    let kind = match dto.kind.as_str() {
        "plan" => {
            let plan = dto.plan?;
            TeamCardKind::Plan {
                together: plan.together,
                why: plan.why.and_then(filled),
                tasks: plan.tasks.into_iter().map(plan_task).collect(),
            }
        }
        "question" => TeamCardKind::Question {
            options: dto.options,
        },
        "session" => TeamCardKind::Session {
            task: dto.task_id?,
            terminal: dto.tab_id,
            can_start_again: dto.can_start_again,
        },
        "paused" => TeamCardKind::Paused {
            action: dto.action,
            without_tests: dto.without_tests,
        },
        "ready" => TeamCardKind::Ready {
            action: dto.action,
            refused: dto.error,
        },
        _ => return None,
    };
    Some(TeamCardView {
        id: dto.id,
        tone: tone(&dto.tone),
        title: dto.title,
        description: dto.description,
        detail: dto.detail,
        kind,
    })
}

fn step(name: &str) -> TeamStep {
    match name {
        "done" => TeamStep::Done,
        "now" => TeamStep::Now,
        "skipped" => TeamStep::Skipped,
        _ => TeamStep::Next,
    }
}

/// `Tests done, build under way, review and merge to come`.
fn steps_label(steps: &[TeamStep]) -> Option<String> {
    const NAMES: [&str; 4] = ["tests", "build", "review", "merge"];
    let of = |wanted: TeamStep| -> Vec<&str> {
        steps
            .iter()
            .zip(NAMES)
            .filter(|(step, _)| **step == wanted)
            .map(|(_, name)| name)
            .collect()
    };
    let said: Vec<String> = [
        (TeamStep::Done, "done"),
        (TeamStep::Skipped, "left out"),
        (TeamStep::Now, "under way"),
        (TeamStep::Next, "to come"),
    ]
    .into_iter()
    .filter_map(|(step, state)| {
        let names = of(step);
        let (last, rest) = names.split_last()?;
        Some(if rest.is_empty() {
            format!("{last} {state}")
        } else {
            format!("{} and {last} {state}", rest.join(", "))
        })
    })
    .collect();
    let text = said.join(", ");
    let mut letters = text.chars();
    letters
        .next()
        .map(|first| first.to_uppercase().chain(letters).collect())
}

fn task_row(dto: TaskDto) -> TeamTaskRow {
    let steps: Vec<TeamStep> = dto.steps.iter().map(|name| step(name)).collect();
    let status = status(dto.status);
    TeamTaskRow {
        steps_label: steps_label(&steps).unwrap_or_else(|| status.label.clone()),
        id: dto.id,
        title: dto.title,
        who: dto.who,
        status,
        steps,
    }
}

fn stage(name: &str) -> TeamStage {
    match name {
        "tests" => TeamStage::Tests,
        "review" => TeamStage::Review,
        _ => TeamStage::Build,
    }
}

fn mark(name: &str) -> TeamMark {
    match name {
        "red" => TeamMark::Red,
        "green" => TeamMark::Green,
        "setback" => TeamMark::Setback,
        "question" => TeamMark::Question,
        "answer" => TeamMark::Answer,
        "merged" => TeamMark::Merged,
        "plan" => TeamMark::Plan,
        "message" => TeamMark::Message,
        "problem" => TeamMark::Problem,
        _ => TeamMark::Other,
    }
}

fn capital(text: &str) -> String {
    let mut letters = text.chars();
    letters.next().map_or_else(String::new, |first| {
        first.to_uppercase().chain(letters).collect()
    })
}

fn timeline_row(dto: TimelineRowDto, when: &When) -> TeamTimelineRow {
    let status = status(dto.status);
    let marks: Vec<TeamMarkView> = dto
        .marks
        .iter()
        .map(|one| TeamMarkView {
            at: one.at,
            kind: mark(&one.kind),
            label: format!("{}, {}", when.time(one.time), one.label),
        })
        .collect();

    // The row's own name is said once, not again with every bar.
    let own = format!("{}, ", dto.name);
    let mut happened: Vec<(u32, String)> = dto
        .bars
        .iter()
        .map(|bar| {
            (
                bar.from,
                capital(bar.label.strip_prefix(&own).unwrap_or(&bar.label)),
            )
        })
        .chain(marks.iter().map(|one| (one.at, one.label.clone())))
        .collect();
    happened.sort_by_key(|(at, _)| *at);
    let who = match &dto.pick {
        Some(pick) => format!("{}, {pick}", dto.name),
        None => dto.name.clone(),
    };
    let spoken = [who, status.label.clone()]
        .into_iter()
        .chain(happened.into_iter().map(|(_, text)| text))
        .filter(|text| !text.is_empty())
        .map(|text| {
            // A question keeps its own mark at the end.
            if text.ends_with(['.', '?', '!']) {
                text
            } else {
                format!("{text}.")
            }
        })
        .collect::<Vec<_>>()
        .join(" ");

    TeamTimelineRow {
        id: dto.id,
        name: dto.name,
        status,
        terminal: dto.tab_id,
        bars: dto
            .bars
            .into_iter()
            .map(|bar| TeamBar {
                stage: stage(&bar.stage),
                task: bar.task_id,
                from: bar.from,
                to: bar.to,
                live: bar.live,
                label: bar.label,
            })
            .collect(),
        marks,
        spoken,
    }
}

/// The lines of everyone on the team, or none when nothing was written down of the run.
fn timeline_rows(rows: Vec<TimelineRowDto>, when: &When) -> Vec<TeamTimelineRow> {
    if rows
        .iter()
        .all(|row| row.bars.is_empty() && row.marks.is_empty())
    {
        return Vec::new();
    }
    rows.into_iter()
        .map(|row| timeline_row(row, when))
        .collect()
}

fn run_view(dto: RunDto, clock: &Clock) -> TeamRunView {
    let when = When(clock);
    TeamRunView {
        row: run_row(dto.run, &when),
        goal: dto.goal,
        cards: dto.cards.into_iter().filter_map(card).collect(),
        tasks: dto.tasks.into_iter().map(task_row).collect(),
        timeline: TeamTimelineView {
            live: dto.timeline.live,
            rests: dto
                .timeline
                .rests
                .into_iter()
                .map(|rest| TeamSpan {
                    from: rest.from,
                    to: rest.to,
                })
                .collect(),
            times: dto
                .timeline
                .times
                .into_iter()
                .map(|one| TeamTime {
                    at: one.at,
                    label: when.time(one.time),
                })
                .collect(),
            rows: timeline_rows(dto.timeline.rows, &when),
        },
        head: TeamHeadView {
            name: dto.head.name,
            status: dto.head.status,
            live: dto.head.live,
            summary: dto.head.summary,
            talk: dto
                .head
                .talk
                .into_iter()
                .map(|line| TeamTalkLine {
                    when: when.day_and_time(line.at),
                    id: line.id,
                    mine: line.mine,
                    by: line.by,
                    text: line.text,
                    waiting: line.waiting,
                })
                .collect(),
        },
        feed: dto
            .feed
            .into_iter()
            .map(|one| TeamFeedLine {
                source: one.source,
                line: one.line,
            })
            .collect(),
        can_pause: dto.can.pause,
        can_resume: dto.can.resume,
        can_stop: dto.can.stop,
        can_write: dto.can.write,
    }
}

/// Why the runs could not be read. A missing permission or an old computer is not an error to
/// dismiss, but something to change first.
fn unavailable(view: &mut AppView, error: Option<RpcError>) {
    view.teams.loading = false;
    match error {
        Some(RpcError::Refused { code, .. }) if code == "unknown-method" => {
            view.teams.unavailable = Some(TOO_OLD.to_owned());
        }
        Some(RpcError::Refused { code, .. }) if code == "forbidden" => {
            view.teams.unavailable = Some(NOT_ALLOWED.to_owned());
        }
        Some(error) => view.error = Some(error.to_string()),
        None => {}
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Outcome {
    ok: bool,
    #[serde(default)]
    message: String,
    /// The run that started.
    run_id: Option<String>,
}

impl Runner {
    pub(crate) fn refresh_teams(&mut self) {
        if let Some(run) = self.teams.pending.take() {
            self.view.teams.open_run = Some(run);
        }
        let clock = self.boards.clock();
        self.view.teams.loading =
            self.view.teams.runs.is_empty() && self.view.teams.unavailable.is_none();
        self.call_quiet(
            "teams.runs",
            None,
            move |view, dto: RunsDto| {
                let when = When(&clock);
                view.teams.loading = false;
                view.teams.unavailable = None;
                view.teams.runs = dto
                    .runs
                    .into_iter()
                    .map(|row| run_row(row, &when))
                    .collect();
            },
            unavailable,
        );
        if let Some(run) = self.view.teams.open_run.clone() {
            self.load_team_run(run);
        }
        self.load_team_task();
        self.refresh_team_log();
    }

    /// Asks the computer something and hands the answer to `then`. The error is the reason in the
    /// computer's words, or none when the link ended, which has a message of its own.
    pub(crate) fn ask_teams<T: DeserializeOwned + Send + 'static>(
        &mut self,
        method: &'static str,
        params: Value,
        then: impl FnOnce(&mut Runner, Result<T, Option<String>>) + Send + 'static,
    ) {
        let Some(client) = self.client() else {
            then(self, Err(None));
            return;
        };
        let attempt = self.attempt;
        let done = self.done_tx.clone();
        tokio::spawn(async move {
            let outcome = client.call(method, Some(params)).await;
            let task: Task = Box::new(move |runner| {
                let answer = match outcome.map(serde_json::from_value::<T>) {
                    Ok(Ok(value)) => Ok(value),
                    Ok(Err(_)) => Err(Some(UNREADABLE.to_owned())),
                    Err(RpcError::Closed) => Err(None),
                    Err(error) => Err(Some(error.to_string())),
                };
                then(runner, answer);
            });
            let _ = done.send(Done::Run { attempt, task });
        });
    }

    fn load_team_run(&mut self, run_id: String) {
        let clock = self.boards.clock();
        let params = json!({"runId": run_id});
        self.ask_teams("teams.run", params, move |r, outcome: Result<RunDto, _>| {
            if r.view.teams.open_run.as_deref() != Some(run_id.as_str()) {
                return;
            }
            match outcome {
                Ok(dto) => {
                    r.teams.key = dto.key.clone();
                    r.view.teams.run = Some(run_view(dto, &clock));
                }
                Err(None) => {}
                Err(Some(reason)) => {
                    // A run that can not be read is closed, or it would be asked for again and
                    // again. The one on screen stays while the computer is only busy.
                    if r.view.teams.run.is_none() {
                        r.view.teams.open_run = None;
                    }
                    r.view.error = Some(reason);
                }
            }
        });
    }

    /// The run of what is on screen: of the open task, or the open run.
    fn team_on_screen(&self) -> Option<String> {
        if self.view.teams.open_task.is_some() {
            self.teams.task_run.clone()
        } else {
            self.view.teams.open_run.clone()
        }
    }

    /// Says something to the run on screen. `words` is what the user typed or picked, which is kept
    /// until the computer answers.
    fn tell_team(&mut self, method: &'static str, mut params: Value, words: Option<String>) {
        if let Some(run) = self.team_on_screen() {
            params["runId"] = json!(run);
            self.send_to_team(method, params, words);
        }
    }

    /// The same after a yes, to the run that was on screen when the button was pressed.
    fn tell_team_after(
        &mut self,
        confirm: ConfirmView,
        method: &'static str,
        mut params: Value,
        words: Option<String>,
    ) {
        if let Some(run) = self.team_on_screen() {
            params["runId"] = json!(run);
            self.ask(confirm, move |r| r.send_to_team(method, params, words));
        }
    }

    pub(crate) fn send_to_team(
        &mut self,
        method: &'static str,
        params: Value,
        words: Option<String>,
    ) {
        let Some(client) = self.client() else {
            return;
        };
        self.view.busy = true;
        self.view.error = None;
        self.view.notice = None;
        self.teams.sent += 1;
        let number = self.teams.sent;
        self.teams.sending = words.map(|words| {
            (
                number,
                Said {
                    method,
                    params: params.clone(),
                    words,
                },
            )
        });
        let attempt = self.attempt;
        let done = self.done_tx.clone();
        tokio::spawn(async move {
            let outcome = client.call(method, Some(params)).await;
            let task: Task = Box::new(move |runner| {
                runner.view.busy = false;
                // It did not arrive. The connection's own end keeps the words.
                if matches!(outcome, Err(RpcError::Closed)) {
                    return;
                }
                if runner
                    .teams
                    .sending
                    .as_ref()
                    .is_some_and(|(n, _)| *n == number)
                {
                    runner.teams.sending = None;
                }
                match outcome.map(serde_json::from_value::<Outcome>) {
                    Ok(Ok(Outcome {
                        ok: true,
                        message,
                        run_id,
                    })) => {
                        runner.view.notice = Some(message);
                        if let Some(run) = run_id {
                            runner.show_team_run(run);
                        }
                    }
                    Ok(Ok(Outcome { message, .. })) => runner.view.error = Some(message),
                    Ok(Err(_)) => runner.view.error = Some(UNREADABLE.to_owned()),
                    Err(error) => runner.view.error = Some(error.to_string()),
                }
                if runner.section == Some(Section::Teams) {
                    runner.refresh_teams();
                }
            });
            let _ = done.send(Done::Run { attempt, task });
        });
    }

    /// The connection to the computer is over. What was on its way stays, to be sent again.
    pub(crate) fn clear_teams_device(&mut self) {
        let unsent = self
            .teams
            .sending
            .take()
            .map(|(_, said)| said)
            .or_else(|| self.teams.unsent.take());
        self.view.teams = TeamsScreen {
            unsent: unsent.as_ref().map(|said| said.words.clone()),
            ..TeamsScreen::default()
        };
        self.teams = TeamsState {
            sent: self.teams.sent,
            pending: self.teams.pending.take(),
            unsent,
            ..TeamsState::default()
        };
    }

    /// Another account takes over, or nobody does.
    pub(crate) fn clear_teams(&mut self) {
        self.teams = TeamsState::default();
        self.view.teams = TeamsScreen::default();
    }

    fn close_team_run(&mut self) {
        self.view.teams.open_run = None;
        self.view.teams.run = None;
        self.teams.key = None;
    }

    pub(crate) fn open_team_run(&mut self, run_id: String) {
        self.show_team_run(run_id.clone());
        self.load_team_run(run_id);
    }

    /// Opens a run with nothing over it.
    fn show_team_run(&mut self, run: String) {
        self.close_team_task();
        self.close_team_log();
        self.close_team_start();
        self.view.teams.run = None;
        self.view.teams.open_run = Some(run);
    }

    /// What a message about a team names: `team:<run>`.
    pub(crate) fn open_team_target(&mut self, target: &str) {
        let Some(run) = target.strip_prefix(TARGET) else {
            return;
        };
        if self.session.is_some() {
            self.show_team_run(run.to_owned());
            self.load_team_run(run.to_owned());
        } else {
            self.teams.pending = Some(run.to_owned());
        }
    }
}

/// True when an item a message names is a run of a team.
pub(crate) fn is_team_target(item: Option<&str>) -> bool {
    item.is_some_and(|item| item.starts_with(TARGET))
}

#[uniffi::export]
impl Engine {
    pub fn teams_open_run(&self, run_id: String) {
        self.run(move |r| r.open_team_run(run_id));
    }

    /// Leaves what is on top: a task, the log, the form for a new team, or the run.
    pub fn teams_back(&self) {
        self.run(|r| {
            let teams = &r.view.teams;
            if teams.open_task.is_some() {
                r.close_team_task();
            } else if teams.log.is_some() {
                r.close_team_log();
            } else if teams.start.is_some() {
                r.close_team_start();
            } else {
                r.close_team_run();
            }
        });
    }

    /// Answers a question, or changes an answer that was given already.
    pub fn teams_answer(&self, question_id: String, text: String) {
        self.run(move |r| {
            let text = text.trim().to_owned();
            if !text.is_empty() {
                let params = json!({"questionId": question_id, "text": text});
                r.tell_team("teams.answer", params, Some(text));
            }
        });
    }

    /// Writes to the head.
    pub fn teams_message(&self, text: String) {
        self.run(move |r| {
            let text = text.trim().to_owned();
            if !text.is_empty() {
                r.tell_team("teams.message", json!({"text": text}), Some(text));
            }
        });
    }

    /// Says what should change about the plan.
    pub fn teams_reject_plan(&self, note: String) {
        self.run(move |r| {
            let note = note.trim().to_owned();
            if !note.is_empty() {
                r.tell_team("teams.rejectPlan", json!({"note": note}), Some(note));
            }
        });
    }

    pub fn teams_approve(&self) {
        self.run(|r| {
            let Some(key) = r.teams.key.clone() else {
                return;
            };
            let confirm = asking(
                "Approve this plan?",
                "The agents start working on your computer.".to_owned(),
                "Approve",
            );
            r.tell_team_after(confirm, "teams.approve", json!({"key": key}), None);
        });
    }

    pub fn teams_land(&self) {
        self.run(|r| {
            let Some(key) = r.teams.key.clone() else {
                return;
            };
            let confirm = asking(
                "Land the work?",
                "It goes on the branch the team started from, on your computer. Nothing is pushed."
                    .to_owned(),
                "Land",
            );
            r.tell_team_after(confirm, "teams.land", json!({"key": key}), None);
        });
    }

    pub fn teams_pause(&self) {
        self.run(|r| r.tell_team("teams.pause", json!({}), None));
    }

    pub fn teams_resume(&self, without_tests: bool) {
        self.run(move |r| {
            let (title, params) = if without_tests {
                (
                    "Go on without checking tests?",
                    json!({"withoutTests": true}),
                )
            } else {
                ("Go on?", json!({}))
            };
            let detail = "The agents go on working on your computer.".to_owned();
            r.tell_team_after(asking(title, detail, "Go on"), "teams.resume", params, None);
        });
    }

    pub fn teams_stop(&self) {
        self.run(|r| {
            let confirm = asking(
                "Stop the run?",
                "It can not be started again. Finished work stays on the computer.".to_owned(),
                "Stop",
            );
            r.tell_team_after(confirm, "teams.stop", json!({}), None);
        });
    }

    /// Tries a stuck task again, starts an agent again that never came up, or opens a finished task.
    pub fn teams_retry(&self, task_id: String, note: String) {
        self.run(move |r| {
            let finished = r.view.teams.task.as_ref();
            let (title, action) = if finished.is_some_and(|t| t.id == task_id && t.can_reopen) {
                (format!("Open {task_id} again?"), "Open again")
            } else {
                (format!("Try {task_id} again?"), "Try again")
            };
            let confirm = asking(
                &title,
                "An agent goes on with it on your computer.".to_owned(),
                action,
            );
            let note = note.trim().to_owned();
            let params = json!({"taskId": task_id, "note": note});
            r.tell_team_after(confirm, "teams.retry", params, filled(note));
        });
    }

    /// Sets a task aside, so the others can go on.
    pub fn teams_skip(&self, task_id: String) {
        self.run(move |r| r.tell_team("teams.skip", json!({"taskId": task_id}), None));
    }

    /// Opens an agent's terminal among the others. The run stays open behind it.
    pub fn teams_open_terminal(&self, session_id: String) {
        self.run(move |r| {
            r.load_terminals();
            r.open_terminal(session_id);
        });
    }

    /// Sends what the connection swallowed, once there is one again.
    pub fn teams_send_again(&self) {
        self.run(|r| {
            if r.client().is_none() {
                return;
            }
            if let Some(said) = r.teams.unsent.take() {
                r.view.teams.unsent = None;
                r.send_to_team(said.method, said.params, Some(said.words));
            }
        });
    }

    pub fn teams_forget_unsent(&self) {
        self.run(|r| {
            r.teams.unsent = None;
            r.view.teams.unsent = None;
        });
    }
}

// ---------------------------------------------------------------------------------------------
// Samples
// ---------------------------------------------------------------------------------------------

/// A screen of Teams for the tests and previews of both apps.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum TeamSample {
    Runs,
    Question,
    Plan,
    Session,
    Paused,
    Ready,
    /// Landing was refused.
    Refused,
    Past,
    Empty,
    Unavailable,
    /// Words that never reached the computer.
    Unsent,
    /// A task that was sent back once, and is merged.
    Task,
    /// A task with a question the head answered.
    TaskAsked,
    TaskStuck,
    Log,
    StartGoal,
    StartTasks,
}

/// The demo's team on one fixed day, so what the apps draw of it never changes by itself.
#[uniffi::export]
pub fn demo_teams_sample(sample: TeamSample) -> TeamsScreen {
    let clock = Clock::new(
        Timestamp::from_millisecond(DEMO_NOW).unwrap_or(Timestamp::UNIX_EPOCH),
        "UTC",
    );
    let runs = read_sample::<RunsDto>("teams.runs", None).map_or_else(Vec::new, |dto| {
        dto.runs
            .into_iter()
            .map(|row| run_row(row, &When(&clock)))
            .collect()
    });
    let list = TeamsScreen {
        runs,
        ..TeamsScreen::default()
    };
    let card = match sample {
        TeamSample::Runs => return list,
        TeamSample::Empty => return TeamsScreen::default(),
        TeamSample::Unavailable => {
            return TeamsScreen {
                unavailable: Some(TOO_OLD.to_owned()),
                ..TeamsScreen::default()
            };
        }
        TeamSample::Unsent => {
            return TeamsScreen {
                unsent: Some("orders@northwind.example".to_owned()),
                ..list
            };
        }
        TeamSample::Task | TeamSample::TaskAsked | TeamSample::TaskStuck => {
            return sample_task(sample, list, &clock);
        }
        TeamSample::Log => return sample_log(list, &clock),
        TeamSample::StartGoal | TeamSample::StartTasks => {
            let setup = read_sample::<SetupDto>("teams.setup", None);
            let project = ("northwind-shop".to_owned(), "northwind-shop".to_owned());
            let from_tasks = sample == TeamSample::StartTasks;
            return TeamsScreen {
                start: setup.map(|setup| StartState::of(project, setup, from_tasks).view()),
                ..list
            };
        }
        TeamSample::Question | TeamSample::Past => None,
        TeamSample::Plan => Some(sample_plan()),
        TeamSample::Session => Some(json!({
            "id": "s1", "taskId": "T014", "kind": "session", "tone": "warning",
            "title": "Sonnet 1 has not started. Its terminal may be asking whether to trust this folder.",
            "description": "For T014. Answer it there, and the agent goes on by itself.",
            "tabId": "term-shop-claude", "canStartAgain": true,
        })),
        TeamSample::Paused => Some(json!({
            "id": "paused", "kind": "paused", "tone": "warning",
            "title": "The test command did not run",
            "detail": "$ pnpm test\n'pnpm' is not recognized as a command.\nExit code 1.",
            "action": "Try again", "withoutTests": true,
        })),
        TeamSample::Ready => Some(sample_ready(None)),
        TeamSample::Refused => Some(sample_ready(Some(
            "You have uncommitted changes in files the team changed too: src/cart.ts. Commit or stash them first.",
        ))),
    };
    let params = (sample == TeamSample::Past).then(|| json!({"runId": "search-filters"}));
    let mut run = read_sample::<RunDto>("teams.run", params.as_ref());
    if let (Some(run), Some(card)) = (run.as_mut(), card) {
        run.cards = serde_json::from_value(card).into_iter().collect();
        run.can.pause = sample != TeamSample::Paused;
        run.can.resume = sample == TeamSample::Paused;
        let label = match sample {
            TeamSample::Plan => "The plan waits for you",
            TeamSample::Paused => "Paused",
            TeamSample::Ready | TeamSample::Refused => "Ready to land",
            _ => "Working",
        };
        let live = label == "Working";
        run.run.status = StatusDto {
            label: label.to_owned(),
            tone: if live { "primary" } else { "warning" }.to_owned(),
            live,
        };
    }
    let run = run.map(|dto| run_view(dto, &clock));
    TeamsScreen {
        open_run: run.as_ref().map(|run| run.row.id.clone()),
        run,
        ..list
    }
}

fn sample_task(sample: TeamSample, list: TeamsScreen, clock: &Clock) -> TeamsScreen {
    let id = match sample {
        TeamSample::Task => "T012",
        TeamSample::TaskAsked => "T013",
        _ => "T014",
    };
    let story = read_sample::<Value>("teams.task", Some(&json!({"taskId": id})))
        .map(|story| match sample {
            TeamSample::TaskStuck => stuck_story(story),
            _ => story,
        })
        .and_then(|story| serde_json::from_value::<StoryDto>(story).ok());
    TeamsScreen {
        open_run: Some("pay-by-card".to_owned()),
        open_task: Some(id.to_owned()),
        task: story.map(|dto| story_view(dto, &When(clock))),
        ..list
    }
}

fn sample_log(list: TeamsScreen, clock: &Clock) -> TeamsScreen {
    let projects = ["northwind-shop", "northwind-api"]
        .map(|name| TeamProjectChoice {
            id: name.to_owned(),
            name: name.to_owned(),
        })
        .to_vec();
    let mut log = empty_log("History".to_owned(), projects);
    log.loading = false;
    if let Some(page) = read_sample::<PageDto>("teams.log", None) {
        log.entries = entries_view(page, &When(clock), false);
    }
    log.people = read_sample::<Vec<NameDto>>("teams.people", None)
        .unwrap_or_default()
        .into_iter()
        .map(|one| one.name)
        .collect();
    TeamsScreen {
        log: Some(log),
        ..list
    }
}

fn read_sample<T: DeserializeOwned>(method: &str, params: Option<&Value>) -> Option<T> {
    let answer = crate::demo::answers::answers().get(method)?;
    serde_json::from_value(answer.result_for(params)).ok()
}

fn sample_plan() -> Value {
    let task = |id: &str, title: &str, after: &[&str], why: &str, tests: Option<&str>| {
        json!({"id": id, "title": title, "after": after, "why": why, "tests": tests,
               "build": "Sonnet", "review": "Reviewer"})
    };
    json!({
        "id": "plan", "kind": "plan", "tone": "warning",
        "title": "Opus has a plan for 5 tasks",
        "description": "Payments come first, since the receipt and the order page both read the payment.",
        "plan": {
            "together": "Up to 3 tasks run side by side.",
            "why": "T012, T013 and T016 share no files.",
            "tasks": [
                task("T012", "Keep the cart when a customer signs in", &[], "It stays inside src/cart.", Some("Tester")),
                task("T013", "Take card payments", &[], "The largest one, so it starts first.", Some("Tester")),
                task("T016", "Write the help page about payments", &[], "Only words, nothing to test.", None),
                task("T014", "Send a receipt by email", &["T013"], "Reads the payment.", Some("Tester")),
                task("T015", "Show the order on the account page", &["T013"], "Reads the payment.", Some("Tester")),
            ],
        },
    })
}

fn sample_ready(refused: Option<&str>) -> Value {
    json!({
        "id": "ready", "kind": "ready", "tone": "primary",
        "title": "The work is ready to land",
        "description": "All tests pass on the merged work. Landing puts it on the branch you are on. Nothing is pushed.",
        "detail": refused, "action": "Land the work", "error": refused.is_some(),
    })
}
