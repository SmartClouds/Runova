---
id: D022
title: Process evidence is kept per process line, the alert waits for a review, and Kill goes through a pidfd
status: accepted
task: T038
---

## Context

T038 asks for a Critical alert that opens on its evidence after the process is gone, and for Kill
and Stop container from the app. Alerts in the core normally resolve when the condition clears,
but a reverse shell can live for a minute. The user decided (2026-12-09) that the alert stays open
until an Admin marks it reviewed, and that Kill and Stop need Admin without a step-up.

## Decision

- **Evidence rows** (`ProcessEvidence`): one per flagged process, with the container (id, name,
  stack) or the host, the reasons, the flagged process's pid, start ticks and names, first and last
  seen, a count, Open or Reviewed (who, when, note) and a JSON snapshot: the container's tree (300
  nodes at most, flagged nodes and their ancestors always kept), each node's argv (4 KB an argument,
  16 KB a process), user, CPU, start time, program file and the flagged nodes' connections.
- **The same line again counts on the same row.** A new flagged process whose scope, reasons and
  argv match a row bumps its count and last seen, so a cron that starts a shell every minute
  makes one row, not 1,440 a day. When that row was Reviewed, it opens again and alerts again:
  someone looked, and it came back.
- **Alert** `SuspiciousProcess`, Critical, one per scope (`process:<container name>`,
  `process:host`), raised again only when a row is new or gains a reason, resolved when no row of
  that scope is Open. The message lists reasons and program names only (it goes to Telegram).
- **Kill** sends SIGKILL (a miner may ignore TERM) through `pidfd_open` and `pidfd_send_signal`
  after checking that the start ticks and container still match, so a reused PID is never hit;
  kernels without pidfd fall back to `kill` after the same check. It refuses PID 1, the core and its
  parents, kernel threads and a container's main process (Stop container instead). The request
  carries the pid, start ticks and container id as numbers and an id, never text.
- **Stop container** is Docker's stop for the container's id.
- **Roles:** reading the evidence and the live tree, Kill, Stop and Mark reviewed are Admin only,
  since command lines can hold secrets. No step-up. Every action is audited (`processes.kill`,
  `processes.stop`, `processes.review`), refusals as Denied.
- **Retention:** Reviewed rows go after 90 days, and at most 1,000 rows are kept (oldest reviewed
  first).

## Consequences

- An Admin has to look at every scope with Open evidence before its alert clears.
- Killing a process does not resolve the alert; the attacker may have left something behind.
