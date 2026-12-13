//! What the phone's Teams screens draw (E170): the runs, one run with what waits, its timeline, its
//! tasks and the talk with the head. Every label is written here or came from the computer, so the
//! screens only lay it out.

/// The Teams section.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct TeamsScreen {
    pub loading: bool,
    pub runs: Vec<TeamRunRow>,
    /// Why there is nothing to show from this computer, with what to do about it.
    pub unavailable: Option<String>,
    /// The run opened, while it loads and after.
    pub open_run: Option<String>,
    pub run: Option<TeamRunView>,
    /// Words that never reached the computer, because the connection dropped on the way.
    pub unsent: Option<String>,
    /// The task opened, while it loads and after. It is drawn over everything else of Teams.
    pub open_task: Option<String>,
    pub task: Option<TeamTaskView>,
    /// The log, drawn over the run.
    pub log: Option<TeamLogView>,
    /// The form for a new team, drawn over the list.
    pub start: Option<TeamStartView>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum TeamTone {
    Neutral,
    Primary,
    Success,
    Warning,
    Danger,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamStatusView {
    pub label: String,
    pub tone: TeamTone,
    /// Something is under way.
    pub live: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamRunRow {
    pub id: String,
    pub title: String,
    pub project: String,
    pub status: TeamStatusView,
    pub over: bool,
    /// `1 thing waits for you`, or none.
    pub waiting_label: Option<String>,
    /// `2 of 5 tasks done`.
    pub progress_label: String,
    pub percent: u8,
    /// `Opus and 2 agents · 132.8K tokens`.
    pub meta: String,
    /// `Today 10:05`.
    pub when: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamRunView {
    pub row: TeamRunRow,
    pub goal: Option<String>,
    /// What waits for the user, the most pressing first.
    pub cards: Vec<TeamCardView>,
    pub tasks: Vec<TeamTaskRow>,
    pub timeline: TeamTimelineView,
    pub head: TeamHeadView,
    /// The last few lines of what the agents are doing.
    pub feed: Vec<TeamFeedLine>,
    pub can_pause: bool,
    pub can_resume: bool,
    pub can_stop: bool,
    pub can_write: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamCardView {
    /// For a question, its id.
    pub id: String,
    pub tone: TeamTone,
    pub title: String,
    pub description: Option<String>,
    pub detail: Option<String>,
    pub kind: TeamCardKind,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum TeamCardKind {
    Plan {
        /// `Up to 2 tasks run side by side.`
        together: Option<String>,
        why: Option<String>,
        tasks: Vec<TeamPlanTask>,
    },
    Question {
        options: Vec<String>,
    },
    /// An agent waits at a question of its own CLI, in its terminal.
    Session {
        task: String,
        terminal: Option<String>,
        can_start_again: bool,
    },
    Paused {
        /// What the button says: `Resume`, `Try again` or `Go on anyway`.
        action: String,
        /// It can also go on without checking the tests.
        without_tests: bool,
    },
    Ready {
        action: String,
        /// Landing was tried, and the detail says why it was refused.
        refused: bool,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamPlanTask {
    pub id: String,
    pub title: String,
    /// `after T001, T002`.
    pub after: Option<String>,
    pub why: Option<String>,
    /// `Tests Sonnet · Builds Sonnet · Reviews Opus`.
    pub who: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum TeamStep {
    Done,
    Now,
    Next,
    /// The task has no tests of its own.
    Skipped,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamTaskRow {
    pub id: String,
    pub title: String,
    /// `Sonnet builds, Opus reviews`.
    pub who: String,
    pub status: TeamStatusView,
    /// Tests, build, review and merge, in that order. Empty for a run from the past.
    pub steps: Vec<TeamStep>,
    /// The steps in words, for a screen reader.
    pub steps_label: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum TeamStage {
    Tests,
    Build,
    Review,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum TeamMark {
    /// New tests that fail, as they should.
    Red,
    Green,
    /// Sent back, or clashed with other work.
    Setback,
    Question,
    Answer,
    Merged,
    Plan,
    Message,
    Problem,
    /// Something a newer computer knows and this phone does not.
    Other,
}

/// Places are from 0 to 10,000 over the width of the timeline.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamTimelineView {
    /// The run goes on, so the right edge is now.
    pub live: bool,
    /// Long waits, drawn folded.
    pub rests: Vec<TeamSpan>,
    pub times: Vec<TeamTime>,
    pub rows: Vec<TeamTimelineRow>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamSpan {
    pub from: u32,
    pub to: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamTime {
    pub at: u32,
    /// `10:05`, where the phone is.
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamTimelineRow {
    pub id: String,
    pub name: String,
    pub status: TeamStatusView,
    /// The agent's terminal, while it has one.
    pub terminal: Option<String>,
    pub bars: Vec<TeamBar>,
    pub marks: Vec<TeamMarkView>,
    /// The whole row in words, in the order it happened, for a screen reader.
    pub spoken: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamBar {
    pub task: String,
    pub stage: TeamStage,
    pub from: u32,
    pub to: u32,
    /// Still at it.
    pub live: bool,
    /// `Opus, reviewing T001, 7 min so far`.
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamMarkView {
    pub at: u32,
    pub kind: TeamMark,
    /// `10:05, Which port?`.
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamHeadView {
    pub name: String,
    pub status: String,
    pub live: bool,
    pub summary: Option<String>,
    pub talk: Vec<TeamTalkLine>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamTalkLine {
    pub id: String,
    /// The user said it.
    pub mine: bool,
    pub by: String,
    pub text: String,
    pub when: String,
    /// The head has not taken it in yet.
    pub waiting: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamFeedLine {
    pub source: String,
    pub line: String,
}

// ---- A task (E171) ----

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamTaskView {
    pub id: String,
    pub title: String,
    pub status: TeamStatusView,
    /// Why the head gave it out like this.
    pub why: Option<String>,
    /// What keeps it from going on.
    pub stuck: Option<String>,
    /// Who planned it, wrote its tests and built it.
    pub people: Vec<TeamPersonLine>,
    pub reviews: Vec<TeamReviewView>,
    /// `Today 10:05`.
    pub merged: Option<String>,
    pub questions: Vec<TeamQuestionView>,
    pub decisions: Vec<TeamDecisionView>,
    /// The terminal of the agent on it.
    pub terminal: Option<String>,
    pub can_retry: bool,
    pub can_reopen: bool,
    pub can_skip: bool,
    /// Answers can still be changed.
    pub can_correct: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamPersonLine {
    /// `Planned by`, `Tests by`, `Built by`.
    pub label: String,
    pub name: String,
    /// `Claude Code, Sonnet 5.5, Medium`.
    pub pick: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamReviewView {
    pub by: String,
    pub pick: Option<String>,
    pub accepted: bool,
    /// `Accepted` or `Sent back`.
    pub verdict: String,
    pub summary: String,
    pub when: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamQuestionView {
    pub id: String,
    pub by: String,
    pub text: String,
    /// The last one counts.
    pub answers: Vec<TeamAnswerView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamAnswerView {
    pub by: String,
    pub text: String,
    /// It changed the one before it.
    pub correction: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamDecisionView {
    pub by: String,
    pub text: String,
    pub why: Option<String>,
}

// ---- The log (E171) ----

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamLogView {
    /// The run it is of, or `History`.
    pub title: String,
    pub filters: Vec<TeamFilterChoice>,
    pub text: String,
    /// Who appears in it, to choose one.
    pub people: Vec<String>,
    pub person: Option<String>,
    /// Empty when there is nothing to choose.
    pub projects: Vec<TeamProjectChoice>,
    pub project: Option<String>,
    /// The newest first.
    pub entries: Vec<TeamLogEntry>,
    pub loading: bool,
    /// There are older ones.
    pub more: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamFilterChoice {
    pub id: String,
    pub label: String,
    pub picked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamProjectChoice {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamLogEntry {
    pub id: String,
    pub run: String,
    pub task: Option<String>,
    pub when: String,
    /// `Sonnet 1 · Question · T001 · Shop`.
    pub meta: String,
    pub summary: String,
    /// More of it, to open.
    pub detail: Option<String>,
}

// ---- Starting a team (E171) ----

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum TeamOption {
    Parallel,
    ApprovePlan,
    TestFirst,
    AutoLand,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct TeamStartView {
    /// None until one is chosen.
    pub project: Option<String>,
    pub project_name: String,
    pub loading: bool,
    pub teams: Vec<TeamChoice>,
    /// What to know before this team starts here.
    pub notes: Vec<String>,
    /// It takes open tasks. Otherwise the head turns a goal into tasks.
    pub from_tasks: bool,
    pub tasks: Vec<TeamStartTask>,
    /// `2 of 3 open tasks`.
    pub tasks_label: String,
    /// How the work is checked.
    pub tests_label: String,
    pub parallel: bool,
    /// Why nothing can run side by side here.
    pub parallel_blocker: Option<String>,
    pub max_parallel: u8,
    pub parallel_limit: u8,
    pub approve_plan: bool,
    pub test_first: bool,
    pub auto_land: bool,
    /// A goal still has to be there when it takes one.
    pub can_start: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamChoice {
    pub id: String,
    pub name: String,
    pub description: String,
    /// `Opus leads Sonnet ×2`.
    pub members: String,
    pub picked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamStartTask {
    pub id: String,
    pub title: String,
    pub picked: bool,
    /// `needs T001, T002`.
    pub needs: Option<String>,
}
