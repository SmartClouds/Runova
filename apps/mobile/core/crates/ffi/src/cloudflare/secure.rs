//! Secure access (E187): a server behind one name through Cloudflare, with its ports closed. The
//! computer does the work (E186); this holds what the person picked, follows the steps, and says
//! where it stands. A computer from before it does not know the call, and the card stays away.

use super::asking;
use crate::engine::{Done, Engine, Runner, Task};
use crate::view::{
    CloudflareCheckedRowView, CloudflareDoorView, CloudflareSecureAccessView,
    CloudflareSecureFormView, CloudflareSecureStage, CloudflareStepState, CloudflareStepView,
    CloudflareTone,
};
use runova_rpc::RpcError;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::time::Duration;
use zeroize::Zeroizing;

/// How long typing rests before the name is looked up.
const TYPING: Duration = Duration::from_millis(400);

#[derive(Deserialize, Clone)]
struct RiskDto {
    kind: String,
    name: String,
}

#[derive(Deserialize, Clone)]
struct CheckDto {
    ok: bool,
    message: Option<String>,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct NowDto {
    domain: String,
    connected: bool,
    ports_closed: bool,
    ssh: String,
    #[serde(default)]
    reopens_ssh: bool,
    #[serde(default)]
    ssh_reopened: bool,
    #[serde(default)]
    warnings: Vec<String>,
    check: Option<CheckDto>,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct PlanDto {
    cloudflare: String,
    #[serde(default)]
    zones: Vec<String>,
    #[serde(default)]
    suggested_label: String,
    ssh_way: String,
    #[serde(default)]
    risks: Vec<RiskDto>,
    #[serde(default)]
    can_close_ssh: bool,
    problem: Option<String>,
    now: Option<NowDto>,
}

#[derive(Deserialize, Clone)]
struct StepDto {
    id: String,
    state: String,
    note: Option<String>,
}

#[derive(Deserialize, Clone)]
struct RunDto {
    kind: String,
    state: String,
    domain: String,
    ssh: Option<String>,
    error: Option<String>,
    #[serde(default)]
    steps: Vec<StepDto>,
}

#[derive(Deserialize, Clone)]
struct SecureDto {
    role: Option<String>,
    plan: Option<PlanDto>,
    problem: Option<String>,
    run: Option<RunDto>,
}

#[derive(Deserialize)]
struct LaunchedDto {
    run: Option<RunDto>,
    proof: Option<String>,
}

#[derive(Deserialize)]
struct CheckedDto {
    plan: PlanDto,
}

#[derive(Deserialize)]
struct NameDto {
    state: String,
    message: Option<String>,
}

/// What the person picked and what the computer last said, for the server whose page is open.
#[derive(Default)]
pub(super) struct SecureState {
    last: Option<SecureDto>,
    label: Option<String>,
    zone: Option<String>,
    leave_ssh: bool,
    accepted: bool,
    /// The full name that was looked up, and what came back.
    name: Option<(String, NameDto)>,
    /// Counts the changes to the name, so only the last one is looked up.
    typed: u64,
    /// Counts what changed `last` apart from reading it, so a read that was asked for before the
    /// change does not take it back.
    changes: u64,
    busy: bool,
    problem: Option<String>,
    proof: Option<String>,
    /// What to send once more with a password.
    waiting: Option<(&'static str, Map<String, Value>)>,
}

impl SecureState {
    pub(super) fn running(&self) -> bool {
        self.last
            .as_ref()
            .and_then(|s| s.run.as_ref())
            .is_some_and(|r| r.state == "running")
    }

    fn label<'a>(&'a self, plan: &'a PlanDto) -> &'a str {
        self.label.as_deref().unwrap_or(&plan.suggested_label)
    }

    fn zone<'a>(&'a self, plan: &'a PlanDto) -> &'a str {
        self.zone
            .as_ref()
            .filter(|zone| plan.zones.contains(zone))
            .or(plan.zones.first())
            .map_or("", String::as_str)
    }

    fn domain(&self, plan: &PlanDto) -> String {
        format!("{}.{}", self.label(plan), self.zone(plan))
    }
}

fn risk_text(kind: &str) -> &'static str {
    match kind {
        "not-on-cloudflare" => "Not in this Cloudflare account",
        "mail" => "Receives mail, which cannot go through Cloudflare",
        "deep-name" => "More dots than Cloudflare's free certificate covers",
        _ => "Answers there itself, outside Runova's websites",
    }
}

fn step_label(id: &str, run: &RunDto) -> String {
    let on = run.kind == "on";
    match id {
        "check" if on => "Check the server and the name".to_owned(),
        "check" => "Check the server".to_owned(),
        "nginx" => "Get the web server ready".to_owned(),
        "tunnel" => "Connect the server to Cloudflare and add the DNS record".to_owned(),
        "domain" => format!("Answer at {}", run.domain),
        "proof" => format!("Get in through {} from the computer", run.domain),
        "ports" => "Close ports 80 and 443".to_owned(),
        "ssh" if run.ssh.as_deref() == Some("cloudflare") => {
            "Move SSH behind Cloudflare".to_owned()
        }
        "ssh" => "Close SSH".to_owned(),
        "reopen" => "Open the ports and get in over SSH".to_owned(),
        "domainOff" => format!("Stop answering at {}", run.domain),
        "cleanUp" => "Point the websites back and tidy up at Cloudflare".to_owned(),
        other => other.to_owned(),
    }
}

fn step_state(state: &str) -> CloudflareStepState {
    match state {
        "running" => CloudflareStepState::Running,
        "done" => CloudflareStepState::Done,
        "failed" => CloudflareStepState::Failed,
        "skipped" => CloudflareStepState::Skipped,
        _ => CloudflareStepState::Waiting,
    }
}

fn doors(web_open: bool, ssh_open: bool) -> Vec<CloudflareDoorView> {
    [("80", web_open), ("443", web_open), ("SSH", ssh_open)]
        .into_iter()
        .map(|(name, open)| CloudflareDoorView {
            label: format!("{name} {}", if open { "open" } else { "closed" }),
            open,
        })
        .collect()
}

fn ssh_text(plan: &PlanDto) -> String {
    const BACK: &str =
        "If the name ever stops answering, the server opens SSH again after 15 minutes.";
    if !plan.can_close_ssh {
        "Update the server core first. This version cannot open SSH again by itself, so SSH stays open for now.".to_owned()
    } else if plan.ssh_way == "cloudflare" {
        format!(
            "Terminals and files in Runova keep working, through Cloudflare. Other SSH programs stop getting in. {BACK}"
        )
    } else {
        format!(
            "Terminals and files stop working until you open SSH again, because the Cloudflare token has no Access permission. {BACK}"
        )
    }
}

fn blank(stage: CloudflareSecureStage) -> CloudflareSecureAccessView {
    CloudflareSecureAccessView {
        stage,
        headline: "Off: every address can try this server's ports".to_owned(),
        tone: CloudflareTone::Warning,
        text: None,
        domain: String::new(),
        works: false,
        doors: Vec::new(),
        form: None,
        risks: Vec::new(),
        risks_text: None,
        accepted: false,
        steps: Vec::new(),
        notes: Vec::new(),
        problem: None,
        primary_label: None,
        can_primary: false,
        can_undo: false,
        can_check: false,
        can_turn_off: false,
        busy: false,
        proof: None,
    }
}

fn run_view(run: &RunDto, owner: bool) -> CloudflareSecureAccessView {
    let failed = run.state == "failed";
    let on = run.kind == "on";
    let mut view = blank(if failed {
        CloudflareSecureStage::Failed
    } else {
        CloudflareSecureStage::Running
    });
    view.domain.clone_from(&run.domain);
    view.headline = match (failed, on) {
        (true, _) => "It stopped on the way",
        (false, true) => "Turning on secure access",
        (false, false) => "Turning off secure access",
    }
    .to_owned();
    view.tone = if failed {
        CloudflareTone::Bad
    } else {
        CloudflareTone::Warning
    };
    view.text = Some(
        match (failed, on) {
            (true, true) => {
                "Try again goes on from where it stopped. Undo takes back what was made."
            }
            (true, false) => "Try again goes on from where it stopped.",
            _ => {
                "This takes a few minutes. The computer does the work, so keep Runova open there. You can leave this page."
            }
        }
        .to_owned(),
    );
    view.steps = run
        .steps
        .iter()
        .map(|step| CloudflareStepView {
            label: step_label(&step.id, run),
            state: step_state(&step.state),
            detail: step.note.clone(),
        })
        .collect();
    view.problem.clone_from(&run.error);
    if failed && owner {
        view.primary_label = Some("Try again".to_owned());
        view.can_primary = true;
        view.can_undo = on;
    }
    view
}

fn risks_into(view: &mut CloudflareSecureAccessView, plan: &PlanDto, accepted: bool) {
    if plan.risks.is_empty() {
        return;
    }
    view.risks = plan
        .risks
        .iter()
        .map(|risk| CloudflareCheckedRowView {
            label: risk.name.clone(),
            text: risk_text(&risk.kind).to_owned(),
            ok: false,
            chip: None,
        })
        .collect();
    let (need, stop) = if plan.risks.len() == 1 {
        ("This needs", "It stops")
    } else {
        ("These need", "They stop")
    };
    view.risks_text = Some(format!(
        "{need} ports 80 and 443 open, so they stay open, and SSH with them. {stop} answering if you close the ports anyway."
    ));
    view.accepted = accepted;
}

fn on_view(
    state: &SecureState,
    plan: &PlanDto,
    now: &NowDto,
    run: Option<&RunDto>,
    owner: bool,
) -> CloudflareSecureAccessView {
    let mut view = blank(CloudflareSecureStage::On);
    let failed_check = now.check.as_ref().filter(|check| !check.ok);
    view.works = now.connected && failed_check.is_none();
    let ssh_open = now.ssh == "open" || now.ssh_reopened;
    let (headline, tone) = if !view.works {
        ("The name does not answer", CloudflareTone::Bad)
    } else if !now.ports_closed {
        (
            "The name works, but the ports are still open",
            CloudflareTone::Warning,
        )
    } else if ssh_open {
        (
            "On: ports 80 and 443 are closed, SSH is open",
            CloudflareTone::Good,
        )
    } else {
        ("On: only your own name leads in", CloudflareTone::Good)
    };
    view.headline = headline.to_owned();
    view.tone = tone;
    view.domain.clone_from(&now.domain);
    view.doors = doors(!now.ports_closed, ssh_open);
    view.text = (now.ssh != "open").then(|| {
        if now.reopens_ssh {
            "If the name stops answering, the server opens SSH again by itself and closes it once the name is back."
        } else {
            "SSH does not open by itself if the name stops answering. Turn that on under Advanced."
        }
        .to_owned()
    });
    view.problem = failed_check.and_then(|check| check.message.clone());
    view.notes.clone_from(&now.warnings);
    if let Some(run) = run.filter(|run| run.kind == "on") {
        view.notes
            .extend(run.steps.iter().filter_map(|step| step.note.clone()));
    }
    view.can_check = true;
    if owner {
        view.can_turn_off = true;
        let ssh_left = now.ports_closed && ssh_open && !now.ssh_reopened && plan.can_close_ssh;
        if finish_name(plan, now).is_some() && (!now.ports_closed || ssh_left) {
            if !now.ports_closed {
                risks_into(&mut view, plan, state.accepted);
            }
            view.primary_label = Some(
                if now.ports_closed {
                    "Close SSH too"
                } else {
                    "Close the ports"
                }
                .to_owned(),
            );
            view.can_primary = view.risks.is_empty() || state.accepted;
        }
    }
    view
}

/// The name that is on already, split into its label and its zone.
fn finish_name(plan: &PlanDto, now: &NowDto) -> Option<(String, String)> {
    plan.zones.iter().find_map(|zone| {
        let label = now.domain.strip_suffix(zone)?.strip_suffix('.')?;
        Some((label.to_owned(), zone.clone()))
    })
}

fn form_view(state: &SecureState, plan: &PlanDto) -> CloudflareSecureAccessView {
    let mut view = blank(CloudflareSecureStage::Form);
    let domain = state.domain(plan);
    let checked = state
        .name
        .as_ref()
        .filter(|(name, _)| *name == domain)
        .map(|(_, checked)| checked);
    let bad = checked.is_some_and(|c| matches!(c.state.as_str(), "taken" | "invalid"));
    let closes = plan.risks.is_empty() || state.accepted;
    let close_ssh = plan.can_close_ssh && !state.leave_ssh;
    view.doors = doors(!closes, !(closes && close_ssh));
    risks_into(&mut view, plan, state.accepted);
    if closes {
        view.notes.push(
            "The websites in Runova go through Cloudflare too. Websites set up outside Runova stop answering when the ports close.".to_owned(),
        );
    }
    view.text = Some(
        "No port closes until the computer has got in through the new name. If a step fails, the ports stay as they are.".to_owned(),
    );
    view.problem.clone_from(&plan.problem);
    view.form = Some(CloudflareSecureFormView {
        label: state.label(plan).to_owned(),
        zones: plan.zones.clone(),
        zone: state.zone(plan).to_owned(),
        name_text: match checked {
            Some(c) if bad => c
                .message
                .clone()
                .unwrap_or_else(|| "That name cannot be used.".to_owned()),
            Some(c) if c.state == "own" => {
                format!("{domain} is this server's name already.")
            }
            Some(_) => format!("{domain} is free. Runova adds its DNS record for you."),
            None => "Looking the name up".to_owned(),
        },
        name_bad: bad,
        close_ssh,
        can_close_ssh: plan.can_close_ssh,
        ssh_text: ssh_text(plan),
    });
    view.works = true;
    view.can_primary = !bad && !state.label(plan).is_empty() && plan.problem.is_none();
    view.primary_label = Some("Turn on secure access".to_owned());
    view.domain = domain;
    view
}

fn blocked(text: &str) -> CloudflareSecureAccessView {
    let mut view = blank(CloudflareSecureStage::Blocked);
    view.text = Some(text.to_owned());
    view
}

fn view_of(state: &SecureState) -> Option<CloudflareSecureAccessView> {
    let last = state.last.as_ref()?;
    let owner = last.role.as_deref() == Some("owner");
    let mut view = match (&last.run, &last.plan) {
        (Some(run), _) if run.state != "done" => run_view(run, owner),
        (run, Some(plan)) => match &plan.now {
            Some(now) => on_view(state, plan, now, run.as_ref(), owner),
            None if !owner => blocked("Only an Owner of this server can turn on secure access."),
            None => match plan.cloudflare.as_str() {
                "ready" => form_view(state, plan),
                "no-account" => blocked(
                    "Connect a Cloudflare account first: go back to Cloudflare and add its token.",
                ),
                "locked" => blocked(
                    "The computer's saved servers are locked with a passkey, and the Cloudflare token with them. Unlock them there first.",
                ),
                _ => blocked(
                    "No active domain in your Cloudflare accounts can be used for this server. Add one, or wait for a new one to become active.",
                ),
            },
        },
        // A finished run whose new state is still being read, or a server that did not answer.
        (_, None) => {
            let mut view = blocked("");
            view.text = None;
            view.problem = last.problem.clone();
            view
        }
    };
    view.busy = state.busy;
    if state.busy {
        view.can_primary = false;
    }
    if state.problem.is_some() {
        view.problem.clone_from(&state.problem);
    }
    view.proof.clone_from(&state.proof);
    Some(view)
}

impl Runner {
    pub(super) fn open_secure(&mut self) {
        self.cloudflare.secure = SecureState {
            changes: self.cloudflare.secure.changes + 1,
            ..SecureState::default()
        };
        self.load_secure();
    }

    fn redraw_secure(&mut self) {
        let secure = view_of(&self.cloudflare.secure);
        let running = self.cloudflare.secure.running();
        if let Some(origin) = self.view.cloudflare.origin.as_mut() {
            origin.secure = secure;
            if running {
                // The run keeps its own firewall changes; nobody has to.
                origin.pending = None;
            }
        }
    }

    pub(super) fn load_secure(&mut self) {
        let Some(id) = self.origin_id() else {
            return;
        };
        let asked = id.clone();
        let changes = self.cloudflare.secure.changes;
        self.cf_or(
            "cloudflare.secureAccess",
            Some(json!({ "serverId": id })),
            move |r, result: Result<SecureDto, RpcError>| {
                if r.origin_id().as_deref() != Some(asked.as_str())
                    || r.cloudflare.secure.changes != changes
                {
                    return;
                }
                match result {
                    Ok(read) => {
                        let was_running = r.cloudflare.secure.running();
                        r.cloudflare.secure.last = Some(read);
                        r.after_secure_read(was_running);
                    }
                    Err(RpcError::Refused { code, .. }) if code == "unknown-method" => {}
                    Err(error) => {
                        if r.cloudflare.secure.last.is_none() {
                            r.cloudflare.secure.last = Some(SecureDto {
                                role: None,
                                plan: None,
                                problem: Some(error.to_string()),
                                run: None,
                            });
                        }
                    }
                }
                r.redraw_secure();
            },
        );
    }

    fn after_secure_read(&mut self, was_running: bool) {
        let state = &self.cloudflare.secure;
        let ended = state
            .last
            .as_ref()
            .and_then(|s| s.run.as_ref())
            .filter(|run| run.state == "done")
            .map(|run| run.kind == "on");
        if was_running && let Some(on) = ended {
            self.view.notice = Some(
                if on {
                    "Secure access is on."
                } else {
                    "Secure access is off."
                }
                .to_owned(),
            );
        }
        if was_running && !self.cloudflare.secure.running() {
            self.load_origin();
        }
        if self.cloudflare.secure.name.is_none() {
            self.look_name_up(Duration::ZERO);
        }
    }

    /// Asks whether the name is free once typing rests, and only for the last one typed.
    fn look_name_up(&mut self, rest: Duration) {
        self.cloudflare.secure.typed += 1;
        let typed = self.cloudflare.secure.typed;
        let attempt = self.attempt;
        let tx = self.done_tx.clone();
        tokio::spawn(async move {
            tokio::time::sleep(rest).await;
            let task: Task = Box::new(move |r| r.ask_name(typed));
            let _ = tx.send(Done::Run { attempt, task });
        });
    }

    fn ask_name(&mut self, typed: u64) {
        let state = &self.cloudflare.secure;
        let Some(plan) = state.last.as_ref().and_then(|s| s.plan.as_ref()) else {
            return;
        };
        let owner = state.last.as_ref().and_then(|s| s.role.as_deref()) == Some("owner");
        if typed != state.typed
            || !owner
            || plan.now.is_some()
            || plan.cloudflare != "ready"
            || state.label(plan).is_empty()
        {
            return;
        }
        let domain = state.domain(plan);
        let params = json!({
            "serverId": self.origin_id(), "zone": state.zone(plan), "label": state.label(plan),
        });
        self.cf(
            "cloudflare.secureAccessName",
            Some(params),
            move |r, result: Result<NameDto, String>| {
                // A name that cannot be looked up now is checked again before anything changes.
                if let Ok(checked) = result
                    && typed == r.cloudflare.secure.typed
                {
                    r.cloudflare.secure.name = Some((domain, checked));
                    r.redraw_secure();
                }
            },
        );
    }

    fn pick(&mut self, change: impl FnOnce(&mut SecureState)) {
        change(&mut self.cloudflare.secure);
        self.redraw_secure();
    }

    /// The one button: turn on, try again, or close what is still open.
    fn secure_go(&mut self) {
        let Some(id) = self.origin_id() else {
            return;
        };
        let state = &self.cloudflare.secure;
        let Some(last) = state.last.clone() else {
            return;
        };
        if state.busy {
            return;
        }
        let mut params = Map::new();
        params.insert("serverId".to_owned(), id.into());
        if last.run.as_ref().is_some_and(|run| run.state == "failed") {
            self.launch("cloudflare.secureAccessRetry", params);
            return;
        }
        let Some(plan) = last.plan else {
            return;
        };
        let (label, zone, close_ssh) = match &plan.now {
            Some(now) => match finish_name(&plan, now) {
                Some((label, zone)) => (label, zone, true),
                None => return,
            },
            None => (
                state.label(&plan).to_owned(),
                state.zone(&plan).to_owned(),
                plan.can_close_ssh && !state.leave_ssh,
            ),
        };
        params.insert("zone".to_owned(), zone.into());
        params.insert("label".to_owned(), label.into());
        params.insert("closeSsh".to_owned(), close_ssh.into());
        params.insert("acceptRisks".to_owned(), state.accepted.into());
        self.launch("cloudflare.secureAccessStart", params);
    }

    fn secure_off(&mut self) {
        let Some(id) = self.origin_id() else {
            return;
        };
        let mut params = Map::new();
        params.insert("serverId".to_owned(), id.into());
        self.launch("cloudflare.secureAccessOff", params);
    }

    /// Sends what starts a run. The password, if any, is only ever in what is sent.
    fn launch(&mut self, method: &'static str, params: Map<String, Value>) {
        let state = &mut self.cloudflare.secure;
        state.waiting = Some((method, params.clone()));
        self.send_launch(method, params);
    }

    fn send_launch(&mut self, method: &'static str, params: Map<String, Value>) {
        let asked = self.origin_id();
        self.pick(|state| {
            state.busy = true;
            state.problem = None;
        });
        self.cf(
            method,
            Some(Value::Object(params)),
            move |r, result: Result<LaunchedDto, String>| {
                if r.origin_id() != asked {
                    return;
                }
                r.pick(|state| {
                    state.busy = false;
                    match result {
                        Ok(LaunchedDto { run: Some(run), .. }) => {
                            state.proof = None;
                            state.waiting = None;
                            if let Some(last) = state.last.as_mut() {
                                last.run = Some(run);
                                state.changes += 1;
                            }
                        }
                        Ok(LaunchedDto { proof, .. }) => state.proof = proof,
                        Err(problem) => state.problem = Some(problem),
                    }
                });
            },
        );
    }

    fn secure_prove(&mut self, password: Zeroizing<String>, code: String) {
        let Some((method, mut params)) = self.cloudflare.secure.waiting.clone() else {
            return;
        };
        if !password.is_empty() {
            params.insert("password".to_owned(), password.as_str().into());
        }
        if !code.trim().is_empty() {
            params.insert("totpCode".to_owned(), code.trim().into());
        }
        self.send_launch(method, params);
    }

    fn secure_check(&mut self) {
        let Some(id) = self.origin_id() else {
            return;
        };
        self.pick(|state| {
            state.busy = true;
            state.problem = None;
        });
        let asked = id.clone();
        self.cf(
            "cloudflare.secureAccessCheck",
            Some(json!({ "serverId": id })),
            move |r, result: Result<CheckedDto, String>| {
                if r.origin_id().as_deref() != Some(asked.as_str()) {
                    return;
                }
                r.pick(|state| {
                    state.busy = false;
                    match result {
                        Ok(checked) => {
                            if let Some(last) = state.last.as_mut() {
                                last.plan = Some(checked.plan);
                                state.changes += 1;
                            }
                        }
                        Err(problem) => state.problem = Some(problem),
                    }
                });
            },
        );
    }

    fn secure_turn_off(&mut self) {
        let domain = self
            .view
            .cloudflare
            .origin
            .as_ref()
            .and_then(|o| o.secure.as_ref())
            .map_or_else(String::new, |s| s.domain.clone());
        self.ask(
            asking(
                format!("Turn off secure access on {}?", self.origin_name()),
                format!(
                    "Ports 80, 443 and SSH open again, the websites point straight at the server, and {domain} stops leading to it. Runova makes sure the computer gets in over SSH before it takes the name away."
                ),
                "Turn off",
            ),
            Runner::secure_off,
        );
    }
}

#[uniffi::export]
impl Engine {
    /// The name for the server, without its domain.
    pub fn cloudflare_secure_name(&self, label: String) {
        self.run(move |r| {
            r.pick(|state| state.label = Some(label.trim().to_lowercase()));
            r.look_name_up(TYPING);
        });
    }

    pub fn cloudflare_secure_zone(&self, zone: String) {
        self.run(move |r| {
            r.pick(|state| state.zone = Some(zone));
            r.look_name_up(Duration::ZERO);
        });
    }

    pub fn cloudflare_secure_close_ssh(&self, close: bool) {
        self.run(move |r| r.pick(|state| state.leave_ssh = !close));
    }

    /// Close the ports even though some sites need them open.
    pub fn cloudflare_secure_accept(&self, accepted: bool) {
        self.run(move |r| r.pick(|state| state.accepted = accepted));
    }

    /// The card's one button: turn on, try again, or close what is still open.
    pub fn cloudflare_secure_go(&self) {
        self.run(Runner::secure_go);
    }

    /// Takes back what a stopped run made.
    pub fn cloudflare_secure_undo(&self) {
        self.run(Runner::secure_off);
    }

    pub fn cloudflare_secure_check(&self) {
        self.run(Runner::secure_check);
    }

    pub fn cloudflare_secure_turn_off(&self) {
        self.run(Runner::secure_turn_off);
    }

    /// Goes on with the password, or a code from an authenticator app, the server asked for.
    pub fn cloudflare_secure_prove(&self, password: String, code: String) {
        let password = Zeroizing::new(password);
        self.run(move |r| r.secure_prove(password, code));
    }

    pub fn cloudflare_secure_cancel_proof(&self) {
        self.run(|r| {
            r.pick(|state| {
                state.proof = None;
                state.waiting = None;
                state.problem = None;
            });
        });
    }
}
