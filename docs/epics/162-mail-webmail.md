# E162 Runova Mail: the webmail

Milestone: standalone (Runova Mail). Depends on: E154, E156, E160.

## Goal

Somebody with a mailbox opens their mail server's address in a browser and reads, writes, finds and sorts
their mail there, as quickly as in any other mail program, on a computer and on a phone.

## Decisions

- **One page with the admin panel** (E160): the same address, sign-in and look. The admin panel and the
  text editor load only when somebody opens them.
- **The address bar is the state.** A folder, a search and an open conversation have an address, so back,
  reload and a second tab work.
- **What somebody does shows at once** and is put back when the server refuses. Archive, trash, spam and
  moving can be undone, and the server says exactly which messages it moved, so undo moves those and no
  others.
- **A conversation that is archived or moved leaves sent mail in Sent.** Only the trash takes all of it.
- **Letters are drawn in a frame that runs nothing.** The server cleans them, the frame has no scripts, and
  its own policy loads no picture from the internet until the reader asks for them, once or always for
  that sender.
- **Writing** is a small editor with a fixed set of things it knows (bold, italic, lists, quotes, links,
  pictures), so what somebody pastes cannot bring more. The quoted letter below an answer is not edited. It
  goes along as it came.
- **A draft saves itself** while somebody writes. Two devices cannot overwrite each other: the one that is
  behind says so.
- **Send waits a few seconds** in which it can be taken back, and can be told to go at a time.
- **New mail appears by itself** over the server's live connection. Without one, the page asks once a
  minute and when it is looked at again.
- **Everything works from the keyboard**, with the keys people know from Gmail. `?` lists them.

## Tasks

- [x] T1 The server: what an action moved, sent mail stays in Sent, who and what a list shows, people to
  suggest, pictures of a quoted letter, remote pictures in the page's policy.
- [x] T2 Reading the mailbox: folders, labels, lists that go on, live changes.
- [x] T3 The list: selecting, acting, undo, dragging, keys.
- [x] T4 Reading a conversation: letters, pictures, files, warnings, what became of a sent message.
- [x] T5 Writing: people, text, pictures, files, drafts, answers, forwards, undo, a time to send.
- [x] T6 Searching.
- [x] T7 Settings: signatures, folders, labels, rules, senders, how it behaves.
- [x] T8 End-to-end tests on the real server, pictures of every screen in both themes and on a phone.

## Acceptance criteria

- AC1 From a letter that comes in to an answer that goes out without a reload.
- AC2 Every action on a conversation that moves it can be undone, and undo puts back exactly what was moved.
- AC3 No letter can run a script, load from the internet unasked, or draw over the page.
- AC4 Nothing somebody wrote is lost by closing the tab, a lost connection or a second device.
- AC5 Every screen has its loading, empty and failed state, works with the keyboard alone, and at the width
  of a phone.
- AC6 The page runs under its content security policy without a violation.

## Status

Done. The end-to-end tests run the built page on the real mail server: a letter comes in, is read and
answered, and the answer goes out; a sent letter is taken back; what somebody typed while the line was down
is there after a reload; a hostile letter runs and loads nothing; a rule sorts new mail. Every screen is
checked in both themes and at 375 pixels, and a page that breaks its content policy fails its test.

Not proven yet: a letter from and to the real internet, which needs the accounts named in E155 and E156, and
browsers other than Chromium.
