//! Suspicious processes on a Deploy server (T038), as the desktop's Security tab keeps them: the
//! open evidence (a web runtime that started a shell, a crypto miner...), each piece with its
//! reasons, where and when it ran, whether it still runs, and the process tree the core kept, as
//! indented lines. An Admin's or the Owner's only, which the computer checks, since command lines
//! can hold secrets. Read only: Kill, Stop and Mark reviewed stay on the computer.
//!
//! Every text here comes from the server and is shown as it came, never read as markup.

use crate::engine::{Engine, Runner};
use crate::labels::ago_label;
use crate::traffic::now_ms;
use serde::Deserialize;
use serde_json::json;
use std::collections::{HashMap, HashSet};

/// The evidence is read again every 8 ticks while the screen is open, as the SSH list is.
const EVERY_TICKS: u32 = 8;
/// Past this depth a tree stops indenting, so a long chain still fits a phone.
const MAX_DEPTH: u32 = 8;
const NOTHING: &str = "Nothing suspicious waits for a look.";
const READ_ONLY: &str = "Kill, Stop and Mark reviewed are on the computer.";
const NO_TREE: &str = "Its process tree is on the computer, under Security.";
const PART_OF_TREE: &str = "The core kept only part of the tree, so some processes are missing.";
const CUT_SHORT: &str = "The command line was cut short.";

/// One process of a tree, indented by `depth`.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct ProcessLineView {
    pub depth: u32,
    pub name: String,
    /// "PID 10052, www-data, 0.1% CPU", and "main process" for the container's own.
    pub detail: String,
    /// The whole command line, each argument quoted as needed. Drawn in monospace and wrapped.
    pub command: String,
    /// "The command line was cut short." when the core kept only its start.
    pub note: Option<String>,
    /// Why the core flagged it, as chips.
    pub reasons: Vec<String>,
    /// Drawn as a danger.
    pub flagged: bool,
    /// Its network connections, "local → remote".
    pub connections: Vec<String>,
}

/// One piece of open evidence.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct ProcessEvidenceItemView {
    pub id: i64,
    /// "sh, PID 10052".
    pub title: String,
    /// Why it was flagged, as chips.
    pub reasons: Vec<String>,
    /// "In shop-web-1, 5m ago, seen 3 times" or "On the host, 2h ago".
    pub where_when: String,
    /// "Still running" while the process does.
    pub running: Option<String>,
    /// The snapshot tree, flagged processes marked.
    pub lines: Vec<ProcessLineView>,
    /// Said under the tree, or in its place when there is none.
    pub tree_note: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct ProcessEvidenceScreen {
    pub server_id: String,
    pub server_name: String,
    pub loading: bool,
    /// Why the evidence could not be read (a viewer, an older core...).
    pub problem: Option<String>,
    /// What the core says when it cannot watch processes.
    pub notice: Option<String>,
    /// "2 open, checked 1m ago".
    pub summary: Option<String>,
    pub items: Vec<ProcessEvidenceItemView>,
    /// Said in place of the items when nothing is open.
    pub empty: Option<String>,
    /// That Kill, Stop and Mark reviewed are on the computer.
    pub read_only: String,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct NodeDto {
    pid: i64,
    parent_pid: i64,
    name: String,
    user: Option<String>,
    cpu: Option<f64>,
    command_line: String,
    cut_short: bool,
    reasons: Vec<String>,
    flagged: bool,
    main: bool,
    connections: Vec<String>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct TreeDto {
    nodes: Vec<NodeDto>,
    truncated: bool,
    problem: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct ItemDto {
    id: i64,
    #[serde(rename = "where")]
    place: Option<String>,
    process_name: String,
    pid: i64,
    reasons: Vec<String>,
    last_seen: i64,
    occurrences: i64,
    still_running: bool,
    tree: Option<TreeDto>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct EvidenceDto {
    open_count: i64,
    problem: Option<String>,
    last_check: Option<i64>,
    items: Vec<ItemDto>,
}

fn line(node: NodeDto, depth: u32) -> ProcessLineView {
    let mut detail = vec![format!("PID {}", node.pid)];
    detail.extend(node.user);
    if let Some(cpu) = node.cpu.filter(|c| c.is_finite()) {
        detail.push(format!("{cpu:.1}% CPU"));
    }
    if node.main {
        detail.push("main process".to_owned());
    }
    ProcessLineView {
        depth: depth.min(MAX_DEPTH),
        name: node.name,
        detail: detail.join(", "),
        command: node.command_line,
        note: node.cut_short.then(|| CUT_SHORT.to_owned()),
        flagged: node.flagged || !node.reasons.is_empty(),
        reasons: node.reasons,
        connections: node.connections,
    }
}

/// The tree as lines, parents before their children. A process whose parent is not in the tree
/// starts a line of its own, and a loop (which a real tree never has) is broken where it closes,
/// so every process shows exactly once.
fn tree_lines(nodes: Vec<NodeDto>) -> Vec<ProcessLineView> {
    let pids: HashSet<i64> = nodes.iter().map(|n| n.pid).collect();
    let mut children: HashMap<i64, Vec<usize>> = HashMap::new();
    for (index, node) in nodes.iter().enumerate() {
        if node.parent_pid != node.pid {
            children.entry(node.parent_pid).or_default().push(index);
        }
    }
    let roots: Vec<usize> = (0..nodes.len())
        .filter(|&i| !pids.contains(&nodes[i].parent_pid) || nodes[i].parent_pid == nodes[i].pid)
        .collect();
    let mut order: Vec<(usize, u32)> = Vec::with_capacity(nodes.len());
    let mut seen = vec![false; nodes.len()];
    let walk = |start: usize, order: &mut Vec<(usize, u32)>, seen: &mut Vec<bool>| {
        let mut stack = vec![(start, 0u32)];
        while let Some((index, depth)) = stack.pop() {
            if seen[index] {
                continue;
            }
            seen[index] = true;
            order.push((index, depth));
            if let Some(kids) = children.get(&nodes[index].pid) {
                for &kid in kids.iter().rev() {
                    if !seen[kid] {
                        stack.push((kid, depth + 1));
                    }
                }
            }
        }
    };
    for root in roots {
        walk(root, &mut order, &mut seen);
    }
    for index in 0..nodes.len() {
        if !seen[index] {
            walk(index, &mut order, &mut seen);
        }
    }
    let mut slots: Vec<Option<NodeDto>> = nodes.into_iter().map(Some).collect();
    order
        .into_iter()
        .filter_map(|(index, depth)| slots[index].take().map(|n| line(n, depth)))
        .collect()
}

fn item_view(item: ItemDto, now: i64) -> ProcessEvidenceItemView {
    let mut where_when = vec![
        item.place
            .map_or_else(|| "On the host".to_owned(), |name| format!("In {name}")),
        ago_label(now - item.last_seen),
    ];
    if item.occurrences > 1 {
        where_when.push(format!("seen {} times", item.occurrences));
    }
    let (lines, tree_note) = match item.tree {
        None => (Vec::new(), Some(NO_TREE.to_owned())),
        Some(tree) => {
            let note = tree
                .problem
                .or_else(|| tree.truncated.then(|| PART_OF_TREE.to_owned()));
            (tree_lines(tree.nodes), note)
        }
    };
    ProcessEvidenceItemView {
        id: item.id,
        title: format!("{}, PID {}", item.process_name, item.pid),
        reasons: item.reasons,
        where_when: where_when.join(", "),
        running: item.still_running.then(|| "Still running".to_owned()),
        lines,
        tree_note,
    }
}

/// Everything the screen says, from the computer's answer.
fn fill(screen: &mut ProcessEvidenceScreen, dto: EvidenceDto, now: i64) {
    screen.loading = false;
    screen.problem = None;
    screen.notice = dto.problem;
    screen.summary = dto
        .last_check
        .map(|at| format!("{} open, checked {}", dto.open_count, ago_label(now - at)));
    screen.items = dto
        .items
        .into_iter()
        .map(|item| item_view(item, now))
        .collect();
    screen.empty = screen.items.is_empty().then(|| NOTHING.to_owned());
}

impl Runner {
    /// Opens the evidence of `server_id`, which has to be the server already open.
    pub(crate) fn open_process_evidence(&mut self, server_id: &str) {
        let Some(server) = self
            .view
            .deploy
            .server
            .as_ref()
            .filter(|s| s.id == server_id)
        else {
            return;
        };
        self.view.deploy.processes = Some(ProcessEvidenceScreen {
            server_id: server.id.clone(),
            server_name: server.name.clone(),
            loading: true,
            read_only: READ_ONLY.to_owned(),
            ..ProcessEvidenceScreen::default()
        });
        self.process_evidence_load();
    }

    pub(crate) fn refresh_process_evidence(&mut self) {
        let tick = self.ticks;
        self.ticks = self.ticks.wrapping_add(1);
        if tick != 0 && tick.is_multiple_of(EVERY_TICKS) {
            self.process_evidence_load();
        }
    }

    fn process_evidence_load(&mut self) {
        let Some(id) = self
            .view
            .deploy
            .processes
            .as_ref()
            .map(|s| s.server_id.clone())
        else {
            return;
        };
        let asked_for = id.clone();
        self.cf(
            "deploy.processEvidence",
            Some(json!({ "serverId": id })),
            move |r, result: Result<EvidenceDto, String>| {
                let Some(screen) = r
                    .view
                    .deploy
                    .processes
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
}

#[uniffi::export]
impl Engine {
    /// Opens the suspicious processes of the open server, from a Suspicious process problem.
    pub fn deploy_open_process_evidence(&self, server_id: String) {
        self.run(move |r| r.open_process_evidence(&server_id));
    }

    pub fn process_evidence_close(&self) {
        self.run(|r| r.view.deploy.processes = None);
    }
}
