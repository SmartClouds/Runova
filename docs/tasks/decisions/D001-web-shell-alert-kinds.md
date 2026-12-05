---
id: D001
title: Web shell attempts and answers are two alert kinds
status: accepted
task: T030
---

## Context

T030 adds web shell detection. A shell path that answers 403 or 404 is noise from a scanner, while
one that answers 2xx almost always means the site is compromised. The task left open whether the
second case is its own alert kind or a flag on the first.

## Decision

Two alert kinds, both appended to `AlertKind`: `WebShell` for attempts (a window of 5 misses in
10 minutes by default, like injection probes) and `WebShellAnswered`, raised Critical by a single
2xx. They share `AttackKind.Shell`; the answered hit carries `AttackHit.Answered` and the monitor
keeps it in its own incident, so it gets its own attack event. The answered alert is raised again
only when another path answers and resolves after 24 quiet hours, not ten minutes.

## Consequences

Telegram, the desktop and the phone each map two kinds; Telegram can switch them separately, and
older saved Telegram files turn both on (`knownKinds`). T032 (files changed since the release) and
T036 (malware scan) can start from the answered alert. An older desktop or phone shows the new
kinds with its fallback wording until it updates.
