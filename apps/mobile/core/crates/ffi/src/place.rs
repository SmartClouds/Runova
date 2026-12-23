//! Where the person was, to come back to after the phone was locked, after a while in another app,
//! or after the phone ended the app. The link to a computer is let go in the background, and
//! everything read from it with it, so what is kept is only which screens were open: the tab, the
//! computer, the project and the pages over it. They are opened again one at a time, each once
//! what it is opened from has been read. No text, name of an entry or secret is kept, and an open
//! Vault entry is not reopened.

use crate::boards::view::{BoardIntent, BoardsPlace};
use crate::cloudflare_view::CloudflareTab;
use crate::engine::{Engine, Runner};
use crate::remote::HeldRemote;
use crate::secure::SecureStore;
use crate::traffic_view::{TrafficRange, TrafficTab};
use crate::view::{AuthState, ConnectionPhase, ConnectionView, GitGroup, GitTab};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::time::Duration;
use tokio::time::Instant;

const KEY: &str = "place";
/// Reading a list from a server far away takes a while. After this the person has moved on.
const GIVE_UP_AFTER: Duration = Duration::from_secs(20);
/// A page that ends the app as it opens must not do so at every start.
const MOST_TRIES: u8 = 3;

/// What native code needs before the first view: the tab to start on, and whether the computer
/// that was open opens again.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct SavedPlace {
    pub tab: Option<String>,
    pub on_computer: bool,
}

/// One screen over a tab. In a list, each comes after the one it was opened from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
enum Page {
    Terminal(String),
    GitTab(GitTab),
    /// The history of a branch that is not checked out.
    GitHistory(String),
    GitTags,
    GitCommit(String),
    GitCommitFile(String),
    GitDiff(String, GitGroup),
    Records(String),
    Task(String),
    Provider(String),
    Server(String),
    Logs(String),
    Traffic {
        tab: TrafficTab,
        range: TrafficRange,
        site: Option<String>,
    },
    Attack(i64),
    Dimension(String),
    Ssh,
    Processes,
    Zone(String),
    ZoneTab(CloudflareTab),
    Errors,
    Issue(String, String),
    Run(i64),
    Job(i64),
    TeamRun(String),
    TeamLog(Option<String>),
    TeamTask(String, String),
    Video(String),
}

/// The computer that is open, and where on it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
struct Desk {
    system: i64,
    name: String,
    project: Option<String>,
    all_pipelines: bool,
    pages: Vec<Page>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
struct Place {
    tab: Option<String>,
    boards: BoardsPlace,
    board: Option<i64>,
    card: Option<i64>,
    monitor: Option<String>,
    desk: Option<Desk>,
    /// Starts since the app last went to the background in good order.
    tries: u8,
}

/// Pages still to open again.
struct Reopening {
    pages: VecDeque<Page>,
    until: Instant,
}

#[derive(Default)]
pub(crate) struct PlaceState {
    now: Place,
    /// As it is in the store, `None` when nothing is.
    stored: Option<Place>,
    /// From a cold start until the account has started: the boards are not open again yet.
    starting: bool,
    /// The monitor to open again once it has been read.
    monitor: Option<String>,
    reopening: Option<Reopening>,
    /// The screen of a computer that was on show when the link was let go.
    pub(crate) remote: Option<HeldRemote>,
}

enum Next {
    Open,
    Wait,
    /// It is gone, or what it was opened from is.
    Gone,
}

/// Opens once `found`, and is gone if it is not there when the reading has finished.
fn once(found: bool, still_reading: bool) -> Next {
    match (found, still_reading) {
        (true, _) => Next::Open,
        (false, true) => Next::Wait,
        (false, false) => Next::Gone,
    }
}

fn open_if(there: bool) -> Next {
    once(there, false)
}

impl PlaceState {
    /// What was kept when the app last ran.
    pub(crate) fn load(secure: &dyn SecureStore) -> Self {
        let Some(json) = secure.get(KEY.to_owned()) else {
            return Self::default();
        };
        let mut now: Place = serde_json::from_str(&json).unwrap_or_default();
        if now.tries >= MOST_TRIES {
            now = Place::default();
        }
        now.tries += 1;
        Self {
            monitor: now.monitor.clone(),
            now,
            // Always written again, with the try that this start is.
            stored: Some(Place::default()),
            starting: true,
            ..Self::default()
        }
    }

    pub(crate) fn saved(&self) -> SavedPlace {
        SavedPlace {
            tab: self.now.tab.clone(),
            on_computer: self.now.desk.is_some(),
        }
    }
}

impl Runner {
    /// The app starts signed in: the computer that was open is on show from the first view on.
    pub(crate) fn place_loaded(&mut self) {
        if let Some(desk) = &self.place.now.desk {
            self.return_to = Some(desk.system);
        }
        self.view.monitoring.open = self.place.monitor.clone();
        self.show_returning();
    }

    /// Shows the computer to come back to as being reached, while there is no hub to ask yet.
    pub(crate) fn show_returning(&mut self) {
        let Some(system_id) = self.return_to else {
            return;
        };
        let system_name = match &self.place.now.desk {
            Some(desk) if desk.system == system_id => desk.name.clone(),
            _ => self.system_name(system_id),
        };
        self.view.connection = Some(ConnectionView {
            system_id,
            system_name,
            phase: ConnectionPhase::Requesting,
            safety_code: None,
            direct: None,
            error: None,
        });
    }

    fn system_name(&self, id: i64) -> String {
        self.systems
            .iter()
            .find(|s| s.id == id)
            .map_or_else(String::new, |s| s.name.clone())
    }

    /// The account has started, so what needs no computer can open again.
    pub(crate) fn place_started(&mut self) {
        if !std::mem::take(&mut self.place.starting) {
            return;
        }
        // Something opened since, such as a card from a notification, stays.
        if self.boards.board.is_some() || self.boards.card.is_some() {
            return;
        }
        let Place {
            boards,
            board,
            card,
            ..
        } = self.place.now.clone();
        if boards == BoardsPlace::Work {
            self.boards_act(BoardIntent::Open { place: boards });
        }
        if let Some(id) = board {
            self.boards_act(BoardIntent::OpenBoard { id });
        }
        if let Some(id) = card {
            self.boards_act(BoardIntent::OpenCard { id });
        }
    }

    /// The link to the computer is up again: its project at once, then its pages in turn.
    pub(crate) fn place_connected(&mut self) {
        let Some(desk) = self
            .place
            .now
            .desk
            .clone()
            .filter(|desk| Some(desk.system) == self.return_to)
        else {
            return;
        };
        self.view.pipelines.show_all = desk.all_pipelines;
        if desk.project.is_none() && desk.pages.is_empty() {
            return;
        }
        self.select_project(desk.project);
        if desk.pages.iter().any(|p| matches!(p, Page::Terminal(_))) {
            self.load_terminals();
        }
        self.place.reopening = Some(Reopening {
            pages: desk.pages.into(),
            until: Instant::now() + GIVE_UP_AFTER,
        });
    }

    /// The person went somewhere themselves, so nothing more opens on its own.
    pub(crate) fn place_left(&mut self) {
        self.place.reopening = None;
        self.place.monitor = None;
    }

    /// A tapped notification goes where it is about, not to where the person was. `project` is
    /// the one it names, for when its computer is still being reached.
    pub(crate) fn place_tapped(&mut self) {
        self.place_left();
        self.place.starting = false;
        self.place.remote = None;
        if self.session.is_none()
            && let Some(desk) = self.place.now.desk.as_mut()
        {
            desk.project = None;
            desk.all_pipelines = false;
            desk.pages.clear();
        }
    }

    /// Opens this project once the computer is reached. Nothing without one on its way.
    pub(crate) fn place_project(&mut self, project: String) {
        if let Some(desk) = self.place.now.desk.as_mut() {
            desk.project = Some(project);
        }
    }

    pub(crate) fn place_backgrounded(&mut self) {
        self.place.now.tries = 0;
    }

    /// The link ended, and the pages with it. Those not open again yet stay in the place.
    pub(crate) fn place_disconnected(&mut self) {
        self.place.reopening = None;
    }

    /// Another account takes over, or nobody does. The tab stays, as it does on the screen.
    pub(crate) fn clear_place(&mut self) {
        let old = std::mem::take(&mut self.place);
        self.place.stored = old.stored;
        self.place.now.tab = old.now.tab;
    }

    fn next_for(&self, page: &Page) -> Next {
        let view = &self.view;
        let deploy = &view.deploy;
        let in_project = view.selected_project.is_some();
        match page {
            Page::Terminal(id) => once(
                view.terminals.iter().any(|t| t.session_id == *id),
                view.terminals_loading,
            ),
            Page::GitDiff(path, group) => once(
                view.git
                    .state
                    .as_ref()
                    .is_some_and(|s| s.files.iter().any(|f| f.path == *path && f.group == *group)),
                view.git.state.is_none(),
            ),
            Page::GitCommitFile(path) => match &view.git.commit {
                Some(commit) => once(commit.files.iter().any(|f| f.path == *path), commit.loading),
                None => Next::Gone,
            },
            Page::GitTab(_)
            | Page::GitHistory(_)
            | Page::GitTags
            | Page::GitCommit(_)
            | Page::Records(_)
            | Page::Task(_)
            | Page::Run(_) => open_if(in_project),
            Page::Job(id) => match &view.pipelines.run {
                Some(run) => once(run.jobs.iter().any(|j| j.id == *id), run.loading),
                None => Next::Gone,
            },
            Page::Server(id) => once(
                deploy.servers.iter().any(|s| s.id == *id),
                deploy.servers.is_empty(),
            ),
            Page::Logs(id) => match &deploy.server {
                Some(server) => once(
                    server.containers.iter().any(|c| c.id == *id),
                    server.loading,
                ),
                None => Next::Gone,
            },
            Page::Traffic { .. } | Page::Ssh | Page::Processes => open_if(deploy.server.is_some()),
            Page::Attack(id) => match &deploy.traffic {
                Some(traffic) => once(self.knows_attack(*id), traffic.attacks.loading),
                None => Next::Gone,
            },
            Page::Dimension(_) => open_if(deploy.traffic.is_some()),
            Page::Zone(id) => {
                let accounts = &view.cloudflare.accounts;
                once(
                    self.knows_zone(id),
                    accounts.is_empty() || accounts.iter().any(|a| a.zones_loading),
                )
            }
            Page::ZoneTab(_) => open_if(view.cloudflare.zone.is_some()),
            Page::Issue(..) => match view.errors.open {
                true => once(!view.errors.loading, view.errors.loading),
                false => Next::Gone,
            },
            Page::TeamLog(Some(_)) if view.teams.open_run.is_some() => {
                once(view.teams.run.is_some(), view.teams.run.is_none())
            }
            Page::Video(id) => once(
                view.studio.videos.iter().any(|v| v.id == *id),
                view.studio.videos.is_empty(),
            ),
            Page::Provider(_)
            | Page::Errors
            | Page::TeamRun(_)
            | Page::TeamLog(_)
            | Page::TeamTask(..) => Next::Open,
        }
    }

    fn reopen(&mut self, page: Page) {
        match page {
            Page::Terminal(id) => self.open_terminal(id),
            Page::GitTab(tab) => self.show_git_tab(tab),
            Page::GitHistory(branch) => self.show_history(Some(branch)),
            Page::GitTags => self.open_tags(),
            Page::GitCommit(hash) => self.open_one_commit(hash),
            Page::GitCommitFile(path) => self.open_commit_diff(path),
            Page::GitDiff(path, group) => self.open_diff(path, group),
            Page::Records(kind) => self.show_records(Some(kind)),
            Page::Task(id) => self.open_task(id),
            Page::Provider(id) => self.view.status.detail = Some(id),
            Page::Server(id) => self.open_server(id),
            Page::Logs(id) => self.open_logs(id),
            Page::Traffic { tab, range, site } => {
                self.open_traffic(site, tab);
                if range != TrafficRange::default() {
                    self.tr_set_range(range);
                }
            }
            Page::Attack(id) => self.tr_open_attack(id),
            Page::Dimension(name) => self.tr_open_dimension(name),
            Page::Ssh => self.open_ssh(),
            Page::Processes => {
                if let Some(id) = self.view.deploy.server.as_ref().map(|s| s.id.clone()) {
                    self.open_process_evidence(&id);
                }
            }
            Page::Zone(id) => self.open_zone(id),
            Page::ZoneTab(tab) => self.open_tab(tab),
            Page::Errors => self.open_errors(),
            Page::Issue(connection, issue) => self.open_issue(connection, issue),
            Page::Run(id) => self.open_run(id),
            Page::Job(id) => self.open_job(id),
            Page::TeamRun(id) => self.open_team_run(id),
            Page::TeamLog(run) => self.open_team_log(run),
            Page::TeamTask(run, task) => self.open_team_task(run, task),
            Page::Video(id) => self.open_listed_video(id),
        }
    }

    /// Opens again what can be by now. Runs before every view goes out.
    pub(crate) fn reopen_pages(&mut self) {
        if let Some(id) = self.place.monitor.clone()
            && self.knows_monitor(&id)
        {
            self.place.monitor = None;
            if self.view.monitoring.open.as_ref() == Some(&id) {
                self.open_monitor(id);
            }
        }
        let Some(mut reopening) = self.place.reopening.take() else {
            return;
        };
        if Instant::now() >= reopening.until {
            return;
        }
        if self.view.projects_loading {
            self.place.reopening = Some(reopening);
            return;
        }
        if let Some(id) = &self.view.selected_project
            && !self
                .view
                .projects
                .iter()
                .chain(&self.view.archived_projects)
                .any(|p| p.id == *id)
        {
            self.select_project(None);
            return;
        }
        while let Some(page) = reopening.pages.front() {
            match self.next_for(page) {
                Next::Open => {
                    if let Some(page) = reopening.pages.pop_front() {
                        self.reopen(page);
                    }
                }
                Next::Wait => {
                    self.place.reopening = Some(reopening);
                    return;
                }
                Next::Gone => return,
            }
        }
    }

    fn open_pages(&self) -> Vec<Page> {
        let view = &self.view;
        let mut pages = Vec::new();
        if view.selected_project.is_some() {
            self.project_pages(&mut pages);
        }
        pages.extend(view.status.detail.clone().map(Page::Provider));
        self.deploy_pages(&mut pages);
        if let Some(zone) = &view.cloudflare.zone {
            pages.push(Page::Zone(zone.id.clone()));
            if zone.tab != CloudflareTab::default() {
                pages.push(Page::ZoneTab(zone.tab));
            }
        }
        if view.errors.open {
            pages.push(Page::Errors);
            if let Some(issue) = &view.errors.detail {
                pages.push(Page::Issue(
                    issue.connection_id.clone(),
                    issue.issue_id.clone(),
                ));
            }
        }
        pages.extend(view.teams.open_run.clone().map(Page::TeamRun));
        if view.teams.log.is_some() {
            pages.push(Page::TeamLog(self.teams.log.run.clone()));
        }
        if let (Some(run), Some(task)) = (&self.teams.task_run, &view.teams.open_task) {
            pages.push(Page::TeamTask(run.clone(), task.clone()));
        }
        pages.extend(
            view.studio
                .video
                .as_ref()
                .map(|v| Page::Video(v.id.clone())),
        );
        // Drawn over everything else.
        pages.extend(
            view.terminal
                .as_ref()
                .map(|t| Page::Terminal(t.session_id.clone())),
        );
        pages
    }

    fn project_pages(&self, pages: &mut Vec<Page>) {
        let git = &self.view.git;
        let other_branch = git.history.as_ref().filter(|h| !h.current);
        match (git.tab, other_branch) {
            (GitTab::Changes, _) => {}
            (GitTab::History, Some(history)) => {
                pages.push(Page::GitHistory(history.branch.clone()));
            }
            (tab, _) => pages.push(Page::GitTab(tab)),
        }
        if self.view.git_tools.tags.is_some() {
            pages.push(Page::GitTags);
        }
        // A stash is known by its number, which another may have by then.
        match (&git.commit, &git.diff) {
            (Some(commit), file) if commit.stash.is_none() => {
                pages.push(Page::GitCommit(commit.hash.clone()));
                pages.extend(file.as_ref().map(|d| Page::GitCommitFile(d.path.clone())));
            }
            (None, Some(diff)) => pages.push(Page::GitDiff(diff.path.clone(), diff.group)),
            _ => {}
        }
        let tasks = &self.view.tasks;
        pages.extend(tasks.records_kind.clone().map(Page::Records));
        pages.extend(tasks.open_task.clone().map(Page::Task));
        let pipelines = &self.view.pipelines;
        pages.extend(pipelines.run.as_ref().map(|r| Page::Run(r.run_id)));
        pages.extend(pipelines.log.as_ref().map(|l| Page::Job(l.job_id)));
    }

    fn deploy_pages(&self, pages: &mut Vec<Page>) {
        let deploy = &self.view.deploy;
        let Some(server) = &deploy.server else {
            return;
        };
        pages.push(Page::Server(server.id.clone()));
        if let Some(traffic) = &deploy.traffic {
            pages.push(Page::Traffic {
                tab: traffic.tab,
                range: traffic.range,
                site: traffic.site_id.clone(),
            });
            pages.extend(
                traffic
                    .dimension
                    .as_ref()
                    .map(|d| Page::Dimension(d.dimension.clone())),
            );
            pages.extend(traffic.attack.as_ref().map(|a| Page::Attack(a.id)));
        }
        if deploy.ssh.is_some() {
            pages.push(Page::Ssh);
        }
        if deploy.processes.is_some() {
            pages.push(Page::Processes);
        }
        pages.extend(
            deploy
                .logs
                .as_ref()
                .map(|l| Page::Logs(l.container_id.clone())),
        );
    }

    /// Notes where the person is, and writes it down when that changed. Runs with every view.
    pub(crate) fn keep_place(&mut self) {
        match self.view.auth {
            AuthState::Starting => return,
            AuthState::SignedOut => {
                if self.place.stored.take().is_some() {
                    self.deps.secure.remove(KEY.to_owned());
                }
                return;
            }
            AuthState::SignedIn => {}
        }
        if !self.place.starting {
            let boards = &self.boards;
            self.place.now.boards = boards.place;
            // A board that is only here for its card comes back with the card.
            self.place.now.board = boards.board.as_ref().filter(|b| !b.behind).map(|b| b.id);
            self.place.now.card = boards.card.as_ref().map(|c| c.id);
        }
        self.place.now.monitor = self.view.monitoring.open.clone();
        self.keep_desk();
        if self.place.stored.as_ref() != Some(&self.place.now)
            && let Ok(json) = serde_json::to_string(&self.place.now)
        {
            self.deps.secure.set(KEY.to_owned(), json);
            self.place.stored = Some(self.place.now.clone());
        }
    }

    fn keep_desk(&mut self) {
        let Some(system) = self.return_to else {
            self.place.now.desk = None;
            return;
        };
        let known = self
            .place
            .now
            .desk
            .as_ref()
            .is_some_and(|desk| desk.system == system);
        // With no link there is nothing on show to note, and what was stays to come back to.
        if known && (self.session.is_none() || self.place.reopening.is_some()) {
            return;
        }
        let live = self.session.is_some();
        self.place.now.desk = Some(Desk {
            system,
            name: self.system_name(system),
            project: self.view.selected_project.clone().filter(|_| live),
            all_pipelines: live && self.view.pipelines.show_all,
            pages: if live { self.open_pages() } else { Vec::new() },
        });
    }
}

#[uniffi::export]
impl Engine {
    /// Where the person was when the app last ran, as read when it started.
    pub fn saved_place(&self) -> SavedPlace {
        self.saved_place.clone()
    }

    /// The tab on show, which native code draws and the core remembers.
    pub fn show_tab(&self, tab: String) {
        self.run(move |r| {
            if r.place.now.tab.as_ref() != Some(&tab) {
                r.place_left();
                r.place.now.tab = Some(tab);
            }
        });
    }
}
