---
title: Orchestrator
category: Agents
order: 5
summary: Put one agent in charge of a team. It splits the work, others write tests, build and review, several at once when that is safe, and everything anyone decided, asked or answered is on record.
keywords: orchestrator, phone, mobile, orchestrate, team, teams, agent team, head, head agent, lead, multi agent, several agents, parallel, in parallel, at the same time, side by side, role, roles, model, effort, opus, sonnet, tdd, tests first, test driven, review, reviewer, sent back, question, approve plan, land, merge, worktree, conflict, history, log, who decided, who reviewed, export, run with a team, give to a team, token limit, pause, resume
route: /orchestrator
---

The Orchestrator runs a team of AI agents on one project. One agent is the **head**: it decides who does what, answers the others' questions and steps in when something is stuck. The others write tests, build and review. You choose the CLI, the model and the effort of each one, so a strong model can lead while a cheaper one does the typing.

[Relay](relay.md) does one task after another. A team can do several at once, and nobody reviews their own work. Both use the same task files, and a project runs one or the other, never both at the same time.

## Put a team together

Open **Orchestrator** in the **Agents** group and pick **Teams**. Three are ready to use:

![The Teams tab of the Orchestrator, where you put together and keep your teams of agents.](images/orchestrator-teams.webp)

- **Opus leads, Sonnet builds**: Opus plans, answers questions and reviews. Two Sonnets write tests and code.
- **One builder, one reviewer**: a small team for one task at a time.
- **Full team**: two agents write the tests, two others build, and one reviews.

Click **Make it yours** on one of them to change it, or **Build your own team**. Every agent has:

- a **name** and a **role** in your own words, such as "Backend engineer"
- **what it does**: tests, build, review, or more than one of these
- the **CLI**, **model** and **effort** it runs on
- **instructions**: what it should know or stick to
- how many **copies** of it there are, which is how many tasks of that kind can be under way at once

The head has a name, a CLI, a model, an effort and instructions too. "Ask me before adding a dependency" belongs there.

## Start a run

Click **Start a team** and pick the project. Then either:

![The Start a team dialog, which first asks which project the team will work on.](images/orchestrator-start-team.webp)

- **Describe a goal.** The head reads the project and turns the goal into tasks on the project's board. If something would change the plan and the project does not settle it, it asks you first.
- **Take tasks from the board.** Pick from the open tasks.

You can start from the **Tasks** tab of a [workspace](workspace.md) as well. The arrow next to **Run relay** has **Run with a team…**, and a task's own menu has **Give to a team…**.

The options that matter most:

- **Test command.** Runova runs this itself, so "the tests pass" is never just something an agent said. It suggests one it found in the project. It also runs once before any work starts, because a test that fails proves nothing when others failed already.
- **Let the head decide what runs in parallel.** The head then lets tasks run side by side when they are truly separate, up to the number you set. Off means one task at a time.
- **Show me the plan first.** No agent starts before you approve who does what.
- **Tests first.** Each task starts with tests that fail. The code comes after.
- **Land by itself.** Puts the finished work on your branch once all tests pass. Off means you click **Land the work**.
- **A folder for each task.** Each task is done in a copy of the project (a git worktree), so agents do not get in each other's way and your own files stay as they are. This needs a git repository with at least one commit, and git has to know your name and email. Without it the team works in the project folder, one task at a time.

Work you have not committed is not in those copies. The dialog tells you when there is any.

## What happens to a task

1. **Tests.** An agent writes tests for it. Runova runs them and expects them to fail. Tests that pass before anything is built go back.
2. **Build.** An agent writes the code. Runova runs the tests again, and now they have to pass.
3. **Review.** Another agent, or the head, reads the change. It accepts it, or sends it back with notes.
4. **Merge.** The task joins the rest of the team's work as one commit.

The head can leave the tests out when there is nothing to test, such as docs. It has to say why, and that is on record.

Some rules are Runova's own, and the head can not change them: a task waits until the tasks it depends on are merged, two tasks that touch the same files never run together, nobody reviews their own work, and your limits hold.

## Follow a run

The top of a run shows **Waiting for you** whenever there is something only you can do. Below it, each agent has a line that fills as it works, so you can see who did what and which tasks ran side by side. Click a bar to open its task. Agents that write tests and code work in real terminals, and **Open terminal** takes you there. You can watch, or type along.

Write to the head in the box at the side: change the order, drop a task, or ask how it is going. A task that went wrong has **Try again** and **Set aside**, and a finished one has **Reopen**.

**Pause** starts nothing new until you click **Resume**. **Stop** ends the run. Finished work stays on the team's branch, and unfinished work stays in its folder until you throw it away.

If Runova closes in the middle of a run, the run is paused when you come back. Click **Resume**, and the agents carry on from what is in their folders.

## Questions

Agents are told not to guess. When something is unclear, an agent asks, and the head answers from the code, the docs and the plan. What only you can settle comes to you, with the options the agent sees. The status bar and the menu show that a team waits, and you get a notification.

You have the last word. Open the task, and under any answer click **Change this answer**. The agent hears it and changes what it built on the old one. If the task is merged already, the head decides whether to open it again.

## Land the work

When every task is done, Runova runs the tests once more on all of it together. **Land the work** then puts it on the branch you started from. Nothing is pushed.

- Did you commit in the meantime? Your commits are taken in first, and the tests run again.
- Do both touch the same lines? The task it concerns is opened again, its agent sorts it out, and it is reviewed once more. Then you land.
- Do you have uncommitted changes in the same files? Runova does not touch them. It lists the files, so you can commit or stash them first.

The team's folders and branches are removed once the work has landed.

## Who did what

Every step is kept, with the agent, its model and its effort: who planned, who wrote the tests, who built, what was asked, who answered, who reviewed and what they said. Find it in three places:

- **In a run.** Open a task for its story, or **Log** for everything in order, with filters for decisions, questions, work, tests, reviews and problems.
- **In a task.** Its details in the Tasks tab and on the board have a **History** tab, over every run that had it.
- **In History** on the Orchestrator page. Search what every team ever said and did, by project, agent and kind.

The menu of a run exports its history as Markdown or JSON. Decisions and questions are also written to the project's own records, next to its tasks, so they travel with the repository. **Delete run** removes a run and its history from this computer, and leaves the code alone.

## On your phone

In the Runova app, connect to the computer and open **More**, **Teams**. What waits for you comes first.

- **Answer, approve and land.** Tap an option or type an answer, approve the plan or ask for changes, pause, resume, stop, and land the work. What starts or ends work asks you once more first.
- **Look things up.** The same timeline as on the computer, each task's story with **Change this answer**, **Try again** and **Set aside**, the log of a run, and **History** with a search over every run.
- **Start a team.** Pick a project, a goal or open tasks, and one of your teams. The test command and the other options are the ones you last used on the computer.

A notification says that a team needs you or has finished, and a tap opens the run. It never holds what was asked. When the connection drops while an answer is on its way, the app keeps it and offers to send it again.

The phone needs **Tasks and plans** among what it may do, and the computer has to be on. Building and editing teams, exporting a history and deleting a run stay on the computer.

## What it costs

A team uses more tokens than one agent, because the head and the reviewer read the project as well. The run shows how many it has used. Under **Limits** in the options there is a **Token limit** that pauses the team when it is reached, and a limit on reviews and sessions per task. When a task reaches one of those, the head steps in.

## Good to know

- With Claude Code, Runova knows exactly when an agent ends a turn or runs low on context. Other CLIs work too. There Runova goes by the agent's report and by how quiet its terminal is.
- In a project Claude Code has not worked in before, it first asks whether you trust the folder, and it asks in the terminal of each agent. Runova never answers that for you. The start dialog tells you beforehand, so you can open Claude Code there once and say yes. An agent that waits at the question shows up under **Waiting for you**, with **Open terminal** and **Start again**.
- What your setup command leaves behind, such as a lock file, does not count as an agent's work unless the agent changes it.
- When an agent is cut off by an error, such as a lost connection, Runova tells it to carry on about a minute later. If that does not help, the head steps in.
- An agent that runs low on context hands over to a fresh session of the same agent, with a note on where to go on.
- Claude Code agents work in the mode you picked for Relay, under **After the plan** in the Tasks tab's **Run settings**.
