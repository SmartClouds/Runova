---
id: D010
title: SSH sign-in notices have their own trusted list
status: accepted
task: T033
---

## Context

T033 asks for trusted ranges as a setting of the sign-in notices. The traffic allowlist (D005)
already exists, but it promises something else: an address on it is never flagged or blocked. A
network the owner never wants to be blocked is not always one they never want to hear a sign-in
from, and the reverse holds too (a company VPN is quiet for sign-ins, but should still be
blockable).

## Decision

The sign-in settings (`SshSignInSetting.Trusted`, at most 100 addresses or networks, checked with
`NginxAddresses.TryParseNetwork` and kept in canonical form) are their own list. A sign-in from a
trusted network is still recorded, still teaches known places, and is marked **Trusted** on the
card; it only never raises an alert. The app's own connection is quiet without being on the list:
its current address, any address it connected from in the last day, and a 30-second grace (2 s on
the DevHost) for the tunnel's connection to arrive after the SSH sign-in.

## Consequences

Two lists to keep up for an owner who wants both. The traffic allowlist is untouched by this
feature, and the SSH guard's block rules (D005) are unchanged.
