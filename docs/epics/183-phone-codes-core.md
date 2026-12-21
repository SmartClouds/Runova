# E183 Codes on the phone: the core

Milestone: standalone (Mobile). Depends on: E182.

## Goal

Everything the phone's Codes page does, written once in Rust so Android and iOS behave the same.

## Design

- `ffi/src/authenticator/` keeps the Codes page (`Section::Codes`) and sends `AppView.codes`; one `codes(intent)` call
  carries everything the person does. Each row has the issuer,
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

- [x] T1 View records and the page's state
- [x] T2 Codes, rollover and refresh
- [x] T3 Adding, editing, deleting, HOTP
- [x] T4 Keys: passphrase, phrase, set up, forget
- [x] T5 Sharing and teams
- [x] T6 Demo, clock warning, security review and audit

## Acceptance

- [x] AC1 Codes show with no computer and no network once they reached the phone
- [x] AC2 A code added on the phone reaches the account's other devices, and a team's when shared
- [x] AC3 Keys never reach native code without biometrics

## Status

Done in the core, with no screens yet (E184 Android, E185 iOS).

- The state of an account is a `VaultSync` (E182) in the secure store. Work that waits on the network (a sync, an
  unlock, a key set up) runs on a copy, one job at a time; a change made meanwhile is done at once and done again on
  the copy when it returns. A job that ends after the account changed is dropped, so one account's codes never land in
  another's slot (tested with a real account switch, and shown to fail without the check).
- `Backend::exchange` reads an answer whatever its status, with the server's clock from its `Date` line and at most
  the limit plus one byte of body. The demo never calls it.
- The account's first key can be made on the phone, only for the account's own scope, after asking the server once
  more that it has none, and the server's 409 is kept to. Its recovery phrase is shown once and kept with the other
  recovery phrases (E108), behind the same check. `runova_crypto::phrase::entropy_to_phrase` writes it, tested against
  the desktop's vectors.
- Every team shows as a group, an empty one too, so one just unlocked does not vanish. A team without its key says
  how many codes wait for it.
- Saving never lowers an HOTP counter, so an edit made from an older copy can not undo a "next code".


## Security review

A review of the diff found the format matching the desktop's (scrypt cost, envelope, AAD, phrase checksum) and the
key and phrase kept out of debug output. It found these, all fixed before the commit. Fixes 1, 2, 3, 6 and 8 each
have a test that failed first; 4, 5 and 7 are small guards with no test of their own, and the account switch test
still passes with them:

1. A change made while a sync ran was done again on the sync's copy from a snapshot of the whole entry, so a tap on
   Favorite could push back an old key over one a computer had just set up again. Changes are now field by field
   (rename, favorite, HOTP counter) and done to whichever copy is current.
2. The phone took any first-key passphrase of 12 characters, where the desktop also refuses an easy one.
   `runova_sync::strength` is the desktop's `estimateStrength`, held to it by `strength-v1.json`, which a desktop test
   writes, and a recovery phrase is always good enough, as there.
3. A new key's recovery phrase was kept only after the server took the key, so a lost answer or a closed app could
   leave a key on the server whose phrase was nowhere. The phrase is now kept before the key is sent, and the key is
   not sent at all if the account changed meanwhile. A lost answer is settled by asking the server which key it
   holds, and a phrase whose key the server refused is taken back.
4. Opening the page before the account had started could send a sync, and a change from the demo to an account, or
   between accounts, kept the old jobs. No job goes out before the account starts, and any such change starts over.
5. A job's requests went out under whichever account was in use. A job's wire now goes dead once another account is.
6. Codes were drawn and sent to native code on every publish, on any page. They are drawn only while their page
   shows.
7. Reading a scan made a lowercased copy of the whole link, key included, that was never wiped. Only the scheme is
   compared now.
8. Closing a code's sheet, or moving the code, left its key on show for up to a minute. Both hide it now.
