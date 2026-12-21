# E185 Codes on the phone: iOS

Milestone: standalone (Mobile). Depends on: E183, E184.

## Goal

The same Codes page in SwiftUI, drawn from the same view state and fixtures as Android.

## Design

- The tab, the list, the sheets and the scanner match E184. The camera reuses `QrCamera`, and a
  picture is read with Vision.
- Copying uses the pasteboard with `localOnly`, so no other device gets the code, and an expiry of 60
  seconds.
- `NSCameraUsageDescription` says the camera is for sign-in and for adding codes.

## Tasks

- [ ] T1 The tab, the list, the ring and copying
- [ ] T2 Adding, the entry sheet, the key screens
- [ ] T3 Snapshot tests from the shared fixtures

## Acceptance

- [ ] AC1 The `Mobile iOS` job compiles and passes
- [ ] AC2 The pictures match Android's
