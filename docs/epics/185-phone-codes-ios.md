# E185 Codes on the phone: iOS

Milestone: standalone (Mobile). Depends on: E183, E184.

## Goal

The same Codes page in SwiftUI, drawn from the same view state and fixtures as Android.

## Design

- The tab, the list, the sheets and the scanner match E184. The camera reuses `QrCamera`, and a
  picture is read with CoreImage's QR detector (the one the recovery phrase test already relies on
  in the simulator), at no more than 2048 pixels a side.
- Copying uses the pasteboard with `localOnly`, so no other device gets the code, and an expiry of 60
  seconds.
- `NSCameraUsageDescription` says the camera is for sign-in and for adding codes.

## Tasks

- [x] T1 The tab, the list, the ring and copying
- [x] T2 Adding, the entry sheet, the key screens
- [x] T3 Snapshot tests from the shared fixtures

## Acceptance

- [ ] AC1 The `Mobile iOS` job compiles and passes
- [ ] AC2 The pictures match Android's

## Status

Written, not yet compiled: Swift builds only on a Mac, so this waits for the `Mobile iOS` CI job,
which runs after a push.

- `UI/Authenticator.swift` draws `AppView.codes` like `Authenticator.kt`. Each card redraws itself
  from a `TimelineView` (every frame with motion, else once a second), and tests hold the time
  still with the `codeClock` environment value.
- `CodesTests.swift` draws the same states under the same file names as `AuthenticatorTest.kt`,
  and checks the tab order, the spacing of a code and a QR picture read back on the phone.
- A computer's Vault page has the same Passwords and Codes switch as on Android.

## Security review

- A key and deleting a code use `deviceOwnerAuthenticationWithBiometrics` with no passcode
  fallback; a phone without Face ID or Touch ID answers no.
- A code goes on the pasteboard `localOnly` (no Handoff) and expires after 60 seconds, through
  the same helper as a recovery phrase. A key is never copied and its text can not be selected.
- iOS can not refuse a screenshot, so the app switcher shows a plain cover while the Codes page,
  a key or a new recovery phrase is on show.
- `NSCameraUsageDescription` now names adding codes. A picked picture is read on the phone and
  never leaves it.
