# E159 Runova Mail: mail servers and push on runovahq.com

Milestone: standalone (Runova Mail, Website). Depends on: E82, E153, E158.

## Goal

A phone hears of new mail while its app is closed. Only runovahq.com can wake the app, as it holds the
keys of Google and Apple, so each person's own mail server asks it to. It learns that something arrived
for a phone, and nothing about who wrote or what.

## Decisions

- **The mail app's sign-in is a kind of its own.** A session is `web`, `desktop`, `mobile` or now `mail`.
  Everything that looks for phones looks for `mobile`, so the mail app gets none of Runova's
  notifications and is not counted as a phone. Its token reaches the few routes it needs and no other: a
  mail app has no business with servers, boards or the vault.
- **It signs in through the browser**, as the desktop app does, with its own client id and redirect. Every
  way to sign in works there, so the app needs none of its own.
- **A server is let in with a key that works once.** The owner makes one on the account page or in the
  desktop app. The server trades it for a secret, and runovahq.com keeps only the hash. A key is good for
  a day, so one that stays behind in a terminal opens nothing.
- **The secret reaches two routes**: sending events, and leaving. It is no sign-in to the account.
- **A subscription is one phone, one mailbox and one server.** The phone makes it and hands its random id
  to its own mail server. Signing out on either side ends it. The server does not learn the account
  behind it, and runovahq.com does not learn the address.
- **An event is a subscription id and an opaque id of the message.** A request with any other field is
  refused, so a future mistake in the server cannot leak a subject.
- **Pushes wait in the database, one row for each subscription.** A second message before the first was
  pushed changes the row instead of adding one, so twenty mails in a minute are one or two pushes. A row
  is tried again for an hour when Google or Apple do not answer. It is its own queue, so a busy mail
  server delays nobody's other notifications.
- **Caps**: 5 servers for an account, 500 subscriptions for a server (20 of them of one account, since E168), 60 requests a minute for a server.
- **The mail server knows nothing new about phones** but the subscription of a session, which goes with it.

## Tasks

- [x] T1 The `mail` session kind: client id, redirect, the approval page, and what its token reaches.
- [x] T2 Mail servers: keys, registration, list, rename, remove.
- [x] T3 Subscriptions.
- [x] T4 Events, the queue, and one push for a burst, with the app's own topic at Apple.
- [x] T5 The account page.
- [x] T6 The mail server: trading the key, keeping a subscription with its session, sending events.

## Acceptance criteria

- AC1 A phone with the mail app gets a push for new mail, and the Runova app on the same account gets none.
- AC2 No push, request or row on runovahq.com holds an address, a name, a subject or any text of a message.
- AC3 A key opens once, and an old one never. A removed server sends nothing from that moment.
- AC4 The mail app's token is refused on every route that is not its own. A test goes through all of them.
- AC5 A burst is one push, and a restart of runovahq.com loses none.
- AC6 Nobody sees or changes the servers or subscriptions of another account.

## Not in this epic

Fetching the message on a wake, actions and badges (E167).

## Status

Done, except that no push has gone to a real phone yet: there is no mail app to get it (E165 to E167).

- Website: 1,009 unit tests, 1,492 integration tests and 1,446 tests of the site pass. The demo account
  may look at no mail server, and the two lists of open and protected routes name the new ones.
- Mail server: 942 tests pass, with 96.0% of the lines covered.
- 40 deliberate mistakes were put into the new code, 16 in the mail server and 24 on the website. Three got
  past the tests at first, so two tests were added, and now each one fails a test.
