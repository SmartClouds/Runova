---
id: D011
title: A sign-in alert is an event, cleared after a day with no Resolved message
status: accepted
task: T033
---

## Context

Alerts in the core describe conditions that start and end (a full disk, a crash loop), and
Telegram sends a Resolved note when one ends. A sign-in is something that happened once. Leaving
it open forever piles up alerts; resolving it at once hides it from the desktop's problems list
before anyone sees it; a Resolved note for it would read as "the break-in is over".

## Decision

Each notified sign-in raises `AlertKind.SshSignIn` with resource `ssh-sign-in:<row id>`, so two
sign-ins are two alerts. Severity is Warning for a new place (first ever, new country, or a new
network even inside a known country) and Info for a known place when the policy is "every
sign-in". The recorder resolves sign-in alerts older than a day during its hourly prune.
`TelegramPolicy` never sends Resolved for this kind. On the desktop only a Warning becomes a
problem; an Info one is an inbox entry only.

A new /24 (IPv4) or /64 (IPv6) in a known country counts as a new place, as the task says. Mobile
networks and VPNs make some noise from that; the answer is the trusted list (D010) and the policy,
which the help says. Sign-ins from before the feature first ran on a server (the reader's one-day
look-back) are learned quietly, so updating the core does not flood the owner.

## Consequences

The alert list holds at most a day of sign-ins. The full history lives in `SshSignInHistory`
(kept 7 to 365 days, 90 by default, at most 20,000 rows), and known places in their own table
(`SshKnownPlaces`, forgotten after a year unused), so pruning history never makes a place new
again.
