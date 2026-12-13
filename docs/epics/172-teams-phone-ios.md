# E172 Teams on the phone: iOS and the docs

Milestone: standalone (Agents, Mobile). Depends on: E171, E145 (it changes the same files).

## Tasks

- [ ] T1 Every Teams screen on iOS, with tests.
- [x] T2 Help, README and the architecture notes.

## Acceptance criteria

- AC1 iOS shows and does what Android does. It is unproven until the Mobile iOS job builds it.

## Status

Every screen and its tests are written to match Android, and every call, field and icon was checked against the core by
name. Nothing of it has been compiled: that needs the Mobile iOS job, which runs after a push. T1 is done when it passes.
