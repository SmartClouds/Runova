---
id: D006
title: The SSH guessing alert fires only while sshd accepts passwords
status: accepted
task: T031
---

## Context

Password guessing reaches every public SSH server. With key-only sign-in a guess cannot succeed,
so an alert for it would only be noise and would train people to ignore alerts. The user decided
this one (2026-12-08).

## Decision

`AlertKind.SshBruteForce` is raised only while sshd accepts passwords (`SshdPolicy.PasswordsOpen`,
read at most once a minute). When sshd's settings cannot be read, the alert is raised, to be safe.
An alert that is open when passwords get turned off resolves at the next check, and comes back if
they are turned on again while the guessing goes on. Attempts are always counted and shown, and
auto-block works either way.

## Consequences

The SSH sign-ins card shows the counts with passwords off too, and its banner offers to turn
password sign-in off while it is on. The DevHost's fake sshd accepts passwords, so the e2e sees
the alert.
