# E130 SSH sign-ins, louder from new places

Milestone: standalone (Deploy). Depends on: E30 (Telegram alerts), E128 and T031 (SSH guard and
its shared log reader, D004). Task: T033.

## Goal

Tell the owner when someone signs in to a server over SSH, louder when the place is new for that
user, so a stolen key or password shows up the moment it is used. Every accepted sign-in is listed
on the desktop and the phone, with where it came from and T031's Block next to it.

## Design

- **Reading.** T031's reader already parses sshd's `Accepted ...` lines; the parser now keeps the
  key sshd logs (`ED25519 SHA256:...`, also certificates and MD5) as `SshEvent.Key`. A user name
  cannot pass itself off as the key, since the key group is anchored after `ssh2:`.
- **Recorder.** `SshSignInRecorder` is the first `ISshEventSink`. It stores every accepted sign-in
  (`SshSignInHistory`), judges the place against the user's known places (`SshKnownPlaces`: a
  country, or a network as the /24 or /64), learns it, and marks the row pending when the policy
  says to tell. Pending rows wait out the app grace, then raise the alert and are marked sent.
- **Quiet.** The app's own connection (current, remembered for a day, and a grace for the tunnel),
  the trusted list (D010) and sign-ins from before the feature first ran never notify; they are
  still listed and teach places.
- **Alert (D011).** `AlertKind.SshSignIn`, Warning for a new place, Info for a known one under
  "every sign-in"; resolved after a day; no Resolved message on Telegram. The message names the
  user, address, country and method, why the place is new, and what to do if it was not you.
- **Settings (D012).** Notify (only new places, every sign-in, never), trusted networks (up to
  100), days kept (7 to 365). Owner with a step-up, audited.
- **Retention.** Hourly: history older than the days kept and past 20,000 rows; known places
  unused for a year; sign-in alerts older than a day.
- **Hub.** `ListSshSignIns(query)` (Viewer; newest first, or one address), and
  `SaveSshSignInSettings` (Owner, step-up). Mapperly `SshSignInMapper` with a SQL projection.
- **DevHost.** `/dev/ssh/sign-ins` writes an accepted line (with a country for a seeded address)
  and ticks the guard; the app grace there is 2 seconds.

## Tasks

- [x] T1 Parser key, places and policy (pure); tests.
- [x] T2 Entities, migration `SshSignIns`, recorder, retention; tests with a fake clock.
- [x] T3 Alert kind, Telegram title and text, no Resolved; tests.
- [x] T4 Contracts, mapper, hub methods, DevHost seeding; tests; a system test on real sshd logs.
- [x] T5 Desktop: Recent sign-ins card, address details with Block, settings dialog, watcher
  title and route, problems, Telegram kind, help; tests and an e2e on the DevHost.
- [x] T6 Phone: the newest 20 sign-ins in `deploy.sshAttempts`, Rust view, Android and iOS.

## Acceptance criteria

- AC1 Every accepted sign-in is stored with user, method, key (when logged), address, country and
  time.
- AC2 Places: first ever, same /24 or /64, new country, new network in a known country, unknown
  country judged by network.
- AC3 The app's own connection and trusted networks never notify, but are recorded.
- AC4 Policy every / new places / never; Warning for a new place, Info otherwise.
- AC5 Retention by days and rows; known places outlive history.
- AC6 The Telegram message says who, from where, how, why it is new, and what to do.
- AC7 Desktop lists sign-ins, opens an address with its sign-ins and Block, and an Owner changes
  the settings with a step-up.
- AC8 The phone lists the newest sign-ins with new places marked.
- AC9 e2e: a sign-in from a new country reaches the fake Telegram and the card, and is blocked.
