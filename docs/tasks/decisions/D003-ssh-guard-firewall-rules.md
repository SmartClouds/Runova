---
id: D003
title: SSH guard blocks are firewall rules the guard owns, outside change sets
status: accepted
task: T031
---

## Context

Firewall changes in Runova go through change sets: the rules are saved, a systemd timer is armed,
and the change rolls back unless it is confirmed over a new SSH connection. A block from the SSH
guard has to go in at once, often with nobody watching (auto-block), and it has to end by itself.
Routing it through a change set would leave it waiting for a confirmation nobody gives, and would
make it wait behind any person's change that is pending.

## Decision

The guard adds and removes its own deny rules through `FirewallManager.ApplyGuardAsync`: the same
lock as change sets, but no snapshot, no timer and no confirmation. A deny for one address cannot
cut off the app, since the never-block rules refuse every address the app or the owner is known
by. ufw gets `prepend deny ... comment 'runova ssh guard'`, so the deny sits ahead of the SSH
allow; firewalld gets a runtime and a permanent drop rich rule, which land in the deny chain ahead
of service allows. Both are checked by `SshGuardSystemTests` on real Debian 13 (ufw) and Rocky 9 (firewalld) containers: a client that guesses is cut off from port 22 while another client still gets in, and gets back in once the block is removed.

The `SshBlocks` table is the truth. Every minute the sweep takes out ended blocks and puts back
any rule that went missing (a person's change rolled back past it, a reload, an edit by hand). On
the Firewall screen the guard's rules read as not editable, with a note pointing to Security, SSH
sign-ins, so no change set plans around them.

## Consequences

A person's rollback can drop a guard rule for up to a minute. A block outlives a core restart
because the rule is in the firewall's own files. If the server moves from ufw to firewalld while a
block holds, the old rule stays behind in ufw's files; the sweep adds it to firewalld.
