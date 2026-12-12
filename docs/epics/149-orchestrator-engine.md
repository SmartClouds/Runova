# E149 Orchestrator: running a team

Milestone: standalone (Agents). Depends on: E147, E148, E26, worktrees.

## Goal

The main process side: start the agents, give each task its own worktree, run the tests, pass
questions along, merge the work and survive a restart.

## Design

- The driver feeds the reducer one event at a time and carries out its effects.
- A run gets one integration worktree from the project's current commit, and each task a worktree
  (a lane) from that. A finished task merges into the integration worktree, one at a time. The
  user's checkout is not touched until they land the run.
- The branches are local, named `runova/team/<run>/...`, never pushed, and removed after landing.
- Landing takes the newer commits of the user into the integration worktree first, so a conflict
  never shows up in their checkout. It refuses when there are staged changes or
  uncommitted edits in files the run changed.
- Without git, or one at a time, the team works in the project folder.
- Workers are terminal tabs, started the way Relay starts a leg. The head and the reviewers are
  headless and read-only.
- A question ends the agent's turn. The answer is typed into its session.
- Hooks and MCP calls are routed by session to the engine that owns it. A project runs a relay or
  a team, never both.

## Tasks

- [x] T1 Lanes: create, commit, merge, conflict, land, clean up, against real git.
- [x] T2 Test runs and the command they use.
- [x] T3 Head and reviewer turns.
- [x] T4 Worker sessions, the gate and the MCP tools.
- [x] T5 The driver, the run store, restart recovery.
- [x] T6 Notifications and the plan's own records.

## Acceptance criteria

- AC1 Two lanes merge, and a conflict goes back to an agent without touching the user's checkout.
- AC2 Landing never loses or mixes in the user's own uncommitted work.
- AC3 After a restart, live sessions are picked up again and lost ones start over.
