//! What native code draws. Screens render this and send intents back; they decide nothing.

use crate::boards::view::BoardsScreen;
use crate::chat_view::{ChatView, TerminalCopyView};

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum AuthState {
    Starting,
    SignedOut,
    SignedIn,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ConnectionPhase {
    Requesting,
    WaitingForApproval,
    Connecting,
    Securing,
    Connected,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SystemView {
    pub id: i64,
    pub remote_id: String,
    pub name: String,
    pub platform: String,
    pub online: bool,
    pub own: bool,
    /// False when only the background agent is keeping it online.
    pub can_manage: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ConnectionView {
    pub system_id: i64,
    pub system_name: String,
    pub phase: ConnectionPhase,
    pub safety_code: Option<String>,
    pub direct: Option<bool>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ProjectView {
    pub id: String,
    pub name: String,
    pub tags: Vec<String>,
    pub pinned: bool,
    pub has_repository: bool,
    /// The tile's colour and the folder glyph's, as `#rrggbbaa` with the opacity picked on the
    /// desktop. `None` keeps the theme's.
    pub icon_bg_color: Option<String>,
    pub icon_color: Option<String>,
    /// How its GitHub Actions stand, once the computer has said. `None` with no runs to show.
    pub ci: Option<ProjectCiView>,
    /// Empty when it has none.
    pub description: String,
    /// The line under its name: the description, else the tags.
    pub detail: Option<String>,
    /// Its agent, as `claude-code`, and that agent's name.
    pub agent_type: String,
    pub agent_label: String,
    pub archived: bool,
    /// The key of its own picture for `Engine::project_icon`. `None` draws the folder glyph.
    pub icon: Option<String>,
}

/// An agent the project list can be narrowed to.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ProjectAgentView {
    pub agent_type: String,
    pub label: String,
    /// How many projects of the pile on show it has.
    pub count: u32,
    pub chosen: bool,
}

/// The Projects screen: the projects in use or the archive, as searched and filtered.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct ProjectListView {
    /// What is in the search field, as typed.
    pub query: String,
    /// The archive is on show rather than the projects in use.
    pub archived: bool,
    /// How many projects are archived. With none, there is no archive to open.
    pub archived_count: u32,
    /// Agents to narrow the pile to, when it holds more than one.
    pub agents: Vec<ProjectAgentView>,
    /// The agent it is narrowed to, or `None` for all of them.
    pub agent: Option<String>,
    /// What matches, pinned ones first and apart.
    pub pinned: Vec<ProjectView>,
    pub others: Vec<ProjectView>,
    /// "4 projects", or "2 of 4" while narrowed. `None` when the pile is empty.
    pub count_label: Option<String>,
    /// What to say when nothing matches.
    pub no_match: Option<String>,
    /// Projects on their way in or out of the archive.
    pub moving: Vec<String>,
}

/// One project's pipelines at a glance: the most pressing state among its workflows' latest runs.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ProjectCiView {
    pub state: PipelineRunState,
    pub label: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum AgentState {
    Idle,
    Working,
    NeedsInput,
    Done,
    Exited,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TerminalItem {
    pub session_id: String,
    pub title: String,
    pub project_id: Option<String>,
    pub cli_id: Option<String>,
    pub status: Option<AgentState>,
    pub created_at: i64,
    /// Its conversation can be shown as a chat.
    #[uniffi(default = false)]
    pub chat: bool,
}

/// What the CLIs screen can be narrowed to, as the tabs over the list.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, uniffi::Enum)]
pub enum CliFilter {
    #[default]
    All,
    NeedsInput,
    Working,
    Done,
    Idle,
    Exited,
    /// Plain terminals, with no CLI in them to have a status.
    Shells,
}

/// The order of the CLIs screen.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, uniffi::Enum)]
pub enum CliSort {
    /// Grouped by what each is doing, the ones waiting for an answer first.
    #[default]
    Status,
    /// Grouped by project, by name.
    Project,
    Newest,
    Name,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CliFilterView {
    pub filter: CliFilter,
    pub label: String,
    /// How many the search leaves under it.
    pub count: u32,
    pub chosen: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CliSortView {
    pub sort: CliSort,
    pub label: String,
    pub chosen: bool,
}

/// One CLI as the list draws it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CliRowView {
    pub session_id: String,
    pub title: String,
    /// "Claude Code", or "Shell" for a plain terminal.
    pub kind_label: String,
    pub project_name: Option<String>,
    /// The line under the title: the project, unless the list is already narrowed to it, and the CLI.
    pub detail: String,
    pub status: Option<AgentState>,
    pub status_label: Option<String>,
    /// "5m ago".
    pub started_label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CliGroupView {
    /// `None` when the list is one group, which needs no heading.
    pub title: Option<String>,
    /// The status the group stands for, to colour its heading. `None` for shells and projects.
    pub status: Option<AgentState>,
    pub count_label: String,
    pub rows: Vec<CliRowView>,
}

/// The CLIs screen: the terminals, searched, filtered and in the order chosen.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct CliListView {
    /// What is in the search field, as typed.
    pub query: String,
    pub filter: CliFilter,
    /// All, then each status there is, and the chosen one even when it has emptied.
    pub filters: Vec<CliFilterView>,
    pub sort: CliSort,
    pub sorts: Vec<CliSortView>,
    /// The project the list is narrowed to, from the Projects screen.
    pub project_name: Option<String>,
    pub groups: Vec<CliGroupView>,
    /// "5 CLIs", or "2 of 5" while narrowed. `None` with none running.
    pub count_label: Option<String>,
    /// What to say when nothing matches.
    pub no_match: Option<String>,
    /// "2 CLIs need your input", while any does.
    pub attention_label: Option<String>,
    /// A project is open, so a new CLI has somewhere to start.
    pub can_start: bool,
    /// The choice of a CLI to start, while it is open.
    pub new_cli: Option<NewCliView>,
}

/// Starting a CLI in the open project.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct NewCliView {
    pub project_id: String,
    pub project_name: String,
    pub loading: bool,
    /// What is installed on the computer, the project's usual one first.
    pub choices: Vec<CliChoiceView>,
    /// The id of the one on its way.
    pub starting: Option<String>,
    /// Why there is nothing to choose, or why the last one did not start.
    pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CliChoiceView {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

/// Neighbouring cells with one style. Colors are `0xRRGGBB`; `None` is the theme's own.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RunView {
    pub text: String,
    pub fg: Option<u32>,
    pub bg: Option<u32>,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub inverse: bool,
    pub cursor: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct LineView {
    pub runs: Vec<RunView>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct CursorView {
    pub row: u16,
    pub col: u16,
}

/// No rows means the computer has not sent the screen yet.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FrameView {
    pub cols: u16,
    pub rows: u16,
    pub cursor: Option<CursorView>,
    pub lines: Vec<LineView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TerminalView {
    pub session_id: String,
    pub title: String,
    /// Its project and CLI, as "Shop · Claude Code". `None` when the list did not know it.
    pub detail: Option<String>,
    pub frame: FrameView,
    /// Looking at history, so new output is not on screen.
    pub scrolled: bool,
    pub ended: bool,
    pub end_reason: Option<String>,
    /// Files and pictures that go with the next message.
    #[uniffi(default = [])]
    pub attachments: Vec<MessageFileView>,
    /// Why the message can not go yet, while a file is on its way or failed.
    #[uniffi(default = None)]
    pub hold: Option<String>,
    /// It can be shown as a chat, so there is something to switch to.
    #[uniffi(default = false)]
    pub can_chat: bool,
    /// The conversation, while it is shown as a chat. `frame` rests until it is gone again.
    #[uniffi(default = None)]
    pub chat: Option<ChatView>,
    /// All of its text, while some of it is being picked to copy.
    #[uniffi(default = None)]
    pub copying: Option<TerminalCopyView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum MessageFileState {
    Sending { percent: u8 },
    Ready,
    Failed { message: String },
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MessageFileView {
    pub id: String,
    pub name: String,
    pub size_label: String,
    /// Native code's own name for the file, to draw a small picture of it.
    pub handle: String,
    pub state: MessageFileState,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct TerminalProcessView {
    pub name: String,
    pub cpu_percent: f64,
    pub mem_bytes: u64,
    pub cpu_label: String,
    pub memory_label: String,
}

/// A screen that refreshes itself for as long as it is on show.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Section {
    Clis,
    Cloudflare,
    Git,
    Status,
    Vault,
    Deploy,
    Monitoring,
    Pipelines,
    /// The project list, which keeps each project's pipeline badge fresh.
    Projects,
    Account,
    Notifications,
    Studio,
    Prompts,
    /// The plan and its tasks (E124).
    Tasks,
    /// The boards of the account's teams (E144).
    Boards,
    /// Teams of agents on the connected computer (E170).
    Teams,
    /// The computer's dashboard, the first tab (E179).
    Dashboard,
    /// The phone's own one-time codes, synced end to end (E183). Needs no computer.
    Codes,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum NotificationDestination {
    Inbox,
    Monitors,
    Account,
    /// A Deploy server, or for an attack that site's attacks (E111).
    Deploy,
    /// The card it is about (E144).
    Boards,
    /// The run of a team of agents (E170).
    Teams,
    /// The CLIs of the project it names, for an agent that finished or waits, or a relay.
    Clis,
    /// The pipelines of the project it names.
    Pipelines,
    /// The tasks of the project it names.
    Tasks,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct NotificationItemView {
    pub id: i64,
    pub title: String,
    pub body: String,
    pub category: String,
    pub destination: NotificationDestination,
    pub read: bool,
    /// What it is about, as the computer named it: a server, `<server>:<site>` for an attack, or
    /// the project for an agent, a pipeline, a task or a relay.
    pub item_id: Option<String>,
    /// "5m ago", or nothing when the server sent no time.
    pub when_label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct NotificationPreferenceView {
    pub category: String,
    pub label: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct NotificationsScreen {
    pub items: Vec<NotificationItemView>,
    pub unread: u32,
    pub loading: bool,
    pub preferences: Vec<NotificationPreferenceView>,
    pub settings_open: bool,
    /// One that just arrived while the app is open.
    pub banner: Option<NotificationItemView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ProfileView {
    pub name: String,
    pub email: String,
    pub two_factor: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SessionView {
    pub id: i64,
    pub title: String,
    pub detail: String,
    pub current: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ActivityView {
    pub id: i64,
    pub action: String,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamView {
    pub id: i64,
    pub name: String,
    pub role: String,
    /// The role as the server spells it, which is what rules are decided on.
    pub role_key: String,
    pub member_count: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MyInvitationView {
    pub id: i64,
    pub team: String,
    pub role: String,
    pub invited_by: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RoleOptionView {
    pub key: String,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamMemberView {
    pub user_id: i64,
    pub name: String,
    pub role: String,
    /// Whether the person using the app may change or remove this member.
    pub can_change: bool,
    pub role_options: Vec<RoleOptionView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamInvitationView {
    pub id: i64,
    pub email: String,
    pub role: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TeamDetailView {
    pub id: i64,
    pub name: String,
    pub my_role: String,
    pub can_manage: bool,
    pub members: Vec<TeamMemberView>,
    pub invitations: Vec<TeamInvitationView>,
}

/// The website asks for a password or code again before the riskiest changes.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StepUpView {
    pub title: String,
    pub detail: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct AccountScreen {
    pub profile: Option<ProfileView>,
    pub loading: bool,
    pub sessions: Vec<SessionView>,
    pub activity: Vec<ActivityView>,
    pub teams: Vec<TeamView>,
    pub invitations: Vec<MyInvitationView>,
    pub team: Option<TeamDetailView>,
    pub step_up: Option<StepUpView>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum MonitorSource {
    /// Run by the computer, so only there while connected to it.
    Local,
    /// Run by Runova, so there with every computer off.
    Cloud,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum MonitorState {
    Up,
    Degraded,
    Down,
    Paused,
    Unknown,
}

/// What the Monitoring screen can be narrowed to, as the desktop's state tiles narrow its page.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, uniffi::Enum)]
pub enum MonitorFilter {
    #[default]
    All,
    Up,
    Degraded,
    Down,
    Paused,
}

/// One check in a monitor's strip of recent checks, oldest first.
#[derive(Debug, Clone, Copy, PartialEq, uniffi::Record)]
pub struct MonitorCheckView {
    pub state: MonitorState,
    pub latency_ms: Option<f64>,
}

/// A label and its value, as a tile or a line of facts shows them.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MonitorFactView {
    pub label: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct MonitorView {
    pub id: String,
    pub name: String,
    pub source: MonitorSource,
    pub state: MonitorState,
    /// "Up", "Degraded", "Down", "Paused" or "Waiting".
    pub state_label: String,
    pub detail: Option<String>,
    pub latency_label: Option<String>,
    pub uptime_label: Option<String>,
    pub paused: bool,
    pub can_check: bool,
    pub can_pause: bool,
    pub samples: Vec<f64>,
    /// Where it is checked, without the scheme: `api.example.com/health`.
    pub address: Option<String>,
    /// The server it runs on, or the project and environment of a cloud monitor.
    pub place: Option<String>,
    pub version: Option<String>,
    /// How often it is checked: "1m".
    pub interval_label: Option<String>,
    /// "Checked 2m ago", or `None` when nobody said.
    pub checked_label: Option<String>,
    /// "Next check in 1m", or "From Frankfurt" for a cloud monitor.
    pub next_label: Option<String>,
    pub checks: Vec<MonitorCheckView>,
    /// "Last 30 checks", or "No checks yet".
    pub checks_label: String,
    /// "3 services, 1 failing", or `None` when the endpoint lists none.
    pub services_label: Option<String>,
}

/// The top of the screen: how the day went and how many monitors sit in each state.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct MonitorSummaryView {
    /// "2 monitors down", "All monitors up" and so on.
    pub headline: String,
    /// The average uptime of the watched monitors over 24 hours, or `None` with no checks yet.
    pub uptime_label: Option<String>,
    /// "Uptime, last 24 hours, 3 of 4 watched".
    pub caption: String,
    pub up: u32,
    pub degraded: u32,
    pub down: u32,
    pub paused: u32,
}

/// Monitors listed under one heading, as filtered.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct MonitorGroupView {
    pub title: String,
    pub note: Option<String>,
    pub monitors: Vec<MonitorView>,
}

/// One check the endpoint reports, from its last report.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MonitorServiceView {
    pub name: String,
    pub state: MonitorState,
    /// "Passing", "Warning" or "Failing".
    pub state_label: String,
    /// What it measured: "12 ms".
    pub reading: Option<String>,
    pub message: Option<String>,
}

/// A stretch of time a monitor was confirmed down or slow, newest first.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MonitorIncidentView {
    pub title: String,
    pub state: MonitorState,
    /// "2h ago".
    pub when_label: String,
    /// "Lasted 10m", or "Still open".
    pub lasted_label: String,
    pub open: bool,
}

/// The response times over the last day, one point per hour, oldest first. A missing point is an
/// hour with no answer.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct MonitorChartView {
    /// The typical answer each hour: the median here, the average on Runova Cloud.
    pub points: Vec<Option<f64>>,
    /// The slow end of each hour.
    pub peaks: Vec<Option<f64>>,
    /// The top of the scale, a round number above every value.
    pub max: f64,
    /// Top to bottom, evenly spaced.
    pub y_labels: Vec<String>,
    pub line_label: String,
    pub peak_label: String,
    pub start_label: String,
    pub end_label: String,
}

/// The open monitor's own screen.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct MonitorDetailView {
    pub monitor: MonitorView,
    /// Response time, uptime, and the average and slowest of the recent checks.
    pub stats: Vec<MonitorFactView>,
    pub chart: Option<MonitorChartView>,
    pub services: Vec<MonitorServiceView>,
    /// Why no services are listed, when that is not because there are none.
    pub services_note: Option<String>,
    pub incidents: Vec<MonitorIncidentView>,
    /// Where and how it is checked.
    pub facts: Vec<MonitorFactView>,
    /// A cloud monitor's change waits for a second opinion.
    pub confirming_note: Option<String>,
    pub loading: bool,
}

#[derive(Debug, Clone, Default, PartialEq, uniffi::Record)]
pub struct MonitoringScreen {
    pub local: Vec<MonitorView>,
    pub cloud: Vec<MonitorView>,
    pub loading: bool,
    /// Why there are no local monitors, when that is not because there are none.
    pub local_note: Option<String>,
    pub open: Option<String>,
    pub summary: MonitorSummaryView,
    pub filter: MonitorFilter,
    /// What to list, as filtered: the computer's monitors, then Runova Cloud's.
    pub groups: Vec<MonitorGroupView>,
    /// What to say when the filter leaves nothing.
    pub empty_note: Option<String>,
    pub detail: Option<MonitorDetailView>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ErrorLevel {
    Fatal,
    Error,
    Warning,
    Info,
    Debug,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ErrorStatus {
    Unresolved,
    Resolved,
    Ignored,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ErrorIssueView {
    pub connection_id: String,
    pub id: String,
    pub short_id: String,
    pub title: String,
    pub culprit: Option<String>,
    pub level: ErrorLevel,
    pub level_label: String,
    pub status: ErrorStatus,
    pub status_label: String,
    /// Set when it first appeared in the time the list looks at.
    pub new_label: Option<String>,
    /// Project, last seen and counts, for the row in the list.
    pub detail_label: String,
    /// Counts and when it was last seen, for the top of the detail.
    pub activity_label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ErrorExceptionView {
    pub title: String,
    pub unhandled: bool,
    pub frames: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ErrorDetailView {
    pub connection_id: String,
    pub issue_id: String,
    pub loading: bool,
    /// The row it was opened from until the computer answers.
    pub issue: Option<ErrorIssueView>,
    pub meta_label: Option<String>,
    pub message: Option<String>,
    pub exceptions: Vec<ErrorExceptionView>,
    pub request: Option<String>,
    pub tags: Vec<String>,
    pub can_resolve: bool,
    pub can_reopen: bool,
    /// Why neither of those is on offer.
    pub write_note: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct ErrorsScreen {
    pub open: bool,
    pub loading: bool,
    pub issues: Vec<ErrorIssueView>,
    /// Why the list is empty, in words, when there is a reason worth giving.
    pub note: Option<String>,
    /// Connections this computer could not read, by name.
    pub problems: Vec<String>,
    pub cut_note: Option<String>,
    pub detail: Option<ErrorDetailView>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum PipelineRunState {
    Queued,
    Running,
    Success,
    Failed,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PipelineRunView {
    pub id: i64,
    pub title: String,
    pub branch: String,
    pub number: u32,
    pub state: PipelineRunState,
    pub state_label: String,
    pub can_cancel: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WorkflowView {
    pub id: i64,
    pub name: String,
    pub can_dispatch: bool,
    pub run: Option<PipelineRunView>,
    pub inputs: Vec<WorkflowInputView>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum WorkflowInputKind {
    Text,
    Choice,
    Toggle,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WorkflowInputView {
    pub name: String,
    pub description: String,
    pub required: bool,
    pub kind: WorkflowInputKind,
    pub default_value: String,
    pub options: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DispatchFormView {
    pub workflow_id: i64,
    pub name: String,
    pub inputs: Vec<WorkflowInputView>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PipelinesStatusView {
    pub problem: Option<String>,
    pub workflows: Vec<WorkflowView>,
    /// "GitHub" or "GitLab".
    pub host_name: String,
    /// "Run workflow" or "Run pipeline".
    pub dispatch_label: String,
    /// What shows when there is nothing to run.
    pub empty_title: String,
    pub empty_body: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PipelineJobView {
    pub id: i64,
    pub name: String,
    pub state: PipelineRunState,
    pub state_label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PipelineRunDetailView {
    pub run_id: i64,
    pub loading: bool,
    pub jobs: Vec<PipelineJobView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct JobLogView {
    pub job_id: i64,
    pub name: String,
    pub loading: bool,
    pub truncated: bool,
    pub lines: Vec<LogLineView>,
}

/// The newest run in a project, across its workflows.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct OverviewRunView {
    pub workflow_name: String,
    pub title: String,
    /// "#42 on main".
    pub detail: String,
    pub state: PipelineRunState,
    pub state_label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PipelineProjectView {
    pub project_id: String,
    pub name: String,
    pub ci: Option<ProjectCiView>,
    /// "3 workflows · 1 failed", or why this project's runs could not be read.
    pub summary: String,
    pub latest: Option<OverviewRunView>,
}

/// Every project's pipelines on one screen, failures first.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PipelinesOverviewView {
    pub problem: Option<String>,
    pub projects: Vec<PipelineProjectView>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct PipelinesScreen {
    pub status: Option<PipelinesStatusView>,
    pub loading: bool,
    pub run: Option<PipelineRunDetailView>,
    pub log: Option<JobLogView>,
    pub dispatch_form: Option<DispatchFormView>,
    /// Every project at once, which is what shows with no project chosen.
    pub overview: Option<PipelinesOverviewView>,
    pub overview_loading: bool,
    /// The overview stays on show even with a project chosen.
    pub show_all: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DeployServerView {
    pub id: String,
    pub name: String,
    pub host: String,
    pub state_label: String,
    pub online: bool,
    pub problem: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ContainerView {
    pub id: String,
    pub name: String,
    pub image: String,
    pub status: String,
    pub running: bool,
    pub healthy: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StackView {
    pub id: String,
    pub name: String,
    pub status: String,
    pub detail: String,
    pub can_redeploy: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ProblemSeverity {
    Critical,
    Warning,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ProblemView {
    pub id: String,
    pub severity: ProblemSeverity,
    pub title: String,
    pub detail: String,
    /// The server whose suspicious processes (T038) this row opens; None for every other problem.
    /// Last and with a default, so screens built without it need no change.
    #[uniffi(default = None)]
    pub evidence: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BackupView {
    pub label: String,
    pub detail: String,
    pub failed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ServerDetailView {
    pub id: String,
    pub name: String,
    pub loading: bool,
    pub unreachable: Option<String>,
    pub containers: Vec<ContainerView>,
    pub stacks: Vec<StackView>,
    pub problems: Vec<ProblemView>,
    pub backup: Option<BackupView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct LogLineView {
    pub text: String,
    pub error: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ContainerLogsView {
    pub container_id: String,
    pub name: String,
    pub loading: bool,
    pub lines: Vec<LogLineView>,
}

#[derive(Debug, Clone, Default, PartialEq, uniffi::Record)]
pub struct DeployScreen {
    pub servers: Vec<DeployServerView>,
    pub loading: bool,
    pub server: Option<ServerDetailView>,
    pub logs: Option<ContainerLogsView>,
    /// The open server's website traffic and attacks (E111).
    pub traffic: Option<TrafficScreen>,
    /// The open server's wrong SSH passwords and the addresses blocked for them (T031). Last and
    /// with a default, so screens built without it need no change.
    #[uniffi(default = None)]
    pub ssh: Option<SshGuardScreen>,
    /// The open server's suspicious processes (T038), read only. Last and with a default, so
    /// screens built without it need no change.
    #[uniffi(default = None)]
    pub processes: Option<ProcessEvidenceScreen>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, uniffi::Enum)]
pub enum VaultLockState {
    #[default]
    Unknown,
    Uninitialized,
    Locked,
    Unlocked,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VaultSecretField {
    pub key: String,
    pub label: String,
    /// A custom field, asked for by its id.
    pub custom: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VaultEntryView {
    pub id: String,
    pub title: String,
    pub subtitle: Option<String>,
    pub favorite: bool,
    pub editable: bool,
    pub secrets: Vec<VaultSecretField>,
}

/// Native code runs the phone's own check and answers with `biometric_result`.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BiometricRequestView {
    pub id: u64,
    pub reason: String,
}

#[derive(Clone, PartialEq, Eq, uniffi::Record)]
pub struct RevealedSecretView {
    pub label: String,
    pub value: String,
}

/// Written by hand so a view printed for debugging can never carry the value.
impl std::fmt::Debug for RevealedSecretView {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RevealedSecretView")
            .field("label", &self.label)
            .field("value", &"<hidden>")
            .finish()
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct VaultScreen {
    pub state: VaultLockState,
    pub loading: bool,
    /// While true, native code blocks screenshots and hides the app switcher preview.
    pub on_show: bool,
    /// The app has left the screen, so a value that arrives now is not kept.
    pub in_background: bool,
    pub unlock_error: Option<String>,
    pub entries: Vec<VaultEntryView>,
    pub open_entry: Option<String>,
    pub biometric: Option<BiometricRequestView>,
    pub revealed: Option<RevealedSecretView>,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct SystemStatsView {
    pub cpu_percent: f64,
    pub cpu_label: String,
    pub cpu_detail: String,
    pub mem_percent: f64,
    pub mem_label: String,
    pub net_down_label: String,
    pub net_up_label: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum LimitState {
    /// The account's own numbers.
    Ok,
    /// Worked out from local logs because the account did not answer.
    Estimate,
    /// The last numbers the account gave.
    Stale,
    Unavailable,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct LimitWindowView {
    pub label: String,
    pub percent: f64,
    pub percent_label: String,
    pub resets_label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct LimitChipView {
    pub provider_id: String,
    pub name: String,
    pub plan: Option<String>,
    pub state: LimitState,
    pub windows: Vec<LimitWindowView>,
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ProviderState {
    Ok,
    Connect,
    Error,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct ProviderUsageView {
    pub provider_id: String,
    pub name: String,
    pub state: ProviderState,
    pub error: Option<String>,
    pub today_label: Option<String>,
    pub week_label: Option<String>,
    pub month_label: Option<String>,
    /// None when the computer sent no daily history.
    pub chart: Option<UsageChartView>,
}

/// What a provider cost each day, oldest first, the last bar being today.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct UsageChartView {
    pub title: String,
    pub subtitle: String,
    pub bars: Vec<UsageBarView>,
    /// The top of the scale, a round number at or above the highest day.
    pub max: f64,
    /// Top, middle and bottom of the scale.
    pub y_labels: Vec<String>,
    pub average: f64,
    pub summary: String,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct UsageBarView {
    pub value: f64,
    pub axis: String,
    pub readout: String,
}

/// A line of what the computer is up to, in the order the desktop's status bar has them.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ComputerItemView {
    pub id: String,
    pub title: String,
    pub value: String,
    pub detail: Option<String>,
    /// It wants someone to look at it.
    pub attention: bool,
}

#[derive(Debug, Clone, Default, PartialEq, uniffi::Record)]
pub struct StatusScreen {
    pub system: Option<SystemStatsView>,
    pub loading: bool,
    pub limits: Vec<LimitChipView>,
    pub providers: Vec<ProviderUsageView>,
    /// The provider whose detail is open.
    pub detail: Option<String>,
    pub computer: Vec<ComputerItemView>,
}

/// How busy a ring reads: amber from three quarters, red from nine tenths, as `RunovaProgress`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum GaugeTone {
    Calm,
    Busy,
    Hot,
}

/// One ring on the dashboard.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct GaugeView {
    /// "cpu", "memory" or "gpu".
    pub id: String,
    pub label: String,
    /// 0 to 100.
    pub percent: f64,
    /// The whole percent, as "38%".
    pub value_label: String,
    /// Under the ring: a temperature, the cores, or how much of the memory is used.
    pub detail: Option<String>,
    pub tone: GaugeTone,
    /// What a screen reader says for the ring.
    pub description: String,
}

/// A line of recent samples. Points run oldest first, each a share of the scale from 0 to 1.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct TrendView {
    /// "cpu", "memory" or "network".
    pub id: String,
    pub label: String,
    /// The latest sample.
    pub value_label: String,
    pub points: Vec<f64>,
    /// A second line on the same scale: the upload, for the network. Empty for the others.
    pub second: Vec<f64>,
    /// What the top of the chart stands for.
    pub scale_label: String,
    pub summary: String,
}

/// Which computer this is, at the top of the dashboard.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DashboardHeroView {
    pub name: String,
    /// "windows", "macos" or "linux", for the picture.
    pub platform: String,
    /// "Windows 11 · x64".
    pub system_label: String,
    pub version_label: String,
    /// "Up 1 day, 2 hours".
    pub uptime_label: String,
    /// "AMD Ryzen 9 7950X · 32 cores · 64 GB".
    pub chip_label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AddressView {
    /// The adapter's name.
    pub name: String,
    pub address: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum PingQuality {
    Good,
    Fair,
    Poor,
    Down,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PingView {
    pub host: String,
    /// "12 ms", or "No reply".
    pub latency_label: String,
    pub quality: PingQuality,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DashboardNetworkView {
    pub down_label: String,
    pub up_label: String,
    /// `None` when the computer could not look it up.
    pub public_ip: Option<String>,
    pub country: Option<String>,
    /// The country's flag as an emoji.
    pub flag: Option<String>,
    pub addresses: Vec<AddressView>,
    pub pings: Vec<PingView>,
}

/// A day of tokens. `value` is a share of the busiest day, from 0 to 1.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct TokenBarView {
    pub value: f64,
    pub axis: String,
    pub readout: String,
}

/// One provider's part of this week's tokens.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct TokenShareView {
    pub provider_id: String,
    pub name: String,
    /// `#rrggbb`, light enough to see on a dark card.
    pub color: String,
    /// From 0 to 1.
    pub share: f64,
    pub percent_label: String,
    /// This week's tokens.
    pub tokens_label: String,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct DashboardTokensView {
    pub today_label: String,
    pub today_cost_label: Option<String>,
    pub week_label: String,
    pub week_cost_label: Option<String>,
    pub month_label: String,
    pub month_cost_label: Option<String>,
    pub bars: Vec<TokenBarView>,
    pub average_label: String,
    pub providers: Vec<TokenShareView>,
    /// No tokens at all this week.
    pub empty: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DiskView {
    pub label: String,
    pub read_label: String,
    pub write_label: String,
    pub temp_label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DashboardAgentsView {
    pub working: u32,
    pub waiting: u32,
}

/// One limit of a CLI's plan on the dashboard (E180).
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct CliLimitWindowView {
    /// "Session (5h)", "Weekly", "Today".
    pub label: String,
    /// How much of the limit went, from 0 to 1. None when the limit is not known.
    pub used: Option<f64>,
    /// "62% used", "30% used · 2.5M tokens", "312 of 1,000 requests" or "40 requests".
    pub used_label: String,
    /// "38% left", when the limit is known.
    pub left_label: Option<String>,
    pub tone: GaugeTone,
    /// When it starts again on the phone's clock: "Resets today at 14:40", or "Reset since".
    pub reset_label: Option<String>,
    /// How long until then: "in 3h 12m".
    pub reset_in_label: Option<String>,
    /// What a screen reader says for the limit.
    pub description: String,
}

/// A coding CLI's plan limits and what it spent, on the dashboard (E180).
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct CliLimitView {
    pub provider_id: String,
    pub name: String,
    /// The provider's colour, or a stand-in when it is too dark to show on a dark card.
    pub color: String,
    pub plan: Option<String>,
    pub state: LimitState,
    /// "Estimate", "Out of date" or "Unavailable". None for the account's own current numbers.
    pub state_label: Option<String>,
    /// Why the numbers are not current, or what an estimate assumed.
    pub note: Option<String>,
    /// "1.2M today".
    pub today_label: String,
    /// "8.4M this week".
    pub week_label: String,
    pub windows: Vec<CliLimitWindowView>,
}

/// The dashboard the device screen opens on (E179).
#[derive(Debug, Clone, Default, PartialEq, uniffi::Record)]
pub struct DashboardScreen {
    /// Nothing has come yet.
    pub loading: bool,
    /// Set when the computer runs a Runova without the dashboard, asking to update it.
    pub outdated: Option<String>,
    pub hero: Option<DashboardHeroView>,
    pub gauges: Vec<GaugeView>,
    /// Each core's load, from 0 to 1.
    pub cores: Vec<f64>,
    pub trends: Vec<TrendView>,
    pub network: Option<DashboardNetworkView>,
    pub tokens: Option<DashboardTokensView>,
    pub disks: Vec<DiskView>,
    pub agents: Option<DashboardAgentsView>,
    /// Each coding CLI's plan limits (E180).
    pub limits: Vec<CliLimitView>,
}

/// One account on this phone (E118).
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AccountItem {
    pub id: i64,
    /// The display name, or the email when there is none.
    pub name: String,
    pub email: String,
    /// One or two letters for the avatar.
    pub initials: String,
    /// Which of the six avatar colours, steady for the account.
    pub tone: u8,
    /// The account in use.
    pub active: bool,
    /// Its session ended: tapping it goes to the sign-in screen for it.
    pub needs_sign_in: bool,
    /// "In use", or how long ago it was.
    pub last_used: String,
}

/// What a push carrying `tag` says it is for, kept where a notification extension can read it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PushLabelView {
    pub tag: String,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, uniffi::Record)]
pub struct AccountsView {
    /// In the order they were added.
    pub items: Vec<AccountItem>,
    /// The sign-in screen is up over the account in use, to add another.
    pub adding: bool,
    /// The account being switched to, until it has started.
    pub switching: Option<AccountItem>,
    /// The account the sign-in screen asks to have signed in again.
    pub reauth: Option<AccountItem>,
    /// Empty while the phone holds one account: its pushes need no name.
    pub push_labels: Vec<PushLabelView>,
}

/// Asked before anything hard to undo.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ConfirmView {
    pub title: String,
    pub detail: String,
    pub action: String,
    pub danger: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum, serde::Serialize, serde::Deserialize)]
pub enum GitGroup {
    Conflict,
    Staged,
    Unstaged,
    Untracked,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitFileView {
    pub path: String,
    pub orig_path: Option<String>,
    pub group: GitGroup,
    pub status: String,
    pub conflict: Option<String>,
    pub additions: Option<u32>,
    pub deletions: Option<u32>,
    pub binary: bool,
    /// The last part of the path, shown large.
    #[uniffi(default = "")]
    pub name: String,
    /// Where it sits, shown under the name. None at the top of the repository.
    #[uniffi(default = None)]
    pub folder: Option<String>,
    /// M, A, D, R, C, T, ! for a conflict, or U for a new file, as on the desktop.
    #[uniffi(default = "")]
    pub letter: String,
    /// What the letter means, for a screen reader: "Modified", "Renamed from lib/old.ts".
    #[uniffi(default = "")]
    pub status_label: String,
    pub tone: GitTone,
    /// Part of the selection being acted on.
    #[uniffi(default = false)]
    pub selected: bool,
}

/// The colour a change is tinted with, the same buckets the desktop uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, uniffi::Enum)]
pub enum GitTone {
    #[default]
    Neutral,
    Primary,
    Success,
    Warning,
    Danger,
}

/// What can be done to changed files from the phone.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum GitFileAction {
    Stage,
    Unstage,
    Discard,
}

/// One heading of the changes list.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitGroupView {
    pub group: GitGroup,
    /// "Conflicts", "Staged", "Changes" or "Untracked".
    pub title: String,
    pub count: u32,
    /// Stage or unstage the whole group; none for conflicts.
    pub action: Option<GitFileAction>,
    /// "Stage all" or "Unstage all".
    pub action_label: Option<String>,
    /// Its changes can be thrown away (asks first).
    pub can_discard: bool,
}

/// Which part of the Git section is on show.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Default, uniffi::Enum, serde::Serialize, serde::Deserialize,
)]
pub enum GitTab {
    #[default]
    Changes,
    History,
    Branches,
    PullRequest,
}

/// Files picked by a long press, all from one group.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitSelectionView {
    pub group: GitGroup,
    pub paths: Vec<String>,
    pub count: u32,
    /// "2 files selected".
    pub label: String,
    /// What the selection can have done to it, in the order to show.
    pub actions: Vec<GitFileAction>,
}

/// A discard that can still be put back, for a few minutes.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitUndoView {
    pub label: String,
    pub token: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitStateView {
    pub is_repo: bool,
    pub branch: Option<String>,
    pub detached: bool,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub has_remote: bool,
    pub operation: Option<String>,
    pub files: Vec<GitFileView>,
    pub truncated: bool,
    /// "GitHub" or "GitLab", where the project's code lives.
    pub host_name: String,
    /// "Pull request" or "Merge request".
    pub change_label: String,
    /// The headings of the changes list, in order, only those with files.
    #[uniffi(default = [])]
    pub groups: Vec<GitGroupView>,
    /// "Sync", "Push 3", "Pull 1" or "Publish".
    #[uniffi(default = "")]
    pub sync_label: String,
    /// What the sync button would do, or how the branch stands: "1 to push, 2 to pull".
    #[uniffi(default = "")]
    pub sync_detail: String,
    #[uniffi(default = false)]
    pub can_sync: bool,
    #[uniffi(default = 0)]
    pub staged_count: u32,
    /// "Commit 2 files".
    #[uniffi(default = "")]
    pub commit_label: String,
    /// "A merge is in progress", while one is.
    #[uniffi(default = None)]
    pub operation_label: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum DiffLineKind {
    Hunk,
    Context,
    Added,
    Removed,
    /// A conflict marker line (`<<<<<<<`, `=======`, `>>>>>>>`), in a file in conflict.
    Marker,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DiffLineView {
    pub kind: DiffLineKind,
    pub text: String,
    /// The line's number in the old version, for a line that is in it.
    #[uniffi(default = None)]
    pub old_line: Option<u32>,
    /// The line's number in the new version, for a line that is in it.
    #[uniffi(default = None)]
    pub new_line: Option<u32>,
    /// Which hunk the line is in, counted from 0. The hunk's own header line has it too.
    #[uniffi(default = None)]
    pub hunk: Option<u32>,
    /// Picked for a line action.
    #[uniffi(default = false)]
    pub selected: bool,
}

/// One hunk of a diff, for its band and for moving from one to the next.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DiffHunkView {
    pub index: u32,
    /// Where its header is in the diff's lines.
    pub line: u32,
    /// "Lines 12 to 15", or "Old line 40" for a hunk that only takes lines away.
    pub title: String,
    /// What git says the hunk is in, such as a function's name.
    pub context: Option<String>,
    pub additions: u32,
    pub deletions: u32,
    /// Every changed line in it is picked.
    pub selected: bool,
}

/// One side of a changed picture.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitImageSideView {
    pub bytes: Vec<u8>,
    /// "12 KB".
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitImageDiffView {
    /// What the picture was, or nothing for a new one.
    pub before: Option<GitImageSideView>,
    /// What it is now, or nothing when it was deleted.
    pub after: Option<GitImageSideView>,
    /// A side is too big to send to a phone.
    pub too_large: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitDiffView {
    pub path: String,
    pub group: GitGroup,
    pub loading: bool,
    pub binary: bool,
    pub too_large: bool,
    pub lines: Vec<DiffLineView>,
    #[uniffi(default = "")]
    pub name: String,
    #[uniffi(default = None)]
    pub folder: Option<String>,
    /// The file's name before a rename.
    #[uniffi(default = None)]
    pub orig_path: Option<String>,
    #[uniffi(default = 0)]
    pub additions: u32,
    #[uniffi(default = 0)]
    pub deletions: u32,
    #[uniffi(default = [])]
    pub hunks: Vec<DiffHunkView>,
    /// What a hunk or the picked lines can have done to them.
    #[uniffi(default = [])]
    pub actions: Vec<GitFileAction>,
    /// Lines can be picked one by one.
    #[uniffi(default = false)]
    pub can_pick: bool,
    /// "3 lines picked", while some are.
    #[uniffi(default = None)]
    pub selection_label: Option<String>,
    #[uniffi(default = false)]
    pub hide_whitespace: bool,
    /// Long lines wrap instead of scrolling sideways.
    #[uniffi(default = false)]
    pub wrap: bool,
    /// "2 of 5", the file's place in its group.
    #[uniffi(default = "")]
    pub position: String,
    #[uniffi(default = false)]
    pub has_previous: bool,
    #[uniffi(default = false)]
    pub has_next: bool,
    /// A picture's two sides, for a picture.
    #[uniffi(default = None)]
    pub image: Option<GitImageDiffView>,
    /// Something to know about the diff on show, such as why lines can't be picked.
    #[uniffi(default = None)]
    pub note: Option<String>,
    /// The versions the lines were read from, handed back with a line action.
    #[uniffi(default = None)]
    pub original_id: Option<String>,
    #[uniffi(default = None)]
    pub modified_id: Option<String>,
    /// The commit this file is read from, when it is history rather than a change: read only.
    #[uniffi(default = None)]
    pub commit: Option<String>,
}

/// One commit in a list of history.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitCommitRowView {
    pub hash: String,
    pub short_hash: String,
    pub subject: String,
    pub author: String,
    /// "3h ago", "2d ago".
    pub when: String,
    pub tags: Vec<String>,
    /// It has more than one parent.
    pub merge: bool,
}

/// Commits a day over the last 12 weeks, oldest first, as a strip of squares.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitActivityView {
    /// How busy each day was, 0 for none up to 4 for the busiest, oldest day first.
    pub levels: Vec<u8>,
    /// "24 commits in the last 12 weeks".
    pub label: String,
}

/// A branch's history, a page at a time.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct GitHistoryView {
    pub branch: String,
    /// It is the branch that is checked out.
    pub current: bool,
    pub loading: bool,
    pub loading_more: bool,
    pub commits: Vec<GitCommitRowView>,
    /// More commits can be read.
    pub more: bool,
    pub activity: Option<GitActivityView>,
    /// Why the history could not be read.
    pub problem: Option<String>,
}

/// One file a commit touched.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitCommitFileView {
    pub path: String,
    pub name: String,
    pub folder: Option<String>,
    pub orig_path: Option<String>,
    /// M, A, D, R, C or T.
    pub status: String,
    pub additions: u32,
    pub deletions: u32,
    pub binary: bool,
}

/// A commit, or a stash, opened in full.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct GitCommitView {
    pub hash: String,
    /// "Commit c0ffee1", or the stash's message.
    pub title: String,
    pub short_hash: String,
    pub subject: String,
    pub body: String,
    pub author: String,
    pub email: String,
    /// "3h ago".
    pub when: String,
    /// "1 Dec 2026 at 10:04", as the author's clock read.
    pub date: String,
    /// Short ids of the parents.
    pub parents: Vec<String>,
    pub tags: Vec<String>,
    pub files: Vec<GitCommitFileView>,
    pub additions: u32,
    pub deletions: u32,
    /// "3 files changed".
    pub files_label: String,
    /// The commit touched more files than were sent.
    pub truncated: bool,
    pub loading: bool,
    /// The stash's ref, when this is a stash: what pop, apply and drop take.
    pub stash: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitBranchView {
    pub name: String,
    pub current: bool,
    pub local: bool,
    /// On the remote too.
    #[uniffi(default = false)]
    pub remote: bool,
    /// The branch the project counts as its main one.
    #[uniffi(default = false)]
    pub is_default: bool,
    /// What it tracks, as `origin/main`.
    #[uniffi(default = None)]
    pub upstream: Option<String>,
    #[uniffi(default = 0)]
    pub ahead: u32,
    #[uniffi(default = 0)]
    pub behind: u32,
    /// Its upstream was deleted on the remote.
    #[uniffi(default = false)]
    pub gone: bool,
    /// The folder of another worktree that has it checked out.
    #[uniffi(default = None)]
    pub worktree: Option<String>,
    /// How it stands, in a line: "origin/main · 2 to push" or "Only on the remote".
    #[uniffi(default = "")]
    pub detail: String,
}

/// Branches under one heading of the branch list: pinned, on this computer, or only on the remote.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitBranchGroupView {
    pub title: String,
    pub branches: Vec<GitBranchView>,
}

/// A linked worktree of the project, by the name of its folder.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitWorktreeView {
    pub id: String,
    pub folder: String,
    /// Its branch, or "Detached".
    pub title: String,
    pub branch: Option<String>,
    pub base: Option<String>,
    pub missing: bool,
    pub locked: bool,
    /// "2 changes · 3 ahead of main · 1 behind", or why there is nothing to say.
    pub detail: String,
    /// It has a branch and a base to merge into, and a folder to merge from.
    pub can_merge: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitStashView {
    pub reference: String,
    pub message: String,
    /// The stash's own commit, to open it. Missing from older desktops.
    #[uniffi(default = None)]
    pub hash: Option<String>,
    /// The commit holding its untracked files, when it has any.
    #[uniffi(default = None)]
    pub untracked_hash: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct GitScreen {
    pub state: Option<GitStateView>,
    pub loading: bool,
    pub diff: Option<GitDiffView>,
    pub branches: Vec<GitBranchView>,
    pub stashes: Vec<GitStashView>,
    pub tab: GitTab,
    #[uniffi(default = None)]
    pub selection: Option<GitSelectionView>,
    #[uniffi(default = None)]
    pub undo: Option<GitUndoView>,
    /// "Syncing", "Pulling" and the like, while the computer works on it.
    #[uniffi(default = None)]
    pub working: Option<String>,
    #[uniffi(default = None)]
    pub history: Option<GitHistoryView>,
    /// A commit or a stash opened from the history or the stash list.
    #[uniffi(default = None)]
    pub commit: Option<GitCommitView>,
    /// What the branch list is searched for.
    #[uniffi(default = "")]
    pub branch_query: String,
    /// The branches that match the search, under their headings. Empty groups are left out.
    #[uniffi(default = [])]
    pub branch_groups: Vec<GitBranchGroupView>,
    #[uniffi(default = [])]
    pub worktrees: Vec<GitWorktreeView>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum RemotePhase {
    Requesting,
    WaitingForApproval,
    Connecting,
    Securing,
    NeedsPassword,
    Live,
    Failed,
}

/// The screen of a computer on show. The pixels themselves never come through here.
#[derive(Clone, PartialEq, Eq, uniffi::Record)]
pub struct RemoteView {
    pub system_id: i64,
    pub system_name: String,
    pub phase: RemotePhase,
    pub error: Option<String>,
    /// The computer also takes its unattended-access password.
    pub can_use_password: bool,
    /// Only the background agent is answering, so this is the sign-in screen or an idle desktop.
    pub agent: bool,
    pub width: u32,
    pub height: u32,
    pub direct: Option<bool>,
    pub safety_code: Option<String>,
    /// Text the computer sent to this phone's clipboard, until it is dealt with.
    pub clipboard: Option<String>,
    pub note: Option<String>,
}

/// Written by hand so a view printed for debugging can not carry clipboard text.
impl std::fmt::Debug for RemoteView {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RemoteView")
            .field("system_id", &self.system_id)
            .field("phase", &self.phase)
            .field("error", &self.error)
            .field("width", &self.width)
            .field("height", &self.height)
            .field("direct", &self.direct)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum StudioRenderState {
    Queued,
    Running,
    Done,
    Failed,
    Stopped,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum StudioStepState {
    Todo,
    Active,
    Done,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StudioVideoItemView {
    pub id: String,
    pub title: String,
    pub detail: String,
    pub pinned: bool,
    pub missing: bool,
    pub render_label: Option<String>,
    pub render_state: Option<StudioRenderState>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StudioLanguageView {
    pub code: String,
    pub name: String,
    pub native: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StudioStyleView {
    pub id: String,
    pub name: String,
    pub summary: String,
    /// `#RRGGBB`, background first.
    pub colors: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct StudioComposerView {
    pub languages: Vec<StudioLanguageView>,
    pub styles: Vec<StudioStyleView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StudioStepView {
    pub label: String,
    pub detail: String,
    pub state: StudioStepState,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StudioSceneView {
    pub id: String,
    pub number: u32,
    pub title: String,
    pub narration: String,
    pub duration_label: String,
    pub animated: bool,
    pub can_animate: bool,
    /// The key to ask `studio_thumbnail` with, once `thumbnail_ready`.
    pub thumbnail: Option<String>,
    pub thumbnail_ready: bool,
    pub voiced: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StudioRunView {
    pub id: String,
    pub title: String,
    pub detail: String,
    pub lines: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StudioChangeField {
    pub label: String,
    pub before: String,
    pub after: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StudioChangeView {
    pub title: String,
    pub fields: Vec<StudioChangeField>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StudioProposalView {
    pub generation_id: String,
    pub summary: String,
    pub changes: Vec<StudioChangeView>,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct StudioRenderView {
    pub id: String,
    pub file_name: String,
    pub state: StudioRenderState,
    pub label: String,
    pub percent: Option<f64>,
    pub can_cancel: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StudioRenderSheetView {
    pub loading: bool,
    pub quality: String,
    pub summary: Option<String>,
    pub warnings: Vec<String>,
    pub problems: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct StudioVideoView {
    pub loading: bool,
    pub id: String,
    pub title: String,
    pub aspect: String,
    pub quality: String,
    pub can_undo: bool,
    pub undo_label: Option<String>,
    pub steps: Vec<StudioStepView>,
    pub scenes: Vec<StudioSceneView>,
    pub problem: Option<String>,
    pub run: Option<StudioRunView>,
    pub proposal: Option<StudioProposalView>,
    pub renders: Vec<StudioRenderView>,
    pub animating_all: bool,
    pub animate_all_label: Option<String>,
    pub can_ask: bool,
    pub can_render: bool,
    pub render_sheet: Option<StudioRenderSheetView>,
}

#[derive(Debug, Clone, Default, PartialEq, uniffi::Record)]
pub struct StudioScreen {
    pub loading: bool,
    pub note: Option<String>,
    pub videos: Vec<StudioVideoItemView>,
    pub composer: Option<StudioComposerView>,
    pub video: Option<StudioVideoView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitTagOptionView {
    pub kind: String,
    pub tag: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitTagSuggestionView {
    pub tag: String,
    pub reason: Option<String>,
    pub message: String,
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitTagChannelView {
    pub channel: String,
    pub label: String,
    pub options: Vec<GitTagOptionView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitTagsView {
    pub loading: bool,
    pub latest: Option<String>,
    pub commits_label: String,
    pub has_remote: bool,
    pub recent: Vec<String>,
    pub channels: Vec<GitTagChannelView>,
    pub suggesting: bool,
    pub suggestion: Option<GitTagSuggestionView>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum GitAiKind {
    Commit,
    Branch,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitAiView {
    pub kind: GitAiKind,
    pub loading: bool,
    /// The answer, until the field has taken it.
    pub text: Option<String>,
    pub note: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct GitToolsScreen {
    pub tags: Option<GitTagsView>,
    pub ai: Option<GitAiView>,
    /// The conflicted file the AI is working on.
    pub resolving: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum AutoFixTone {
    Working,
    Attention,
    Done,
    Failed,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AutoFixSessionView {
    pub id: String,
    pub workflow_id: i64,
    pub title: String,
    pub phase_label: String,
    pub tone: AutoFixTone,
    pub message: Option<String>,
    pub timeline: Vec<String>,
    /// The terminal of the agent at work, to follow it.
    pub agent_session: Option<String>,
    pub can_stop: bool,
    pub can_retry: bool,
    pub can_commit: bool,
    pub can_dismiss: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PromptModelView {
    pub value: String,
    pub label: String,
    pub tier: Option<String>,
    pub efforts: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PromptTargetView {
    pub id: String,
    pub name: String,
    pub models: Vec<PromptModelView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PromptTemplateView {
    pub id: String,
    pub name: String,
    pub prompt_type: String,
    pub target_ai: String,
    pub content: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PromptHistoryView {
    pub id: String,
    pub raw_input: String,
    pub meta: String,
    pub prompt_type: String,
    pub target_ai: String,
    pub content: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PromptScheduledView {
    pub id: String,
    pub summary: String,
    pub when_label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PromptOptionsView {
    pub types: Vec<String>,
    pub targets: Vec<PromptTargetView>,
    pub default_target: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct PromptsScreen {
    pub options: Option<PromptOptionsView>,
    pub generating: bool,
    /// A freshly written prompt, until the field has taken it.
    pub result: Option<String>,
    pub error: Option<String>,
    pub templates: Vec<PromptTemplateView>,
    pub history: Vec<PromptHistoryView>,
    pub scheduled: Vec<PromptScheduledView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StudioVoiceEngineView {
    pub id: String,
    pub label: String,
    pub problem: Option<String>,
    pub locked: bool,
    pub local: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StudioVoiceOptionView {
    pub label: String,
    pub reference: String,
    pub non_commercial: bool,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct StudioVoiceView {
    pub loading: bool,
    pub engines: Vec<StudioVoiceEngineView>,
    pub engine: Option<String>,
    pub voices: Vec<StudioVoiceOptionView>,
    pub voice: Option<String>,
    pub price_label: Option<String>,
    pub usd: f64,
    pub cost_known: bool,
    pub scene_count: u32,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct StudioNarrationView {
    pub job_id: String,
    pub label: String,
    pub percent: Option<f64>,
    pub running: bool,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct StudioClipView {
    pub id: String,
    pub label: String,
    pub detail: String,
    /// Where it starts and how much of the film it covers, from 0 to 1.
    pub left: f64,
    pub width: f64,
    pub start: f64,
    pub duration: f64,
    pub gain: f64,
    pub has_fades: bool,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct StudioTrackView {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub muted: bool,
    pub locked: bool,
    pub clips: Vec<StudioClipView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StudioMediaView {
    pub hash: String,
    pub name: String,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct StudioTimelineView {
    pub loading: bool,
    pub seq: i64,
    pub length_label: String,
    pub tracks: Vec<StudioTrackView>,
    pub truncated: bool,
    pub music: Vec<StudioMediaView>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum StudioDownloadState {
    Running,
    Done,
    Failed,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct StudioDownloadView {
    pub job_id: String,
    pub file_name: String,
    pub size_label: String,
    pub percent: f64,
    pub state: StudioDownloadState,
    /// The file on this phone, once it is all here.
    pub path: Option<String>,
    pub error: Option<String>,
    /// It uses a voice licensed for non-commercial use only.
    pub non_commercial: bool,
}

#[derive(Debug, Clone, Default, PartialEq, uniffi::Record)]
pub struct StudioToolsScreen {
    pub voice: Option<StudioVoiceView>,
    pub narration: Option<StudioNarrationView>,
    pub timeline: Option<StudioTimelineView>,
    pub download: Option<StudioDownloadView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitPrInfoView {
    pub number: u32,
    /// "#12" on GitHub, "!12" on GitLab.
    pub number_label: String,
    pub title: String,
    pub url: String,
    pub state_label: String,
    pub review_label: Option<String>,
    pub meta: String,
    pub unresolved_label: Option<String>,
    pub checks_failed: bool,
    /// The branch it comes from.
    #[uniffi(default = "")]
    pub head: String,
    /// The branch it merges into.
    #[uniffi(default = "")]
    pub base: String,
    /// Failed first, then running, then the rest.
    #[uniffi(default = [])]
    pub checks: Vec<GitPrCheckView>,
    /// "1 failed · 1 running · 4 passed", or "No checks".
    #[uniffi(default = "")]
    pub checks_label: String,
    #[uniffi(default = [])]
    pub open_threads: Vec<GitPrThreadView>,
    #[uniffi(default = [])]
    pub resolved_threads: Vec<GitPrThreadView>,
    /// "2 open · 1 resolved", or empty with no threads.
    #[uniffi(default = "")]
    pub threads_label: String,
    /// What stops a merge outright: a draft, conflicts, or one that isn't open.
    #[uniffi(default = [])]
    pub blockers: Vec<String>,
    /// What the host may still refuse a merge for: failing checks or a missing review.
    #[uniffi(default = [])]
    pub warnings: Vec<String>,
    /// The ways of merging the project allows.
    #[uniffi(default = [])]
    pub methods: Vec<GitPrMethodView>,
    /// Still open, so it can be readied or merged.
    #[uniffi(default = false)]
    pub is_open: bool,
    #[uniffi(default = false)]
    pub can_mark_ready: bool,
    #[uniffi(default = false)]
    pub can_merge: bool,
    /// Merged, with its branch still checked out here.
    #[uniffi(default = false)]
    pub can_clean_up: bool,
    /// Why cleaning up after a merge can't run yet: changes that a branch switch would carry.
    #[uniffi(default = None)]
    pub cleanup_note: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum GitPrCheckState {
    Failed,
    Running,
    Passed,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitPrCheckView {
    pub name: String,
    pub state: GitPrCheckState,
    pub url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitPrCommentView {
    pub author: String,
    pub body: String,
    /// "3h ago".
    pub ago: String,
}

/// A review thread on a line of a file, or on the file as a whole.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitPrThreadView {
    pub id: String,
    /// "src/cart.ts · line 12", or just the path.
    pub place: String,
    pub resolved: bool,
    /// The code it was written on has changed since.
    pub outdated: bool,
    pub comments: Vec<GitPrCommentView>,
}

/// One way of merging: squash, a merge commit, or rebase.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitPrMethodView {
    /// What the computer is sent: `squash`, `merge` or `rebase`.
    pub key: String,
    /// "Squash and merge".
    pub label: String,
    /// "All commits become one commit on main".
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitPrStepView {
    /// "Merge on GitHub", "Switch to main", "Pull main", "Delete feat/cart".
    pub label: String,
    pub ok: bool,
    pub message: String,
}

/// How a merge, or the cleanup after one, went, step by step.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitPrMergeResultView {
    /// "Merged", "Merged, but the cleanup stopped", "Not merged" or "Cleaned up".
    pub title: String,
    pub merged: bool,
    pub ok: bool,
    pub steps: Vec<GitPrStepView>,
    /// Merged on the host, but a step after it failed.
    pub can_retry_cleanup: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitPrSuggestionView {
    pub title: String,
    pub body: String,
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitPrView {
    pub loading: bool,
    /// "Pull request" or "Merge request".
    pub title: String,
    /// "Open on GitHub" or "Open on GitLab".
    pub open_label: String,
    /// "Open pull request" or "Open merge request".
    pub create_label: String,
    /// "Finish on GitHub" or "Finish on GitLab".
    pub finish_label: String,
    pub branch_label: String,
    pub base: String,
    pub ahead_label: String,
    pub dirty: bool,
    pub can_create: bool,
    pub note: Option<String>,
    pub pr: Option<GitPrInfoView>,
    pub suggesting: bool,
    /// Written by the AI, until the form has taken it.
    pub suggestion: Option<GitPrSuggestionView>,
    pub reviewing: bool,
    /// Written by the AI, until the editor has taken it.
    pub review: Option<String>,
    pub review_note: Option<String>,
    /// With no GitHub CLI, the page that finishes opening it.
    pub fallback_url: Option<String>,
    pub error: Option<String>,
    /// A merge or a cleanup on its way.
    #[uniffi(default = false)]
    pub merging: bool,
    /// What the last merge or cleanup did, until it is put away.
    #[uniffi(default = None)]
    pub merge_result: Option<GitPrMergeResultView>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum GitVersionState {
    Running,
    Done,
    Failed,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitVersionFileView {
    pub path: String,
    pub detail: String,
    pub kept: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GitVersionView {
    pub request_id: String,
    pub tag: String,
    pub state: GitVersionState,
    pub lines: Vec<String>,
    pub files: Vec<GitVersionFileView>,
    pub warning: Option<String>,
    pub error: Option<String>,
    /// The CLI committed by itself, so there is nothing left to review here.
    pub committed: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct GitMoreScreen {
    pub pr: Option<GitPrView>,
    pub version: Option<GitVersionView>,
}

/// One thing the person can choose to have sealed.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct EncryptionItemView {
    pub item: String,
    pub label: String,
    pub detail: String,
    pub enabled: bool,
    pub can_change: bool,
}

/// A passkey sign-in on its way (E115).
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PasskeySignInView {
    /// The id to answer with. Empty until the server has given a challenge.
    pub challenge_id: String,
    /// The WebAuthn request options as JSON. Show the platform's passkey prompt once this is set,
    /// once per challenge.
    pub options_json: Option<String>,
}

/// A sign-in with Google's or Apple's own sheet on its way (E117).
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ProviderSignInView {
    /// `google` or `apple`.
    pub provider: String,
    /// What the sheet must put in the ID token. Show the sheet once this is set, once per nonce.
    pub nonce: Option<String>,
    /// Google's web client id, which Credential Manager asks for. None for Apple.
    pub client_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct QrSignInView {
    /// The digits both screens show. None until the server has taken the code.
    pub match_code: Option<String>,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct EncryptionScreen {
    pub items: Vec<EncryptionItemView>,
    /// Why the switches can't be turned on.
    pub note: Option<String>,
    /// What went back to normal after a downgrade.
    pub warning: Option<String>,
    pub footnote: String,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct AppView {
    pub auth: AuthState,
    pub hub_connected: bool,
    pub systems: Vec<SystemView>,
    pub systems_loading: bool,
    pub connection: Option<ConnectionView>,
    /// The projects in use, which every screen picks from.
    pub projects: Vec<ProjectView>,
    /// The projects put away in the archive.
    pub archived_projects: Vec<ProjectView>,
    pub project_list: ProjectListView,
    pub projects_loading: bool,
    pub selected_project: Option<String>,
    /// The CLIs screen, worked out again from `terminals` before every publish.
    pub cli_list: CliListView,
    pub terminals: Vec<TerminalItem>,
    pub terminals_loading: bool,
    pub terminal: Option<TerminalView>,
    pub terminal_processes: Vec<TerminalProcessView>,
    pub git: GitScreen,
    pub status: StatusScreen,
    /// The dashboard the device screen opens on (E179).
    pub dashboard: DashboardScreen,
    pub vault: VaultScreen,
    pub deploy: DeployScreen,
    pub cloudflare: CloudflareScreen,
    pub monitoring: MonitoringScreen,
    pub errors: ErrorsScreen,
    pub pipelines: PipelinesScreen,
    pub account: AccountScreen,
    pub notifications: NotificationsScreen,
    pub remote: Option<RemoteView>,
    /// The code to compare with the one the computer shows while it asks about this phone.
    pub phone_fingerprint: Option<String>,
    /// Something asked for is still being done on the computer.
    pub busy: bool,
    /// That it worked, for a moment.
    pub notice: Option<String>,
    pub confirm: Option<ConfirmView>,
    pub error: Option<String>,
    /// This install has not been through the welcome pages yet.
    pub show_intro: bool,
    pub app_version: String,
    pub studio: StudioScreen,
    pub git_tools: GitToolsScreen,
    pub auto_fix: Vec<AutoFixSessionView>,
    pub prompts: PromptsScreen,
    pub studio_tools: StudioToolsScreen,
    pub git_more: GitMoreScreen,
    /// None until the server has answered, and on a server too old to.
    pub encryption: Option<EncryptionScreen>,
    /// A scanned QR sign-in on its way. None the rest of the time.
    pub qr_sign_in: Option<QrSignInView>,
    /// A passkey sign-in on its way. None the rest of the time.
    pub passkey_sign_in: Option<PasskeySignInView>,
    /// A sign-in with Google's or Apple's own sheet on its way. None the rest of the time.
    pub provider_sign_in: Option<ProviderSignInView>,
    /// Set to the provider when its sign-in must finish in the browser (two-step sign-in is on):
    /// open the browser sign-in with that provider once, each time this becomes set.
    pub continue_in_browser: Option<String>,
    /// The app lock (E106). While `lock.locked`, nothing else is drawn.
    pub lock: LockScreen,
    /// Settings for the app lock, from the Account tab.
    pub passcode: PasscodeSettingsScreen,
    /// Recovery phrases scanned from a computer (E108).
    pub recovery_phrases: RecoveryPhrasesScreen,
    /// Files sent from the phone to a computer (E113).
    pub send: SendScreen,
    /// Files sent to the phone (E114).
    pub receive: ReceiveScreen,
    /// The accounts on this phone (E118).
    pub accounts: AccountsView,
    /// The account in use is the demo (E119): made-up data, and nothing done is kept.
    pub demo: bool,
    /// The plan and its tasks (E124).
    pub tasks: TasksScreen,
    /// Teams of agents on the connected computer (E170).
    pub teams: TeamsScreen,
    /// The boards of the account's teams (E144).
    pub boards: BoardsScreen,
    /// One project's page and the projects to switch to (E178).
    pub project_page: crate::project_page::ProjectPageView,
    /// The phone's own one-time codes (E183).
    pub codes: crate::authenticator::view::CodesScreen,
}

impl AppView {
    pub(crate) fn starting() -> Self {
        Self {
            auth: AuthState::Starting,
            hub_connected: false,
            systems: Vec::new(),
            systems_loading: false,
            connection: None,
            projects: Vec::new(),
            archived_projects: Vec::new(),
            project_list: ProjectListView::default(),
            projects_loading: false,
            selected_project: None,
            cli_list: CliListView::default(),
            terminals: Vec::new(),
            terminals_loading: false,
            terminal: None,
            terminal_processes: Vec::new(),
            git: GitScreen::default(),
            status: StatusScreen::default(),
            dashboard: DashboardScreen::default(),
            vault: VaultScreen::default(),
            deploy: DeployScreen::default(),
            cloudflare: CloudflareScreen::default(),
            monitoring: MonitoringScreen::default(),
            errors: ErrorsScreen::default(),
            boards: BoardsScreen::default(),
            project_page: Default::default(),
            codes: Default::default(),
            pipelines: PipelinesScreen::default(),
            account: AccountScreen::default(),
            notifications: NotificationsScreen::default(),
            remote: None,
            phone_fingerprint: None,
            busy: false,
            notice: None,
            confirm: None,
            error: None,
            show_intro: false,
            app_version: String::new(),
            studio: StudioScreen::default(),
            git_tools: GitToolsScreen::default(),
            auto_fix: Vec::new(),
            prompts: PromptsScreen::default(),
            studio_tools: StudioToolsScreen::default(),
            git_more: GitMoreScreen::default(),
            encryption: None,
            qr_sign_in: None,
            passkey_sign_in: None,
            provider_sign_in: None,
            continue_in_browser: None,
            lock: LockScreen::default(),
            passcode: PasscodeSettingsScreen::default(),
            recovery_phrases: RecoveryPhrasesScreen::default(),
            send: SendScreen::default(),
            receive: ReceiveScreen::default(),
            accounts: AccountsView::default(),
            demo: false,
            tasks: TasksScreen::default(),
            teams: TeamsScreen::default(),
        }
    }
}

pub use crate::app_lock_view::*;
pub use crate::cloudflare_view::*;
pub use crate::process_evidence::{
    ProcessEvidenceItemView, ProcessEvidenceScreen, ProcessLineView,
};
pub use crate::receive_view::*;
pub use crate::recovery_phrases_view::*;
pub use crate::send_view::*;
pub use crate::ssh_guard::{
    SshAddressView, SshBlockView, SshGuardScreen, SshSignInView, SshTileView, SshUserView,
};
pub use crate::tasks_view::*;
pub use crate::teams_view::*;
pub use crate::traffic_view::*;

#[uniffi::export(with_foreign)]
pub trait ViewListener: Send + Sync {
    fn on_view(&self, view: AppView);
}
