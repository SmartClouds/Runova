# E187 Secure access on the phone

Milestone: standalone (Mobile). Depends on: E102, E186.

## Goal

The Secure access card of E186 on Android and iOS: start it, follow its steps, check it and turn it
off.

## Design

- The computer does the work. The phone calls `cloudflare.secureAccess`, `.secureAccessName`,
  `.secureAccessStart`, `.secureAccessRetry`, `.secureAccessOff` and `.secureAccessCheck`, and reads
  the first one on every tick while a run goes on. It names a domain by its name: no token, zone id
  or tunnel id crosses. When the core wants a password first, the answer says so and the phone asks.
- The core (`ffi/src/cloudflare/secure.rs`) holds the state and the words; Android and iOS
  only draw. A computer from before E186 does not know the methods, so the card stays away and the
  screens of E102 are as they were.
- The card sits on top of a server's Cloudflare page; the tunnel and IP lock controls move under
  Advanced.

## Tasks

- [x] T1 The bridge methods on the computer
- [x] T2 The phone's core, with its demo answers
- [x] T3 Android
- [ ] T4 iOS (written with snapshot tests, not compiled until the `Mobile iOS` CI job runs)

## Acceptance

- [x] AC1 A run started on the phone shows the same steps on the computer
- [x] AC2 Nothing secret crosses to the phone
