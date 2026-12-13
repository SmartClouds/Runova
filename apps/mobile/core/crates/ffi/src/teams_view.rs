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
