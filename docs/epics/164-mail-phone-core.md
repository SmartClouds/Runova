# E164 Runova Mail: the phones' mail core

Milestone: standalone (Runova Mail). Depends on: E163 (the crate, the accounts and the two apps), E154
(the change feed and the hub), E156 (drafts and sending).

## Goal

Everything a mail app does, in Rust, with no screen in it: a copy of the mailbox on the phone, lists that
open at once and without a network, changes that show when a finger leaves the glass and reach the server
when they can, letters ready to be drawn, writing, files, search and settings. Android (E165) and iOS
(E166) draw what it says and send back what was tapped.

## Decisions

- **The phone holds the mailbox's list, not only a page of it.** Subjects, senders, snippets, folders,
  labels and marks of every message are in a SQLite database on the phone, fed by `/mail/changes`. Letters
  are kept as they are read, the newest are fetched ahead, and the oldest go when they take too much room.
- **Newest first.** Catching up from nothing reads the feed backwards, so a mailbox of 50,000 messages shows
  today's mail after the first page. This is a change in the mail server.
- **One writer.** The database belongs to the core's own loop. For each account one thing talks to the
  server at a time: first what the person did, in the order they did it, then what changed there. So an
  answer that was on its way can never undo a tap.
- **What somebody does shows at once.** It is put in the rows and in a queue. The queue is kept over a
  restart, goes out when there is a network, and is put over every page of changes until the server has it.
  What the server refuses is taken back, with words.
- **Nothing waits for the hub.** `/hubs/mail` says when to look while the app is open. Without it the app
  looks by itself every minute. In the background it does nothing (E167 wakes it).
- **Writing is text with marks.** The editors on the phones are native, so the core turns HTML into text
  with bold, links, lists and so on, and back. What it can not say that way, such as a table, stays below
  as it was and goes out unchanged. The same holds for the letter an answer quotes.
- **A draft is never lost.** It is in the database with every keystroke's pause, and on the server shortly
  after. Sending works offline: it goes out when there is a network.
- **Letters are made ready by the core**, by the same rules as in webmail: pictures from the internet are
  boxed until asked for, quotes are folded, plain text gets its links. The web view that draws one runs
  nothing.
- **Search answers twice**: at once from the phone, and then from the server, which also knows the text of
  letters the phone does not have. Both understand the same operators.
- **Signing out deletes** the account's rows, letters and files.

## Tasks

Each one starts with its failing tests.

- [x] T1 Mail server: the first pass over the change feed goes from new to old.
- [x] T2 The database: folders, labels, messages, letters, the queue. Hostile input is data.
- [x] T3 Catching up: pages, changes, deletions, starting over, the hub, the minute.
- [x] T4 Lists: folders, labels, unread, starred, every inbox at once, counts, more when scrolled.
- [x] T5 Doing things: every action, undo, selections, what the server refuses, offline.
- [x] T6 Conversations and letters: opening, reading marks, pictures, quotes, files.
- [x] T7 Search on the phone and on the server.
- [x] T8 Text with marks, from and to HTML.
- [x] T9 Writing: new, answer, answer all, pass on, files, people, saving, sending, taking back, later.
- [x] T10 Settings: name, signatures, password, two-factor, sessions, folders, labels, senders, rules.
- [x] T11 A mailbox of 50,000 messages opens and scrolls fast, measured.
