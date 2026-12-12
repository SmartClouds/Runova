# E148 Orchestrator: the activity log

Milestone: standalone (Agents). Depends on: E147.

## Goal

Every decision, assignment, question, answer, review and merge of a run is kept, so the user can
look up later who decided what, who built it, what they asked, who answered and who reviewed it.

## Design

- An append-only SQLite store in the app's data folder, beside the prompt history. Entries are
  added and read; nothing edits one. Deleting a run's history is a user action.
- The entry id comes from the reducer, so an entry written again after a restart is ignored.
- Search and filters (project, run, task, agent, kind, text) page from newest to oldest.
- Every value is a bound parameter. `LIKE` text is escaped and names its `ESCAPE` character.
- Test output is kept as a capped tail with secrets taken out.

## Tasks

- [ ] T1 The store: add, list, search, one task's entries, delete a run.
- [ ] T2 Export as Markdown and JSON.
- [ ] T3 Hostile-input tests on every query.

## Acceptance criteria

- AC1 A finished task answers: planned by, tests by, built by, what was asked and who answered,
  reviewed by, merged.
- AC2 Hostile text is stored and found as plain text, and changes nothing else.
