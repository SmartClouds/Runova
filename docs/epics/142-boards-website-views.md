# E142 Boards on the website: views, My work, search, automation, sharing

Milestone: standalone (Boards). Depends on: E140 (the API), E141 (the board and its cards).

## Goal

The same cards answer other questions: what is due when, who has too much, what is mine across every
board. The board's admins automate the routine work in plain sentences, show a board to someone outside, and
take boards in and out. With this the website has everything the plan promised.

## Design

- **Five views of one board.** Board, Table, Calendar, Timeline and Dashboard, with keys 1 to 5 and the view
  in the address. They draw the same store, so the filter, live updates, refusals and the open card work in
  each of them, and nothing is read again when switching.
- **Days, not moments.** Calendar and timeline count in whole days where the person is, as plain numbers
  that no summer time can bend. Moving a card to another day keeps its hour, and keeps how long it runs.
- **Table.** One row per card, sorted by any column, with the board's own fields as columns. What fits a
  cell is changed in the cell.
- **Calendar.** A month or a week. A card with a start and a due date is one bar across its days. Dropping a
  card on a day gives it that day, and a side list holds the cards without one.
- **Timeline.** Bars by list, person or label, at three scales. An end of a bar can be dragged.
- **Dashboard.** Counted from the cards on the screen, the filter included, so the numbers are always the same as
  the cards. Archived cards are not in it and it says so. Each number opens the cards behind it.
- **My work.** Open cards and checklist items of the person, on every board, grouped by when they are due.
- **Search.** The server's operators (E139), with each one offered as a chip for those who do not know them.
- **Automation.** A rule is built as a sentence: When, If, Then. One table in the shared folder says
  which fields each part has and how it reads, so the list of rules, the editor and the desktop app say
  the same. Ready-made rules start from what the board has. The run log says what a rule did, and what
  stopped it.
- **Share page.** `/b/{token}` shows a board to anyone with its link, read only, drawn by the same columns. It
  is not indexed, sends no referrer, and runs neither analytics nor error reports, since its address is the key.
- **In and out.** A Trello or Runova JSON export is dropped on Boards and becomes a board, with a list of what did not
  come along. A board leaves as JSON or CSV from its menu.

## Tasks

- [x] T1 Shared: days, calendar, timeline, table, numbers.
- [x] T2 Shared: rules as sentences, search operators, My work groups.
- [x] T3 The view switch, Table and Calendar.
- [x] T4 Timeline and Dashboard.
- [x] T5 My work and search.
- [x] T6 Automation: list, editor, ready-made rules, run log, buttons.
- [x] T7 The share link and its page.
- [x] T8 Import and export.
- [x] T9 Browser tests, phone width, screenshots, a polish pass.

## Acceptance criteria

- AC1 A card moved to another day in the calendar keeps its hour, also across a change of summer time.
- AC2 What a view can do with the mouse, it can do with the keyboard or a menu.
- AC3 Every trigger, condition and action of the API can be made, read and changed in the editor, and a
  saved rule reads as a sentence.
- AC4 The share page shows no people, comments or activity, works signed out, and sends its address to nobody.
- AC5 A Trello export becomes a board without leaving the page, and says what was left out.

## Tests

- Unit tests for each shared file, with a time zone that has summer time. Component tests for each view, the
  editor, search, My work, import and the share page. Playwright against the real API: a rule made
  in the editor runs, a share link opens signed out and dies when it is turned off, a file goes in and out.
