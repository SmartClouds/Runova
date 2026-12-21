mod common;

use common::{World, connected, signed_in};
use runova_ffi::notifications::{notification_action, notification_destination};
use runova_ffi::view::{NotificationDestination, Section};
use serde_json::{Value, json};

const LIST: &str = "/api/v1/notifications?page=1&pageSize=50";
const PREFERENCES: &str = "/api/v1/accounts/me/notification-preferences";

fn item(id: i64, title: &str, category: &str, read: bool) -> Value {
    json!({"id": id, "kind": category, "title": title, "body": "", "severity": "info",
           "createdAt": "2026-01-02T03:04:05Z", "readAt": if read { json!("x") } else { Value::Null },
           "category": category})
}

fn about(id: i64, title: &str, category: &str, project: &str) -> Value {
    let mut item = item(id, title, category, false);
    item["itemId"] = json!(project);
    item
}

fn answer(world: &World) {
    world.backend.answer(
        LIST,
        json!({"items": [item(1, "Deploy failed on prod", "deploys", false),
                         item(2, "Claude needs input", "agent-needs-input", true)],
               "page": 1, "pageSize": 50, "totalItems": 2, "totalPages": 1, "unread": 1}),
    );
    world.backend.answer(
        PREFERENCES,
        json!({"items": [
            {"category": "deploys", "label": "Deploys", "enabled": true},
            {"category": "monitors", "label": "Monitors", "enabled": false},
        ]}),
    );
}

async fn on_inbox() -> World {
    let world = signed_in().await;
    answer(&world);
    world.engine.open_section(Some(Section::Notifications));
    world
        .until(
            |v| !v.notifications.items.is_empty() && !v.notifications.preferences.is_empty(),
            "the inbox",
        )
        .await;
    world
}

#[tokio::test(flavor = "multi_thread")]
async fn the_inbox_needs_no_computer_and_counts_what_is_unread() {
    let world = on_inbox().await;

    let screen = world.latest().unwrap().notifications;

    assert_eq!(screen.unread, 1);
    assert_eq!(screen.items[0].title, "Deploy failed on prod");
    assert!(!screen.items[0].read);
    assert!(screen.items[1].read);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_one_arrives_live_on_top_and_as_a_banner() {
    let world = on_inbox().await;

    world
        .feed
        .notification(item(3, "Monitor Shop is down", "monitors", false));
    let view = world
        .until(|v| v.notifications.items.len() == 3, "the new one")
        .await;

    assert_eq!(view.notifications.items[0].id, 3);
    assert_eq!(view.notifications.unread, 2);
    assert_eq!(view.notifications.banner.unwrap().id, 3);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_same_one_twice_is_shown_once() {
    let world = on_inbox().await;

    world.feed.notification(item(3, "Once", "monitors", false));
    world
        .until(|v| v.notifications.items.len() == 3, "the new one")
        .await;
    world.feed.notification(item(3, "Once", "monitors", false));
    tokio::time::sleep(std::time::Duration::from_millis(60)).await;

    let view = world.latest().unwrap();
    assert_eq!(view.notifications.items.len(), 3);
    assert_eq!(view.notifications.unread, 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_banner_can_be_put_away() {
    let world = on_inbox().await;
    world
        .feed
        .notification(item(3, "Banner", "monitors", false));
    world
        .until(|v| v.notifications.banner.is_some(), "the banner")
        .await;

    world.engine.notification_dismiss_banner();

    world
        .until(|v| v.notifications.banner.is_none(), "gone")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn opening_one_marks_it_read_on_the_server() {
    let world = on_inbox().await;
    world.backend.answer("/api/v1/notifications/1", json!({}));

    world.engine.notification_open(1);
    let view = world.until(|v| v.notifications.items[0].read, "read").await;

    assert_eq!(view.notifications.unread, 0);
    assert_eq!(
        world.backend.sent()[0],
        (
            "PATCH".to_owned(),
            "/api/v1/notifications/1".to_owned(),
            json!({"read": true})
        )
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn all_can_be_marked_read() {
    let world = on_inbox().await;
    world
        .backend
        .answer("/api/v1/notification-read-markers", json!({"marked": 1}));

    world.engine.notifications_mark_all_read();
    let view = world.until(|v| v.notifications.unread == 0, "read").await;

    assert!(view.notifications.items.iter().all(|i| i.read));
    assert_eq!(
        world.backend.sent()[0],
        (
            "POST".to_owned(),
            "/api/v1/notification-read-markers".to_owned(),
            json!({"before": null})
        )
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_category_can_be_switched() {
    let world = on_inbox().await;
    let path = format!("{PREFERENCES}/monitors");
    world.backend.answer(&path, json!({}));

    world
        .engine
        .notification_set_enabled("monitors".into(), true);
    let view = world
        .until(|v| v.notifications.preferences[1].enabled, "on")
        .await;
    // The switch moves at once and the PUT goes out after, so wait for the PUT itself.
    world
        .until(|_| !world.backend.sent().is_empty(), "sent")
        .await;

    assert!(view.notifications.preferences[1].enabled);
    assert_eq!(
        world.backend.sent()[0],
        ("PUT".to_owned(), path, json!({"enabled": true}))
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_switch_that_failed_goes_back() {
    let world = on_inbox().await;

    world
        .engine
        .notification_set_enabled("deploys".into(), false);
    world.until(|v| v.error.is_some(), "the error").await;

    assert!(world.latest().unwrap().notifications.preferences[0].enabled);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_push_token_reaches_the_server_with_this_platform() {
    let world = signed_in().await;
    let path = "/api/v1/accounts/me/push-devices/current";
    world.backend.answer(path, json!({}));

    world.engine.register_push_token("tok".into());
    world
        .until(|_| !world.backend.sent().is_empty(), "sent")
        .await;

    assert_eq!(
        world.backend.sent()[0],
        (
            "PUT".to_owned(),
            path.to_owned(),
            // No account tag yet: this account was never named by the website (E118).
            json!({"platform": "android", "pushToken": "tok", "accountTag": null,
                   "sealKeyId": runova_crypto::sealed::SealKey::from_identity_seed(&common::PHONE_SEED).key_id()})
        )
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_change_to_a_cloud_monitor_refreshes_the_list_at_once() {
    let world = signed_in().await;
    world.backend.answer(
        "/api/v1/cloud-monitors",
        json!({"items": [{"id": 7, "name": "Shop", "paused": false, "canWrite": true,
                          "status": {"verdict": "up"}}]}),
    );
    world.engine.open_section(Some(Section::Monitoring));
    world
        .until(|v| !v.monitoring.cloud.is_empty(), "the list")
        .await;
    world.backend.answer(
        "/api/v1/cloud-monitors",
        json!({"items": [{"id": 7, "name": "Shop", "paused": false, "canWrite": true,
                          "status": {"verdict": "down"}}]}),
    );

    world.feed.monitor_changed();

    world
        .until(
            |v| v.monitoring.cloud[0].state == runova_ffi::view::MonitorState::Down,
            "the change",
        )
        .await;
}

#[test]
fn each_category_opens_the_screen_it_is_about() {
    assert_eq!(
        notification_destination("monitors".into(), None),
        NotificationDestination::Monitors
    );
    assert_eq!(
        notification_destination("account".into(), None),
        NotificationDestination::Account
    );
    assert_eq!(
        notification_destination("deploys".into(), None),
        NotificationDestination::Deploy
    );
    assert_eq!(
        notification_destination("agent-needs-input".into(), None),
        NotificationDestination::Inbox
    );
}

#[test]
fn what_a_project_is_about_opens_that_projects_page() {
    use NotificationDestination::{Clis, Inbox, Pipelines, Tasks};
    let cases = [
        ("agent-finished", Some("p1"), Clis),
        ("agent-needs-input", Some("p1"), Clis),
        ("relay", Some("p1"), Clis),
        ("pipelines", Some("p1"), Pipelines),
        ("tasks", Some("p1"), Tasks),
        // Without the project it names there is no page to open.
        ("agent-finished", None, Inbox),
        ("pipelines", None, Inbox),
        ("tasks", None, Inbox),
    ];

    for (category, item, destination) in cases {
        let found = notification_destination(category.into(), item.map(str::to_owned));
        assert_eq!(found, destination, "{category} {item:?}");
    }
}

#[test]
fn the_action_says_where_it_goes_and_is_missing_where_it_goes_nowhere() {
    use NotificationDestination::{
        Account, Boards, Clis, Deploy, Inbox, Monitors, Pipelines, Tasks, Teams,
    };
    let cases = [
        (Clis, true, Some("Open CLIs")),
        (Pipelines, true, Some("Open pipelines")),
        (Tasks, true, Some("Open tasks")),
        (Monitors, false, Some("Open monitors")),
        (Boards, false, Some("Open card")),
        (Deploy, true, Some("Open server")),
        (Teams, true, Some("Open team")),
        (Account, false, Some("Open account")),
        // A computer's own pages need the computer open.
        (Clis, false, None),
        (Deploy, false, None),
        (Teams, false, None),
        // On a computer the account's messages are this inbox.
        (Account, true, None),
        (Inbox, true, None),
    ];

    for (destination, connected, label) in cases {
        let action = notification_action(destination, connected);
        assert_eq!(action.as_deref(), label, "{destination:?} {connected}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn each_one_says_how_long_ago_it_came() {
    let world = on_inbox().await;
    let mut fresh = item(3, "Just now", "monitors", false);
    fresh["createdAt"] = json!(jiff::Timestamp::now().to_string());

    world.feed.notification(fresh);
    let view = world
        .until(|v| v.notifications.items.len() == 3, "the new one")
        .await;

    assert_eq!(view.notifications.items[0].when_label, "just now");
    assert!(view.notifications.items[1].when_label.ends_with("d ago"));
}

#[tokio::test(flavor = "multi_thread")]
async fn one_can_be_marked_read_without_going_anywhere() {
    let world = on_inbox().await;
    world.backend.answer("/api/v1/notifications/1", json!({}));

    world.engine.notification_mark_read(1);
    let view = world.until(|v| v.notifications.items[0].read, "read").await;

    assert_eq!(view.notifications.unread, 0);
    assert_eq!(view.notifications.banner, None);
    assert_eq!(
        world.backend.sent()[0],
        (
            "PATCH".to_owned(),
            "/api/v1/notifications/1".to_owned(),
            json!({"read": true})
        )
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn marking_one_already_read_sends_nothing() {
    let world = on_inbox().await;

    world.engine.notification_mark_read(2);
    tokio::time::sleep(std::time::Duration::from_millis(60)).await;

    assert!(world.backend.sent().is_empty());
}

async fn agent_finished(world: &World) {
    world.backend.answer(
        LIST,
        json!({"items": [about(7, "Claude Code finished in Shop", "agent-finished", "p1")],
               "unread": 1}),
    );
    world.backend.answer(PREFERENCES, json!({"items": []}));
    world.backend.answer("/api/v1/notifications/7", json!({}));
    world.engine.open_section(Some(Section::Notifications));
    world
        .until(|v| !v.notifications.items.is_empty(), "the inbox")
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn opening_what_an_agent_did_opens_its_project() {
    let world = connected().await;
    agent_finished(&world).await;

    world.engine.notification_open(7);
    let view = world
        .until(
            |v| v.selected_project.as_deref() == Some("p1"),
            "the project",
        )
        .await;

    assert_eq!(
        view.notifications.items[0].destination,
        NotificationDestination::Clis
    );
    assert!(view.notifications.items[0].read);
}

#[tokio::test(flavor = "multi_thread")]
async fn with_no_computer_open_it_is_only_marked_read() {
    let world = signed_in().await;
    agent_finished(&world).await;

    world.engine.notification_open(7);
    let view = world.until(|v| v.notifications.items[0].read, "read").await;

    assert_eq!(view.selected_project, None);
}
