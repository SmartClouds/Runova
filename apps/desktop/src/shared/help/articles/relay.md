---
title: Relay tasks
category: Build
order: 15
summary: Break work into tasks that each fit one AI session, run them one after another in fresh sessions, and carry what each session learned to the next through a handoff file.
keywords: relay, tasks, task board, board, handoff, baton, context, context budget, 200k, session, split into tasks, split into relay tasks, revise with ai, plan first, auto mode, run relay, schedule, after a task, sdd, kanban, trello, mcp, runova_relay, finish_leg, over budget, keep handing off, run past the budget, session limit, planner questions, clarify, plan without answering, no preference, plan mode, plan only, plan.md, milestones, decisions, workarounds, risks, questions, journal, redo, another agent, attempt, review each task, overview, list, roadmap, records, priority, milestone, new task, edit task, acceptance criteria, fix with ai, commit, git history, status.md, push, pull, duplicate id, renumber
route: /workspace
---

Long jobs fill an AI session's context until it starts forgetting. Relay avoids that. The work is broken into small tasks, each sized to finish within one session's context budget (200K tokens by default). Runova runs them one after another, each in a fresh session, and every session leaves a handoff file that the next one reads.

Think of it as a relay race: each task is a leg, each session a runner, and the handoff is the baton.

## Where tasks come from

Tasks are Markdown files in your project, in `docs/tasks/` (or the docs folder your Blueprint uses). You can write them yourself, but usually one of these makes them:

- **Blueprint.** On the review step, turn on **Split into Relay tasks** and pick a budget. The agent then writes task files instead of a backlog. A **Tasks ready** banner appears on the Blueprint tab once they exist.
- **Split into tasks.** In the **Build Prompt** dialog or on the [Prompt Builder](prompt-builder.md) page, click **Split into tasks**. An AI planner reads your project and proposes tasks sized to the budget. You review them (leave some out, edit titles and estimates) before anything is written, then choose to add them, run them now, or start them at a time, after a task, or after a running session.
- **Plan the rest with AI.** For a project that is already under way. Click **Plan the rest with AI** in an empty Tasks tab or board, or **Catch up** on the board's toolbar. The AI reads the code, your plans (README, roadmap, backlog, epics, status notes) and the git history, and works out what is finished, half done and left. Finished work can go on the board as done tasks (turn off **Put finished work on the board** if you only want what is left). Half-done work gets a handoff that says what exists and what comes next, so its first session carries on instead of starting over. A strip shows how the project stands before you apply anything, and a handoff a session already wrote is never replaced.
- **Revise with AI.** On the board, **Revise with AI** compares the tasks with your docs (the docs are the source of truth) and proposes tasks to add, change, split or remove. You see every change before you apply it, and a task that is done is never touched.

### When the planner asks

If something in your request would change the plan and the project does not settle it, the planner asks before it plans instead of guessing (up to five questions). The dialog then says **(agent) has questions before it plans** and lists them. Click a suggested answer to put it in the box, or write your own, then click **Plan with these answers**. A question left blank goes to the planner as "No preference". If it asks again, your earlier answers are under **earlier answers** and go with every new round.

![Split into tasks asking two questions before it plans, with answers to pick.](images/relay-questions.webp)

**Plan without answering** makes the plan right away. The planner picks the reading it thinks fits best and says which in its summary. In **Plan only** mode it adds those assumptions to the plan's questions, and the review lists the questions the plan leaves open.

While the planner waits for you, the status bar shows **Planner asks** and you get a notification, so you can close the dialog and answer later. **Revise with AI** and **Catch up** never ask.

### Planning in the background

A planner on a strong model and a high effort can read a project for a long time. You don't have to wait for it. Once it has started, close the dialog and carry on anywhere in the app: the planner keeps going, and the status bar shows it (**Splitting**, **Revising** or **Planning** with the time so far). When it finishes you get a notification, in the app, or from Windows (or your OS) if you are in another app. Click **Review** on it, or the **Tasks ready** item in the status bar, to open the dialog on the result. Your edits to the proposal are kept if you close it again.

**Cancel planning** stops the planner. **Discard** drops a finished plan and takes you back to the form. A planner is stopped if it is still working after 60 minutes (90 for **Plan the rest with AI**). A plan lives until you add it, discard it or restart the app.

Each task file has a goal, a scope, acceptance criteria and a test plan, plus an estimate of the context it needs. `docs/tasks/RELAY.md` describes the format for any agent that reads it.

## The Tasks tab

Open a project's [workspace](workspace.md) and pick **Tasks** in the side panel. It shows the relay track: each task is a station, finished ones have a tick, and the running one carries the baton with a ring that fills as its session uses context. A mark on the ring shows where the session will be told to hand off.

- **Run relay** runs every task that is not done, in dependency order. The arrow next to it can schedule the relay instead, or give the tasks to a [team of agents](orchestrator.md) that can do several at once.
- **Run in a new session** on a task opens one session for that task alone. The prompt is pasted and waits for you to press Enter.
- The task's menu has **Run the relay from here** and **Open on the board**.
- **Run settings** (the sliders icon) picks the agent, model and effort for every task or one task, or **Pick per task** to size each task first, like Build Prompt does.

While a relay runs, the status bar shows which task is running and how full its context is. Click it to open the board.

## The board

**Open the board** (or **Task board** on the project page) shows every task on a glass board with five columns: To do, In progress, Testing, Done and Blocked. Cards move by themselves as the relay works. You can also drag a card to another column or order, or use Alt+arrow keys.

![The Tasks board of the admin portal, with tasks moving from To do to Done.](images/relay-board.webp)

Click a card to see its spec, the baton (the handoff sections across every session), its acceptance criteria (tick them as they are met), its journal and its session history: agent, model, how long it ran, how much context it used, and how it ended. **Edit** changes its title, priority, size, milestone, labels, due date, dependencies, agent and the spec itself; Runova keeps the rest of the file as it was.

Above the columns you can switch views:

- **Overview**: the plan's goal, progress overall and by milestone, what needs you (blocked tasks, failing tests, overdue tasks, open questions), workarounds that can go, open risks, and what finished lately. **Edit plan** writes PLAN.md.
- **Board**: the columns.
- **List**: every task in a table you can sort by any column and filter by status, priority, milestone, label or text.
- **Roadmap**: the milestones in order, with their target dates, their tasks and how far along they are. A milestone past its date says it is late.
- **Records**: decisions, workarounds, risks, questions and milestones, each with its status and details, to read, add or edit.

**New task** adds a task with the next free id. When a workaround's fix is out, or its revisit date has passed, it shows **Ready to revisit** or **Due for a look**, and **Fix with AI** adds a task that takes it out.

You don't have to fill in a task field by field. At the top of **New task** (and **Edit**), write what you want in **Describe the task**, in any language, or click **Dictate** to say it, then click **Fill with AI** (or press `Ctrl+Enter`). The AI fills in the title, priority, size, milestone, labels, dependencies, due date and the spec in English. It only picks milestones, tasks and agents the board already has. On a task that exists it changes only what you asked for, so "make it high priority and add a test for the empty state" leaves the rest alone. Nothing is saved until you click **Add task** or **Save**, so check the fields first. **Stop** cancels a fill that is taking too long. The AI is whatever Prompt Builder writes with: your AI provider, or your default AI CLI (see [What Generate Prompt does](prompt-builder.md#what-generate-prompt-does)). It reads your request and the board, not the project's files.

## How a task finishes

Every session updates `docs/tasks/handoffs/T001.md` (for task T001) with these sections: Purpose, Done so far, Decisions, Tests run (the commands it ran and what they reported), Workarounds, Tried and rejected, Open questions, and Next step. At the top it says the outcome:

- **done**: the task moves to Done and the next task starts. If its tests failed, it goes to Testing and the relay pauses.
- **continue**: the session ran out of budget. A fresh session starts on the same task and carries on from the Next step.
- **blocked**: the relay pauses and tells you why.

With Claude Code, Runova watches the session's real context use. When it passes 80% of the budget, the session is told to finish its current step, write the handoff and stop, so no session runs past its budget and long tasks still finish. With a large budget it is told earlier, at 80% of the size where Claude Code compacts the conversation: 320K on a model with 1M of context, 160K on a 200K one. If a session tries to stop without writing its handoff, it is asked to write it first.

## Tasks bigger than the budget

By default a task is split until it fits the budget, and a task that takes six sessions without finishing pauses the relay. Two options change that. You find them under **When a task is bigger than the budget** in **Split into tasks** and in the Blueprint, and as switches in Run settings. Both are saved for the project.

- **Keep handing off.** The planner may leave a big task whole instead of cutting it into parts that can't be tested alone. Sessions still hand off near the budget, and a fresh one carries on, with no limit on how many sessions one task takes.
- **Run past the budget.** No session is told to hand off because of its context. It keeps working and the CLI compacts its own context when it needs to. The handoff is still written when the session stops.

You can turn on either one or both. In every mode the relay still pauses when two sessions in a row leave the same handoff, so a task that is stuck never runs forever.

Runova keeps each task's status in its file. Agents only write handoffs. With **Commit when done** on (the default), each finished task is committed on its own, with only the files it changed.

## Plan mode

Sometimes the question is not how much fits in one session, but how to break a big job into parts you can build one at a time. In **Split into tasks**, or on the Blueprint review step, choose **Plan only** instead of **Fit the context budget**.

The planner then splits the job by what each part delivers, with no context budget at all. Each part gets a full spec: goal, context, approach, the files and interfaces it touches, what is in and out of scope, acceptance criteria, a test plan and its risks, plus a priority and a size. The planner also writes the plan itself (`docs/tasks/PLAN.md`), groups the parts into milestones, and lists the risks and the questions only you can answer. You review it all before anything is written.

A part runs like any task, now or later, with any agent, and never stops for its context. Turn on **Review each task** in Run settings to pause after every finished part, so you can look at it before the next one starts.

## What the plan keeps

Everything lives in `docs/tasks/` as Markdown, so git keeps its history and anyone who clones the repo has it:

- `PLAN.md`: the goal, the mode, the definition of done and what is out of scope. When it turns on Keep handing off, Run past the budget or Review each task, they are on for everyone who runs the plan.
- `milestones/`, `decisions/`, `workarounds/`, `risks/` and `questions/`: one file per record (M001, D001, W001, R001, Q001). Sessions write a decision when later parts rely on it, and a workaround whenever they work around a bug or a missing feature, with the package and version it waits for, so you can remove it when the fix comes out.
- `journal/T001.md`: Runova adds an entry each time a session on the task ends: the agent and model, the outcome, the tests, the context it used, how long it took and its commit.

Each session reads the plan and the decisions and workarounds that touch its task before it starts.

## The plan's history in git

Each change to `docs/tasks/` gets a commit of its own, a few seconds after the last edit: a task you add or edit, a record, the plan, a finished session's handoff and journal. The commit takes only the plan folder, so anything else you have staged stays staged and out of it, and its message says what changed (`docs(tasks): add W003, update T012`). Runova also keeps `docs/tasks/STATUS.md`, a summary of where the plan stands that reads well on GitHub. Nothing is committed during a merge or a rebase, or in a repository with no commits yet. Turn **Commit plan changes** off in Run settings to commit by hand instead.

Pushing stays yours. The board shows how many commits are not pushed yet and how many are waiting on the remote, with **Push** and **Pull**; the refresh button checks the remote. If two computers each added a task with the same id, the Overview lists it and **Give ... a new id** renumbers one of the files.

## On your phone

With the **Tasks and plans** permission, the phone app's **Tasks** section (under **More**) shows the same plan: an overview with progress by milestone, what needs you and the run, with **Pause**, **Go on** or **Run the tasks**; every task with its spec, acceptance criteria, handoff and journal; the records; and **Split** to plan a request into tasks or a specced plan on this computer. When the planner has questions, the phone shows them with the same suggested answers, and you can answer or plan without answering there too. Changes made on the phone are written and committed by this computer, as edits made here are.

## Redo with another agent

Open a task and click **Redo** to run it again from its spec, with another agent if you like. Its handoff and journal so far move to `docs/tasks/handoffs/archive/T001-attempt-1.md`, nothing is lost, and the task goes back to To do as attempt 2. With **Learn from the earlier attempt** on, the new session reads that archive first; turn it off for a clean second opinion.

## Plan first

Turn on **Plan first** in Run settings to start each session in plan mode. With Claude Code, a plan that has no open questions is approved for you and the session switches to auto mode (or Accept edits, if you choose) without a key press. A plan with an **Open questions** section, or a question the agent asks, waits for you.

## What each agent supports

Claude Code gets everything above. Codex and Copilot talk to Runova through the `runova_relay` MCP server: they can read their task, check their context and report when they finish. Other agents run tasks too. They plan first and then wait for you, and Runova finishes their task from the handoff once their output goes quiet. Run settings shows what the chosen agent can do.

A session can also suggest follow-up tasks over MCP. They wait in Runova until you add them to the board or decline them.

## If something goes wrong

- **A session never starts.** The first session in a folder Claude Code has never opened stops at its "trust this folder" question. Answer it in the tab, and the relay carries on.
- **The relay paused.** The Tasks tab says why. Fix the cause, then resume, or use **Mark done** on a task you finished by hand.
- **A relay is already set up.** One relay runs per project at a time. New tasks started now, or after one of its tasks, join it instead.
