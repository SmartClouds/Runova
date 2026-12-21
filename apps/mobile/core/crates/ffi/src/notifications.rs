//! The inbox and its switches, from Runova's servers, so they need no computer.

use crate::backend::BackendError;
use crate::encryption::{CopyDto, open_copy};
use crate::engine::{Done, Engine, Runner};
use crate::labels::ago_label;
use crate::teams::is_team_target;
use crate::view::{
    AppView, NotificationDestination, NotificationItemView, NotificationPreferenceView,
};
use async_trait::async_trait;
use runova_crypto::sealed::SealKey;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::sync::mpsc;

const LIST: &str = "/api/v1/notifications?page=1&pageSize=50";
const PREFERENCES: &str = "/api/v1/accounts/me/notification-preferences";
const READ_MARKERS: &str = "/api/v1/notification-read-markers";
const PUSH_DEVICE: &str = "/api/v1/accounts/me/push-devices/current";
/// What arrives live is not re-read, so this only catches up on anything missed.
const INBOX_EVERY_TICKS: u32 = 15;
const MAX_ITEMS: usize = 200;

/// What the notifications hub says that the app cares about.
pub enum FeedEvent {
    Notification(Value),
    MonitorChanged,
    /// `{teamId, boardId, revision, home}` (E144).
    BoardChanged(Value),
}

#[async_trait]
pub trait FeedConnector: Send + Sync {
    async fn connect(&self, token: String) -> Result<mpsc::Receiver<FeedEvent>, String>;
}

/// For when live delivery is not wanted.
pub struct NoFeed;

#[async_trait]
impl FeedConnector for NoFeed {
    async fn connect(&self, _token: String) -> Result<mpsc::Receiver<FeedEvent>, String> {
        Err("no feed".to_owned())
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ItemDto {
    id: i64,
    #[serde(default)]
    title: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    kind: String,
    category: Option<String>,
    read_at: Option<String>,
    #[serde(default)]
    sealed: Option<Vec<CopyDto>>,
    item_id: Option<String>,
    #[serde(default)]
    created_at: String,
}

#[derive(Deserialize)]
struct ListDto {
    #[serde(default)]
    items: Vec<ItemDto>,
    #[serde(default)]
    unread: u32,
}

#[derive(Deserialize)]
struct PreferenceDto {
    category: String,
    label: String,
    enabled: bool,
}

#[derive(Deserialize)]
struct PreferencesDto {
    #[serde(default)]
    items: Vec<PreferenceDto>,
}

fn now_ms() -> i64 {
    jiff::Timestamp::now().as_millisecond()
}

/// "5m ago" for the time the server stored, or nothing when it can't be read.
fn when_label(created_at: &str, now_ms: i64) -> String {
    created_at
        .parse::<jiff::Timestamp>()
        .map(|at| ago_label(now_ms - at.as_millisecond()))
        .unwrap_or_default()
}

fn item_of(dto: ItemDto, key: &SealKey, now_ms: i64) -> NotificationItemView {
    let category = dto.category.unwrap_or(dto.kind);
    // With no copy for this phone, the generic line the server stored is what there is to show.
    let opened = dto
        .sealed
        .as_deref()
        .and_then(|copies| open_copy(copies, key, &category));
    NotificationItemView {
        id: dto.id,
        title: opened.unwrap_or(dto.title),
        body: dto.body,
        destination: notification_destination(category.clone(), dto.item_id.clone()),
        category,
        read: dto.read_at.is_some(),
        item_id: dto.item_id,
        when_label: when_label(&dto.created_at, now_ms),
    }
}

/// Which screen a notification opens. Native code uses this for a tapped push too. A team of agents
/// shares its category with the relays, and is told apart by what the message names. What happened
/// in a project opens that project's page, so only when the message names the project.
#[uniffi::export]
pub fn notification_destination(
    category: String,
    item_id: Option<String>,
) -> NotificationDestination {
    let names_one = item_id.is_some();
    match category.as_str() {
        "relay" if is_team_target(item_id.as_deref()) => NotificationDestination::Teams,
        "monitors" => NotificationDestination::Monitors,
        "account" => NotificationDestination::Account,
        "deploys" => NotificationDestination::Deploy,
        "boards" => NotificationDestination::Boards,
        "agent-finished" | "agent-needs-input" | "relay" if names_one => {
            NotificationDestination::Clis
        }
        "pipelines" if names_one => NotificationDestination::Pipelines,
        "tasks" if names_one => NotificationDestination::Tasks,
        _ => NotificationDestination::Inbox,
    }
}

/// What the button to go to a notification's screen says, or `None` when it has nowhere to go:
/// a computer's own pages need the computer open.
#[uniffi::export]
pub fn notification_action(
    destination: NotificationDestination,
    connected: bool,
) -> Option<String> {
    let label = match destination {
        NotificationDestination::Inbox => return None,
        NotificationDestination::Monitors => "Open monitors",
        NotificationDestination::Boards => "Open card",
        NotificationDestination::Account if !connected => "Open account",
        NotificationDestination::Deploy if connected => "Open server",
        NotificationDestination::Teams if connected => "Open team",
        NotificationDestination::Clis if connected => "Open CLIs",
        NotificationDestination::Pipelines if connected => "Open pipelines",
        NotificationDestination::Tasks if connected => "Open tasks",
        _ => return None,
    };
    Some(label.to_owned())
}

impl Runner {
    pub(crate) fn refresh_notifications(&mut self) {
        let due = self.ticks.is_multiple_of(INBOX_EVERY_TICKS);
        self.ticks = self.ticks.wrapping_add(1);
        if !due {
            return;
        }
        self.view.notifications.loading = self.view.notifications.items.is_empty();
        let key = self.seal_key();
        self.rest(
            LIST,
            move |view: &mut AppView, dto: ListDto| {
                let now = now_ms();
                view.notifications.loading = false;
                view.notifications.unread = dto.unread;
                view.notifications.items = dto
                    .items
                    .into_iter()
                    .map(|item| item_of(item, &key, now))
                    .collect();
            },
            |view| view.notifications.loading = false,
        );
        self.rest(
            PREFERENCES,
            |view: &mut AppView, dto: PreferencesDto| {
                view.notifications.preferences = dto
                    .items
                    .into_iter()
                    .map(|p| NotificationPreferenceView {
                        category: p.category,
                        label: p.label,
                        enabled: p.enabled,
                    })
                    .collect();
            },
            |_| {},
        );
    }

    pub(crate) fn on_feed_event(&mut self, event: Option<FeedEvent>) {
        match event {
            Some(FeedEvent::Notification(value)) => {
                let Ok(dto) = serde_json::from_value::<ItemDto>(value) else {
                    return;
                };
                let key = self.seal_key();
                let item = item_of(dto, &key, now_ms());
                let screen = &mut self.view.notifications;
                // A phone that is connected gets both the push and this, with the same id.
                if screen.items.iter().any(|known| known.id == item.id) {
                    return;
                }
                if !item.read {
                    screen.unread += 1;
                }
                screen.banner = Some(item.clone());
                screen.items.insert(0, item);
                screen.items.truncate(MAX_ITEMS);
            }
            Some(FeedEvent::MonitorChanged) => self.refresh_cloud_if_on_show(),
            Some(FeedEvent::BoardChanged(event)) => {
                self.on_board_changed(&event);
                self.draw_boards();
            }
            None => self.feed_events = None,
        }
    }

    pub(crate) fn send_push_token(&mut self) {
        let Some(token) = self.push_token.clone() else {
            return;
        };
        let backend = self.deps_backend();
        let platform = self.platform_name();
        let seal_key_id = self.seal_key().key_id();
        let account = self.active_account();
        // Each account's pushes carry its own tag, so the phone can say whose they are (E118).
        let tag = self.active_push_tag();
        let hash = crate::accounts::token_hash(&token);
        let done = self.done_tx.clone();
        tokio::spawn(async move {
            // A failure is retried at the next start, and the inbox still works without it.
            let sent = backend
                .send_json(
                    "PUT",
                    PUSH_DEVICE,
                    json!({
                        "platform": platform,
                        "pushToken": token,
                        "sealKeyId": seal_key_id,
                        "accountTag": tag,
                    }),
                )
                .await;
            if sent.is_ok()
                && let Some(id) = account
            {
                let _ = done.send(Done::Local(Box::new(move |r: &mut Runner| {
                    r.push_sent(id, hash)
                })));
            }
        });
    }

    pub(crate) fn route_tap(&mut self, id: Option<i64>, category: String, item_id: Option<String>) {
        let known = id.filter(|id| self.view.notifications.items.iter().any(|i| i.id == *id));
        match known {
            Some(id) => self.open_notification(id),
            None => {
                if let Some(target) = item_id {
                    let destination = notification_destination(category, Some(target.clone()));
                    self.open_destination(destination, target);
                }
            }
        }
    }

    fn open_destination(&mut self, destination: NotificationDestination, target: String) {
        match destination {
            NotificationDestination::Deploy => self.open_deploy_target(target),
            NotificationDestination::Boards => self.open_card_target(&target),
            NotificationDestination::Teams => self.open_team_target(&target),
            NotificationDestination::Clis
            | NotificationDestination::Pipelines
            | NotificationDestination::Tasks => self.open_project_target(target),
            _ => {}
        }
    }

    /// A project's page lives on the computer, so with none open the message is only read.
    fn open_project_target(&mut self, project: String) {
        if self.session.is_none() {
            return;
        }
        self.view.pipelines.show_all = false;
        self.select_project(Some(project));
    }

    fn open_notification(&mut self, id: i64) {
        let target = self
            .view
            .notifications
            .items
            .iter()
            .find(|i| i.id == id)
            .and_then(|i| Some((i.destination, i.item_id.clone()?)));
        if let Some((destination, target)) = target {
            self.open_destination(destination, target);
        }
        self.mark_read(id);
    }

    fn mark_read(&mut self, id: i64) {
        let screen = &mut self.view.notifications;
        if screen.banner.as_ref().is_some_and(|b| b.id == id) {
            screen.banner = None;
        }
        let Some(item) = screen.items.iter_mut().find(|i| i.id == id && !i.read) else {
            return;
        };
        item.read = true;
        screen.unread = screen.unread.saturating_sub(1);
        let backend = self.deps_backend();
        tokio::spawn(async move {
            let path = format!("/api/v1/notifications/{id}");
            let _ = backend
                .send_json("PATCH", &path, json!({ "read": true }))
                .await;
        });
    }

    fn mark_all_read(&mut self) {
        let screen = &mut self.view.notifications;
        for item in &mut screen.items {
            item.read = true;
        }
        screen.unread = 0;
        let backend = self.deps_backend();
        tokio::spawn(async move {
            let _ = backend
                .send_json("POST", READ_MARKERS, json!({ "before": null }))
                .await;
        });
    }

    fn set_enabled(&mut self, category: String, enabled: bool) {
        let Some(preference) = self
            .view
            .notifications
            .preferences
            .iter_mut()
            .find(|p| p.category == category)
        else {
            return;
        };
        // Moves at once, and goes back only if the server says no.
        preference.enabled = enabled;
        let backend = self.deps_backend();
        let done = self.done_tx.clone();
        let attempt = self.attempt;
        tokio::spawn(async move {
            let path = format!("{PREFERENCES}/{category}");
            let outcome = backend
                .send_json("PUT", &path, json!({ "enabled": enabled }))
                .await;
            if let Err(error) = outcome {
                let task = move |runner: &mut Runner| {
                    if let Some(preference) = runner
                        .view
                        .notifications
                        .preferences
                        .iter_mut()
                        .find(|p| p.category == category)
                    {
                        preference.enabled = !enabled;
                    }
                    match error {
                        BackendError::SignedOut => runner.on_signed_out(),
                        BackendError::Failed(message) => runner.view.error = Some(message),
                    }
                };
                let _ = done.send(Done::Run {
                    attempt,
                    task: Box::new(task),
                });
            }
        });
    }
}

#[uniffi::export]
impl Engine {
    pub fn notification_open(&self, id: i64) {
        self.run(move |r| r.open_notification(id));
    }

    /// A tapped push: marks it read when the inbox has it, and opens what it is about. `account`
    /// is the tag it came with; a push for an account not in use switches to it first (E118).
    pub fn notification_tapped(
        &self,
        id: Option<i64>,
        category: String,
        item_id: Option<String>,
        account: Option<String>,
    ) {
        self.run(move |r| {
            if let Some(tag) = account {
                let tap = crate::accounts::Tap {
                    id,
                    category: category.clone(),
                    item_id: item_id.clone(),
                };
                if r.tapped_for(&tag, tap) {
                    return;
                }
            }
            r.route_tap(id, category, item_id);
        });
    }

    /// Marks one read where it is, without opening what it is about.
    pub fn notification_mark_read(&self, id: i64) {
        self.run(move |r| r.mark_read(id));
    }

    pub fn notification_dismiss_banner(&self) {
        self.run(|r| r.view.notifications.banner = None);
    }

    pub fn notifications_mark_all_read(&self) {
        self.run(Runner::mark_all_read);
    }

    pub fn notifications_open_settings(&self) {
        self.run(|r| r.view.notifications.settings_open = true);
    }

    pub fn notifications_close_settings(&self) {
        self.run(|r| r.view.notifications.settings_open = false);
    }

    pub fn notification_set_enabled(&self, category: String, enabled: bool) {
        self.run(move |r| r.set_enabled(category, enabled));
    }

    /// Native code calls this when the OS hands it a token, at any time.
    pub fn register_push_token(&self, token: String) {
        self.run(move |r| {
            r.push_token = Some(token);
            if r.view.auth == crate::view::AuthState::SignedIn {
                r.send_push_token();
            }
            r.push_to_others();
        });
    }
}
