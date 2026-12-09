---
id: D018
title: Runova's own writes to watched places leave a file marker first, tied to the content and a time window
status: accepted
task: T037
---

## Context

T037 asks that Runova's own changes (SSH hardening, the firewall, keys) give an audit entry and no
alert. The SSH revert also runs out of process (`runova-core ssh-revert`) without the database,
and a marker must not let an attacker's edit of the same file slip through.

## Decision

- **Markers are JSON files** under `<data>/server-changes/expected/` (`ExpectedServerChanges`),
  written before the file is touched. A path marker holds the path, the SHA-256 of what Runova
  writes (null for a delete), a reason, an actor and a window (created, plus 15 minutes). A source
  marker names sources (used by jobs). Markers older than a day are swept.
- **A marker covers a change** only when the file's ctime (or, for a removed file, its folder's
  ctime) falls inside the window and, for a path marker, the file now hashes exactly as Runova
  wrote it (`AnyContent` "*" skips the hash). A covered change is folded into the baseline and
  audited as `serverchanges.expected` with the reason; no row, no alert.
- **Hooks:** `SshHardeningManager.ChangeAsync` and both SSH reverts (in process and CLI) write a
  path marker for the drop-in; every `ISystemFiles` write or delete of a watched path goes through
  `ExpectingSystemFiles` (firewall, cloudflared and core units); package jobs (`JobEngine`, kinds
  that install packages) write a source marker for `units`, `setid` and `users` for the job's run
  and close it 2 minutes after. `runova-core.service` changed while the core was down is covered by
  a built-in marker.
- Undo writes a path marker for the new content before replacing `authorized_keys`.

## Consequences

- A marker written after the file does not cover it, and someone else's edit inside the window
  still differs in hash, so it is still reported (tested).
- A package job's window covers any new unit, SUID file or user from any process while it runs;
  sudo members, keys, cron and preload are never covered by a job.
- New code that writes a watched path must write through `ISystemFiles` or write a marker itself.
