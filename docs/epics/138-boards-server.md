# E138 Boards: the server side

Milestone: standalone (Boards). Depends on: E48 (teams), E51 (the notifications hub).

## Goal

A team can plan its work on boards: lists, cards and labels that everyone in the team sees change as
it happens. This epic is the API only. The website (E141), the desktop app (E143) and the phones
(E144, E145) draw it, so every rule lives here and no client repeats it.

The feature is called Boards. "Tasks" is taken: it is a project's AI plan (E122, E124).

## Decisions

- Boards are stored readable by the server, like online monitors and team names. They are not part
  of sync and are never end-to-end encrypted: search, reminders, mentions, emails and automation
  (E139, E140) need to read them.
- Boards are free on every account type. Fixed caps protect the server (see `BoardLimits`).
- A board belongs to one team. Nobody outside the team opens it, except through the read-only link
  E140 adds.

## Design

- **Access.** `BoardAccess.For(teamRole, visibility, boardRole)` is the one place that decides.
  - A `team` board: the team's Owners and Admins manage it, Members change it, Viewers read it. A
    board role can raise a Member to board admin or lower them to viewer.
  - A `private` board: only the people added to it, with the role they have there.
  - A team Viewer never changes anything, whatever their board role.
  - A team Owner sees that a private board exists, by name, and can claim it, so a board
    never gets stuck when its admin leaves. They can not read it without claiming it, and a claim
    is written to the board's and the team's activity. Once claimed, they can close and delete it.
  - The team's activity never names a private board: the team's Admins read it.
  - A board the caller can not see is "not found", never "forbidden".
- **Revisions.** Every write locks the board's row, takes the next revision and stamps the rows it
  changed, so writes to one board run one after another. Deletes leave a tombstone. A client keeps
  the revision it has and reads `GET /boards/{id}/changes?since=`, which is also how it catches up
  after a lost connection.
- **Live.** After a write the notifications hub sends `BoardChanged` to everyone who can read the
  board. It carries ids and a revision, never content.
- **Order.** A client says "after this card" or "at the top". The server keeps a position per row
  and spreads a list out again when two positions get too close.
- **Order of the boards.** Each person puts the boards themselves in an order of their own (`BoardUserState.Place`), so
  it needs no right on a board and changes nobody else's list. A client names the boards of one group in their new
  order and they trade the places they already had (`BoardOrder.Arrange`). Boards without a place come last, by name.
- **Edits.** Changes are merge patches. A card's ETag covers its title and description, the two
  fields people write at length, so two editors get a 412 and not a lost paragraph. Everything else
  is one small value and the last change wins.
- **Leaving.** Leaving a team, or being removed from it, takes the person off its boards and cards.

## Tasks

- [x] T1 Pure rules: access, positions, limits, colors.
- [x] T2 Entities, migration, team and account removal.
- [x] T3 Boards, members, stars, claims.
- [x] T4 Lists.
- [x] T5 Cards and labels.
- [x] T6 Changes, activity and the hub message.
- [x] T7 Contract, OpenAPI snapshot, CI shard.

## Acceptance criteria

- AC1 For every role and visibility, every endpoint answers as the access table says, and a board
  the caller can not see is a 404.
- AC2 Two people who move the same card at once leave it in one place, with both lists in order.
- AC3 A client that reads the changes since its revision ends with the same board as one that reads
  it whole.
- AC4 Someone removed from a team is off its boards and cards at once.

## Tests

- Unit tests for the rules and the mappers. Integration tests against PostgreSQL for each endpoint,
  the access matrix, concurrent moves, the hub, hostile text in every field that reaches a query.
