# E147 Orchestrator: the rules of a team

Milestone: standalone (Agents). Depends on: E26, E121, E125.

## Goal

Relay runs tasks one after another, each in its own session. Nobody leads, nobody has a role, and
nothing runs side by side. The orchestrator adds a head agent that splits the work between a team
the user puts together, with a role, CLI, model and effort for every agent. This epic is the pure
logic in `packages/core`: what a team is, how a run moves, which rules hold whatever an agent says,
and what the agents are told.

## Design

- One task model: a run works on the task files of `<docs>/tasks`, the same ones Relay uses.
- A pure reducer, like Relay's: `reduceOrchestration(state, event)` gives the next state and the
  work to do. It is clock-free, and everything it starts comes out of one place (`pump`), so a
  paused run starts nothing and a restarted app asks for the same work again.
- The head works in turns. Each turn is one headless run that gets the state and what needs
  deciding, and answers with JSON. It never holds a session open.
- The head decides, the rules are code: dependencies first, the parallel limit, no two tasks with
  overlapping file areas at once, and nobody reviews their own work. An answer that breaks a rule
  goes back once with the reasons, then the run pauses.
- Every task goes through `tests -> build -> review -> merge`. Runova runs the tests itself: red
  after the tests stage, green after the build.
- Workers report through a file (`.runova/orchestrator/report.md`), so any CLI can be on a team.
- Everything that happens is an activity entry with a steady id, so writing it twice is harmless.

## Tasks

- [x] T1 Teams: roles, duties, copies, presets, checks on what the user saved.
- [x] T2 The head's answer: parsing and the rules it is held to.
- [x] T3 The worker's report: format and parsing.
- [x] T4 The run reducer.
- [x] T5 Prompts for the head, the workers and the reviewer.
- [x] T6 Activity entries, the story of a task, and the Markdown export.

## Acceptance criteria

- AC1 Two tasks run together only when the head and the user allow it, their dependencies are
  merged and their file areas do not overlap.
- AC2 An agent that wrote a task's tests or code is never its reviewer.
- AC3 A task is built only after its tests were seen failing, and reviewed only after they pass,
  unless the head left the tests out and gave a reason.
- AC4 A question reaches the head, then the user when the head passes it on, and the answer gets
  back to the agent that asked.
- AC5 A restart in any state carries on without doing anything twice.
