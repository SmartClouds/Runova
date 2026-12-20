---
title: Pipelines
category: Ship
order: 10
summary: See every GitHub Actions and GitLab pipeline run across all your projects in one list, stop or copy failures, watch your self-hosted runners, and see what each GitHub organization spends on Actions.
keywords: pipelines, github actions, gitlab, gitlab ci, ci/cd, self-hosted gitlab, spend, billing, cost, minutes, plan, included minutes, organizations, orgs, hide organization, hidden accounts, ci, cd, workflow, runs, build, failed, passed, runner, self-hosted, add runner, install runner, new server, runner cleanup, disk space, free space, clean up, cron, scheduled task, docker prune, notifications, unread, gh cli, annotations, auto-fix, autofix, fix with ai, agent, commit, push
route: /pipelines
---

Pipelines is one page that lists the recent GitHub Actions and GitLab pipeline runs of every project you have added to Runova. A small GitHub or GitLab mark on each run says where it came from. You can filter by status or repo, open a run in your browser, cancel a run that is still going, and copy a failure to paste at an agent. The same page also holds your inbox of unread results, which is why the old `/notifications` address now redirects here.

Runova reads GitHub runs through the GitHub CLI (`gh`), and GitLab runs with the token you connected that server with. You need either one, not both.

## Where to find it

Click **Pipelines** in the sidebar under **Ship**, or open the command palette and type Pipelines. When there are unread failures, a red count badge appears next to **Pipelines** in the sidebar (and on the **Ship** menu when you have switched navigation to the top menu bar in Settings).

## Getting started with GitLab

Connect the server once in **Settings**, the **Agents** tab, **Git accounts**. See [Connect a GitLab server](workspace-git.md#connect-a-gitlab-server). The runs of every project with a remote on that server then show up here. If one host can not be read, a note at the top says which one and why, and the runs of the others stay on the page.

GitLab has no counterpart here for the organizations and runner panels below, so those only show when you have runs on GitHub.

## Getting started: GitHub CLI and sign-in

Pipelines shows a short hint instead of the run list until three things are true.

1. The GitHub CLI is installed. If it is not, the page says "Install the GitHub CLI to see your Actions history here." with a link to cli.github.com.
2. You are signed in. If not, click the **gh auth login** link in the hint. Runova opens a terminal titled "GitHub login" with `gh auth login` already typed. Press `Enter` in that terminal and follow the prompts.
3. At least one project has a GitHub remote. Otherwise the page says "Add a GitHub or GitLab remote on a project and its runs show up here."

If GitHub or GitLab cannot be reached (a network hiccup, DNS or a rate limit), the page says "Could not load the runs." Hover the text to see the exact error, then click **Try again**.

> [!NOTE]
> Only projects whose folder has a GitHub or GitLab remote show up, and archived projects are skipped.

## Organizations and Actions spend

The **Organizations** card at the top of the page lists your personal GitHub account and every organization it belongs to. Each one gets a tile with:

- **Plan.** Free, Pro, Team or Enterprise. GitHub only tells owners which plan an organization is on, so other members see **Plan hidden**.
- **Billed this month.** What GitHub charges for Actions minutes on its own runners after the plan's included compute is used up.
- **The ring.** How much of the included compute is gone. Every plan includes a dollar amount each month ($12 on Free, $18 on Pro and Team, $300 on Enterprise). The ring turns amber past 80% and red once GitHub starts billing.
- **The bar.** How the minutes split between Linux, Windows and macOS runners. macOS minutes cost about ten times as much as Linux ones, so this usually explains a bill.

Click a tile for the full month: the cost of the minutes, what the plan covered, what was billed, every runner with its minutes and per-minute rate, and the repositories that used the most minutes. **Open billing on GitHub** takes you to the account's billing page.

To take an account off the card, hover its tile and click the crossed-out eye in its top corner. A note pops up with **Undo** in case it was a slip. The eye button in the card's header lists every account with a switch, so you can hide or bring back several at once, or click **Show all**. Once something is hidden the button reads, for example, **2 hidden**, and it gets a red dot if a hidden account has been billed this month, so hiding a tile never hides a bill. Hidden accounts stay out of the billed total, and Runova remembers your choice for every month.

Use **This month** and **Last month** to switch months, and the arrow to fold the card away. Self-hosted runners and standard runners on public repositories are free, so they never show up here.

GitHub only shows billing to organization owners and billing managers. When a tile says so, click **Grant access**. Runova opens a terminal with `gh auth refresh -h github.com -s admin:org -s user` typed in; press `Enter` and approve the new scopes in your browser. If your organizations are missing altogether, click **Allow** on the note above the tiles for the same fix.

## The run list

Each run is a card with a colored stripe on the left (red for failed, green for passed, amber for running or queued, yellow for passed with warnings, gray for the rest).

![Pipelines with the Northwind runs, their status and how long each took.](images/pipelines-runs.webp)

- **Title and status badge.** The run title (or the workflow name) and a badge: Queued, Running, Passed, Passed with warnings, Failed, Timed out, Cancelled or Skipped.
- **New badge.** A red **New** badge and a red outline mean Runova raised an unread failure notice for that run.
- **Details line.** The repo, workflow name, branch, run number (for example #42), how long the run took, and how long ago it was updated.
- **Click the card** to open the run on GitHub or GitLab in your browser. If the run had an unread notice, clicking it marks that notice as read.
- **Open project button** (folder icon on the right). Opens the project's Git tab. It only appears for runs that belong to a project in Runova.

At the bottom, a line such as "Showing 12 of 30 runs across 4 repos" tells you how much the filters are hiding. The list refreshes by itself about once a minute.

### Filter, search and refresh

Above the list you have:

- **Status tabs.** **All**, **Running** (includes queued), **Passed**, **Failed** (includes timed out) and **Cancelled** (includes skipped and other endings). Each tab shows a count.
- **Search runs.** Type words and every word has to match somewhere in the run title, workflow name, repo, project name, branch or run number (for example `#42`).
- **All repos.** A dropdown to show only one repo. It can be cleared.
- **Clear.** Appears when any filter is active and resets all of them.
- **Mark all read.** Appears when you have unread notices and marks every one of them as read.
- **Refresh runs** (the circular arrow). Asks GitHub again for the runs and the runner status. If a refresh fails, the last list that loaded stays on screen and a small bell appears on the button. Hover the button for the reason and when the list was last saved.

If your filters hide every run, the page says "No runs match these filters" and shows how many runs were loaded.

## Run actions

### Stop a run

Runs that are still queued or running have a **Stop** button.

1. Click **Stop** on the run card.
2. Confirm **Stop run** in the dialog. Jobs that already finished stay as they are.
3. Runova asks GitHub to cancel the run and shows "Asked GitHub to stop that run." The card updates to Cancelled after a few seconds.

### Copy the failure

Failed runs have a **Copy error** button. It gathers the failure details and the relevant log text from GitHub and copies them to your clipboard, ready to paste into an agent terminal. A toast confirms "Error copied to clipboard."

### Annotations

When you scroll a finished run into view, Runova looks up its annotations (the errors, warnings and notices GitHub attaches to a run). A strip under the card summarizes them, for example "2 errors · 1 warning". Click the strip to expand the list.

- Each annotation shows its message, the job name and the file location (path and line range) when there is one.
- **Copy this annotation** copies a single one.
- **Copy all** copies every annotation of the run with a header.

A run that passed but left warnings is shown as **Passed with warnings** in yellow. It still counts under the **Passed** tab. Failed runs keep their red color whatever else they left.

## Auto-fix a run

Auto-fix hands a failing run to an agent CLI and takes care of the rest: when the run fails, the agent fixes it in a workspace tab, Runova commits the fix and pushes it to the same branch, then follows the run the push starts. If that run fails too, it tries again, up to the number of tries you picked.

### Switch it on

You switch auto-fix on for one run while it is still going.

- On this page, click **Auto-fix** on a run that is queued or running.
- In a project's Workspace, the same button sits under a running pipeline in the Git panel's **Pipelines** section, and in the pipeline's details.
- When you start a workflow by hand with **Run workflow**, tick **Auto-fix if it fails**.

A small panel asks which agent fixes it and how many tries it gets (1 to 5), and says in one sentence what will happen. For an agent that takes a model, you can also pick the model and, once a model is picked, the effort. They start from the ones in Settings when the agent is the one picked there. Click **Turn on auto-fix**. The run now shows an auto-fix chip, such as **Auto-fix on**, **Fixing 1/3**, **Pushing** or **Checking fix 1/3**. Click the chip to see the session.

> [!IMPORTANT]
> Auto-fix commits everything in the working tree, so keep the project on the run's branch with nothing uncommitted. If it is on another branch or has changes, auto-fix stops before the agent starts and asks you to sort it out first, then press **Retry**.

### What happens when the run fails

1. Runova reads the failure from GitHub, the same text **Copy error** copies.
2. It opens a tab in the project's Workspace, starts the agent in a mode that edits and runs checks without asking, and submits the fix prompt. You can watch the tab and type in it at any time.
3. When the agent finishes, Runova commits with a message like `fix(ci): repair CI failure from run #42 (auto-fix 1/3)` and pushes the branch. If the agent already committed, that commit is pushed as it is.
4. Runova follows the run of the pushed commit. If it passes, you get a **CI fixed** message. If it fails, the next try starts.

Claude Code tells Runova exactly when it is done. For other CLIs, Runova waits until the tab has been quiet for 45 seconds, so a slow test run is not mistaken for the end. **Commit & push now** in the session panel skips the wait.

### When it needs you

The chip turns into **Needs you** and a message says why, with the one action that unblocks it:

- **Answer in tab** when the agent asked a question. Once it carries on, so does auto-fix.
- **Retry** after you switched branch, committed or stashed your changes, pulled, or fixed a refused push.
- **Commit & push now** when Runova lost track of the agent tab, for example after a restart, and you want to keep its work.

Auto-fix gives up, and tells you, when the run still fails after the last try or when the agent finished without changing any file. **Stop auto-fix** ends a session at any time. The agent tab stays open and nothing more is committed or pushed. A run auto-fix took on does not raise a second failure alarm: its failure is filed as read, with "Auto-fix is on it".

### Pick the agent

Open **Settings** > **Notifications** > **CI auto-fix** to choose the agent CLI, its model and effort, and how many tries a run gets. Leave the agent on **Each project's CLI** to use the CLI each project is set to.

## Self-hosted runners panel

If your repos use self-hosted runners, a **Self-hosted runners** panel appears above the filters. People who only use GitHub-hosted runners never see it.

- **Summary chips** show how many runners are idle, busy, offline and "seen", plus how many jobs are waiting.
- **Runner tiles** show the runner name, its OS and architecture, the repo or org it belongs to, its custom labels and its state. Busy runners come first, offline ones last.
  - **Busy.** Shows the workflow and job it is running. Click it to jump to that run in the list.
  - **Idle** and **Offline.**
  - **Live status unknown** (shown as "Last job ... ago"). GitHub only reports live status for organization runners to org admins, so for others Runova can only tell when the runner last ran a job.
- **Waiting job alerts.** When jobs are queued for a runner label that no online runner matches, a yellow alert says how many are waiting and for which labels. Click it (**Show job** or **Show oldest**) to jump to the oldest one.
- **Show all** and **Show fewer.** With more than eight runners the grid shows eight and offers a toggle.
- **Hide runners** (chevron button). Collapses the panel. Runova remembers your choice.

### Grant org admin access

For organization runners, the panel can show "Live status for (org) runners needs org admin access." with two buttons.

1. Click **Grant access**. A terminal titled "GitHub org access" opens with `gh auth refresh -h github.com -s admin:org` typed in. Press `Enter` and approve the new scope in your browser. You also need to be an admin of the org.
2. Back in Runova, click **Check again** to ask GitHub for the runner list again.
3. Click the X on the hint to hide it for that org.

## Add a self-hosted runner with AI

Click **Add runner** above the run list (or the **+** on the runners panel) to have the AI install a new GitHub Actions runner, on this computer or on a saved server.

1. Pick **This computer** or **A saved server**. With more than one server saved, choose which one.
2. Check the **Runner name**. It starts as this computer's name or the server's nickname, and it is the only thing you need to look at. Runova tells you when GitHub would refuse a name or a runner on the repo already has it.
3. Click **Install with AI** (or press `Enter`).

Everything else comes from the machine and your projects. Open **Details** to change any of it:

- **Repository.** The repo you are filtering by, or the one with the newest run.
- **AI.** The CLI you used last for an AI terminal task, or the AI provider from Settings.
- **Approvals.** Whether you approve each command, only risky ones, or none.

The runner keeps GitHub's default labels (self-hosted, the OS and the CPU), uses the newest runner release and is installed as a service, so it starts again after a reboot. It goes in `actions-runner/<name>` in your home folder.

A terminal tab named after the runner opens and the AI works there step by step, the same way **Ask AI** does in any terminal. When it finishes, the runner shows up in the panel, linked to the machine it runs on.

Runova asks GitHub for the registration token itself, so you need admin rights on the repo. The AI never sees the token. It writes a placeholder, Runova puts the real token in as the command is typed, and the screen, the AI and the task history only ever show the placeholder.

On Windows, installing the service needs a terminal running as administrator. If yours is not, the AI stops and asks what to do.

## Free disk space on a runner machine

Self-hosted runners slowly fill their disk: checkouts from earlier jobs, files jobs left in `_work/_temp`, logs the runner never removes, the old versions a self-update leaves behind, Docker leftovers and package caches. Once a runner tile is linked to its machine (the CPU button on the tile), Runova can find all of that and free it.

Click the broom button on a linked runner tile, or **Free space** under the meters when the disk is 80% full or more. The **Clean up** window opens and scans the machine straight away, over SSH for a saved server or directly on this computer. It looks at every runner on that machine, not just the one you clicked.

### Clean now

The window shows the disk and what it would look like after the cleanup, then everything it found, grouped:

- **Each runner** with its temporary files, runner logs older than 7 days, old runner versions, job checkouts, older tool versions (the newest version of each tool is kept) and downloaded actions. A runner that is busy with a job keeps its work folder until the job ends; those rows are greyed out and say why.
- **Docker**: stopped containers, dangling images, unused images and the build cache. Volumes are never touched.
- **Package caches**: npm, pnpm, Yarn, pip, Gradle, Maven, NuGet, Go and Cargo. Runova uses the tool's own clean command when the tool is installed.
- **Runners that are gone**: folders of runners GitHub no longer lists for their repo or org, or that were never registered. Removing one stops and removes its service and deletes the whole folder. On Linux that needs `sudo` without a password; if it is not there, the row says which command to run on the machine.

The safe picks are made for you. **Downloads again** marks things the next job has to download or build again, which only makes that job slower. Use **Recommended**, **All** or **None**, or tick rows yourself, then **Clean up**. Runova asks once more and lists everything that will go. It then works down the list in the order the window shows it, with runners that are gone last. The row being cleaned has a spinner, rows still in line say **Waiting**, and each finished row shows what it freed, or why it could not. You can close the window while it works; a message says how much was freed when it is done.

### Schedule

The **Schedule** tab leaves a job on the machine itself, so it keeps cleaning up when Runova is closed: a cron job on Linux, a launchd agent on macOS or a Task Scheduler task on Windows. Pick daily, weekly or monthly and a time in the machine's own clock, then what the job removes: temporary files, old runner versions, older tool versions, downloaded actions, logs, checkouts nobody used for a number of days, Docker leftovers older than a number of hours, and package caches. **Save job** sets it up; **Remove job** takes it away again.

The job skips a runner while it runs a job and never removes a whole runner. The tab shows when the job last ran and how much it freed.

> [!NOTE]
> A Linux server needs the `crontab` command. If it is missing, the tab says how to install it. On Windows, Task Scheduler may only allow the job to run while you are signed in on that machine; the tab tells you when that happens.

## Notifications and the unread badge

Runova checks your watched workflows about every 45 seconds while the app is open. When a workflow finishes after you started watching it:

- A failed or timed out run creates an **unread** notice, counts toward the badge on **Pipelines**, and shows up as a toast message.
- A passed run creates a notice too, but it is saved as already read, so it never raises the badge.
- Notices are kept up to a limit of 200, newest first.

If you turned on the desktop pet's pipeline messages in Settings, the pet also speaks when a run fails or passes, and clicking the pet's bubble opens that run on this page and highlights it with a blinking ring. See [Widgets and desktop pet](widgets-desktop-pet.md).

You can change all of this under Settings, **Notifications**, **Pipeline failures**:

- **Show failed pipelines in notifications** turns the unread notice, the toast and the Recent messages row for failures on or off.
- **Show failed pipelines on my AI Pet** turns the pet's failure bubble on or off.
- **When I click a failure** decides where a failure alert (the toast's **Open** button, its row in Recent messages or the pet's bubble) takes you: this page on the run, the **Pipelines** section in the project's Workspace Git panel (see [Workspace: Git](workspace-git.md#pipelines)), or nowhere.

This page and its badge only cover pipeline results. Other notices, such as alerts from Deploy servers, a monitor going down, or updates for CLI tools, show up as a toast and in **Recent messages**, and on their own page (Monitoring has its own badge for open incidents). **Mark all read** here only marks pipeline notices.

> [!TIP]
> To stop getting notices for one workflow, open the project's Git tab and use **Stop watching this pipeline** on that workflow. **Watch this pipeline again** turns it back on and only reports runs from that moment on. See [Workspace: Git](workspace-git.md).

## Tips

- The GitHub activity card on the [Dashboard](dashboard.md) shows the same runs in a smaller form.
- To see the jobs and steps of a run, open the **Pipelines** section in a project's Workspace and click a pipeline. See [Pipeline details](workspace-git.md#pipeline-details).
- If a run you were pointed to is missing, it has dropped off the recent list and Runova says so in a toast.
- Pull requests, their checks and merging live in the project's Git tab, not on this page. See [Workspace: Git](workspace-git.md).

## Related

- [Workspace: Git](workspace-git.md)
- [Dashboard](dashboard.md)
- [Widgets and desktop pet](widgets-desktop-pet.md)
- [Deploy](deploy.md)
- [Troubleshooting](troubleshooting.md)
