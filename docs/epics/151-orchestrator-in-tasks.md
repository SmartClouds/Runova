# E151 Orchestrator: teams in Tasks

Milestone: standalone (Agents). Depends on: E150.

## Goal

The Tasks section can hand its tasks to a team, and let the head agent decide whether several run
at the same time.

## Tasks

- [x] T1 Run with a team, from the run button, with the switch Let the head decide what runs in
  parallel.
- [x] T2 The agent on each task card, and the run in the Tasks tab and the status bar.
- [x] T3 A History tab in a task's details.

## Acceptance criteria

- AC1 A team started from Tasks works on the chosen tasks and updates the same board.
- AC2 With the switch off, tasks run one at a time whatever the head answers.
