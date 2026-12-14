# E166 Runova Mail: the iPhone app

Milestone: standalone (Runova Mail). Depends on: E163 (the app, the design kit), E164 (the mail core),
E165 (the same screens on Android, which are the reference for words and behavior).

## Goal

The same mail app on the iPhone and the iPad, in SwiftUI, and at home there: it swipes, pulls, shares and
asks the way iOS does. Everything about mail is decided in the Rust core, as on Android.

## Decisions

- **The screens talk to the core's own interface.** UniFFI writes `MailCoreProtocol`. The screens get it
  from the environment, next to a `Phone` for what only the phone can do, and a test gives them recorders.
- **What iOS has, iOS does.** Swipes are those of a `List`, pulling is `refreshable`, choices and forms are
  sheets with a grabber, and what can not be taken back is asked with an alert. VoiceOver knows all of them.
- **Where somebody is, is in the core's view**, with the same three widths as on Android: one pane, the list
  beside the conversation from 600 points, and the folders beside both from 1000.
- **The editor is a `UITextView`.** What the marks and the lists do to the text is in a class of its own
  without any UIKit, so it can be tested anywhere.
- **A letter is drawn in a locked web view.** No scripts, no cookies kept, and nothing from the network
  until somebody asks. Its own pictures come through the app.
- **Sharing into the app is an extension.** It puts what was shared into a folder both have (an app group)
  and says so. The app makes a letter of it when it is opened next, because iOS gives such an extension no
  official way to open its app. It knows no password and opens no database.
- **The notification extension is part of E167**, with the push it is for.

## Status

T1 to T9 are written, with their tests, but no Swift compiler has seen any of it yet: iOS builds only on the
Mac runner. So far the code was read through, and a script compared the argument labels of its calls with the
generated bindings. A task is ticked when its tests pass there (T10).

## Tasks

Each one starts with its failing tests. Every screen has a screenshot with the same name as on Android.

- [ ] T1 The screens talk to `MailCoreProtocol`. One place for what only the phone can do.
- [ ] T2 The list: rows, swipes, selecting, pulling, more when scrolled, empty, offline, loading.
- [ ] T3 The menu: accounts, places, labels, counts.
- [ ] T4 The conversation: cards, letters, pictures, files, details, moving, labels, answering.
- [ ] T5 Writing: people with suggestions, marks, files, the quoted letter, saving, sending, later, doubts.
- [ ] T6 Searching: while typing, with operators to tap.
- [ ] T7 Settings: the same pages as on Android.
- [ ] T8 Coming from elsewhere: `mailto:` links, and the share extension.
- [ ] T9 The iPad and the turned phone.
- [ ] T10 Compiled and tested on the Mac runner, and its screenshots looked at. Needs a push.
