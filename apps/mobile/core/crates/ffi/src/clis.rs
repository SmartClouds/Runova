//! The CLIs screen: the computer's terminals, searched, narrowed to one status and put in the
//! order chosen. `draw` works `AppView::cli_list` out again before every publish, so a change to
//! the terminals, the projects or the chosen project shows up without anyone asking for it.

use crate::agents::StartedDto;
use crate::engine::{Done, Engine, Runner, Task};
use crate::labels::ago_label;
use crate::view::{
    AgentState, AppView, CliChoiceView, CliFilter, CliFilterView, CliGroupView, CliListView,
    CliRowView, CliSort, CliSortView, NewCliView, ProjectView, TerminalItem,
};
use runova_rpc::RpcError;
use serde::Deserialize;
use serde_json::json;
use std::time::{SystemTime, UNIX_EPOCH};

/// The tabs in the order they show, All first.
const FILTERS: [CliFilter; 7] = [
    CliFilter::All,
    CliFilter::NeedsInput,
    CliFilter::Working,
    CliFilter::Done,
    CliFilter::Idle,
    CliFilter::Exited,
    CliFilter::Shells,
];
const SORTS: [CliSort; 4] = [
    CliSort::Status,
    CliSort::Project,
    CliSort::Newest,
    CliSort::Name,
];
/// The CLIs the desktop knows, by the names it gives them.
const KNOWN_CLIS: &[(&str, &str)] = &[
    ("claude-code", "Claude Code"),
    ("claude", "Claude Code"),
    ("codex-cli", "Codex"),
    ("codex", "Codex"),
    ("gemini-cli", "Gemini CLI"),
    ("gemini", "Gemini CLI"),
    ("cursor-cli", "Cursor"),
    ("copilot-cli", "GitHub Copilot"),
    ("grok-cli", "Grok"),
    ("muse-code", "Muse Code"),
    ("opencode", "OpenCode"),
    ("openclaude", "OpenClaude"),
    ("freebuff-cli", "FreeBuff"),
    ("qwen-cli", "Qwen Code"),
    ("aider", "Aider"),
    ("goose", "Goose"),
    ("cline-cli", "Cline"),
    ("continue-cli", "Continue"),
    ("pi", "Pi"),
];
const SHELL: &str = "Shell";
const NO_PROJECT: &str = "No project";
const TOO_OLD: &str = "Update Runova on this computer to start CLIs from here.";
const UNREADABLE: &str = "This computer sent something this version of the app can't read.";
const NONE_INSTALLED: &str =
    "No AI CLI is installed on this computer. Install one from Runova there first.";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChoiceDto {
    id: String,
    name: String,
    is_default: bool,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

pub(crate) fn status_label(status: AgentState) -> &'static str {
    match status {
        AgentState::NeedsInput => "Needs input",
        AgentState::Working => "Working",
        AgentState::Done => "Done",
        AgentState::Idle => "Idle",
        AgentState::Exited => "Exited",
    }
}

fn filter_label(filter: CliFilter) -> &'static str {
    match filter {
        CliFilter::All => "All",
        CliFilter::NeedsInput => status_label(AgentState::NeedsInput),
        CliFilter::Working => status_label(AgentState::Working),
        CliFilter::Done => status_label(AgentState::Done),
        CliFilter::Idle => status_label(AgentState::Idle),
        CliFilter::Exited => status_label(AgentState::Exited),
        CliFilter::Shells => "Shells",
    }
}

fn sort_label(sort: CliSort) -> &'static str {
    match sort {
        CliSort::Status => "Status",
        CliSort::Project => "Project",
        CliSort::Newest => "Newest",
        CliSort::Name => "Name",
    }
}

/// What to say when a filter alone leaves nothing.
fn empty_filter(filter: CliFilter) -> &'static str {
    match filter {
        CliFilter::All => "No CLIs here.",
        CliFilter::NeedsInput => "No CLI needs your input right now.",
        CliFilter::Working => "No CLI is working right now.",
        CliFilter::Done => "No CLI has finished yet.",
        CliFilter::Idle => "No CLI is idle.",
        CliFilter::Exited => "No CLI has exited.",
        CliFilter::Shells => "No plain terminals are open.",
    }
}

fn filter_of(status: Option<AgentState>) -> CliFilter {
    match status {
        Some(AgentState::NeedsInput) => CliFilter::NeedsInput,
        Some(AgentState::Working) => CliFilter::Working,
        Some(AgentState::Done) => CliFilter::Done,
        Some(AgentState::Idle) => CliFilter::Idle,
        Some(AgentState::Exited) => CliFilter::Exited,
        None => CliFilter::Shells,
    }
}

/// Where a status stands in the list: what wants the person first, a plain shell last.
fn urgency(status: Option<AgentState>) -> usize {
    FILTERS
        .iter()
        .position(|f| *f == filter_of(status))
        .unwrap_or(FILTERS.len())
}

/// The desktop's name for a CLI, or one made from its id: `my-tool-cli` reads "My tool".
pub(crate) fn kind_label(cli_id: Option<&str>) -> String {
    let Some(id) = cli_id.map(str::trim).filter(|id| !id.is_empty()) else {
        return SHELL.to_owned();
    };
    if let Some((_, name)) = KNOWN_CLIS.iter().find(|(known, _)| *known == id) {
        return (*name).to_owned();
    }
    let words = id
        .strip_suffix("-cli")
        .unwrap_or(id)
        .replace(['-', '_'], " ");
    let mut chars = words.trim().chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => SHELL.to_owned(),
    }
}

fn project_name<'a>(projects: &'a [ProjectView], id: Option<&str>) -> Option<&'a str> {
    let id = id?;
    projects
        .iter()
        .find(|p| p.id == id)
        .map(|p| p.name.as_str())
}

/// "Shop · Claude Code", or the CLI alone with no project to name.
pub(crate) fn detail_of(project: Option<&str>, kind: &str) -> String {
    match project {
        Some(project) => format!("{project} \u{b7} {kind}"),
        None => kind.to_owned(),
    }
}

fn row_of(
    item: &TerminalItem,
    projects: &[ProjectView],
    name_project: bool,
    now: i64,
) -> CliRowView {
    let kind = kind_label(item.cli_id.as_deref());
    let project = project_name(projects, item.project_id.as_deref()).map(str::to_owned);
    CliRowView {
        session_id: item.session_id.clone(),
        title: item.title.clone(),
        detail: detail_of(project.as_deref().filter(|_| name_project), &kind),
        kind_label: kind,
        project_name: project,
        status: item.status,
        status_label: item.status.map(|s| status_label(s).to_owned()),
        started_label: ago_label(now.saturating_sub(item.created_at)),
    }
}

fn matches(row: &CliRowView, query: &str) -> bool {
    query.is_empty()
        || row.title.to_lowercase().contains(query)
        || row.kind_label.to_lowercase().contains(query)
        || row
            .project_name
            .as_ref()
            .is_some_and(|p| p.to_lowercase().contains(query))
}

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

fn clis(n: usize) -> String {
    format!("{n} {}", if n == 1 { "CLI" } else { "CLIs" })
}

struct Entry {
    row: CliRowView,
    created_at: i64,
}

fn newest_first(a: &Entry, b: &Entry) -> std::cmp::Ordering {
    b.created_at
        .cmp(&a.created_at)
        .then_with(|| a.row.session_id.cmp(&b.row.session_id))
}

fn group(title: String, status: Option<AgentState>, rows: Vec<Entry>) -> CliGroupView {
    CliGroupView {
        title: Some(title),
        status,
        count_label: rows.len().to_string(),
        rows: rows.into_iter().map(|e| e.row).collect(),
    }
}

fn arrange(mut entries: Vec<Entry>, sort: CliSort) -> Vec<CliGroupView> {
    let mut groups = match sort {
        CliSort::Status => {
            entries.sort_by(|a, b| {
                urgency(a.row.status)
                    .cmp(&urgency(b.row.status))
                    .then_with(|| newest_first(a, b))
            });
            let mut groups: Vec<(Option<AgentState>, Vec<Entry>)> = Vec::new();
            for entry in entries {
                match groups.last_mut() {
                    Some((status, rows)) if *status == entry.row.status => rows.push(entry),
                    _ => groups.push((entry.row.status, vec![entry])),
                }
            }
            groups
                .into_iter()
                .map(|(status, rows)| {
                    group(filter_label(filter_of(status)).to_owned(), status, rows)
                })
                .collect()
        }
        CliSort::Project => {
            let key = |e: &Entry| e.row.project_name.as_ref().map(|p| p.to_lowercase());
            entries.sort_by(|a, b| {
                // Named projects by name, and the CLIs with none at the end.
                match (key(a), key(b)) {
                    (Some(x), Some(y)) => x.cmp(&y),
                    (Some(_), None) => std::cmp::Ordering::Less,
                    (None, Some(_)) => std::cmp::Ordering::Greater,
                    (None, None) => std::cmp::Ordering::Equal,
                }
                .then_with(|| newest_first(a, b))
            });
            let mut groups: Vec<(Option<String>, Vec<Entry>)> = Vec::new();
            for entry in entries {
                match groups.last_mut() {
                    Some((name, rows)) if *name == entry.row.project_name => rows.push(entry),
                    _ => groups.push((entry.row.project_name.clone(), vec![entry])),
                }
            }
            groups
                .into_iter()
                .map(|(name, rows)| {
                    group(name.unwrap_or_else(|| NO_PROJECT.to_owned()), None, rows)
                })
                .collect()
        }
        CliSort::Newest => {
            entries.sort_by(newest_first);
            vec![group(String::new(), None, entries)]
        }
        CliSort::Name => {
            entries.sort_by(|a, b| {
                a.row
                    .title
                    .to_lowercase()
                    .cmp(&b.row.title.to_lowercase())
                    .then_with(|| newest_first(a, b))
            });
            vec![group(String::new(), None, entries)]
        }
    };
    groups.retain(|g| !g.rows.is_empty());
    // One group needs no heading over it.
    if groups.len() == 1 {
        groups[0].title = None;
    }
    groups
}

/// Works the CLIs screen out again from the terminals and what is chosen.
pub(crate) fn draw(view: &mut AppView) {
    draw_at(view, now_ms());
}

fn draw_at(view: &mut AppView, now: i64) {
    let chosen_project = view.selected_project.as_deref();
    let list = &mut view.cli_list;
    list.project_name = project_name(&view.projects, chosen_project).map(str::to_owned);
    list.can_start = list.project_name.is_some();
    // The choices belong to one project, so they go when it does.
    list.new_cli = list
        .new_cli
        .take()
        .filter(|n| list.can_start && chosen_project == Some(n.project_id.as_str()));
    let pile: Vec<&TerminalItem> = view
        .terminals
        .iter()
        .filter(|t| chosen_project.is_none_or(|p| t.project_id.as_deref() == Some(p)))
        .collect();
    let waiting = pile
        .iter()
        .filter(|t| t.status == Some(AgentState::NeedsInput))
        .count();
    list.attention_label = match waiting {
        0 => None,
        1 => Some("1 CLI needs your input".to_owned()),
        n => Some(format!("{n} CLIs need your input")),
    };
    let query = list.query.trim().to_lowercase();
    let found: Vec<Entry> = pile
        .iter()
        .map(|t| Entry {
            row: row_of(t, &view.projects, chosen_project.is_none(), now),
            created_at: t.created_at,
        })
        .filter(|e| matches(&e.row, &query))
        .collect();

    let filter = list.filter;
    list.filters = FILTERS
        .iter()
        .map(|&f| CliFilterView {
            filter: f,
            label: filter_label(f).to_owned(),
            count: count(
                found
                    .iter()
                    .filter(|e| f == CliFilter::All || filter_of(e.row.status) == f)
                    .count(),
            ),
            chosen: f == filter,
        })
        // A tab with nothing under it goes, unless it is the one chosen: it keeps its place.
        .filter(|f| f.filter == CliFilter::All || f.chosen || f.count > 0)
        .collect();
    list.sorts = SORTS
        .iter()
        .map(|&s| CliSortView {
            sort: s,
            label: sort_label(s).to_owned(),
            chosen: s == list.sort,
        })
        .collect();

    let shown: Vec<Entry> = found
        .into_iter()
        .filter(|e| filter == CliFilter::All || filter_of(e.row.status) == filter)
        .collect();
    let shown_count = shown.len();
    list.count_label = match pile.len() {
        0 => None,
        all if shown_count == all => Some(clis(all)),
        all => Some(format!("{shown_count} of {all}")),
    };
    list.no_match = (shown_count == 0 && !pile.is_empty()).then(|| {
        let typed = list.query.trim();
        match (typed.is_empty(), filter) {
            (true, filter) => empty_filter(filter).to_owned(),
            (false, CliFilter::All) => format!("Nothing matches \u{201c}{typed}\u{201d}."),
            (false, filter) => format!(
                "Nothing in {} matches \u{201c}{typed}\u{201d}.",
                filter_label(filter)
            ),
        }
    });
    list.groups = arrange(shown, list.sort);
}

/// The CLIs screen for the given terminals at a fixed time, for the screen tests of both phones.
#[uniffi::export]
pub fn cli_list_sample(
    terminals: Vec<TerminalItem>,
    projects: Vec<ProjectView>,
    selected_project: Option<String>,
    query: String,
    filter: CliFilter,
    sort: CliSort,
    now_ms: i64,
) -> CliListView {
    let mut view = AppView::starting();
    view.terminals = terminals;
    view.projects = projects;
    view.selected_project = selected_project;
    view.cli_list.query = query;
    view.cli_list.filter = filter;
    view.cli_list.sort = sort;
    draw_at(&mut view, now_ms);
    view.cli_list
}

/// The reason in words, or `None` when the link ended, which has its own message.
fn reason(error: RpcError) -> Option<String> {
    match error {
        RpcError::Closed => None,
        RpcError::Refused { code, .. } if code == "unknown-method" => Some(TOO_OLD.to_owned()),
        error => Some(error.to_string()),
    }
}

/// The open choices, when they are still this project's.
fn choices_of<'a>(view: &'a mut AppView, project: &str) -> Option<&'a mut NewCliView> {
    view.cli_list
        .new_cli
        .as_mut()
        .filter(|n| n.project_id == project)
}

impl Runner {
    fn choose_new_cli(&mut self) {
        let Some(project) = self.view.selected_project.clone() else {
            return;
        };
        let Some(name) = project_name(&self.view.projects, Some(&project)).map(str::to_owned)
        else {
            return;
        };
        self.view.cli_list.new_cli = Some(NewCliView {
            project_id: project.clone(),
            project_name: name,
            loading: true,
            ..NewCliView::default()
        });
        let params = json!({ "projectId": project });
        let failed_project = project.clone();
        self.call_quiet(
            "clis.choices",
            Some(params),
            move |view, found: Vec<ChoiceDto>| {
                if let Some(new_cli) = choices_of(view, &project) {
                    new_cli.loading = false;
                    new_cli.message = found.is_empty().then(|| NONE_INSTALLED.to_owned());
                    new_cli.choices = found
                        .into_iter()
                        .map(|one| CliChoiceView {
                            id: one.id,
                            name: one.name,
                            is_default: one.is_default,
                        })
                        .collect();
                }
            },
            move |view, error| {
                if let Some(new_cli) = choices_of(view, &failed_project) {
                    new_cli.loading = false;
                    new_cli.message = error.and_then(reason);
                }
            },
        );
    }

    fn start_new_cli(&mut self, cli_id: String) {
        let Some(client) = self.client() else {
            return;
        };
        let Some(new_cli) = self.view.cli_list.new_cli.as_mut() else {
            return;
        };
        // One at a time, so a second tap does not start a second CLI.
        if new_cli.starting.is_some() {
            return;
        }
        new_cli.starting = Some(cli_id.clone());
        new_cli.message = None;
        let project = new_cli.project_id.clone();
        let attempt = self.attempt;
        let done = self.done_tx.clone();
        tokio::spawn(async move {
            let params = json!({ "projectId": project, "cliId": cli_id });
            let outcome = client.call("clis.start", Some(params)).await;
            let task: Task =
                Box::new(
                    move |runner| match outcome.map(serde_json::from_value::<StartedDto>) {
                        Ok(Ok(started)) => runner.new_cli_started(&project, &cli_id, started),
                        Ok(Err(_)) => runner.new_cli_failed(&project, Some(UNREADABLE.to_owned())),
                        Err(error) => runner.new_cli_failed(&project, reason(error)),
                    },
                );
            let _ = done.send(Done::Run { attempt, task });
        });
    }

    fn new_cli_started(&mut self, project: &str, cli_id: &str, started: StartedDto) {
        // Someone who has closed the choices since is doing something else: it joins the list.
        if choices_of(&mut self.view, project).is_some_and(|n| n.starting.is_some()) {
            self.view.cli_list.new_cli = None;
            let detail = detail_of(
                project_name(&self.view.projects, Some(project)),
                &kind_label(Some(cli_id)),
            );
            self.open_terminal(started.session_id);
            if let Some(terminal) = self.view.terminal.as_mut() {
                terminal.title = started.title;
                terminal.detail = Some(detail);
            }
        }
        self.load_terminals();
    }

    fn new_cli_failed(&mut self, project: &str, message: Option<String>) {
        match choices_of(&mut self.view, project) {
            Some(new_cli) => {
                new_cli.starting = None;
                new_cli.message = message;
            }
            None if message.is_some() => self.view.error = message,
            None => {}
        }
    }
}

#[uniffi::export]
impl Engine {
    /// Offers the CLIs that can start in the open project.
    pub fn clis_new(&self) {
        self.run(Runner::choose_new_cli);
    }

    /// Starts one of the CLIs offered, and opens it.
    pub fn clis_start(&self, cli_id: String) {
        self.run(move |runner| runner.start_new_cli(cli_id));
    }

    pub fn clis_new_close(&self) {
        self.run(|runner: &mut Runner| runner.view.cli_list.new_cli = None);
    }

    /// What the CLIs search field holds, as typed.
    pub fn clis_search(&self, query: String) {
        self.run(move |runner| runner.view.cli_list.query = query);
    }

    /// Narrows the CLIs to one status, or `All`.
    pub fn clis_filter(&self, filter: CliFilter) {
        self.run(move |runner| runner.view.cli_list.filter = filter);
    }

    pub fn clis_sort(&self, sort: CliSort) {
        self.run(move |runner| runner.view.cli_list.sort = sort);
    }

    /// The CLIs waiting for an answer, with no search left over to hide them.
    pub fn clis_show_waiting(&self) {
        self.run(|runner: &mut Runner| {
            runner.view.cli_list.query.clear();
            runner.view.cli_list.filter = CliFilter::NeedsInput;
        });
    }

    /// Empties the search and goes back to every status.
    pub fn clis_clear_filters(&self) {
        self.run(|runner: &mut Runner| {
            runner.view.cli_list.query.clear();
            runner.view.cli_list.filter = CliFilter::All;
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_known_cli_has_the_desktops_name_and_any_other_one_made_from_its_id() {
        assert_eq!(kind_label(Some("claude-code")), "Claude Code");
        assert_eq!(kind_label(Some("copilot-cli")), "GitHub Copilot");
        assert_eq!(kind_label(Some("my_tool-cli")), "My tool");
        assert_eq!(kind_label(Some("  ")), "Shell");
        assert_eq!(kind_label(None), "Shell");
        assert_eq!(kind_label(Some("-cli")), "Shell");
    }

    #[test]
    fn what_wants_the_person_comes_first_and_a_shell_last() {
        assert!(urgency(Some(AgentState::NeedsInput)) < urgency(Some(AgentState::Working)));
        assert!(urgency(Some(AgentState::Working)) < urgency(Some(AgentState::Done)));
        assert!(urgency(Some(AgentState::Exited)) < urgency(None));
    }

    #[test]
    fn the_list_is_drawn_from_the_terminals_at_the_time_given() {
        let mut view = AppView::starting();
        view.terminals = vec![TerminalItem {
            session_id: "t1".into(),
            title: "Claude".into(),
            project_id: None,
            cli_id: Some("claude-code".into()),
            status: Some(AgentState::Working),
            created_at: 0,
            chat: false,
        }];

        draw_at(&mut view, 3 * 3_600_000);

        let row = &view.cli_list.groups[0].rows[0];
        assert_eq!(row.started_label, "3h ago");
        assert_eq!(row.detail, "Claude Code");
    }

    #[test]
    fn the_sample_draws_what_it_is_given() {
        let item = |id: &str, status| TerminalItem {
            session_id: id.into(),
            title: id.into(),
            project_id: None,
            cli_id: None,
            status,
            created_at: 0,
            chat: false,
        };

        let list = cli_list_sample(
            vec![item("a", Some(AgentState::Done)), item("b", None)],
            Vec::new(),
            None,
            "b".into(),
            CliFilter::All,
            CliSort::Name,
            0,
        );

        assert_eq!(list.count_label.as_deref(), Some("1 of 2"));
        assert_eq!(list.groups[0].rows[0].session_id, "b");
        assert!(
            list.sorts
                .iter()
                .any(|s| s.sort == CliSort::Name && s.chosen)
        );
    }
}
