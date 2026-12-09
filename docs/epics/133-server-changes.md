# E133 Server changes attackers use to stay

Milestone: standalone (Deploy). Depends on: E15 (security center, step-up, audit), E30 (Telegram
notifications), E130 (SSH sign-ins: the key a login used), E13 (firewall). Task: T037.

## Goal

Someone who gets into a server usually makes sure they can come back: a new SSH key, a user, a
sudo rule, a cron job, a systemd unit, a preloaded library or a SUID file. The core keeps a
baseline of those places and tells the Owner as soon as one changes, in a line a person can read.
Runova's own changes stay silent and go to the audit trail.

## Design

- **Watched places** (`ServerChanges/WatchedSources.cs`, D017): SSH keys of root and every
  `/home` user, `/etc/passwd`, sudo and wheel members, sudoers, `/etc/shadow` (only that it
  changed), cron (system, `cron.d`, hourly and daily scripts, user crontabs), units in
  `/etc/systemd/system`, `/etc/ld.so.preload`, SUID and SGID files in the program folders and the
  temp folders, and sshd's config.
- **Parsing** is pure and tested per source: `AuthorizedKeys` (options before the type, quoted
  values with escapes, certificates and security keys, unreadable lines kept as a hash),
  `ServerLines` (passwd, group, sudoers with continuations, cron, sshd settings, preload).
- **Diff** (`ServerChangeDiff`, `ServerChangeText`) turns a baseline and the current items into
  Added, Removed or Changed, with a severity and a sentence such as
  "New SSH key for root: ED25519 SHA256:... comment 'laptop'".
- **Check** (`ServerChangesService`, `ServerChangesMonitor`): a quiet baseline, then stamps every
  5 minutes, a full read every 6 hours, the SUID walk every 30 minutes, paced and bounded.
- **Runova's writes** (D018): a marker file before the write, tied to the content and a window,
  from SSH hardening and its reverts, `ISystemFiles` writes of watched paths and package jobs.
- **Accept and Undo** (D019): "This was me" folds a change into the baseline; Undo removes one
  added key line in place, keeping owner and mode, and refuses the key the app signs in with.
  Both need Admin and a fresh step-up and are audited.
- **Alert:** one `ServerChanged` alert ("Something changed on your server" on Telegram), Critical
  for keys, users, sudo and preload, Warning for the rest.
- **Desktop:** Security, **Changes** tab (`components/deploy/security/changes/`): the timeline,
  a filter by kind, Waiting and All, the lines of a change, "This was me" with a note, Undo for a
  key, Check now, and an empty state that lists what is watched. The inbox entry opens it.
- **DevHost:** `FakeServerFiles` is the pretend server; `POST /dev/server/changes` plants a key or
  a cron file and runs a check.

## Not in this epic

- Telling package-manager upgrades apart from other changes (Q001).
- Undo for anything but an added key.
