# E187 Secure access on the phone

Milestone: standalone (Mobile). Depends on: E102, E186.

## Goal

The Secure access card of E186 on Android and iOS: start it, follow its steps, check it and turn it
off.

## Design

- The computer does the work. The phone calls `secureAccess.plan`, `.start`, `.status`, `.check` and
  `.turnOff` over the manage bridge, and polls the status while a run goes on. No token, account id
  or tunnel id crosses.
- The core (`ffi/src/cloudflare/secure_access.rs`) holds the state and the words; Android and iOS
  only draw. A computer from before E186 does not know the methods, so the card stays away and the
  screens of E102 are as they were.
- The card sits on top of a server's Cloudflare page; the tunnel and IP lock controls move under
  Advanced.

## Tasks

- [ ] T1 The bridge methods on the computer
- [ ] T2 The phone's core, with its demo answers
- [ ] T3 Android
- [ ] T4 iOS

## Acceptance

- [ ] AC1 A run started on the phone shows the same steps on the computer
- [ ] AC2 Nothing secret crosses to the phone
