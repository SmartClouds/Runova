# E145 Boards on the phone: iOS

Milestone: standalone (Boards, Mobile). Depends on: E144 (the core and Android).

## Goal

Every board screen of Android on the iPhone, drawn in SwiftUI from the same core, so a person finds the same things in
the same places. Where iOS has a way of its own, it is used: dragging, the share sheet, the photo picker and Files.

## Design

- **The same view, the same intents.** iOS draws `AppView.boards` and sends one `BoardIntent`. It decides nothing about
  boards that Android does not.
- **Over the tabs.** A board and a card lie over the tabs, which stay as they were under them. VoiceOver does not see
  what is covered.
- **Dragging is the system's.** A held card is picked up with iOS's own drag and drop, which scrolls at an edge and
  lifts the card by itself. It carries a text only this app makes, so nothing dragged in from another app is taken for
  a card. VoiceOver moves a card with actions, the same as on Android.
- **Files.** Files come from the Files app, pictures for a background from Photos, where they are often HEIC, which
  the website does not read, so they are sent as JPEG. A file of a card and an export open in the share sheet. Its
  name comes from whoever added it and is cleaned before it becomes a path.
- **Time zone.** Told to the core at start and each time the app comes back, since a phone travels.

## Tasks

- [x] T1 The kit: paint, backgrounds, pictures, sheets, pickers, rich text.
- [x] T2 Home, My work, search, and the sheets around them.
- [x] T3 A board with its lists, dragging, and the four other views.
- [x] T4 The card with all its sheets.
- [x] T5 People, labels, fields, rules, archive, activity, share link, import and export.
- [x] T6 Tests with the cards and file names of Android.
- [ ] T7 Green in the Mac job of CI.

## Acceptance criteria

- AC1 Everything Android does with boards, iOS does.
- AC2 The screenshots show the same cards as Android's.
- AC3 A card can be moved with VoiceOver and without dragging.

## Tests

- `BoardsTests.swift`: a picture of every screen from `demo_boards_sample`, the actions for VoiceOver, where a held card
  lands, days as the core wants them, and file names that try to lead elsewhere.

## Implementation notes

- **Not compiled yet.** This was written on Windows, where nothing builds for iOS. What could be checked there was
  checked against the Swift bindings the core really generates: every intent is used, with its own argument names,
  and every icon exists. The Mac job of CI is what proves the rest, and T7 stays open until it is green.
- It is in `UI/Boards`, wired in `Screens.swift`, `Device.swift` and `AppModel.swift`.
