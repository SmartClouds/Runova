# E131 Trap paths

Milestone: standalone (Deploy, Mobile). Depends on: E110 (attack detection), E126 (attack
details), E127 (web shells, the served path), E10 (nginx websites), E111 (traffic on the phone),
T034 (the auto-block ladder). Task: T035.

## Goal

Each site can have trap paths: paths no real visitor asks for, such as an old admin page or a file
the site never had. Scanners try them anyway, so the first request to one gives the address away,
long before the scan threshold. One request raises an alert at once and, when an Owner ticked Trap
paths in auto-block, blocks the address for the step of the ladder it is on. Real visitors are
never caught: a path that answered real visitors on that site in the last 7 days cannot become a
trap, and the app says how many visitors it would have caught.

## Design

- **A kind of its own.** `AttackKind.Trap` and `AlertKind.WebTrap`, not Scan with a flag (D014):
  auto-block picks kinds one by one, so a flag would make ticking Scan also block trap hits and the
  other way round, and a trap hit needs its own title, colour, severity rule and explanation.
  `AttackPoint` gains `Trap` (default 0, so older apps keep reading it). The alert is a Warning
  that turns Critical at 5 addresses, like the other per-site kinds. `trap` is in the auto-block
  kinds of a new setup only (the C# default); saved lists are not migrated, so a server set up
  before keeps its kinds until an Owner ticks it.
- **Matching** (`Traffic/TrapPaths.cs`, pure). A trap is stored the way it is matched: the path as
  nginx serves it (`AttackDetector.Served`: decoded once, slashes merged, dot segments resolved),
  lowercase, no trailing slash. A request matches on that form, and when a `%` is left, on it
  decoded once more (double encoding). An exact trap matches its path; a prefix trap its path and
  everything under it, cut at a slash, so `/wp-admin` never catches `/wp-admin-guide`. A path has
  to start with `/`, hold at most 200 characters and no query, `#`, whitespace or control
  characters, and cannot be `/` alone. At most 50 traps per site.
- **A 2xx answer is never a catch.** A request for a trap that got a 2xx answer is skipped, so a
  path that later becomes a real page, or a catch-all single page app, never blocks real people.
- **Detector.** `AttackDetector.Traps` is a `TrapSet` the tailer sets on every tick from
  `SiteTraps.Current`. Traps change without a new configuration version, so the detector and its
  windows are kept. A non-2xx request that matches is one Trap hit with no window, like an
  answered shell, so the monitor raises its alert and offers auto-block in the same tick.
- **Real visitors per path.** Statistics had no per-path 2xx figures (the page dimension is the
  top 500 HTML views, only with statistics on). `RealPathCounter` counts, per site and UTC day,
  the requests that got a 2xx answer from a non-bot agent, by normalised path (at most 5,000 paths
  a day, distinct visitor hashes up to 100 a path). It runs whenever the logs are read (statistics
  or detection), and the tailer writes it to `TrafficPathDays` (site, day, path, requests,
  visitors) once a minute in the same transaction as the cursors, so a restart neither loses nor
  repeats a line. Rows older than 8 days are pruned; a deleted site's rows go with it. Visitors
  over 7 days are the sum of the daily distinct counts, an upper bound.
- **Storage.** `TrapPaths` (site, path, prefix, created by, created at; unique per site, path and
  prefix; deleted with the site). Migration `TrapPaths`.
- **Service** (`Traffic/SiteTraps.cs`). Keeps the current `TrapSet`, reloaded after each change.
  Check refuses: a shape problem; the core's own site (its log is never read); a site left out of
  traffic; on a site that looks like WordPress (`WordPressSites.LooksAsync`), its sign-in page and
  anything that would catch `/wp-admin`; and a path, or for a prefix anything under it, that real
  visitors got answers from in the last 7 days, with "42 visitors got an answer from this path in
  the last 7 days (310 requests), so a trap here would catch real visitors." Add also refuses a
  trap already set and the 51st. Suggested traps: `/phpmyadmin` (prefix) and `/.git/config`
  everywhere, and `/wp-login.php` and `/wp-admin` (prefix) on a site that is not WordPress; adding
  them skips the ones set and the ones refused, saying why. What the traps caught is read from the
  site's Trap attack events (so it lasts as long as they do), matched to traps by their sample
  paths.
- **Hub.** `ListTraps` and `CheckTrap` (Viewer), `AddTrap`, `AddSuggestedTraps` and `RemoveTrap`
  (Admin, audited `traps.add`, `traps.suggested`, `traps.remove` with the site as target).
- **nginx.** Unchanged. A trap is only known to the log reader, so a site's configuration is byte
  for byte the same with or without traps and nothing seen from outside tells a trap apart.
- **DevHost.** `/dev/sites/attack` takes `kind: "trap"` and an optional `path` (default
  `/phpmyadmin/index.php`): one GET to it answered 404.

## Tasks

- [x] T1 Matching and the trap set; tests for encoded, double-encoded, case, `//`, dot segments,
  exact and prefix.
- [x] T2 Real visitors per path: counter, table, flush with the cursors, prune; tests with hostile
  paths.
- [x] T3 Kind, alert, monitor, auto-block, Telegram, DevHost; tests.
- [x] T4 Trap service, mapper, hub methods, contracts; tests, and the nginx unchanged test.
- [x] T5 Desktop: kind label and colour, alert title and route, fake core, IPC chain, Trap paths
  card and add dialog in the site's Security tab; tests.
- [x] T6 Phone: kind words, explanation, colours; tests.
- [x] T7 End to end on the DevHost; help.

## Acceptance criteria

- AC1 A trap matches the encoded, double-encoded, case-changed, double-slash and dot-segment forms
  of its path, exact and prefix as set.
- AC2 One request to a trap, with Trap paths in auto-block, blocks the address at once through the
  monitor, for the ladder's step.
- AC3 A path that answered real visitors on the site in the last 7 days is refused with their
  count and the reason.
- AC4 The site's nginx configuration is byte for byte the same with and without traps.
- AC5 Add suggested traps adds the set for the site's kind and never `/wp-login.php` on WordPress.
- AC6 The add dialog checks the path as it is typed and shows last week's real visitor count.

## Desktop notes

- The kind is "Trap paths", in the chart's aqua slot (4), which no other kind used. The alert's
  inbox entry is "Trap path hit on <site> (<server>)" and routes to
  `/deploy?...&panel=security&attack=trap`, so the Security card opens the newest trap attack.
- The Trap paths card sits under the site editor's Security tab for a saved site. It saves on its
  own, outside the site's Save and Apply, and says so.
- The add dialog runs the core's shape rules locally on every key, then asks `CheckTrap` 300 ms
  after typing stops; Add stays off until the core says no real visitor used the path.

## Phone notes

- The core's words for the kind are "trap paths", with its own explanation. Its colour is
  `severityMedium` on Android and iOS, unused by the other kinds there. The phone shows trap
  attacks; it does not set traps.
