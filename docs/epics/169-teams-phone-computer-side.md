# E169 Teams on the phone: the computer's side

Milestone: standalone (Agents, Mobile). Depends on: E149 to E152, E124 (tasks on the phone), E82 (notifications).

## Goal

Everything the phone needs from the computer to follow a team of agents, act on it, look things up and start one.

## Design

- **The computer does the work.** Runs stay here. The phone reads finished views and sends ids and words back.
- **The permission for tasks and plans covers it.** It already lets a phone start a relay, which is the same power.
- **One set of words.** What a run, a task, an agent and a thing that waits are called is in
  `packages/core/src/orchestrator/text.ts`, for the window and the phone. `shared/orchestratorRuns.ts` and
  `shared/orchestratorStart.ts` hold what both need of runs and of starting one.
- **One set of checks.** `main/orchestrator/input.ts` checks what comes in, from the window and the phone alike.
- **The timeline** goes over as places from 0 to 10,000, folds and times included, so the phone only draws it.
- **No yes to an old screen.** A view carries a mark of what there is to decide (`decisionKey`). Approving and landing
  send it back, and the computer refuses when the plan or the work changed since.
- **What a phone can not send:** a command, a path, or a team of its own. Commands come from what was last used here.
- **Long texts are cut** at 4,000 characters, with a line that says there is more on the computer.
- **Notifications** say "A team needs you in Shop" and "A team finished in Shop", never what was asked. The id they carry
  (`team:<run>`) opens the run. They belong to the Relay category, now called "Relay and teams".

## Tasks

- [x] T1 Shared words, runs and start choices, with the window using them.
- [x] T2 Seventeen `teams.*` methods, their views and their checks.
- [x] T3 Notifications, on the computer and on the server.

## Acceptance criteria

- AC1 A phone without the permission can not read or change anything about a team.
- AC2 A plan that changed since it was opened can not be approved, and the same goes for landing.
- AC3 A second tap on the same button does nothing, and says so.
- AC4 A push never holds a word of what a team asked or wrote.

## Release

Deploy the website before the desktop version that has this. An older server refuses the two new lines, and the phone
would hear nothing.

## Tests

`teamMethods.test.ts` (views, every action, hostile input, the real rules of a run, every method without the
permission), `input.test.ts`, `notice.test.ts`, `liveTeams.test.ts`, `orchestratorStart.test.ts`, `text.test.ts` and
`score.test.ts` in the core, the shared push lines in TypeScript and C#.
