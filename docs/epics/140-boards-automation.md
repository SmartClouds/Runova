# E140 Boards: automation, templates, import, export and the share link

Milestone: standalone (Boards). Depends on: E139 (what a card holds).

## Goal

A board does the routine work itself, starts from something better than an empty page, and can be
taken in from Trello, taken out, and shown to someone outside the team. Server only, as E138.

## Design

- **Rules.** A rule is a trigger, the conditions a card has to meet, and the actions to take. All
  three are the same small record, `RulePart`: a type and the fields that type uses. One table in
  `RuleParts` says which fields those are, so checking, cleaning and the contract come from one place.
- **When they run.** In the same transaction as the change that set them off, before it commits. A
  client sees the change and what the rules made of it as one revision, and two rules never race.
  Rules on a time (a schedule, or a while before or after a card is due) are run by a job each minute.
- **No loops.** What a rule does can set off another rule, but a rule runs once per card in one change,
  and a change stops after a fixed number of runs.
- **Buttons.** A rule whose trigger is a button on a card or on the board. The board's admins make
  rules; anyone who can change the board can press a button.
- **Whole boards.** A schedule or a board button has no card of its own. Its card actions go to the
  open cards that meet the conditions, so it has to have at least one: "archive every card" is never
  what a forgotten field should mean.
- **Who did it.** Activity, comments and notices name the rule. Nobody is said to have done something
  a rule did. What names a list, label, field or person that is gone stops the rule, which says so.
- **Run log.** Each run is kept for 30 days with the card and what went wrong.
- **Time zones.** A schedule keeps the IANA name of the zone it was made in, so nine o'clock stays nine
  o'clock through summer time.
- **Blueprints.** `BoardBlueprint` is a board as plain data with names and no ids. Ready-made templates
  are blueprints, an export to JSON is one, and Trello's file is read into one. One builder makes a
  board from it, and one function cleans it, so what comes from a file never meets the database raw.
- **Copies.** A board can be copied with its lists, labels, fields, rules and, if wanted, its cards.
  Comments and activity stay behind. A board marked as a template is copied to use it, and so is a
  card marked as one.
- **Trello.** Lists, cards, labels, checklists, comments, due dates, links, custom fields and archived cards
  come along. People are matched when exactly one person on the team has the same name. Files stay
  at Trello, as links. The answer says what was left out.
- **Export.** JSON, which can be imported again, and CSV for a spreadsheet. A CSV cell that a spreadsheet
  would run as a formula is made text.
- **Share link.** A board's admin can turn on a link that anyone can open without an account. It
  shows lists, cards, checklists and pictures, never people, comments, activity or file downloads.
  The link is found by its hash and stored encrypted, only admins can read it, everyone on
  the board sees that it is on, and turning it off kills it at once. It is never indexed.

## Tasks

- [x] T1 Rule parts, schedules and conditions as pure code.
- [x] T2 Blueprints, ready-made templates, the Trello reader and CSV as pure code.
- [x] T3 One place for what can be done to a card, shared by the endpoints and the rules.
- [x] T4 Rules, buttons, the run log and the job.
- [x] T5 Board copies, templates and card templates.
- [x] T6 Import and export.
- [x] T7 The share link.
- [x] T8 Contract, OpenAPI snapshot, demo refusals, image.

## Acceptance criteria

- AC1 Two rules that undo each other leave a board that still answers, after one round.
- AC2 A scheduled rule runs once per time it names, also when the job was down for an hour.
- AC3 A hostile or broken import file makes no board and no error page, and a good one gives the same
  board whether it comes from Trello or from an export of it.
- AC4 A share link answers "not found" once it is off, when the board is closed, and for any card or
  picture of another board.

## Tests

- Unit tests for parts, schedules across summer time, conditions, the Trello reader, cleaning, CSV
  and the mappers. Integration tests for every trigger and action, cascades, the job, access to each
  endpoint, copies, import and export there and back, and what a stranger sees through a link.
