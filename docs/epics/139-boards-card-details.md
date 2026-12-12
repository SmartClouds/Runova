# E139 Boards: what a card holds

Milestone: standalone (Boards). Depends on: E138 (boards), E82 (notifications and push).

## Goal

A card carries the work, not only its name: checklists, comments with mentions, files, custom
fields, reminders and repeats. People hear about what concerns them, find any card they can read,
and see all their own work in one place. Server only, as E138.

## Design

- **On the board and in the card.** A board shows counts (checklist items done, comments, files,
  votes) and field values, so they are in `CardDto`. The checklists, files and links themselves are
  in `CardDetailDto`. Comments are a paged list of their own. Any of it changing stamps the card,
  so a client with the card open reads it again when its revision moves.
- **Checklists.** Several per card. An item has a person and a due date of its own, and can become
  a card.
- **Comments.** Markdown. A mention is `@[Name](user:12)`, or `@[Everyone](user:all)`; the server
  reads the ids and never the names. Only the author edits a comment, and the author or a board
  admin deletes it. Reactions come from a fixed set of names.
- **Files.** Up to 25 MB each and 2 GB per team, in a private folder (`Website:BoardFilesPath`), never
  under `/media`. A download checks access each time and goes out as an attachment that browsers
  do not open or guess the type of. A picture also gets a small WebP preview, drawn again from its
  pixels. A file with no row left is removed by a job, so a rolled back change loses nothing and
  copied cards can share one.
- **Links.** A web address, `http` or `https` only.
- **Related cards.** `relates` or `blocks`, between cards of one team. Someone who can not read the
  other card does not see the relation.
- **Custom fields.** Text, number, checkbox, date or a choice from a list. They belong to the board.
- **Dates.** A reminder goes out a chosen time before the due date. A card that repeats makes the next
  one when it is completed, with its dates moved on and its checklists unticked.
- **Notices.** Category `boards`. You hear when you are put on a card or an item, when you are
  mentioned, and when a card you are on or watch gets a comment, moves, is completed or archived,
  changes its dates, or is due. Watching a board is watching all its cards. Never about your own
  change, and never about a board you can not read. Email is hourly (the default), at once, or off,
  and leaves out what you already read.
- **Finding.** `GET /cards?q=` looks through every board the person can read: words, `"a phrase"`,
  `#12`, `@me`, `@name`, `label:`, `list:`, `board:`, `due:`, `is:`, `has:`, and `-` before any of
  them.

## Tasks

- [x] T1 Pure rules: mentions, search query, repeats, field values.
- [x] T2 Entities and migration.
- [x] T3 Checklists and items.
- [x] T4 Comments, reactions, votes, watching.
- [x] T5 Files, previews, links, covers, board pictures, the cleanup job.
- [x] T6 Custom fields, related cards, location.
- [x] T7 Reminders, repeats, notices, push and email.
- [x] T8 Search and my work.
- [x] T9 Copy and move carry all of it. Contract, snapshot.

## Acceptance criteria

- AC1 Someone who can not read a board gets 404 for its files, comments and everything on it, and
  hears nothing about it, even when mentioned.
- AC2 An uploaded HTML or SVG file never runs in the site's origin.
- AC3 A search returns only cards the person can read, and takes `%`, `_` and quotes as text.
- AC4 A reminder goes out once, and again only when the due date or the reminder changes.
- AC5 A card that is copied or moved keeps its checklists, files and field values.

## Tests

- Unit tests for the rules and mappers. Integration tests for each endpoint, the access of every
  new route, hostile file names and contents, hostile search text, and the jobs with a fake clock.
