---
id: D019
title: Undo removes one added key line in place and refuses the app's key; "This was me" and Undo need Admin and a fresh step-up
status: accepted
task: T037
---

## Context

T037 asks for Undo on an added key that removes exactly one line, keeps owner and mode, needs a
step-up and refuses the app's own key. Runova never writes `authorized_keys`, so "the app's own
key" had to be defined. The plan also asked whether "This was me" needs a step-up.

## Decision

- **The app's key** is either fingerprint: the key the caller's SSH connection signed in with
  (sshd's journal line, parsed into `SshLogin.KeyFingerprint`, found through
  `ISshLoginLog.FindAsync`), and the fingerprint the desktop sends of the saved server's private
  key (`main/deploy/serverChanges/appKey.ts`, ssh2 `parseKey`, OpenSSH form). A call over the
  tunnel with a password login refuses nothing for being the app's key.
- **Undo** works only on a Pending added key. It runs a Full `ssh-keys` check first, then needs
  exactly one line with the same line hash and fingerprint; none or more than one is a refusal
  with nothing written. The new content is the file minus that line, byte for byte otherwise
  (line endings kept). `IServerFiles.Replace` writes a temp file in the same folder, fsyncs,
  `lchown`s to the old owner, sets the old mode, and renames over the original, refusing when the
  file's stamp moved since it was read. The row becomes Undone.
- **Both "This was me" and Undo need Admin plus a fresh step-up**, since an Admin session in the
  wrong hands could otherwise accept its own key quietly. Both are audited
  (`serverchanges.accept`, `serverchanges.undo`, refusals as Denied). Reading and Check now need
  Admin. This followed the plan's recommendations when it was approved.

## Consequences

- Undo is only for keys; other kinds are fixed on the server and then accepted or left to go Gone.
- A key that is also in another user's file stays there; Undo removes the one line it was about.
