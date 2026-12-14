# E167 Runova Mail: push from end to end

Milestone: standalone (Runova Mail). Depends on: E159 (push on runovahq.com), E164 (the mail core), E165
(Android), E166 (iOS).

## Goal

New mail shows on the phone while the app is closed: who wrote, the subject and the first words, with
buttons to archive, throw away, mark as read and answer. runovahq.com only wakes the phone. Everything the
notification says comes from the person's own mail server.

## Decisions

- **One sign-in to Runova for the phone, and all its mail accounts use it.** It is made in the browser from
  the app's settings, and mail works without it.
- **The phone looks for itself.** The push says which account it is about and nothing else that counts. The
  phone asks that mail server what is new in the inbox since it last told somebody, so a burst of mail shows
  as the letters it was, and a letter read on another device meanwhile shows nothing on Android.
- **An account's tag is a hash of its id**, so the phone needs no list of them and runovahq.com learns
  nothing from it.
- **Android asks through the one core of the process**, iOS through a small object that opens no database,
  because iOS ends an extension that holds a file lock while it is put to sleep.
- **Two processes may refresh one sign-in at the same time.** Both answers of the server are good, but only
  the later one stays so. Whoever comes back with the earlier one does not write over the later one.
- **The buttons go straight to the server.** Without a connection the phone keeps what was asked, and does
  it when it is next awake. An answer is a letter like any other, with its signature and the letter it
  answers below it, so it waits and is tried again the same way.
- **A notification holds no more than it shows**, and on a locked phone the OS decides how much that is. With
  the app lock on it says only that there is mail, and for whom.
- **The badge is the unread mail of every inbox.** Opening the app takes its notifications away.
- **An iPhone shows one notification for each push**, so a burst is one that lists the letters, and only a
  letter that came alone has buttons. iOS also shows something for mail that was read elsewhere meanwhile:
  a line without a sound.
- **An answered notification says "Sent" for four seconds on Android.** Since Android 15 an answered one stays
  until the app writes over it, so it can not just be taken away.
- **A retry is made after a minute while the app is open**, when a subscription could not be made. An account
  that signs out while its subscription is being made has it ended again.
- **Both ends are held to what the website really does.** The mail server's and the phone's tests check every
  call against the website's API snapshot, and the website's tests keep `mail-push.json`, the bytes Google
  and Apple get, which the tests of both apps read.
- An account stays with the server it came from. Everything the phone keeps of one goes by the id its
  server gives it, so a second server that names an account of the first is refused, and so is an id
  that would not do as the name of a folder.

## Tasks

Each one starts with its failing tests.

- [x] T1 The sign-in of `runova-api` for another app: its client id and redirect.
- [x] T2 The core: signing in to Runova, the push token, a subscription for each account, and turning it off.
- [x] T3 The core: what is new, for both platforms, and two processes that refresh at once.
- [x] T4 The core: archive, trash, read and answer from a notification.
- [x] T5 Android: the service, the notifications, their buttons, the badge and the settings page.
- [ ] T6 iOS: the extension, the buttons, the badge and the settings page. Written, waits for the Mac runner.
- [x] T7 A push through the website's and the mail server's real code, up to what Google and Apple get.
- [ ] T8 A push on a real phone of each kind. Needs the keys of Google and Apple.

## Seen working

On an Android 17 emulator with the real mail server, with the push handed to the app by hand in place of
Google: the notification of a letter and of a burst, an answer that went out with its quote and its thread,
archive, a tap that opened the conversation, and all of it in a process that was started from nothing. That run
found two things the tests had missed. The core crashed on an answer, because a phone calls it from threads
that know nothing of Tokio (`tests/threads.rs` now does too). And a server whose clock runs ahead sent mail
"in 1 minute".
