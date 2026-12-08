//! Wrong SSH passwords on a Deploy server (T031), as the desktop's Security, SSH sign-ins tab has
//! them: the counts, the addresses that guessed with their country, the user names they tried, and
//! the addresses blocked at the firewall. An Admin blocks an address or lets it back in, each behind
//! a question. The settings and auto-block (an Owner's, with a step-up) stay on the computer. The
//! newest SSH sign-ins (T033) are listed too, a sign-in from a new place marked.

use crate::engine::{Engine, Runner};
use crate::labels::ago_label;
use crate::traffic::{flag, grouped, in_label, minutes_label, now_ms};
use crate::view::ConfirmView;
use serde::Deserialize;
use serde_json::json;

/// The list is read again every 8 ticks while the screen is open, as the traffic lists are.
const EVERY_TICKS: u32 = 8;
const NO_ATTEMPTS: &str = "No wrong SSH passwords in the last 7 days.";
const NO_BLOCKS: &str = "No address is blocked from SSH.";
const NO_SIGN_INS: &str = "No SSH sign-ins yet. They show up here as sshd accepts them.";

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct SshTileView {
    pub label: String,
    pub value: String,
    pub detail: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct SshAddressView {
    pub address: String,
    /// "12 wrong passwords".
    pub count_label: String,
    /// The country, when known, and when it last tried.
    pub detail: String,
    /// "Blocked, lifted in 59m" while it is blocked.
    pub blocked_label: Option<String>,
    pub can_block: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct SshUserView {
    pub user_name: String,
    pub count_label: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct SshBlockView {
    pub id: i64,
    pub address: String,
    pub reason: String,
    /// Who blocked it and when, which ports, and when it is lifted.
    pub detail: String,
    pub can_unblock: bool,
}

/// One SSH sign-in sshd accepted (T033).
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct SshSignInView {
    pub user: String,
    pub address: String,
    /// The country's flag, when known.
    pub flag: Option<String>,
    /// "Password, Brazil, 5m ago".
    pub detail: String,
    /// "New place", "This app" or "Trusted".
    pub mark: Option<String>,
    /// Drawn as a warning.
    pub new_place: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct SshGuardScreen {
    pub server_id: String,
    pub server_name: String,
    pub loading: bool,
    pub problem: Option<String>,
    pub can_admin: bool,
    pub tiles: Vec<SshTileView>,
    /// Shown while sshd still accepts passwords.
    pub passwords_warning: Option<String>,
    /// Why counting or blocking cannot work right now.
    pub notices: Vec<String>,
    pub addresses: Vec<SshAddressView>,
    pub users: Vec<SshUserView>,
    pub blocks: Vec<SshBlockView>,
    /// Said in place of the addresses when nobody guessed.
    pub empty: Option<String>,
    /// Said in place of the blocked list when it is empty.
    pub blocks_empty: Option<String>,
    /// The newest sign-ins (T033). Last and with defaults, so screens built without them need no
    /// change.
    #[uniffi(default = [])]
    pub sign_ins: Vec<SshSignInView>,
    /// Said in place of the sign-ins when there are none.
    #[uniffi(default = None)]
    pub sign_ins_empty: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct AddressDto {
    address: String,
    count: i64,
    last_seen: i64,
    country_name: Option<String>,
    block_id: Option<i64>,
    blocked_until: Option<i64>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct UserDto {
    user_name: String,
    count: i64,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct BlockDto {
    id: i64,
    address: String,
    reason: String,
    automatic: bool,
    created_by: Option<String>,
    created_at: i64,
    expires_at: i64,
    ports: Vec<u32>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct SignInDto {
    user: String,
    method: String,
    address: String,
    country: Option<String>,
    country_name: Option<String>,
    new_place: bool,
    from_app: bool,
    trusted: bool,
    at: i64,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct AttemptsDto {
    role: Option<String>,
    last24_hours: i64,
    last7_days: i64,
    passwords_accepted: Option<bool>,
    firewall: String,
    firewall_active: bool,
    enabled: bool,
    attempts: u32,
    window_minutes: u32,
    block_minutes: u32,
    auto_block: bool,
    read_problem: Option<String>,
    addresses: Vec<AddressDto>,
    users: Vec<UserDto>,
    blocks: Vec<BlockDto>,
    sign_ins: Vec<SignInDto>,
}

fn passwords(count: i64) -> String {
    if count == 1 {
        "1 wrong password".to_owned()
    } else {
        format!("{} wrong passwords", grouped(count))
    }
}

fn ports_label(ports: &[u32]) -> String {
    match ports {
        [] => "sshd's ports".to_owned(),
        [one] => format!("port {one}"),
        many => {
            let list: Vec<String> = many.iter().map(u32::to_string).collect();
            format!("ports {}", list.join(", "))
        }
    }
}

/// Everything the screen says, from the computer's answer.
fn fill(screen: &mut SshGuardScreen, dto: AttemptsDto, now: i64) {
    let can_admin = matches!(dto.role.as_deref(), Some("owner" | "admin"));
    let can_block = can_admin && dto.firewall != "none" && dto.firewall_active;
    screen.loading = false;
    screen.problem = None;
    screen.can_admin = can_admin;
    let auto = if dto.auto_block {
        format!(
            "Auto-block is on, for {}.",
            minutes_label(dto.block_minutes)
        )
    } else {
        "Auto-block is off. An Owner can turn it on on the computer.".to_owned()
    };
    screen.tiles = vec![
        SshTileView {
            label: "Last 24 hours".to_owned(),
            value: grouped(dto.last24_hours),
            detail: "wrong passwords".to_owned(),
        },
        SshTileView {
            label: "Last 7 days".to_owned(),
            value: grouped(dto.last7_days),
            detail: "wrong passwords".to_owned(),
        },
        SshTileView {
            label: "Flags an address".to_owned(),
            value: format!("{} in {}", dto.attempts, minutes_label(dto.window_minutes)),
            detail: auto,
        },
    ];
    screen.passwords_warning = (dto.passwords_accepted == Some(true)).then(|| {
        format!(
            "sshd on {} still accepts passwords, so any of these guesses could get in. Turn password sign-in off on the computer (Security, Checklist) and only keys work.",
            screen.server_name
        )
    });
    let mut notices = Vec::new();
    if let Some(problem) = dto.read_problem {
        notices.push(problem);
    }
    if !dto.enabled {
        notices.push("Watching for SSH password guessing is off, so nothing new is counted. Turn it on on the computer.".to_owned());
    }
    if dto.firewall == "none" {
        notices.push("Blocking needs ufw or firewalld, and neither is installed.".to_owned());
    } else if !dto.firewall_active {
        notices.push(
            "The firewall is off, so blocking would do nothing. Turn it on under Firewall on the computer."
                .to_owned(),
        );
    }
    screen.notices = notices;
    screen.addresses = dto
        .addresses
        .into_iter()
        .map(|a| {
            let seen = format!("last {}", ago_label(now - a.last_seen));
            SshAddressView {
                count_label: passwords(a.count),
                detail: a
                    .country_name
                    .map_or_else(|| seen.clone(), |c| format!("{c}, {seen}")),
                blocked_label: a.block_id.map(|_| {
                    a.blocked_until.map_or_else(
                        || "Blocked".to_owned(),
                        |until| format!("Blocked, lifted in {}", in_label(until - now)),
                    )
                }),
                can_block: can_block && a.block_id.is_none(),
                address: a.address,
            }
        })
        .collect();
    screen.empty = screen.addresses.is_empty().then(|| NO_ATTEMPTS.to_owned());
    screen.users = dto
        .users
        .into_iter()
        .map(|u| SshUserView {
            count_label: grouped(u.count),
            user_name: u.user_name,
        })
        .collect();
    screen.blocks = dto
        .blocks
        .into_iter()
        .map(|b| {
            let who = if b.automatic {
                "Auto-block".to_owned()
            } else {
                b.created_by
                    .map_or_else(|| "By hand".to_owned(), |by| format!("By {by}"))
            };
            SshBlockView {
                detail: format!(
                    "{who}, {}, {}. Lifted in {}.",
                    ago_label(now - b.created_at),
                    ports_label(&b.ports),
                    in_label(b.expires_at - now)
                ),
                id: b.id,
                address: b.address,
                reason: b.reason,
                can_unblock: can_admin,
            }
        })
        .collect();
    screen.blocks_empty = screen.blocks.is_empty().then(|| NO_BLOCKS.to_owned());
    screen.sign_ins = dto
        .sign_ins
        .into_iter()
        .map(|s| {
            let mut detail = vec![s.method];
            detail.extend(s.country_name);
            detail.push(ago_label(now - s.at));
            let mark = if s.new_place {
                Some("New place")
            } else if s.from_app {
                Some("This app")
            } else if s.trusted {
                Some("Trusted")
            } else {
                None
            };
            SshSignInView {
                flag: s.country.as_deref().and_then(flag),
                detail: detail.join(", "),
                mark: mark.map(str::to_owned),
                new_place: s.new_place,
                user: s.user,
                address: s.address,
            }
        })
        .collect();
    screen.sign_ins_empty = screen.sign_ins.is_empty().then(|| NO_SIGN_INS.to_owned());
}

impl Runner {
    pub(crate) fn open_ssh(&mut self) {
        let Some(server) = self.view.deploy.server.as_ref() else {
            return;
        };
        self.view.deploy.ssh = Some(SshGuardScreen {
            server_id: server.id.clone(),
            server_name: server.name.clone(),
            loading: true,
            ..SshGuardScreen::default()
        });
        self.ssh_load();
    }

    pub(crate) fn refresh_ssh(&mut self) {
        let tick = self.ticks;
        self.ticks = self.ticks.wrapping_add(1);
        if tick != 0 && tick.is_multiple_of(EVERY_TICKS) {
            self.ssh_load();
        }
    }

    fn ssh_load(&mut self) {
        let Some(id) = self.view.deploy.ssh.as_ref().map(|s| s.server_id.clone()) else {
            return;
        };
        let asked_for = id.clone();
        self.cf(
            "deploy.sshAttempts",
            Some(json!({ "serverId": id })),
            move |r, result: Result<AttemptsDto, String>| {
                let Some(screen) = r
                    .view
                    .deploy
                    .ssh
                    .as_mut()
                    .filter(|s| s.server_id == asked_for)
                else {
                    return;
                };
                match result {
                    Ok(dto) => fill(screen, dto, now_ms()),
                    Err(problem) => {
                        screen.loading = false;
                        screen.problem = Some(problem);
                    }
                }
            },
        );
    }

    fn ssh_block(&mut self, address: &str) {
        let Some(screen) = self.view.deploy.ssh.as_ref() else {
            return;
        };
        if !screen
            .addresses
            .iter()
            .any(|a| a.address == address && a.can_block)
        {
            return;
        }
        let (server, address) = (screen.server_id.clone(), address.to_owned());
        self.ask(
            ConfirmView {
                title: format!("Block {address} from SSH?"),
                detail: format!(
                    "The firewall drops every connection from {address} to sshd until the block ends by itself. It can still reach the websites and every other port."
                ),
                action: "Block".to_owned(),
                danger: true,
            },
            move |runner| {
                runner.op(
                    "deploy.sshBlock",
                    Some(json!({ "serverId": server, "address": address })),
                    Runner::ssh_load,
                );
            },
        );
    }

    fn ssh_unblock(&mut self, block_id: i64) {
        let Some(screen) = self.view.deploy.ssh.as_ref() else {
            return;
        };
        let Some(block) = screen
            .blocks
            .iter()
            .find(|b| b.id == block_id && b.can_unblock)
        else {
            return;
        };
        let (server, address) = (screen.server_id.clone(), block.address.clone());
        self.ask(
            ConfirmView {
                title: format!("Let {address} back in?"),
                detail: "Its SSH connections go through again right away.".to_owned(),
                action: "Unblock".to_owned(),
                danger: true,
            },
            move |runner| {
                runner.op(
                    "deploy.sshUnblock",
                    Some(json!({ "serverId": server, "blockId": block_id })),
                    Runner::ssh_load,
                );
            },
        );
    }
}

#[uniffi::export]
impl Engine {
    /// Opens the wrong SSH passwords of the open server.
    pub fn deploy_open_ssh(&self) {
        self.run(Runner::open_ssh);
    }

    pub fn ssh_close(&self) {
        self.run(|r| r.view.deploy.ssh = None);
    }

    pub fn ssh_block(&self, address: String) {
        self.run(move |r| r.ssh_block(&address));
    }

    pub fn ssh_unblock(&self, block_id: i64) {
        self.run(move |r| r.ssh_unblock(block_id));
    }
}
