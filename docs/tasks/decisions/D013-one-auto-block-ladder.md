---
id: D013
title: One auto-block ladder per server, counted per source
status: accepted
task: T034
---

## Context

Auto-block used one fixed length (`AutoBlockMinutes` for nginx, `BlockMinutes` for SSH), and an
expired block left no trace, so an address that came back every day was blocked for the same hour
each time. T034 adds a ladder of lengths and a memory of earlier blocks. Several shapes were
possible: a ladder per guard or one for both, one count per address or one per source, and
permanent SSH blocks or not.

## Decision

- **One ladder per server**, stored on `TrafficSettings` as `AutoBlockSteps` (a JSON int array,
  0 for good, only as the last step) and `AutoBlockLookbackDays` (1 to 365, default 30). It is
  edited in Traffic settings, Auto-block (Owner, step-up), and both nginx and SSH auto-blocks
  follow it. The SSH settings dialog only points to it; SSH `BlockMinutes` stays as the length of
  a block made by hand. Defaults are 1 hour, 1 day, 7 days.
- **`AutoBlockSettings.Minutes` stays** as the first step, so older clients keep working. A save
  without `Steps` (an older desktop or the phone) sets the first step and keeps the later steps
  that are still longer than it.
- **History in `BlockHistory`**: one row per automatic block (network, source `Nginx` or `Ssh`,
  kind, reason, offence, start, end, forgiven). Offence N is one more than the unforgiven rows of
  the same network and source that began within the lookback. Rows past the lookback that have
  ended are pruned with the expired blocks. Blocks made by hand write no row and do not count.
- **Counts are per source**: web attacks climb the nginx ladder, SSH guessing climbs the SSH one.
- **SSH blocks stop at 30 days** (`BlockLadder.ForSsh`): a permanent or longer step blocks SSH
  for 30 days, so `SshBlockInfo.ExpiresAtUnixMs` stays non-null for the phone and the sweep.
- **Unblock keeps the count, Forgive resets it.** `UnblockAddress` / `UnblockSshAddress` end the
  history row early; new hub methods `ForgiveAddress` / `ForgiveSshAddress` (Admin, audited
  `address.forgive` / `ssh.forgive`) also mark the rows forgiven. New methods instead of a flag,
  because older phones and desktops call the old ones. Either way the monitors forget the
  address's in-memory block, so a new attack is offered for auto-block at once.
- **The migration `AutoBlockLadder`** turns a saved length m into `[m, then 1440 and 10080 where
  longer than m]`, and 0 into `[0]`, so servers already using auto-block start climbing.

## Consequences

`BlockedAddressInfo` and `SshBlockInfo` carry optional `Offence` and `Earlier` (earlier unforgiven
blocks inside the lookback, newest first), shown as the "2nd time" chip and its popover. The phone
ignores the new fields and its unblock stays "just let in"; forgive and the chip on the phone
would be a later task. A later per-source ladder would add columns, not change the history.
