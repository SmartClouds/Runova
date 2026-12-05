<!-- runova-relay-guide: 2 -->
# Relay

This project's work is split into tasks. Runova runs them one after another, each in a fresh AI
coding session, and every session leaves a handoff that the next one reads first. Everything about
the plan lives in this folder as Markdown, so git keeps its history. This file is the format.
Runova wrote it and may update it; keep it as it is.

## Files

- `docs/tasks/PLAN.md`: the plan. Its goal, its mode, the definition of done and what is
  out of scope. Read it before you start.
- `docs/tasks/T001-short-slug.md`: one task per file, named after its id. The task is also its spec.
- `docs/tasks/handoffs/T001.md`: the handoff for that task, written by the session working on it.
- `docs/tasks/journal/T001.md`: a journal of every session on that task. Runova writes it;
  never edit it.
- `docs/tasks/handoffs/archive/T001-attempt-1.md`: an earlier attempt at a task that was
  started over, with its handoff and journal.
- `docs/tasks/milestones/M001-slug.md`: milestones that group tasks.
- `docs/tasks/decisions/D001-slug.md`: decisions that later tasks rely on.
- `docs/tasks/workarounds/W001-slug.md`: workarounds to remove when a fix comes out.
- `docs/tasks/risks/R001-slug.md`: risks to the plan.
- `docs/tasks/questions/Q001-slug.md`: questions for the user.

## Task files

Each task file starts with YAML front matter:

```yaml
id: T001            # T and at least three digits, never reused
title: Short imperative title
status: todo        # todo | in-progress | testing | done | blocked
epic: E01           # optional group label
order: 1            # optional, breaks ties between tasks that are ready together
depends: [T000]     # ids that must be done first
estimate: 90000     # context tokens one session should need (fit mode)
budget: 200000      # context tokens one session may use (fit mode)
specs: [docs/epics/01-example.md]
priority: p1        # optional: p0 (most urgent) to p3
size: m             # optional: xs, s, m, l, xl (plan mode)
milestone: M001     # optional
labels: [api]       # optional
agent: claude-code  # optional: the CLI the task should run with
due: 2026-12-31     # optional
```

Runova also writes `attempt`, `started` and `finished`.

The body has `## Goal`, `## Scope`, `## Acceptance criteria` (a checkbox per criterion) and
`## Test plan`. A task planned in plan mode also has `## Context`, `## Approach`,
`## Interfaces and files`, `## Out of scope` and `## Risks`.

Runova sets `status`. A session working on a task never edits its status or its spec; it
reports through the handoff.

### Sizing

PLAN.md says the plan's `mode`.

- `mode: fit` (the default): a task should fit in one session under its budget, counting
  everything the session reads: the task, the handoffs it depends on, the specs, the code it opens,
  and the output of the commands it runs. Aim for an `estimate` of at most 60% of the budget.
  When PLAN.md sets `keepRolling: true`, a task may be bigger: it carries on in fresh
  sessions from its handoff.
- `mode: plan`: a task is one part of the job that can be built, reviewed and tested on its own,
  whatever context it takes. There is no estimate or budget to keep to.

Either way, every task ends with something that can be tested.

## Handoffs

Before a session stops, it writes `docs/tasks/handoffs/<id>.md` with this front matter:

```yaml
task: T001
outcome: done       # done | continue | blocked
tests: passed       # passed | failed | not-run
leg: 1              # the session number the prompt gave you
updated: 2026-01-31T12:00:00Z
```

and these sections, all of them filled in:

- `## Purpose`: What the task is for, in one or two sentences.
- `## Done so far`: What is finished and working, with the files and tests that prove it.
- `## Decisions`: Choices made and why, so the next session does not reopen them.
- `## Tests run`: The test commands you ran, what they reported, and what is not covered yet. Write "None." if you ran none.
- `## Workarounds`: Each workaround you put in, by its W### file, with what it waits for. Write "None." if there are none.
- `## Tried and rejected`: Approaches that were tried or ruled out, and why. Write "None." if there were none.
- `## Open questions`: What the next session or the user still has to settle, by its Q### file. Write "None." if nothing is open.
- `## Next step`: The exact next action. For a blocked task, the question the user must answer.

Outcomes:

- `outcome: done`: every acceptance criterion is met and the tests pass.
- `outcome: continue`: the work is not finished. Use it when your context nears the budget, or
  when the prompt tells you the budget is reached. Finish the current small step, write the
  handoff so a new session can carry on without rereading everything, then stop.
- `outcome: blocked`: you need the user. Write the question as a Q### file, name it under
  `## Next step`, and stop.

Rewrite the handoff as a whole each time, so it always describes the task as it stands now. Keep
it short: the next session reads it first, and every line costs its context.

## Records you keep

These outlive the task, so later tasks, and anyone redoing the work with another agent, start
from what you learned. Number each new file from the highest id in its folder, and name the task
it came from under `task`.

- **A decision** that later tasks rely on (a library, a data shape, a convention): write
  `docs/tasks/decisions/D###-slug.md` with `id`, `title`, `status: accepted` and `task`,
  and the sections Context, Decision and Consequences.
- **A workaround** for a bug or a missing feature in something you depend on: write
  `docs/tasks/workarounds/W###-slug.md` with `id`, `title`, `status: open` and `task`,
  plus `dependency` (the package), `ecosystem` (npm, cargo, nuget, pip, maven...) and
  `waitingFor` (the version or the issue that fixes it), or `revisitBy` (a date) when there is no
  version to wait for. Its sections are What we did, Why, Proper fix and Where (the files to change
  back). Mark the code with a comment that names the W### id.
- **A question** only the user can answer: write `docs/tasks/questions/Q###-slug.md` with
  `id`, `title`, `status: open` and `task`, and the sections Question and Answer (empty).
- **A risk** to the plan that you notice: write `docs/tasks/risks/R###-slug.md` with
  `likelihood` and `impact` (low, medium or high) and the sections Risk and Mitigation.

Name each new record in the matching section of your handoff. When you remove a workaround because
its fix came out, set its `status: fixed`.
