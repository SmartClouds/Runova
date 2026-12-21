# E183 Codes on the phone: the core

Milestone: standalone (Mobile). Depends on: E182.

## Goal

Everything the phone's Codes page does, written once in Rust so Android and iOS behave the same.

## Design

- `ffi/src/authenticator.rs` keeps the Codes page and sends `AppView.codes`. Each row has the issuer,
  the account, a tint, the code, the next code, the period and the moment the code stops being good.
  The core publishes again only at the next change of code, and only while the page is on show;
  native code animates the ring on its own.
- Rows are grouped as the person's own, then a group per team. Favorites come first. A search filters
  them.
- Intents: open and close, search, copy (a notice), read a scanned or pasted link or an export, save,
  rename, delete, share with a team and stop sharing, type a scope's passphrase or recovery phrase,
  set up a key, reveal a key or its QR code after biometrics, and the next code of an HOTP entry.
- Sharing with a team pushes the entry to the team's scope first and only then removes it from the
  person's own, so nothing is lost on the way. A Viewer gets no change or share actions.
- An HOTP counter only goes up, and is saved before the code is shown.
- The phone's clock is compared with the server's on each sync. A gap of over 30 seconds gets a
  warning, because codes would be refused.
- Demo mode has a set of sample codes.

## Security

- Only codes cross into native code. A key does so only for a reveal or an export that biometrics
  passed, and it is wiped when the sheet closes or the app goes to the background. Either closes by
  itself after 60 seconds.
- No key, code, issuer or account name reaches a log, an error text or a notification.
- Deleting needs biometrics and a confirm.
- A scanned code that is not a sign-in code is said to be one, and is never opened.

## Tasks

- [ ] T1 View records and the page's state
- [ ] T2 Codes, rollover and refresh
- [ ] T3 Adding, editing, deleting, HOTP
- [ ] T4 Keys: passphrase, phrase, set up, forget
- [ ] T5 Sharing and teams
- [ ] T6 Demo, clock warning, security review and audit

## Acceptance

- [ ] AC1 Codes show with no computer and no network once they reached the phone
- [ ] AC2 A code added on the phone reaches the account's other devices, and a team's when shared
- [ ] AC3 Keys never reach native code without biometrics
