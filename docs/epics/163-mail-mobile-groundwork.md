# E163 Runova Mail: the phone apps' groundwork

Milestone: standalone (Runova Mail). Depends on: E153 (signing in to the mail server), E69 to E72 (the
phone projects these apps join).

## Goal

Two new apps stand next to the Runova app in `apps/mobile`: Runova Mail for Android and for iOS, each
with `com.runovahq.mail` as its name in the stores. They share a Rust core of their own, they look like
the Runova app because they are drawn with the same kit, and somebody can sign in to their mail server
with them. Reading and writing mail comes on top of this (E164 to E166).

## Decisions

- **Its own crate, not a part of `runova-ffi`.** `core/crates/mail` is a second library with its own
  bindings. The Runova app carries no mail code and the mail app carries no terminals, remote desktop
  or Vault. What both need they take from the crates below it, such as `runova-signalr` for the hub.
- **One kit.** The Android kit moves into a library module, `:design`, with its fonts and tokens.
  The package names stay, so no screen of the Runova app changes. On iOS the mail target lists the same
  `Design` folder in its sources.
- **The core holds the state and the screens draw it**, as in the Runova app: a command goes in, and a
  whole new view comes out whenever anything on a screen has changed.
- **Signing in** takes the address of the mail server, an email address and a password, and the code
  when the account has two-factor. The server's address is worked out where it can be: for
  `sam@example.com` the app tries `mail.example.com` first, and asks only when nothing answers there.
  Only HTTPS is spoken.
- **Several accounts**, on one server or on several. Each has its own pair of tokens in the Keystore or
  Keychain. A refresh happens once at a time for each account, and a new pair is stored before it is
  used, because the old one stops working.
- **A phone's own app lock.** The mail app has no passcode of its own. It asks for what opens the phone:
  a fingerprint, a face, or the phone's PIN.

## Tasks

Each one starts with its failing tests.

- [x] T1 `runova-mail`: the HTTP client, the problems the server answers with, and finding the server.
- [x] T2 `runova-mail`: signing in, the accounts, refreshing, signing out.
- [x] T3 Android: the `:design` module, with the Runova app's own tests unchanged and passing.
- [x] T4 Android: the `:mail` app with its bindings, the sign-in screens and the app lock.
- [ ] T5 iOS: the `RunovaMail` target with the same screens. Written. It builds only on the Mac runner, so it
  is open until a push has gone through there.
- [x] T6 New icons in the icon font.
- [ ] T7 CI builds and tests both apps. A release carries them. Written, and open for the same reason.
