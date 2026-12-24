//! What native code draws of boards, and the one intent it sends back (E144).
//!
//! Texts are ready to show. Colors are names (`green` to `gray`, and the backgrounds), which each
//! phone has the paint for, and a picture is a key for `Engine::board_picture`.

use super::calendar::{LaneBy, TimelineScale};
use super::logic::BoardFilter;
use super::markdown::TextBlock;
use super::rules::RuleRole;
use super::time::DueState;
use crate::view::MessageFileView;

#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Default, uniffi::Enum, serde::Serialize, serde::Deserialize,
)]
pub enum BoardsPlace {
    #[default]
    Home,
    Work,
    Search,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, uniffi::Enum)]
pub enum BoardViewKind {
    #[default]
    Board,
    Table,
    Calendar,
    Timeline,
    Dashboard,
}

/// How a date is colored.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum DueTone {
    Done,
    Overdue,
    Soon,
    Plain,
}

impl From<DueState> for DueTone {
    fn from(state: DueState) -> Self {
        match state {
            DueState::Done => Self::Done,
            DueState::Overdue => Self::Overdue,
            DueState::Soon => Self::Soon,
            DueState::Later => Self::Plain,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DueChip {
    pub text: String,
    pub tone: DueTone,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PersonChip {
    pub id: i64,
    pub name: String,
    pub initials: String,
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct LabelView {
    pub id: i64,
    /// Its color's name when it has none of its own.
    pub name: String,
    pub own_name: String,
    pub color: String,
}

/// A value to pick, such as a color, a list or a sort.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChoiceView {
    pub value: String,
    pub label: String,
    pub color: Option<String>,
    /// The heading it is under, where there are many.
    pub group: String,
}

// ---- Home, my work and search

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BoardTileView {
    pub id: i64,
    pub name: String,
    pub team: String,
    pub background: String,
    pub picture: Option<String>,
    pub detail: String,
    pub private: bool,
    pub starred: bool,
    pub template: bool,
    /// A private board of a team the person owns and was not added to: it can be taken over.
    pub only_name: bool,
    pub can_manage: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BoardSectionView {
    pub title: String,
    pub boards: Vec<BoardTileView>,
    /// Whether they can be put in another order here (`BoardIntent::ArrangeBoards`).
    pub movable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BoardTeamView {
    pub id: i64,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BoardTemplateView {
    pub key: String,
    pub name: String,
    pub about: String,
    pub background: String,
}

/// A card found by a search, or one that is somebody's, with where it is.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CardRowView {
    pub card_id: i64,
    pub board_id: i64,
    /// Set for a checklist item, whose text `title` is.
    pub item_id: Option<i64>,
    pub title: String,
    pub detail: String,
    pub background: String,
    pub done: bool,
    pub due: Option<DueChip>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WorkGroupView {
    pub label: String,
    pub late: bool,
    pub rows: Vec<CardRowView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SearchHintView {
    pub insert: String,
    pub label: String,
    pub on: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, uniffi::Record)]
pub struct CardSearchView {
    pub query: String,
    pub busy: bool,
    /// What was found for `query`, or none before a search.
    pub total_label: Option<String>,
    pub rows: Vec<CardRowView>,
    pub more: bool,
    pub hints: Vec<SearchHintView>,
}

// ---- A board

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CardTileView {
    pub id: i64,
    pub number: i64,
    pub title: String,
    pub done: bool,
    /// On its way to the server. It can not be opened until it is there.
    pub saving: bool,
    pub template: bool,
    pub cover_color: Option<String>,
    pub picture: Option<String>,
    pub labels: Vec<LabelView>,
    pub due: Option<DueChip>,
    pub described: bool,
    pub comments: u32,
    pub files: u32,
    /// "Sending 2 files", while files picked with a new card go up.
    pub sending: Option<String>,
    pub votes: u32,
    /// "1/3"
    pub checklist: Option<String>,
    pub checklist_done: bool,
    /// "Priority: High", for the fields that show on a card.
    pub fields: Vec<String>,
    pub people: Vec<PersonChip>,
    /// Everything on it in one sentence, for a screen reader.
    pub spoken: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BoardListView {
    pub id: i64,
    pub name: String,
    pub color: Option<String>,
    /// "3", or "3/5" with a limit.
    pub count: String,
    pub over_limit: bool,
    pub wip_limit: Option<u32>,
    pub cards: Vec<CardTileView>,
    pub saving: bool,
}

/// A card the website did not take, to go on writing where the person was.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ReturnedCardView {
    pub list_id: i64,
    pub title: String,
    pub description: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BoardPersonView {
    pub person: PersonChip,
    /// "Admin of the board", "Owner of the team".
    pub role: String,
    /// The board role they were given: `admin`, `member`, `viewer`, or none.
    pub board_role: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BoardFieldView {
    pub id: i64,
    pub name: String,
    /// `text`, `number`, `checkbox`, `date` or `select`.
    pub kind: String,
    pub kind_label: String,
    pub options: Vec<ChoiceView>,
    pub on_card: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BoardButtonView {
    pub id: i64,
    pub name: String,
    pub color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TableRowView {
    pub card: CardTileView,
    pub list: String,
    pub list_color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BoardTableView {
    pub rows: Vec<TableRowView>,
    /// The column it is sorted by, and the ones it can be.
    pub sort: String,
    pub down: bool,
    pub sorts: Vec<ChoiceView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CalendarBarView {
    pub card_id: i64,
    pub title: String,
    pub color: Option<String>,
    pub late: bool,
    pub done: bool,
    pub row: u32,
    /// Places in the week, 0 to 6.
    pub from: u32,
    pub to: u32,
    pub starts: bool,
    pub ends: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CalendarDayView {
    pub day: i32,
    pub number: String,
    /// "Sunday, December 13, 2026, 2 cards"
    pub spoken: String,
    pub in_month: bool,
    pub today: bool,
    pub picked: bool,
    /// How many of its cards have no bar because there was no room.
    pub hidden: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CalendarWeekView {
    pub days: Vec<CalendarDayView>,
    pub bars: Vec<CalendarBarView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BoardCalendarView {
    pub title: String,
    pub weeks: Vec<CalendarWeekView>,
    pub picked: i32,
    pub picked_title: String,
    pub picked_cards: Vec<CardTileView>,
    /// Cards that could be put on the picked day.
    pub undated: Vec<CardTileView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TimelineBarView {
    pub card_id: i64,
    pub title: String,
    pub spoken: String,
    pub color: Option<String>,
    pub late: bool,
    pub done: bool,
    pub from: i32,
    pub days: u32,
    pub row: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TimelineLaneView {
    pub id: i64,
    pub name: String,
    pub color: Option<String>,
    pub rows: u32,
    pub bars: Vec<TimelineBarView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TimelineTickView {
    /// Days from the first one of the timeline.
    pub at: u32,
    pub days: u32,
    pub label: String,
}

/// Everything in it counts in days from its first.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BoardTimelineView {
    pub days: u32,
    pub today: u32,
    /// The weekday of the first day, 0 for Sunday, to shade the weekends.
    pub first_weekday: u32,
    pub by: LaneBy,
    pub scale: TimelineScale,
    pub months: Vec<TimelineTickView>,
    pub ticks: Vec<TimelineTickView>,
    pub lanes: Vec<TimelineLaneView>,
    pub undated_label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StatRowView {
    pub name: String,
    pub color: Option<String>,
    pub open: u32,
    pub done: u32,
    pub overdue: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WeekStatView {
    pub label: String,
    pub done: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BoardDashboardView {
    pub open: u32,
    pub open_detail: String,
    pub overdue: u32,
    pub soon: u32,
    pub done: u32,
    pub done_detail: String,
    pub lists: Vec<StatRowView>,
    pub people: Vec<StatRowView>,
    pub labels: Vec<StatRowView>,
    pub weeks: Vec<WeekStatView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BoardActivityView {
    pub id: i64,
    pub actor: PersonChip,
    pub text: String,
    pub when: String,
    pub card_id: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, uniffi::Record)]
pub struct HistoryView {
    pub loading: bool,
    pub entries: Vec<BoardActivityView>,
    pub more: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, uniffi::Record)]
pub struct BoardArchiveView {
    pub loading: bool,
    pub lists: Vec<ChoiceView>,
    pub cards: Vec<CardTileView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BoardRuleView {
    pub id: i64,
    pub name: String,
    pub sentence: String,
    pub enabled: bool,
    /// "Ran 4 times, last today 17:00", or what is wrong with it.
    pub detail: String,
    pub broken: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ReadyRuleView {
    pub name: String,
    pub sentence: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum RuleFieldKind {
    /// One of `options`.
    Choice,
    Text,
    LongText,
    Number,
    /// "09:00"
    Time,
    /// One on each line.
    Lines,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RuleFieldView {
    pub key: String,
    pub label: String,
    pub kind: RuleFieldKind,
    pub value: String,
    pub options: Vec<ChoiceView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RulePartView {
    pub role: RuleRole,
    pub index: u32,
    pub kind: String,
    pub label: String,
    /// Whether a condition is turned around. None for the other two.
    pub not: Option<bool>,
    pub fields: Vec<RuleFieldView>,
    pub problem: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RuleEditorView {
    /// None for a new one.
    pub id: Option<i64>,
    pub name: String,
    pub sentence: String,
    pub trigger: RulePartView,
    pub conditions: Vec<RulePartView>,
    pub actions: Vec<RulePartView>,
    pub triggers: Vec<ChoiceView>,
    pub condition_kinds: Vec<ChoiceView>,
    pub action_kinds: Vec<ChoiceView>,
    /// Said once saving was tried.
    pub problem: Option<String>,
    pub saving: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RuleRunView {
    pub text: String,
    pub when: String,
    pub failed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, uniffi::Record)]
pub struct BoardRulesView {
    pub loading: bool,
    pub rules: Vec<BoardRuleView>,
    pub ready: Vec<ReadyRuleView>,
    pub editor: Option<RuleEditorView>,
    /// What one of them did, when its log is open.
    pub runs_of: Option<i64>,
    pub runs: Vec<RuleRunView>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, uniffi::Record)]
pub struct BoardShareView {
    pub loading: bool,
    pub on: bool,
    /// The server only says it when it makes the link.
    pub url: Option<String>,
    pub detail: String,
}

/// What is open over a board.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum BoardPanel {
    Activity,
    Archive,
    Rules,
    Share,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct BoardView {
    pub id: i64,
    pub name: String,
    pub description: String,
    pub team: String,
    pub background: String,
    pub picture: Option<String>,
    pub private: bool,
    pub template: bool,
    pub closed: bool,
    pub starred: bool,
    pub watching: bool,
    pub shared: bool,
    pub can_write: bool,
    pub can_manage: bool,
    pub kind: BoardViewKind,
    pub filter: BoardFilter,
    pub filter_count: u32,
    /// "4 of 20 cards", while a filter is on.
    pub shown_label: Option<String>,
    pub lists: Vec<BoardListView>,
    /// Files and pictures that go with the card being written.
    pub new_card_files: Vec<MessageFileView>,
    pub returned_card: Option<ReturnedCardView>,
    pub labels: Vec<LabelView>,
    pub people: Vec<BoardPersonView>,
    pub fields: Vec<BoardFieldView>,
    pub buttons: Vec<BoardButtonView>,
    pub table: Option<BoardTableView>,
    pub calendar: Option<BoardCalendarView>,
    pub timeline: Option<BoardTimelineView>,
    pub dashboard: Option<BoardDashboardView>,
    pub panel: Option<BoardPanel>,
    pub history: HistoryView,
    pub archive: BoardArchiveView,
    pub rules: BoardRulesView,
    pub share: BoardShareView,
}

// ---- A card

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CheckItemView {
    pub id: i64,
    pub text: String,
    pub done: bool,
    pub person: Option<PersonChip>,
    pub due: Option<DueChip>,
    pub due_date: String,
    pub due_time: String,
    pub saving: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChecklistView {
    pub id: i64,
    pub name: String,
    pub progress: String,
    pub percent: u32,
    pub items: Vec<CheckItemView>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AttachmentView {
    pub id: i64,
    pub name: String,
    pub detail: String,
    /// The address of a link. A file has none.
    pub url: Option<String>,
    pub picture: Option<String>,
    pub is_cover: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ReactionView {
    pub name: String,
    pub emoji: String,
    pub label: String,
    pub count: u32,
    pub mine: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CommentView {
    pub id: i64,
    pub author: PersonChip,
    /// "2h ago, edited"
    pub when: String,
    pub blocks: Vec<TextBlock>,
    /// The text as it goes into a field.
    pub text: String,
    /// Those that were given. The rest are in `BoardsScreen::reactions`.
    pub reactions: Vec<ReactionView>,
    pub can_edit: bool,
    pub can_delete: bool,
    pub saving: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RelationView {
    pub card_id: i64,
    pub board_id: i64,
    /// "Blocks", "Is blocked by", "Goes with"
    pub kind: String,
    pub title: String,
    pub detail: String,
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CardFieldView {
    pub field: BoardFieldView,
    pub value: String,
    pub shown: Option<String>,
}

/// Someone else changed the same text first.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TextConflictView {
    pub title: bool,
    pub mine: String,
    pub theirs: String,
}

/// The dates of a card as its sheet has them.
#[derive(Debug, Clone, PartialEq, Eq, Default, uniffi::Record)]
pub struct CardDatesView {
    pub start_date: String,
    pub due_date: String,
    pub due_time: String,
    pub remind_minutes: Option<i64>,
    pub repeat_unit: Option<String>,
    pub repeat_every: u32,
    /// "2 hours before", "Every 2 weeks"
    pub remind_label: Option<String>,
    pub repeat_label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CardView {
    pub id: i64,
    pub board_id: i64,
    pub loading: bool,
    /// Why it can not be shown: it is gone, or there is no connection.
    pub problem: Option<String>,
    pub tile: Option<CardTileView>,
    /// "#12 in To do, made by Mia"
    pub about: String,
    pub list_id: i64,
    pub archived: bool,
    pub can_write: bool,
    pub description: String,
    pub blocks: Vec<TextBlock>,
    pub dates: CardDatesView,
    pub location: String,
    pub fields: Vec<CardFieldView>,
    pub checklists: Vec<ChecklistView>,
    pub attachments: Vec<AttachmentView>,
    pub relations: Vec<RelationView>,
    pub comments: Vec<CommentView>,
    pub more_comments: bool,
    pub voted: bool,
    pub watching: bool,
    pub on_it: bool,
    pub buttons: Vec<BoardButtonView>,
    pub history: Option<HistoryView>,
    pub conflict: Option<TextConflictView>,
    /// A file is going up, by its name.
    pub uploading: Option<String>,
}

/// Where a card or a list can go: a board and its lists, once they are read.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MoveTargetView {
    pub board_id: i64,
    pub lists: Vec<ChoiceView>,
}

/// A file that was fetched, to be taken with `Engine::take_board_file`.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BoardFileView {
    pub serial: u64,
    pub name: String,
    pub mime: String,
}

#[derive(Debug, Clone, PartialEq, Default, uniffi::Record)]
pub struct BoardsScreen {
    pub place: BoardsPlace,
    pub loading: bool,
    /// The home could not be read, and why.
    pub problem: Option<String>,
    /// Something is being sent that the person waits for.
    pub busy: bool,
    pub sections: Vec<BoardSectionView>,
    /// Closed boards, once asked for.
    pub closed: Option<Vec<BoardTileView>>,
    /// Teams the person may make a board in.
    pub teams: Vec<BoardTeamView>,
    pub has_teams: bool,
    pub templates: Vec<BoardTemplateView>,
    pub work: Option<Vec<WorkGroupView>>,
    pub search: CardSearchView,
    /// `off`, `hourly` or `instant`, once read.
    pub emails: Option<String>,
    pub board: Option<BoardView>,
    /// The open board is on its way, or could not be read, and why.
    pub board_loading: bool,
    pub board_problem: Option<String>,
    pub card: Option<CardView>,
    /// The board of the open card, when the card was opened from elsewhere and not from it.
    pub card_board: Option<BoardView>,
    pub move_target: Option<MoveTargetView>,
    /// Cards found to link to the open one.
    pub found: Vec<CardRowView>,
    pub file: Option<BoardFileView>,
    /// Keys of pictures that are here, for `Engine::board_picture`.
    pub pictures: Vec<String>,
    /// What an import left out, to read once.
    pub import_notes: Option<Vec<String>>,
    pub colors: Vec<ChoiceView>,
    pub backgrounds: Vec<ChoiceView>,
    pub reactions: Vec<ReactionView>,
    pub reminders: Vec<ChoiceView>,
    pub repeats: Vec<ChoiceView>,
    pub field_kinds: Vec<ChoiceView>,
    pub list_sorts: Vec<ChoiceView>,
}

/// Where a card or a row goes: first, or right after another.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum PutAt {
    Top,
    Bottom,
    After { id: i64 },
}

/// Everything a person can do with boards. What it is about is the open board and the open card
/// unless it says otherwise.
#[derive(Debug, Clone, PartialEq, uniffi::Enum)]
pub enum BoardIntent {
    // Home
    Open {
        place: BoardsPlace,
    },
    Reload,
    OpenBoard {
        id: i64,
    },
    LeaveBoard,
    LoadTemplates,
    LoadClosed,
    CreateBoard {
        team_id: i64,
        name: String,
        private: bool,
        background: String,
        template: Option<String>,
    },
    StarBoard {
        id: i64,
        on: bool,
    },
    /// The boards of one section in the order they should be. The others keep their places.
    ArrangeBoards {
        ids: Vec<i64>,
    },
    ClaimBoard {
        id: i64,
    },
    ReopenBoard {
        id: i64,
    },
    DeleteBoard {
        id: i64,
    },
    LoadEmails,
    SetEmails {
        choice: String,
    },
    DismissImportNotes,
    // Work and search
    Search {
        query: String,
    },
    SearchHint {
        insert: String,
    },
    SearchMore,
    // The board
    ShowView {
        kind: BoardViewKind,
    },
    Filter {
        filter: BoardFilter,
    },
    SortTable {
        by: String,
    },
    ShowMonth {
        by: i32,
    },
    ShowToday,
    PickDay {
        day: i32,
    },
    ShowLanes {
        by: LaneBy,
        scale: TimelineScale,
    },
    ShowPanel {
        panel: Option<BoardPanel>,
    },
    MoreHistory,
    EditBoard {
        name: String,
        description: String,
    },
    SetBackground {
        name: String,
    },
    RemovePicture,
    SetPrivate {
        on: bool,
    },
    SetTemplate {
        on: bool,
    },
    WatchBoard {
        on: bool,
    },
    CloseBoard,
    CopyBoard {
        name: String,
        team_id: i64,
        cards: bool,
    },
    SetMember {
        user_id: i64,
        role: Option<String>,
    },
    PressBoardButton {
        id: i64,
    },
    ShareBoard {
        on: bool,
    },
    ExportBoard {
        csv: bool,
    },
    // Lists
    AddList {
        name: String,
    },
    EditList {
        id: i64,
        name: String,
        color: Option<String>,
        wip_limit: Option<u32>,
    },
    MoveList {
        id: i64,
        to: PutAt,
    },
    MoveListToBoard {
        id: i64,
        board_id: i64,
    },
    CopyList {
        id: i64,
    },
    SortList {
        id: i64,
        by: String,
    },
    MoveAllCards {
        id: i64,
        to_list: i64,
    },
    ArchiveAllCards {
        id: i64,
    },
    ArchiveList {
        id: i64,
        on: bool,
    },
    DeleteList {
        id: i64,
    },
    // Labels and fields
    AddLabel {
        name: String,
        color: String,
    },
    EditLabel {
        id: i64,
        name: String,
        color: String,
    },
    DeleteLabel {
        id: i64,
    },
    AddField {
        name: String,
        kind: String,
        options: Vec<String>,
        on_card: bool,
    },
    EditField {
        id: i64,
        name: String,
        options: Vec<ChoiceView>,
        on_card: bool,
    },
    DeleteField {
        id: i64,
    },
    // Rules
    StartRule {
        ready: Option<u32>,
    },
    EditRule {
        id: i64,
    },
    CancelRule,
    NameRule {
        name: String,
    },
    PickRuleKind {
        role: RuleRole,
        index: u32,
        kind: String,
    },
    AddRulePart {
        role: RuleRole,
    },
    RemoveRulePart {
        role: RuleRole,
        index: u32,
    },
    SetRuleField {
        role: RuleRole,
        index: u32,
        key: String,
        value: String,
    },
    TurnCondition {
        index: u32,
        not: bool,
    },
    SaveRule,
    EnableRule {
        id: i64,
        on: bool,
    },
    DeleteRule {
        id: i64,
    },
    ShowRuns {
        id: Option<i64>,
    },
    // Cards, from anywhere
    /// The first line of `title` is the title, and lines after it start the description. The files
    /// of `BoardView::new_card_files` go on the card once the website has it.
    AddCard {
        list_id: i64,
        title: String,
        description: String,
        top: bool,
    },
    /// Takes a file off the card being written.
    DropNewCardFile {
        id: String,
    },
    /// The words of `BoardView::returned_card` are on screen again. Its files come back with this.
    TakeReturnedCard,
    OpenCard {
        id: i64,
    },
    LeaveCard,
    CompleteCard {
        id: i64,
        done: bool,
    },
    MoveCard {
        id: i64,
        list_id: i64,
        to: PutAt,
    },
    PutOnDay {
        id: i64,
        day: i32,
    },
    ArchiveCard {
        id: i64,
        on: bool,
    },
    DeleteCard {
        id: i64,
    },
    CopyCard {
        id: i64,
        title: String,
        list_id: i64,
    },
    LabelCard {
        id: i64,
        label_id: i64,
        on: bool,
    },
    AssignCard {
        id: i64,
        user_id: i64,
        on: bool,
    },
    /// Reads the lists of a board to move something to.
    LoadTarget {
        board_id: i64,
    },
    MoveCardToBoard {
        id: i64,
        list_id: i64,
    },
    // The open card
    SaveTitle {
        text: String,
    },
    SaveDescription {
        text: String,
    },
    /// Ends a conflict: with the text to keep, or without one to leave theirs.
    Resolve {
        text: Option<String>,
    },
    SetDates {
        start_date: String,
        due_date: String,
        due_time: String,
        remind_minutes: Option<i64>,
        repeat_unit: Option<String>,
        repeat_every: u32,
    },
    SetCover {
        color: Option<String>,
    },
    SetCoverFile {
        attachment_id: i64,
    },
    SetLocation {
        text: String,
    },
    SetCardTemplate {
        on: bool,
    },
    SetField {
        field_id: i64,
        value: Option<String>,
    },
    VoteCard {
        on: bool,
    },
    WatchCard {
        on: bool,
    },
    PressCardButton {
        id: i64,
    },
    AddChecklist {
        name: String,
    },
    RenameChecklist {
        id: i64,
        name: String,
    },
    DeleteChecklist {
        id: i64,
    },
    AddItem {
        checklist_id: i64,
        text: String,
    },
    TickItem {
        id: i64,
        on: bool,
    },
    EditItem {
        id: i64,
        text: String,
    },
    AssignItem {
        id: i64,
        user_id: Option<i64>,
    },
    DateItem {
        id: i64,
        date: String,
        time: String,
    },
    MoveItem {
        id: i64,
        to: PutAt,
    },
    ItemToCard {
        id: i64,
    },
    DeleteItem {
        id: i64,
    },
    AddComment {
        text: String,
    },
    EditComment {
        id: i64,
        text: String,
    },
    DeleteComment {
        id: i64,
    },
    React {
        comment_id: i64,
        name: String,
        on: bool,
    },
    MoreComments,
    AddLink {
        url: String,
        name: String,
    },
    RenameAttachment {
        id: i64,
        name: String,
    },
    DeleteAttachment {
        id: i64,
    },
    FetchAttachment {
        id: i64,
    },
    FindCards {
        query: String,
    },
    /// `kind` is `relates`, `blocks` or `blocked-by`.
    Relate {
        card_id: i64,
        kind: String,
    },
    Unrelate {
        card_id: i64,
    },
    ShowCardHistory {
        on: bool,
    },
}
