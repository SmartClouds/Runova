# E150 Orchestrator: the page

Milestone: standalone (Agents). Depends on: E149.

## Goal

A page where the user builds teams, starts a run, watches and steers it, and looks through the
history.

## Design

- Orchestrator, in the Agents group of the sidebar: runs, teams and history.
- Team builder: the head on top, a card per agent with role, duties, CLI, model, effort, copies and
  instructions, and what its CLI can do.
- Start: a goal or tasks from the board, the team, how many may work at once, and the test command.
- Mission control: what waits on the user, the run as a score (a line per agent over time, so what
  ran side by side stands above each other), the tasks with the story of each, the head with its
  message box and live feed, and the log.
- History: timeline, the story of each task, search and export.

## Tasks

- [x] T1 IPC, preload and queries.
- [x] T2 Teams and the builder.
- [x] T3 The start flow.
- [x] T4 Mission control.
- [x] T5 History.
- [x] T6 Light, dark, keyboard, reduced motion, empty and error states, checked on screen.

## Acceptance criteria

- AC1 A team can be made, started, steered and looked back on without leaving the page.
- AC2 What waits on the user is visible from anywhere in the app.
