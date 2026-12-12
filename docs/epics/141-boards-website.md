# E141 Boards on the website: home, the board and its cards

Milestone: standalone (Boards). Depends on: E139, E140 (the API), E48 (the account panel).

## Goal

Someone signed in on runovahq.com opens Boards, makes or picks a board, and plans with their team: lists,
cards they drag around, everything a card holds, filters, and what the others do shown as it happens.
It has to feel quick and look calm, on a wide screen and on a phone. Tables, calendars, search,
the automation editor, sharing and files in and out are E142.

## Design

- **Shared logic.** Everything that is not drawing lives in `apps/desktop/src/shared/boards/`, plain
  TypeScript with no dependencies: the API's shapes, colors, order, due dates, filters, mentions, the
  words for an activity, and the two stores. The desktop app (E143) uses the same files, and the website reads
  them where they are, as it does the help articles. Its Docker image copies the folder.
- **The store.** `BoardStore` keeps what the server last said and, apart from it, the changes on their way.
  What is drawn is the first with the second on top. A change shows at once. When the server takes it, its
  answer replaces it, and when the server refuses, it is simply no longer on top, and a message says
  why. Nothing has to be undone by hand.
- **Live.** `BoardChanged` on the notifications hub carries a revision. The store asks for what changed since
  its own, one request at a time, also after each change of its own (a rule may have done more) and after
  the connection comes back. Anything missed on the way is in the next answer.
- **Order.** A drop says "after this card". The server decides the position. The client guesses the
  same number meanwhile.
- **Drag.** `@atlaskit/pragmatic-drag-and-drop` (Apache-2.0), because it uses the browser's own drag, stays
  fast with a thousand cards and needs no wrapper around each. It does not do touch or keyboard, so
  every card and list also has "Move" in its menu, and a focused card moves with Alt and the arrows.
- **The page.** A board needs width, so on it the account's sidebar folds to its icons. The board scrolls
  sideways, each list on its own, and the page itself does not. On a phone one list fills the screen and the next
  one shows at its edge.
- **A card** opens in a dialog over the board, with `?card=` in the address, so a link, the back button
  and a reload all work. The title and description are saved with the version that was read: when someone else
  changed them meanwhile, both texts are shown and the person picks.
- **Color** comes from labels, covers and the board's background, never from the chrome around them. A label
  shows its name, or a pattern-free swatch with its color's name for screen readers.
- **Viewers** see the same board without the controls they can not use. Nothing is offered and then refused.

## Tasks

- [x] T1 Shared: shapes, colors, order, due dates, filters, mentions and activity texts.
- [x] T2 Shared: the board store and the card store.
- [x] T3 Boards home: teams, starred, recent, closed, making a board from a template or a blank one.
- [x] T4 The board: lists, cards, drag and keyboard moves, menus, inline add, limits, filters.
- [x] T5 The card: everything E139 holds.
- [x] T6 Board settings: people, labels, fields, background, archive, activity, closing.
- [x] T7 Live updates, conflicts, offline and refused changes.
- [x] T8 The panel around it: navigation, the team page, activity texts, notices and their links.
- [x] T9 Browser tests against the real API, phone width, screenshots, a polish pass.

## Acceptance criteria

- AC1 Two people on one board see each other's changes within a second, and a drag by one is not lost to
  an edit by the other.
- AC2 A change the server refuses leaves the board as it was, with the reason in words.
- AC3 Everything a mouse can do, the keyboard can do, and everything fits at 360 pixels.
- AC4 A board with 1,000 cards scrolls and drags without stutter.
- AC5 Nothing a board holds can run as code on the page: titles, Markdown, links and file names.

## Tests

- Unit tests for each shared file, the stores above all: changes on their way, refusals, answers out of
  order. Component tests for the home, the board and the card. Playwright against the real API with two
  people, at desktop and phone width, under the production CSP.
