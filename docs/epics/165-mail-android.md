# E165 Runova Mail: the Android app

Milestone: standalone (Runova Mail). Depends on: E163 (the app, the design kit), E164 (the mail core).

## Goal

A mail app somebody would choose over the one that came with the phone: it opens with the mail already
there, everything answers the finger, and nothing waits for the network. Everything about mail is decided
in the Rust core. The app draws what the core says and sends back what was tapped.

## Decisions

- **The screens talk to the core's own interface.** UniFFI writes `MailCoreInterface`, so there is no layer
  of lambdas in between, and a test gives the screens a recorder in its place.
- **Where somebody is, is in the core's view.** The list, the search, the conversation and the letter being
  written come from there. Only the menu, the sheets and the settings are the app's own.
- **Three widths.** One pane on a phone, the list beside the conversation from 600 dp, and the folders beside
  both from 1000 dp.
- **The editor is the platform's own text field** with its spans, so every keyboard, the dictation and the
  selection handles work as everywhere. Its text goes to the core as lines and runs.
- **A letter is drawn in a locked web view.** No scripts, no file access, no network of its own: its pictures
  come through the app, and only when asked for. A link opens in the browser after it was shown.
- **What a swipe does** is archive one way and the trash the other, with a click in the hand where it counts.
  Where those make no sense, such as in the trash, the swipe does what does make sense there.
- **The phone's own pickers and viewers** open, share and choose files. The app asks for no permission to
  read storage or use the camera.

## Tasks

Each one starts with its failing tests. Every screen has a screenshot in both themes.

- [x] T1 The screens talk to `MailCoreInterface`. One place for what only the phone can do.
- [x] T2 The list: rows, swipes, selecting, pulling for new mail, more when scrolled, empty, offline, loading.
- [x] T3 The menu: accounts, places, labels, counts.
- [x] T4 The conversation: cards, letters, pictures, files, details, moving, labels, answering.
- [x] T5 Writing: people with suggestions, marks, files, the quoted letter, saving, sending, later, doubts.
- [x] T6 Searching: while typing, with operators to tap.
- [x] T7 Settings: the account, signatures, password, two-factor, devices, folders, labels, senders, rules,
      undo, pictures, the app lock.
- [x] T8 Coming from elsewhere: `mailto:` links and files shared from another app.
- [x] T9 Tablets and turned phones.
- [x] T10 Driven by hand on an emulator against a real mail server, with a screen reader's eyes as well.

## What was seen on the emulator

Signing in, a hostile letter, a wide letter, answering with the real keyboard, new mail that came by itself,
swipes and undo, searching, opening and attaching files, links, `mailto:`, sharing, dark, turned, no network,
the app lock with a screen lock, and the app ended by the phone in the middle of a letter. What that found is
fixed and has a test: a notice that never left, letters called scheduled during the seconds of undo, a list
that looked out of order after an answer, and a letter that was only a draft after the phone ended the app.

Not seen: a real phone, the build for arm64, and saving or sharing a file out of the app (both have tests).
