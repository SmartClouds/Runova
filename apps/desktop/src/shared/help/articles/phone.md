---
title: Runova on your phone
category: Connect
order: 14
summary: The Runova app for Android and iOS reaches your computers from anywhere. Follow and answer agents, commit, deploy, watch traffic and monitors, send files and open the Vault, with everything running on your computer.
keywords: phone, mobile, teams on the phone, answer an agent, android, ios, app, sign in, passkey, google, apple, microsoft, qr code, approve phone, trusted phones, notifications, inbox, app lock, passcode, biometrics, face id, fingerprint, manage, scopes, forget phone, pipelines, pipeline badges, all projects, spend chart, daily cost
---

The Runova app for Android and iOS is a remote for your computers. The work still happens on the computer: the phone shows what is going on there and sends what you ask for, over the same encrypted link as [Runova Anywhere](remote-anywhere.md). The apps are coming to Google Play and the App Store.

## Sign in

Open the app and sign in with your Runova account in the browser, or tap **Scan QR code** and scan the code a signed-in computer shows under **Account**, **Devices** (the website shows one under **Devices and sessions** too). The computer then shows four digits. Check that your phone shows the same four, and click **Approve**.

You can also tap **Continue with Google**, **Continue with Apple** or **Continue with Microsoft**. On Android, Google opens the phone's own Google account sheet, and on an iPhone, Apple opens Sign in with Apple, with no browser. The others open the browser and go straight to that sign-in. The first time, this makes your Runova account. If an account with the same email already exists, sign in with its password once and link the provider under **Security** on runovahq.com. If you turned on two-step sign-in, the app sends you to the browser for your code.

If your account has a passkey the phone can use (one made on the phone, or one that syncs to it), tap **Use a passkey** and confirm with your fingerprint, face or screen lock. No password or code is needed. Add a passkey from **Security** on runovahq.com first if you have none.

## Approve the phone on a computer

The **Systems** tab lists your computers with whether they are online. The first time the phone connects to one, that computer shows a window, **(phone) wants to manage this computer**, with a code to check against the phone. Pick what the phone may do, then click **Approve phone**. From then on the phone connects without asking.

What a phone may do is set per computer:

- **Terminals and CLIs**: see them, send them commands and start new CLIs in your projects.
- **Git**: see changes, commit and push.
- **The Vault**: open saved secrets after unlocking it. Off for a new phone.
- **Deploy and servers**, **Cloudflare**, **Monitoring and pipelines** and **Studio**.
- **Control the screen**: see the screen and use the mouse.
- **Files**: send and receive files.
- **Tasks and plans**: read and edit a project's plan and tasks, split work into tasks, start, pause or redo them, and follow and run [teams of agents](orchestrator.md).

Change these later, or click **Forget** to remove the phone, in **Remote**, **Anywhere**, **Access settings**, under **Phones**. Changing what a phone may do ends its session, so it reconnects with the new limits.

## What you can do from the phone

- **Dashboard**: the first tab once a computer is picked. It shows the computer's name, system and uptime, CPU, memory and graphics card as rings that turn amber at 75% and red at 90%, the last two minutes of activity as a chart, and the load on each core. The network part shows download and upload, the computer's public address with its country, its local addresses (tap one to copy it) and how quickly it reaches a few hosts. The AI tokens part shows today's, this week's and this month's tokens with their cost, a bar a day for the last two weeks, and each provider's share. Under it, **AI limits** has a card for Claude Code, Codex, Cursor and Gemini CLI: the tokens each spent today and this week, how much of every limit is used and left, and exactly when it resets, as a time on your phone's clock with the time left. Gemini CLI never reports its limit, so its card is an estimate: the requests since midnight Pacific time against the daily quota of the sign-in it uses (1,000 for a free Google sign-in, 250 for a free API key), and it says which quota it assumed. Tap **See limits** for the Status page. A computer on an older Runova shows only its CPU and memory and asks you to update it.
- **Agents and terminals**: see the CLIs running on the computer, read them live, answer them and see their processes. To start one, open a project and press **+** (**New CLI**), then pick from the CLIs installed on the computer. It starts in the project folder, opens on the phone and gets a tab in Runova on the computer. Pick the CLI, model and effort for a new agent, and send a prompt from the Prompt Builder.
- **Writing to a CLI**: the box under a terminal grows as you type, and the arrow in it opens a full-screen editor for longer messages. The paperclip adds photos and files, up to 10 with a message and 25 MB each. They are sent to the computer, kept there for a week, and given to the CLI as file paths. **Send** waits until all of them have arrived.
- **Chat or CLI**: Claude Code, OpenClaude, Codex, Gemini CLI and Qwen Code have a switch at the top. **Chat** shows the conversation as messages, with what the CLI ran and changed on lines you can open, and **CLI** shows its terminal. The phone remembers which one you used last. In the chat, **Stop** ends the work under way, and a question from the CLI comes with **Allow** and **Deny**. If you see no switch, update Runova on the computer.
- **Copying text**: in the chat, messages, code and tool output have a copy button, and holding the text lets you copy it or select a part. In a terminal, tap **Copy text** at the top or hold the screen. That opens everything the terminal still has as plain text, to select from or copy at once.
- **Git**: changes and diffs, stage, commit, branches, sync, tags, pull requests and the AI help from the computer. A project on [GitLab](workspace-git.md#github-or-gitlab) gets GitLab's words, such as **Merge request**, `!12` and **Open on GitLab**. When the computer cannot reach that GitLab server (not connected yet, locked, or its token needs renewing), the phone says so and tells you what to do on the computer.
- **Status**, in the menu at the top right: the limits for Claude, Codex and Cursor, CPU and RAM, project runs and Relay plans. Open a provider for its daily cost as a chart with a scale and the daily average, and touch a day to read its cost.
- **Deploy**: servers and what runs on them, [traffic and attacks](deploy-traffic.md#on-your-phone), and Cloudflare through the tokens saved on the computer. The phone never holds a Cloudflare token.
- **Monitoring and pipelines**: monitors as the desktop shows them, with the day's uptime, a tile per state that narrows the list, and each monitor's recent checks (cloud monitors even while the computer is off). Open one for its response times over the last day, its services, incidents and details. Pipelines shows CI runs, including a fix with an agent. Each project in the Projects list carries a badge for its most pressing latest run, failures first. With no project chosen, Pipelines shows every project whose code is on GitHub or GitLab at once (GitLab projects say **Run pipeline** and **No pipelines**), and the **All projects** chip switches back to that view. Tap a badge or a project to open its workflows. A computer on an older Runova asks you to update it instead.
- **Studio**: start a video from a sentence, follow the work, ask for changes and bring the finished film to the phone.
- **Boards**: your team's [boards](boards.md#on-your-phone), with every view, search and rule. They come from your account, so no computer has to be on.
- **Tasks**: a project's [plan and tasks](relay.md#on-your-phone): progress by milestone, what needs you, each task's spec, criteria, handoff and journal, the decisions, workarounds, risks and questions, and splitting a request into tasks or a specced plan. Change a status, tick a criterion, answer a question, redo a task with another agent, or start and pause the relay. The files stay on the computer, which commits each change.
- **Teams**: follow a [team of agents](orchestrator.md#on-your-phone), answer its questions, approve its plan and land its work, look up who did what, and start a new team.
- **Remote**: see and control a computer's screen.
- **Files**: send files, photos and folders to your computers and your teammates', and receive files from your own computers. See [Send files](remote-send-files.md#send-from-your-phone).
- **Vault**: open the computer's Vault with its passphrase. Each value you reveal needs your fingerprint or face, and Vault screens can not be captured in a screenshot.

## Notifications

Every kind of Runova notification reaches the phone, in the app's **Inbox** and in the background. Turn each category on or off in the app. On paid plans you can [encrypt notifications end to end](account-sync.md#encryption), so the server forwards them without being able to read them.

## Lock the app

In the app's settings, set a 4 digit code, a 6 digit code or a password that locks the whole app. Open it with Face ID, Touch ID or a fingerprint instead if you like, and pick how long the app may stay in the background before it locks again. The app also keeps recovery phrases you scan from a computer behind this lock (see [Account, sync and teams](account-sync.md#encryption)).
