# E170 Teams on the phone: following a run and acting on it

Milestone: standalone (Agents, Mobile). Depends on: E169, E144 (it changes the same files).

## Goal

The Teams section in the Rust core and on Android: the runs, one run with its timeline, and everything that waits for
the user, answered from the phone.

## Design

- `Section::Teams`, under More next to Tasks. Runs over all projects, what waits first.
- A run: what waits on top, the timeline with names that stay in place, the tasks, and the talk with the head.
- Approving, going on, trying again, stopping and landing ask first. Answering and writing do not.
- An agent that waits at a question of its own CLI opens its terminal in the CLIs section.
- A tap on a notification opens its run, also when no computer is connected yet.
- The demo computer has a team at work.

## Tasks

- [ ] T1 The section in the core: views, actions, confirmations, errors.
- [ ] T2 Opening a run from a notification, and the demo.
- [ ] T3 Android: runs, the run, the timeline, with tests and pictures.

## Acceptance criteria

- AC1 A question answered on the phone reaches the agent.
- AC2 An answer is never lost without a word when the connection drops.
- AC3 The timeline reads as a list with TalkBack, and every screen works at a large font size in both themes.
