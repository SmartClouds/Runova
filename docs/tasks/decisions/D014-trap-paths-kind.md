---
id: D014
title: Trap paths are a kind of their own, and a 2xx answer is never a catch
status: accepted
task: T035
---

## Context

T035 adds trap paths: one request to one catches a scanner. The task asked to record whether a
trap hit is a new attack kind or a Scan with a flag. It also left open what happens when a trap
path answers 2xx, whether existing servers get the new kind in their auto-block list, and where
the "real visitors in the last 7 days" figure comes from, since statistics kept no per-path 2xx
counts.

## Decision

- **A new kind, `AttackKind.Trap`, with its own alert `AlertKind.WebTrap`.** Auto-block chooses
  kinds one by one (`AutoBlockSettings.Kinds`), so a Scan flag would make ticking Scan also block
  on one trap hit, and leaving Scan unticked would stop trap blocks too. A trap hit also needs its
  own title, colour, severity and explanation, and the monitor already keys incidents and alerts
  by kind. Older apps read the extra `AttackPoint.Trap` as 0 and show the kind's raw name.
- **A request for a trap that got a 2xx answer is not a catch** (asked and settled with the user).
  A path that becomes a real page later, or a site that answers every path (a single page app),
  would otherwise block real visitors. The add check shows such paths as used by real visitors.
- **`trap` is in the auto-block kinds of new setups only** (asked and settled with the user). The
  C# default for `AutoBlockKinds` gains it, as it did for Shell; saved lists are not migrated, so
  a server set up before keeps what its Owner chose until they tick Trap paths.
- **Real visitors come from a small per-path counter**, not from statistics: per site and UTC day,
  2xx requests from non-bot agents by normalised path, capped at 5,000 paths and 100 distinct
  visitors a path, kept 8 days in `TrafficPathDays` and written with the log cursors. It runs
  whenever the logs are read, so it works with statistics off and detection on. Seven days of
  visitors are the sum of daily distinct counts, an upper bound, which errs on refusing a trap.
- **Traps reach the detector without a configuration version bump**, through a settable
  `AttackDetector.Traps`, so adding a trap does not reset the other kinds' windows.
- **WordPress sites never take their own sign-in or admin pages**, judged by
  `WordPressSites.LooksAsync`, the same hint as the upload scripts suggestion (D002).

## Consequences

- Every switch over `AttackKind` and `AlertKind` (core, desktop, phone, Telegram) needs a Trap
  arm; the core's own switches now throw on an unknown kind instead of falling back to Scan.
- Auto-block of trap hits on a server set up before T035 needs an Owner to tick Trap paths once.
- A trap that later starts answering 2xx simply stops catching; the card still lists it. The next
  add check on that path would refuse it.
- `TrafficPathDays` grows by at most 5,000 rows a site a day and is pruned after 8 days. It holds
  paths, never addresses (visitors are counted as hashes in memory only).
