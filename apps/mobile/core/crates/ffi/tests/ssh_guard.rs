//! Wrong SSH passwords on the phone (T031): a Deploy server's counts, the addresses that guessed and
//! the user names they tried, the blocked list, the password warning only while sshd accepts
//! passwords, and Block and Unblock behind a question for an Admin only.

mod common;

use common::{World, connected};
use runova_ffi::view::{Section, SshGuardScreen};
use serde_json::{Value, json};

const MINUTE: i64 = 60_000;

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64
}

const OK: fn(&str) -> Value = |message| json!({"ok": true, "message": message});

fn attempts(role: &str, passwords: bool, firewall_on: bool) -> Value {
    let now = now_ms();
    json!({
        "role": role, "last24Hours": 1214, "last7Days": 1893, "passwordsAccepted": passwords,
        "firewall": "ufw", "firewallActive": firewall_on, "enabled": true,
        "attempts": 10, "windowMinutes": 10, "blockMinutes": 60, "autoBlock": false,
        "readProblem": null,
        "addresses": [
            {"address": "198.51.100.24", "count": 12, "lastSeen": now - 2 * MINUTE,
             "country": "NL", "countryName": "Netherlands", "blockId": null, "blockedUntil": null},
            {"address": "198.51.100.25", "count": 1, "lastSeen": now - 3 * 60 * MINUTE,
             "country": null, "countryName": null, "blockId": 7, "blockedUntil": now + 59 * MINUTE},
        ],
        "users": [{"userName": "root", "count": 1200}, {"userName": "oracle", "count": 13}],
        "blocks": [
            {"id": 7, "address": "198.51.100.25", "reason": "Guessed 11 SSH passwords",
             "automatic": true, "createdBy": null, "createdAt": now - 2 * 60 * MINUTE,
             "expiresAt": now + 59 * MINUTE, "ports": [22, 2222], "countryName": null},
        ],
    })
}

async fn on_ssh(answer: Value) -> World {
    let world = connected().await;
    world.computer.answer(
        "deploy.servers",
        json!([{"id": "srv1", "name": "Prod", "host": "10.0.0.1", "state": "online", "problem": null}]),
    );
    world.computer.answer(
        "deploy.overview",
        json!({"reachable": true, "containers": [], "stacks": [], "problems": []}),
    );
    world.computer.answer("deploy.sshAttempts", answer);
    world.engine.open_section(Some(Section::Deploy));
    world
        .until(|v| !v.deploy.servers.is_empty(), "the servers")
        .await;
    world.engine.deploy_open_server("srv1".into());
    world
        .until(|v| v.deploy.server.is_some(), "the server")
        .await;
    world.engine.deploy_open_ssh();
    world
        .until(
            |v| v.deploy.ssh.as_ref().is_some_and(|s| !s.loading),
            "the attempts",
        )
        .await;
    world
}

fn screen(world: &World) -> SshGuardScreen {
    world.latest().unwrap().deploy.ssh.unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn the_screen_reads_like_the_computer() {
    let world = on_ssh(attempts("admin", true, true)).await;

    assert_eq!(
        world.computer.params_of("deploy.sshAttempts")[0],
        Some(json!({"serverId": "srv1"}))
    );
    let ssh = screen(&world);
    assert_eq!(ssh.server_name, "Prod");
    let tiles: Vec<_> = ssh
        .tiles
        .iter()
        .map(|t| (t.label.as_str(), t.value.as_str()))
        .collect();
    assert_eq!(
        tiles,
        [
            ("Last 24 hours", "1,214"),
            ("Last 7 days", "1,893"),
            ("Flags an address", "10 in 10m"),
        ]
    );
    assert_eq!(
        ssh.tiles[2].detail,
        "Auto-block is off. An Owner can turn it on on the computer."
    );
    let first = &ssh.addresses[0];
    assert_eq!(first.address, "198.51.100.24");
    assert_eq!(first.count_label, "12 wrong passwords");
    assert_eq!(first.detail, "Netherlands, last 2m ago");
    assert!(first.can_block && first.blocked_label.is_none());
    let second = &ssh.addresses[1];
    assert_eq!(second.count_label, "1 wrong password");
    assert_eq!(second.detail, "last 3h ago");
    assert_eq!(
        second.blocked_label.as_deref(),
        Some("Blocked, lifted in 59m")
    );
    assert!(!second.can_block);
    let users: Vec<_> = ssh
        .users
        .iter()
        .map(|u| (u.user_name.as_str(), u.count_label.as_str()))
        .collect();
    assert_eq!(users, [("root", "1,200"), ("oracle", "13")]);
    assert_eq!(
        ssh.blocks[0].detail,
        "Auto-block, 2h ago, ports 22, 2222. Lifted in 59m."
    );
    assert!(ssh.blocks[0].can_unblock);
    assert!(ssh.empty.is_none() && ssh.blocks_empty.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn the_password_warning_shows_only_while_sshd_accepts_passwords() {
    let on = on_ssh(attempts("admin", true, true)).await;
    assert!(
        screen(&on)
            .passwords_warning
            .unwrap()
            .starts_with("sshd on Prod still accepts passwords")
    );

    let off = on_ssh(attempts("admin", false, true)).await;
    assert!(screen(&off).passwords_warning.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn nobody_guessing_and_nothing_blocked_say_so() {
    let mut answer = attempts("viewer", false, true);
    answer["addresses"] = json!([]);
    answer["users"] = json!([]);
    answer["blocks"] = json!([]);
    let world = on_ssh(answer).await;

    let ssh = screen(&world);
    assert_eq!(
        ssh.empty.as_deref(),
        Some("No wrong SSH passwords in the last 7 days.")
    );
    assert_eq!(
        ssh.blocks_empty.as_deref(),
        Some("No address is blocked from SSH.")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_refusal_from_the_computer_shows_in_words() {
    let world = connected().await;
    world.computer.answer(
        "deploy.servers",
        json!([{"id": "srv1", "name": "Prod", "host": "10.0.0.1", "state": "online", "problem": null}]),
    );
    world.computer.answer(
        "deploy.overview",
        json!({"reachable": true, "containers": [], "stacks": [], "problems": []}),
    );
    world.computer.refuse(
        "deploy.sshAttempts",
        "failed",
        "This server runs an older core that does not track SSH sign-in attempts.",
    );
    world.engine.open_section(Some(Section::Deploy));
    world
        .until(|v| !v.deploy.servers.is_empty(), "the servers")
        .await;
    world.engine.deploy_open_server("srv1".into());
    world
        .until(|v| v.deploy.server.is_some(), "the server")
        .await;
    world.engine.deploy_open_ssh();
    let view = world
        .until(
            |v| v.deploy.ssh.as_ref().is_some_and(|s| s.problem.is_some()),
            "the problem",
        )
        .await;

    assert!(
        view.deploy
            .ssh
            .unwrap()
            .problem
            .unwrap()
            .contains("older core")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn blocking_asks_first_then_tells_the_computer_and_reads_again() {
    let world = on_ssh(attempts("admin", true, true)).await;
    world.computer.answer(
        "deploy.sshBlock",
        OK("Blocked 198.51.100.24 from SSH. The block ends by itself."),
    );

    world.engine.ssh_block("198.51.100.24".into());
    let confirm = world
        .until(|v| v.confirm.is_some(), "the question")
        .await
        .confirm
        .unwrap();
    assert_eq!(confirm.title, "Block 198.51.100.24 from SSH?");
    assert!(confirm.detail.contains("ends by itself"));
    assert!(confirm.danger);
    assert!(world.computer.params_of("deploy.sshBlock").is_empty());

    world.engine.confirm();
    world.until(|v| v.notice.is_some(), "done").await;

    assert_eq!(
        world.computer.params_of("deploy.sshBlock"),
        vec![Some(
            json!({"serverId": "srv1", "address": "198.51.100.24"})
        )]
    );
    world
        .until(
            |_| world.computer.params_of("deploy.sshAttempts").len() >= 2,
            "read again",
        )
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn unblocking_asks_first_then_tells_the_computer() {
    let world = on_ssh(attempts("admin", true, true)).await;
    world.computer.answer(
        "deploy.sshUnblock",
        OK("Unblocked. That address can reach SSH again."),
    );

    world.engine.ssh_unblock(7);
    let confirm = world
        .until(|v| v.confirm.is_some(), "the question")
        .await
        .confirm
        .unwrap();
    assert_eq!(confirm.title, "Let 198.51.100.25 back in?");
    world.engine.confirm();
    world.until(|v| v.notice.is_some(), "done").await;

    assert_eq!(
        world.computer.params_of("deploy.sshUnblock"),
        vec![Some(json!({"serverId": "srv1", "blockId": 7}))]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_viewer_cannot_block_or_unblock() {
    let world = on_ssh(attempts("viewer", true, true)).await;

    let ssh = screen(&world);
    assert!(!ssh.can_admin);
    assert!(ssh.addresses.iter().all(|a| !a.can_block));
    assert!(ssh.blocks.iter().all(|b| !b.can_unblock));
    world.engine.ssh_block("198.51.100.24".into());
    world.engine.ssh_unblock(7);
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;

    assert!(world.latest().unwrap().confirm.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn with_the_firewall_off_nothing_can_be_blocked_and_it_says_why() {
    let world = on_ssh(attempts("admin", true, false)).await;

    let ssh = screen(&world);
    assert!(ssh.addresses.iter().all(|a| !a.can_block));
    assert!(
        ssh.notices
            .iter()
            .any(|n| n.starts_with("The firewall is off"))
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn closing_the_server_closes_the_screen() {
    let world = on_ssh(attempts("admin", true, true)).await;

    world.engine.deploy_close_server();
    let view = world.until(|v| v.deploy.server.is_none(), "closed").await;

    assert!(view.deploy.ssh.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn the_newest_sign_ins_show_with_new_places_marked() {
    let now = now_ms();
    let mut answer = attempts("viewer", false, true);
    answer["signIns"] = json!([
        {"user": "deploy", "method": "Password", "address": "192.0.2.77", "country": "BR",
         "countryName": "Brazil", "newPlace": true, "fromApp": false, "trusted": false,
         "at": now - 5 * MINUTE},
        {"user": "deploy", "method": "Key", "address": "203.0.113.50", "country": null,
         "countryName": null, "newPlace": false, "fromApp": true, "trusted": false,
         "at": now - 2 * 60 * MINUTE},
        {"user": "backup", "method": "Key", "address": "10.1.2.3", "country": null,
         "countryName": null, "newPlace": false, "fromApp": false, "trusted": true,
         "at": now - 3 * 24 * 60 * MINUTE},
    ]);
    let world = on_ssh(answer).await;

    let ssh = screen(&world);
    let rows: Vec<_> = ssh
        .sign_ins
        .iter()
        .map(|s| {
            (
                s.user.as_str(),
                s.address.as_str(),
                s.detail.as_str(),
                s.mark.as_deref(),
                s.new_place,
            )
        })
        .collect();
    assert_eq!(
        rows,
        [
            (
                "deploy",
                "192.0.2.77",
                "Password, Brazil, 5m ago",
                Some("New place"),
                true
            ),
            (
                "deploy",
                "203.0.113.50",
                "Key, 2h ago",
                Some("This app"),
                false
            ),
            ("backup", "10.1.2.3", "Key, 3d ago", Some("Trusted"), false),
        ]
    );
    assert_eq!(ssh.sign_ins[0].flag.as_deref(), Some("🇧🇷"));
    assert!(ssh.sign_ins[1].flag.is_none());
    assert!(ssh.sign_ins_empty.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn no_sign_ins_says_so_and_an_older_answer_reads_the_same() {
    let world = on_ssh(attempts("admin", true, true)).await;

    let ssh = screen(&world);
    assert!(ssh.sign_ins.is_empty());
    assert_eq!(
        ssh.sign_ins_empty.as_deref(),
        Some("No SSH sign-ins yet. They show up here as sshd accepts them.")
    );
}
