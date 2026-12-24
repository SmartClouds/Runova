---
title: Boards
category: Workspace
order: 5
summary: Plan work with your team on boards of lists and cards, with dates, checklists, files, comments and rules. Changes show for everyone right away, in the app, on the website and on your phone.
keywords: boards, board, kanban, trello, task manager, team tasks, tasks, todo, to do, card, cards, list, lists, column, checklist, due date, deadline, reminder, repeat, label, assign, assign a task, teammate, member, comment, mention, attachment, cover, vote, watch, custom field, calendar, timeline, gantt, table, dashboard, my work, automation, rule, template, import, export, csv, json, share link, private board
route: /boards
---

A board is a wall of lists, and a list holds cards. A card is one piece of work. Move it from list to list as it goes forward, and everyone on the team sees it move.

Boards belong to a [team](account-sync.md) and need a Runova account. They are free on every plan. The same boards are on the website, under **Boards** in your account, and in the [phone app](phone.md), so you can use whichever is at hand.

Boards are not the task files of a project. Those live in the project's folder and are for AI agents, see [Relay](relay.md). The server can read what is on a board, so keep passwords and keys in the [Vault](vault.md).

## Make a board

Open **Boards** and click **New board**. Give it a name, start blank or from a ready-made one such as Kanban, Sprint or Bug tracker, and pick a background. The boards you star stay at the top.

![A team board with five lists from Ideas to Done, and cards with labels, people and dates.](images/boards-board.webp)

Put your most important boards first: drag a board to another place and the others make room. With the keyboard, move to the handle in a board's corner and press the arrow keys. The order is only yours, so nobody else's list changes, and it is the same in the app, on the website and on your phone. A new board comes last.

Coming from Trello? Open the board there and export it as JSON. Then click **Import** here and pick that file. Lists, cards, labels, checklists and comments come along.

## Who can see a board

- **Team**: everyone in the team can open it. Viewers read, the others can change it.
- **Private**: only the people you add under **Board menu**, **People**. A team owner sees the board's name, but not what is on it.

**Board menu**, **Share with a link** makes an address that anyone can read without an account. It is off until you turn it on, shows no comments and no email addresses, and stops working when you turn it off.

## Cards

Click a card to open it. It can have:

![A card open on the board, with its people, dates, labels, description and checklist.](images/boards-card-open.webp)

- a description with Markdown, and comments where `@` mentions someone
- people, labels, a cover and your own fields
- a start and a due date, a reminder, and a repeat
- checklists, where each item can have its own person and date
- files up to 25 MB, links, and links to other cards such as "blocks"

Click the circle to mark a card as done. A card you archive is kept under **Board menu**, **Archive**, until you delete it there.

If someone else changed a text while you were writing, nothing is lost. The card shows both and you choose.

## Views

The buttons next to the board's name show the same cards in another way: **Board**, **Table**, **Calendar**, **Timeline** and **Dashboard**. In the calendar and the timeline you drag a card to change its dates.

**Filter** narrows any of them by words, people, labels and dates.

## My work and search

**My work** lists every card you are on and every checklist item with your name, from all boards, by when it is due.

**Search** looks through titles, descriptions, checklists and comments. Add one of these to narrow it down:

| Type | Finds |
| --- | --- |
| `@me` | cards you are on |
| `is:open`, `is:done`, `is:archived` | cards in that state |
| `due:overdue`, `due:week`, `due:none` | by due date |
| `label:design` | cards with that label |
| `list:review`, `board:launch` | cards in that list or on that board |
| `has:files`, `is:watching` | cards with files, or ones you watch |

The [command palette](command-palette-search.md) finds boards by name too.

## Rules

A rule does a step for you. Open **Board menu**, **Automation** and take a ready-made one, or make your own from three parts: **When** something happens, **If** the card is of a kind, **Then** do this. "When a card gets to Done, mark it as done" is one. A rule can also run on a day and time, when a due date comes near, or from a button on the card or the board.

Each rule has a log of when it ran and what it did.

## What you hear about

You get a message when someone puts you on a card, mentions you, or comments on a card you are on or watch, and when something of yours is due. **Open** on a message leads to the card. Watch a card or a whole board to hear more. Emails about boards are set on the website, with your other notifications, or on the phone.

## Keyboard

| Key | Does |
| --- | --- |
| `/` | Find cards |
| `N` | New card, in the list you are in |
| `M` | The board menu |
| `Enter` | Open the card that has the focus |
| `Alt` + arrows | Move that card up, down, or to the list beside |
| `Esc` | Close what is open |

## On your phone

Open the **Boards** tab. It needs only your account, so your computer can be off. While you are connected to a computer, find it under **More**.

Tap **Add a card** to write one. The arrow in the box opens the whole screen, with room for a description, and the paperclip adds photos and files, up to 10 with a card and 25 MB each. If the website can't be reached, the card comes back to the box with everything in it.

Hold a board to drag it to another place. Swipe from list to list. Hold a card to drag it, or open the card and choose **Move**. Views, search, rules, people and sharing are all there too. Tap a message about a card to open it.

## Take it with you

**Board menu**, **Export** saves a board as JSON, with everything on it, or as CSV for a spreadsheet. **Copy the board** makes a second one, with or without its cards.

## When something is off

- **"Sign in again to see your boards"**: your account signed this computer out. Sign in again and the boards are back.
- **"There is no board here for you"**: it was deleted, or it is private now and you are not on it. Ask the person who runs it.
- **Changes come late**: without a connection the board shows what it had last. It catches up by itself once the connection is back.
