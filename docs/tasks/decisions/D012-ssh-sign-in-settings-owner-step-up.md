---
id: D012
title: SSH sign-in settings are an Owner's call with a step-up
status: accepted
task: T033
---

## Context

"Never" or a wide trusted network silences the one warning that says someone broke in. Someone
who got in with an Admin's session should not be able to turn it off quietly.

## Decision

`SaveSshSignInSettings` needs the Owner role and a fresh step-up (password or code), the same bar
as auto-block and Telegram setup. It is audited as `sshsignin.save` with the policy, the trusted
list (or its size when refused) and the days kept. `ListSshSignIns` is open to every role. The
phone reads the newest 20 sign-ins in `deploy.sshAttempts` and has no way to change the settings.

## Consequences

The desktop's settings dialog is read-only for Admins and below, and asks for the password through
`useProofStepUp` when the core wants a step-up.
