---
id: D004
title: One shared sshd log reader with a saved position
status: accepted
task: T031
---

## Context

T031 needs sshd's failed sign-ins and T033 will need its sign-ins too. The existing
`JournalSshLoginLog` only looks back 30 minutes for the SSH hardening proof. Reading the journal
twice, or from the start on every restart, would count guesses twice or miss them.

## Decision

`SshLogReader` reads on from a saved `SshLogPosition`: journald's cursor (`--after-cursor`) with
the last realtime timestamp as a fallback when journald has vacuumed the cursor's entry, or, where
there is no journalctl, `/var/log/auth.log` or `/var/log/secure` by byte offset with a fingerprint
of the file's first 64 bytes. .NET has no inode API, so the fingerprint is how rotation is noticed;
the rotated file (`name.1` or `name-YYYYMMDD`) is finished before the new one is read. The first
read looks back a day. Journal entries count only when `_UID` is 0, a field journald sets itself,
so `logger -t sshd` from a local user cannot frame an address.

`SshGuard` owns the reading and saves the position together with the hourly counts in one
transaction. Other readers subscribe through `ISshEventSink` and get every batch after it is saved.

## Consequences

T033 adds a sink instead of a second reader. The syslog files carry no proof of who wrote a line,
so they are only the fallback. Captured lines from Debian 13, Rocky 9.9 and Ubuntu 24.04 are kept
under `Fixtures/ssh` and run through the reader and detector in tests.
