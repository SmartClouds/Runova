---
id: D017
title: Server changes watch ten sources against a baseline, check by stamps every 5 minutes, and keep keys and shadow out of every record
status: accepted
task: T037
---

## Context

T037 alerts on changes attackers use to stay on a server (SSH keys, users, sudo, cron, units,
`ld.so.preload`, SUID files). The task left open whether sshd's own config is watched, how often
to look, and what the core may keep of a key or of `/etc/shadow`.

## Decision

- **Ten sources** (`ServerChanges/WatchedSources.cs`), each a `WatchedSource` with a stable id:
  `ssh-keys` (root's and each `/home/*` user's `authorized_keys` and `authorized_keys2`), `users`
  (`/etc/passwd`), `sudo-groups` (sudo and wheel in `/etc/group`), `sudoers` (`/etc/sudoers` and
  `sudoers.d`), `shadow` (its SHA-256 only), `cron` (crontab, `cron.d`, spool crontabs, and the
  scripts in `cron.hourly` and `cron.daily` by hash), `units` (`/etc/systemd/system` to depth 1),
  `preload`, `setid` (a walk of the program folders and `/tmp`, `/var/tmp`, `/dev/shm`) and `sshd`
  (`sshd_config` and `sshd_config.d`). Firewall files are not watched; the firewall hook still
  writes markers (D018). This followed the plan's recommendation when it was approved.
- **Cadence** (`ServerChangesOptions`): first check 30 s after start, then every 5 minutes. A quick
  check compares each folder's and file's stamp (size, mtime, ctime, inode, mode, owner) and only
  reads what moved; a full re-read runs every 6 hours; the SUID walk every 30 minutes, pausing
  every 2,000 entries and stopping at 50,000 with a problem on the card. The first sight of a
  source is a silent baseline.
- **Severity:** Critical for an added key (not an unreadable line), user, sudo member, sudoers
  line or preload line, and for a user whose uid becomes 0. Warning for everything else.
- **Rows:** a change that differs from the baseline is one Pending row keyed by source and item.
  It is updated in place while it lasts, becomes Gone when the file goes back by itself, Accepted
  after "This was me" (folded into the baseline) or Undone. One `AlertKind.ServerChanged` alert
  for resource `server-changes`, at the highest pending severity, raised again only for a row it
  has not named, resolved when nothing waits.
- **Nothing secret is kept:** a key is its type, SHA256 fingerprint, comment (200 chars), option
  names and a hash of its line; an unreadable line is its line number and hash. Shadow is a hash.
  Cron lines go through the core's `Redactor`. Baselines are gzipped JSON per source in the DB.
- `statx` (one struct layout on every architecture) reads stamps; `LinuxServerFiles` is rooted so
  tests run on a temp tree, and the DevHost and tests use `FakeServerFiles` in memory.

## Consequences

- A change between two checks that is reverted before the next one is missed. Five minutes is the
  window; Check now runs everything at once.
- A package upgrade run outside Runova shows its new units and SUID files as Warnings (Q001).
- Watching `sshd_config` means a hand edit of sshd raises a Warning, which is intended.
