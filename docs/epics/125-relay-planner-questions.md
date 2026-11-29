# E125 The planner asks before it plans

Milestone: standalone (Relay). Depends on: E26, E121, E124.

## Goal

Split into tasks (from Prompt Builder, Build Prompt and the phone) runs the user's CLI once and
expects a JSON plan back. When the request was unclear, a planner that asked a question in prose
got "answered, but the answer had no JSON plan in it" and its question was thrown away, and a
question next to a JSON plan was dropped without a word. The planner should be able to ask what it
needs before it plans, the user should see the questions and answer them, and the plan should then
be made with those answers.

## Design

- A question round, not a live session. Each round is one headless run, so it works with every
  CLI and keeps the existing cancel, timeout, background job and notification.
- The split prompts (`buildDecomposeRequest`, `buildPlanRequest`) tell the planner that when
  something would change the plan and the repository does not settle it, it should not guess, and
  should answer with `{"clarify": [{"question", "options"}]}` instead (at most five questions).
- `parsePlannerAnswer` reads a `clarify` object as questions, anything else as a plan, and an
  answer with no JSON at all as one question in prose, so nothing the planner asked is lost.
- The user's answers go into every later round's prompt ("Q: ... A: ..."). "Plan without
  answering" sends `noQuestions`: the planner may not ask, and says which reading it chose in the
  summary (plan mode adds its assumptions to the plan's questions).
- Revise and catch-up are unchanged: they never ask.
- Desktop: the plan job gets a `questions` status. Split into tasks shows the questions with their
  suggested answers as one-click buttons and a box each, plus the earlier answers. A blank answer is
  sent as "No preference". The toast, the OS notification, the push line (`planner-questions`) and
  the status bar say the planner is asking. A plan-mode proposal now lists the questions it leaves
  open instead of only counting them.
- Phone: `tasks.split` takes `answers` and `noQuestions` and returns `questions`. The Rust core
  keeps the request and the answers between rounds, with `tasks_answer_split` and
  `tasks_split_without_answers`; Android and iOS show the same questions card. The status bar plan
  item knows the `questions` status.

## Tasks

- [x] T1 Prompts and `parsePlannerAnswer`, with tests.
- [x] T2 Planner, IPC, notice, push line and the phone's bridge method, with tests.
- [x] T3 Split into tasks, plan job store and status bar, with tests.
- [x] T4 Rust core, Android and iOS, with tests.
- [x] T5 E2E through Prompt Builder, and docs.

## Acceptance criteria

- AC1 A planner that asks gets its questions shown in Split into tasks, on the desktop and the
  phone, and none of its text is dropped.
- AC2 Answering plans again with every answer so far; skipping plans without asking.
- AC3 Revise and catch-up behave as before.

## Tests

- Core: `prompts.test.ts`, `proposal.test.ts`. Main: `planner.test.ts`, `ipc/relay.test.ts`,
  `taskMethods.test.ts`. Renderer: `SplitIntoTasksDialog.test.tsx`, `relayPlanJobsStore.test.ts`,
  `RelayPlanHost.test.tsx`. Rust: `tests/tasks.rs`, `tests/status.rs`. Android: `TasksTest` with the
  `tasks-split-questions` snapshot. iOS: `TasksTests.swift` (unverified until CI). E2E:
  `relay.e2e.ts` asks through Prompt Builder with the fake CLI's `clarify` scenario.

## Status

Desktop, Rust and Android tested. iOS is written to match and unverified until the Mobile iOS CI
job builds it. The demo computer still answers `tasks.split` with a plan straight away. Not tried
with a real CLI asking a real question.
