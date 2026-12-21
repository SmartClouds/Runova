# E184 Codes on the phone: Android

Milestone: standalone (Mobile). Depends on: E183.

## Goal

The Codes page on Android, as good to use as the best authenticators.

## Design

- A Vault tab in the bar at the foot (Systems, Boards, Vault, Monitors, Inbox, Account) opens on
  Codes. A computer's Vault page gets a Passwords and Codes switch, and still opens on Passwords.
- Each card: a tile with the issuer's first letter in its tint, the issuer and the account, the code
  in large mono type as `123 456`, and a ring that turns amber at 10 seconds and red at 5. The next
  code fades in under the current one in the last 5 seconds.
- A tap copies the code with a short buzz and a check. The copy is marked sensitive and cleared after
  60 seconds. A new code crossfades in, with less motion when the phone asks for it.
- With nothing yet: Scan a QR code, From a picture, Type the key, and a line for moving from Google
  Authenticator.
- Adding: the camera with a frame and a torch (reusing the sign-in scanner), a picture read with
  zxing, or a key typed with an Advanced fold. Then a sheet with the code it gives and where to keep it.
- The entry sheet: rename, account, share with a team, show the key or a QR code, delete.
- Screens are kept out of screenshots, and the back key follows the architecture's rules.

## Tasks

- [x] T1 The tab, the list, the ring and copying
- [x] T2 Adding: camera, picture, typing, the confirm sheet
- [x] T3 The entry sheet, sharing, the key and QR behind biometrics
- [x] T4 Locked and key screens
- [x] T5 Pictures in dark and light, looked at and polished, and back key tests

## Acceptance

- [x] AC1 Every state has a picture: the list, the empty page, adding and the locked cards in dark and light; typing
  a key, the conflict, the entry sheet, the key, unlocking and the recovery phrase in dark
- [ ] AC2 A real QR code from a site gives the same code as another authenticator. Not tried on a phone yet: the
  codes match the RFC vectors in the core (E181), and a QR picture made with zxing is read back by the picture route
  in a test

## Status

Done on Android, not yet tried on a real phone.

- `ui/Authenticator.kt` draws `AppView.codes` and nothing else: every rule (what a card shows, when a sheet opens,
  what a tap sends) is the core's. The ring and the next code are worked out from `valid_until_ms` and the phone's
  clock at draw time, so the page does not need a publish every second. Tests hold the clock still with
  `LocalCodeClock`.
- The camera is the sign-in scanner with its own words and a torch. A picture is decoded on the phone at no more
  than 2048 pixels a side and read with zxing (`readQrPicture`); nothing found is sent as empty text, which the core
  says is not a sign-in code.
- The Vault tab is the account's codes. On a computer, the Vault page's switch shows the same codes under the
  computer's bar; Passwords stays first there so the computer's own Vault opens as before.

## Security review

A review of the Android diff found nothing to fix. What it checked:

- Screenshots and the app switcher: FLAG_SECURE is on while the Codes page shows (on a computer too), while a key is
  shown and while a new recovery phrase is on screen.
- A key and deleting need `BIOMETRIC_STRONG` only, with no PIN on offer; a phone without strong biometrics answers
  no. Requests share one serial with the Vault's, so one prompt can never be taken for another.
- The clipboard only ever gets a code (`row.code`), marked sensitive and cleared after 60 seconds if still there. The
  key sheet has no copy button and its text can not be selected; the core closes it after a minute and when the app
  is left.
- A picked picture is decoded at a bounded size, any failure to decode it is caught, and it never leaves the phone.

