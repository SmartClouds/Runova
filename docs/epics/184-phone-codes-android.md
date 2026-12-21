# E184 Codes on the phone: Android

Milestone: standalone (Mobile). Depends on: E183.

## Goal

The Codes page on Android, as good to use as the best authenticators.

## Design

- A Vault tab in the bar at the foot (Systems, Boards, Vault, Monitors, Inbox, Account) opens on
  Codes. A computer's Vault page gets a Codes and Passwords switch.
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

- [ ] T1 The tab, the list, the ring and copying
- [ ] T2 Adding: camera, picture, typing, the confirm sheet
- [ ] T3 The entry sheet, sharing, the key and QR behind biometrics
- [ ] T4 Locked and key screens
- [ ] T5 Pictures in dark and light, looked at and polished, and back key tests

## Acceptance

- [ ] AC1 Every state has a picture in dark and light
- [ ] AC2 A real QR code from a site gives the same code as another authenticator
