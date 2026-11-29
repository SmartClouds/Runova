# E126 Attack details

Milestone: standalone (Deploy, Mobile). Depends on: E110 (attack detection), E111 (traffic on the
phone).

## Goal

A click on an attack in the Security card, or a tap on one in the phone's Attacks tab, opens
everything known about it: which site and host it hit, the requests it sent (method, path, status,
user agent), how the server answered, how long it lasted and how fast it came, the other attacks
from the same address, and Block or Unblock in the same place.

## Design

- **Capture.** The core keeps, for each attack event, its newest 25 requests (time, method, host,
  path with query, status, user agent), a tally of status codes and a tally of user agents (the
  five most seen, the rest under Other). They live in the attack event row as JSON next to the
  sample paths. Events written before this change have none and say so.
- **Serve.** `GetAttack(id)` for Viewers returns the event, its requests and tallies, and up to
  20 other events from the same address over the last 7 days.
- **Desktop.** Each row of the Security card opens a dialog: a header with the address and its
  state, a stat strip, a warning when a probe got a 2xx answer, how the server answered, the
  request log, the user agents and the other attacks. Previous and Next walk the table.
- **Phone.** The bridge method `deploy.trafficAttack` labels it all; the Rust core holds the open
  attack in the traffic screen; Android and iOS show it in a bottom sheet.
- An older core without `GetAttack` still opens the dialog with what the row knows, and says to
  update the core for the requests.

## Tasks

- [x] T1 Core: capture requests and tallies, migration, `GetAttack`, mapper, tests.
- [x] T2 Desktop: service, IPC, preload, fakes, tests.
- [x] T3 Desktop: the details dialog and clickable rows, tests.
- [x] T4 Phone bridge method, tests.
- [x] T5 Rust view and tests.
- [x] T6 Android sheet and snapshot tests.
- [x] T7 iOS sheet, written to match.
- [x] T8 Docs.

## Acceptance criteria

- AC1 Clicking a row on the desktop, or tapping one on the phone, shows the site, the requests
  with their status and user agent, and the other attacks from that address.
- AC2 A probe the server answered with a 2xx is called out with its paths.
- AC3 The address can be blocked or unblocked from the details, after the same question as the
  list asks.

## Implementation notes

- **Core.** `AttackDetector` puts the method, status, host and user agent of the request on each
  hit. The user agent's own words ride on the cached `UserAgentInfo` (`Text`, clipped to 300), so
  the log loop allocates no string per line. `AttackMonitor` keeps a ring of the newest 25
  requests per event and two tallies (12 status codes and 5 user agents, the rest under Other),
  written once a minute with the event (migration `AttackRequests`: `Requests`, `Statuses` and
  `Agents`, JSON, empty for older rows). `GetAttack(id)` (Viewer) reads the row and the other
  events of the same address over the last 7 days through EF, no raw SQL, and maps them with
  `TrafficMapper.ToDetails`. A row that does not read gives empty lists. Requests count from the
  hit that flagged the address, so a scan of 25 requests may keep only the 6 seen after it crossed
  the threshold; the caption says "Newest 6 of 25 requests".
- **Desktop.** `deployTraffic:attack` returns `{ details }`, null for a core without `GetAttack`.
  `AttackDetailsDialog` opens from a click anywhere on a row of the Security card, or from Enter on
  its address button; the Block button in the row keeps its own click. The sums (answer bands,
  answered probes, how long, pace, the strip) live in `lib/deploy/traffic/attackDetails.ts`. The
  dialog takes focus itself, so the first Escape closes it and the arrow keys step at once.
- **Phone.** `deploy.trafficAttack` labels the request times in the server's time zone (the phone
  has no zone data) and sends every sample path. The Rust core remembers every attack it has read,
  so one opens at once from the list or from another's details, and drops an answer about another
  attack. Android and iOS draw it as a bottom sheet; the scrim and the sheet use plain tap gestures
  so TalkBack still reaches each line. Each attack card says "Details".
- **Demo.** `deploy.trafficAttack` answers per id in `demo/answers/deploy.json`.
