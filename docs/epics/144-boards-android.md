# E144 Boards on the phone: the Rust core and Android

Milestone: standalone (Boards, Mobile). Depends on: E138 to E140 (the server), E69 (the core), E119 (the demo).

## Goal

The boards of E141 to E143 on the phone: the home, a board with its lists, the card, the other views, My work,
search, automation, sharing, import and export. Built for a thumb, live, and the same on Android and iOS, so the
logic is all in the Rust core and Android only draws it. iOS follows in E145.

## Design

- **Straight from the server.** Boards belong to the account and not to a computer, so like the account and the
  inbox they need no connected computer.
- **One intent.** Native code sends a `BoardIntent` and draws `AppView.boards`. Only what is on show is in there: the
  board in the view it is in, and the open card.
- **The same answers as the website.** Dates, filters, places, calendar weeks, timeline lanes, numbers, activity texts
  and rule sentences are written in TypeScript for the website and the app. The core has them in Rust, and
  `packages/protocol/test-vectors/boards-logic-v1.json` holds the two together: a test in the desktop app writes
  the file from the TypeScript, and a test in the core reads it.
- **At once, and back if refused.** A change is drawn right away over what the server said last. When the server
  refuses, it goes away again and the app says why in the server's words.
- **Live.** The notifications hub the phone already listens to says `BoardChanged`, and the core reads what changed.
  When the app comes back from the background it does the same.
- **Texts two people edit.** The title and the description go out with the version they were read with. When someone
  else was faster, the card shows both texts and the person chooses.
- **Markdown** is turned into blocks and spans by the core, so both phones show the same thing. Links open in the
  browser. Pictures in a text are links.
- **Dates** are in the phone's own time zone. The system tells the core its name.
- **Moving cards.** A long press picks a card up, and holding it at an edge turns to the next list. "Move to" does the
  same without dragging.
- **The demo** (E119) has boards of its own inside the app. They change as you use them and are gone afterwards.
- **Where it is.** A Boards tab, with a computer connected under More. A notice about a card opens the card.

## Tasks

- [x] T1 The logic in Rust, held to the website's by shared vectors.
- [x] T2 The client: problems in the server's words, versions, files.
- [x] T3 Home, board, card, changes and live updates in the core.
- [x] T4 The other views, My work, search, automation, members, sharing, import and export.
- [x] T5 The demo's boards, notices that open a card, the website contract test.
- [x] T6 Android: every screen, with tests and screenshots, and a polish pass.

## Acceptance criteria

- AC1 What a person can do with boards on the website they can do on the phone, but for the page of a share link.
- AC2 A card moved on the website moves on the phone within about two seconds.
- AC3 A refused change is undone on screen and says why.
- AC4 Every call the phone makes is one the website has, with the fields it knows.
- AC5 Every screen works with a screen reader, at a large font size and in both themes.

## Tests

- Rust: the vectors, the store with changes that cross and changes that fail, the screens against a fake server, the
  contract test. Android: Compose tests and screenshots of every screen.

## Implementation notes

- **Where it is.** `apps/mobile/core/crates/ffi/src/boards`: `model` is what the server sends; `logic`, `time`,
  `calendar`, `activity` and `rules` work out what it means; `store` draws changes before the server has taken them;
  `state` reads and keeps up; `acts` does what a person asks; `draw` and `form` make the views. Android is in
  `ui/boards`.
- **The rule editor is a form.** The core turns every part of a rule into fields with a kind, a value and choices, so
  a screen draws fields and knows nothing of rules. A new kind of rule needs no new screen.
- **Time zones** come from `jiff` with its own copy of the time zone database, since the two systems keep theirs in
  different places and forms.
- **The demo's boards** (`demo/boards.rs`) are a small server in memory. The tests of the core use it as the website,
  and `demo_boards_sample` draws it on one fixed day, so the screenshots of Android and iOS show the same cards.
- **What the contract test found:** a board was unreadable when the server named an access the phone did not know.
  An unknown one now counts as the least.
- **For a screen reader** every card says all that is on it in one sentence and can be moved with actions. Sheets
  block touches without being a button themselves, or the whole sheet would be read as one.
- **The phone's icons** grew with the text size and were cut off in their boxes. They now keep the size they were given,
  in the whole app.
