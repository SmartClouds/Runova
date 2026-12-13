# E171 Teams on the phone: who did what, and starting a team

Milestone: standalone (Agents, Mobile). Depends on: E170.

## Goal

The story of a task, the log of a run, a search over every run, and starting a team, in the Rust core and on Android.

## Tasks

- [x] T1 A task's story, with changing an answer, trying again and setting aside.
- [x] T2 The log with its filters, and the search by project, agent and text.
- [x] T3 Starting a team from a goal or from tasks.
- [x] T4 Android: every screen, with tests and pictures.

## Acceptance criteria

- AC1 Who planned, tested, built, asked, answered and reviewed a task can be read on the phone.
- AC2 A team started on the phone runs with the team, the commands and the folders the computer last used.

## Tests

`tests/teams_more.rs` in the core (a task, the log with hostile search text and late answers, the form with its tasks,
the demo's every task), `TeamsMoreTest.kt` with pictures of every screen in both themes and at twice the text size.

## Status

Complete on Android. Not tried yet from a real phone against a real run.
