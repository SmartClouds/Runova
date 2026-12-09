---
id: T037
title: Alert on server changes attackers use to stay (keys, users, cron, SUID)
status: done
specs:
  - docs/epics/15-security-center.md
  - docs/epics/30-telegram-notifications.md
priority: p1
size: l
started: 2026-12-08T21:34:57Z
finished: 2026-12-09T07:09:42Z
---

## Goal

The core keeps a baseline of the files attackers change so they can get back in, and tells the owner at once when one changes. Runova's own changes stay silent.

## Context

Watch: authorized_keys for root and /home/*, /etc/passwd, sudo and wheel membership in /etc/group, /etc/sudoers and sudoers.d, /etc/shadow (only that it changed), /etc/crontab, cron.d, cron.hourly and cron.daily, /var/spool/cron (and the Debian crontabs subfolder), new units in /etc/systemd/system, /etc/ld.so.preload, and new SUID or SGID files in the usual binary folders. Hardening/SshMachine.cs and SshHardeningManager.cs are where Runova enrols its own key and changes sshd. Firewall/ changes the firewall. Audit/ records actions. The DevHost needs a fake machine where a key can be planted.

## Approach

One snapshot source per watched item behind a machine abstraction (real and fake), producing parsed snapshots: keys as type, fingerprint and comment, with options before the type handled; users and groups; sudoers lines; a shadow file hash only; cron entries; unit names and hashes; preload lines; SUID paths. Diffs are pure functions. The first run takes the baseline, then a cheap check runs every few minutes using mtime and size first. When Runova writes a watched file itself, it records an audit entry and an expected-change marker, so the next diff accepts it quietly. Severity is Critical for a new key, user, sudoer or ld.so.preload entry, and Warning for the rest. AlertKind.ServerChanged has Telegram title "Something changed on your server". DTOs carry fingerprints and comments only, never whole keys or anything from shadow, and a test proves it. "This was me" accepts the change into the baseline with an audit entry. Undo for an added key removes exactly that line with an atomic write that keeps owner and mode, asks for a step-up, explains what will be removed, and refuses to touch the app's own key.

## Interfaces and files

New ServerChanges area in the core (sources, parsers, differ, baseline store, timer), Hardening/SshHardeningManager.cs and Firewall/ (expected-change markers), Contracts/AlertContracts.cs (ServerChanged), contracts and endpoints (timeline, filter, accept, undo), EF migration, Mapperly mapper, Telegram, DevHost fake machine, desktop components/deploy/security (Server changes card), watcher.ts, problems.ts, help article deploy-firewall-security.md, and an e2e spec.

## Scope

Every source listed, the baseline and check, silence for Runova's own changes, severities, redaction, the timeline card with a readable diff and a filter by kind, "This was me", Undo for added keys, and the empty state that lists what is watched.

## Out of scope

Undo for anything other than an added SSH key. Package manager attribution (see the open question). Phone screens.

## Acceptance criteria

- [ ] Parsing and diff tests exist for every source, including malformed key lines, options before the key type, and comments with quotes
- [ ] A redaction test proves no DTO, log line or Telegram message contains a whole key or anything from /etc/shadow
- [ ] Runova enrolling its key or changing sshd or the firewall produces an audit entry and no alert
- [ ] Severity is Critical for a new key, user, sudoer or ld.so.preload entry, and Warning for the rest
- [ ] The timeline shows readable diffs, for example "New SSH key for root: ED25519 SHA256:... comment 'laptop'", and filters by kind
- [ ] "This was me" updates the baseline and is audited
- [ ] Undo removes exactly one line, keeps the file's owner and mode, needs a step-up, and refuses the app's own key, with tests
- [ ] The empty state says what is being watched
- [ ] An e2e flow plants a key on the DevHost fake machine, sees the alert, and accepts it with "This was me"

## Test plan

Write the parser and diff tests per source first, then redaction tests, then expected-change tests, then the one-line undo tests on a temp file, then mapper and endpoint tests. Then Vitest tests for the timeline, filter, accept and undo dialogs, and one Playwright spec with the fake machine.

## Risks

Package upgrades add units and SUID files and cause noise (open question). A race between Runova's own write and the check, so the marker must be written before the file. Cron folder layouts differ between distros. Walking SUID folders costs IO on slow disks.
