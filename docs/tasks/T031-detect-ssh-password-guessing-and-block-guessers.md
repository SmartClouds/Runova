---
id: T031
title: Detect SSH password guessing and block guessers at the firewall
status: done
specs:
  - docs/epics/13-firewall.md
  - docs/epics/15-security-center.md
  - docs/epics/110-attack-detection.md
  - docs/epics/30-telegram-notifications.md
priority: p1
size: xl
started: 2026-12-07T20:05:18Z
finished: 2026-12-07T23:31:00Z
---

## Goal

The core reads sshd's log as it grows, spots addresses guessing passwords, raises one SshBruteForce alert, and can block those addresses at the firewall with an expiry, without ever locking out the owner.

## Context

Hardening/SshLoginLog.cs only parses "Accepted" lines today. It reads journalctl -o json over a recent window (sshd before OpenSSH 9.8, sshd-session after), or /var/log/auth.log and /var/log/secure, and it does not resume where it left off. The firewall code is in Firewall/: FirewallManager, UfwBackend and FirewalldBackend, LockoutGuard.cs, FirewallRevert.cs (confirm or roll back for manual changes) and CallerConnections.cs. Traffic/AppAddresses.cs knows the app's own addresses. The web detector and auto-block (AttackDetector, AttackMonitor, AddressBlocks) are the model, but SSH blocks go in the firewall, not nginx. GeoCountry.cs does country lookups. Desktop security cards are in components/deploy/security, and useStepUp.tsx handles step-up. The existing "Turn off password sign-in" fix is in Hardening (SshdPolicy, SshHardeningManager). Item 4 (T033) will reuse the log reader, so build it to be shared.

## Approach

1) A shared, resumable SSH log reader. It keeps a journald cursor (--after-cursor), or for syslog files the inode and offset with rotation handling, and turns lines into typed events: Accepted, FailedPassword, InvalidUser, ClosedPreauth, ResetPreauth, TooManyFailures, DisconnectPreauth. It parses from the end of the line by anchoring on the last "from <address> port <n>", so a user name like "admin from 6.6.6.6 port 22" cannot frame another address. 2) A pure sliding-window detector (defaults 10 failures in 10 minutes) driven by a TimeProvider. 3) AlertKind.SshBruteForce, one open alert, Telegram title "Someone is guessing SSH passwords". 4) A firewall block store (new table and migration) with expiry, plus a timer that removes ended blocks. The deny goes through a new backend method that passes the address as its own argv entry, and it is placed so it applies before the SSH allow rule. Auto-blocks do not use the manual confirm and rollback flow. 5) One shared never-block check (AppAddresses, allowlist, LockoutGuard) that refuses before any rule is written. 6) Settings for threshold, window, block length and auto-block. Turning auto-block on needs an Owner with a step-up. 7) The desktop card, then the phone screens as the last task in the epic. The parser is a pure function so that every distro format and every injection case is a fixture test.

## Interfaces and files

Hardening/SshLoginLog.cs (extended or replaced by a shared reader), new Hardening or Security SSH guard service and timer, Firewall/FirewallBackend.cs, UfwBackend.cs, FirewalldBackend.cs, LockoutGuard.cs, Contracts/AlertContracts.cs (SshBruteForce), new contracts and endpoints for attempts, blocks and settings, EF migration, Mapperly mapper, Notifications, DevHost seed, desktop components/deploy/security (new card plus SecurityPanel.tsx), preload and IPC if new calls are needed (register the handlers in src/main/index.ts), watcher.ts, problems.ts, apps/mobile, help article deploy-firewall-security.md, a system test project entry, and an e2e spec.

## Scope

Parsing every failure form for IPv4 and IPv6, the resumable reader, window detection, the alert, firewall auto-block with expiry and the never-block rules, the "SSH sign-in attempts" card (24 hour and 7 day counts, top addresses with country and count, most tried user names, Block and Unblock, blocked list with expiry), the banner offering the existing "Turn off password sign-in" fix when passwords are accepted, settings with explanations, and the phone screens.

## Out of scope

Sign-in notifications and known places (T033). Escalating block lengths (T034 applies the ladder here later). Blocking non-SSH ports.

## Acceptance criteria

- [ ] Parser fixtures cover Debian 13 and Rocky 9 formats, OpenSSH before and after 9.8 (sshd and sshd-session), journald and syslog lines, IPv6, and every failure form listed
- [ ] A user name containing "from 6.6.6.6 port 22" credits the real address, never 6.6.6.6
- [ ] The reader resumes from its cursor or offset after a restart and survives log rotation without counting a line twice
- [ ] Window tests with a fake TimeProvider prove the threshold at exactly N-1, N and N+1 and at the window edge
- [ ] Only one SshBruteForce alert is open at a time, with Telegram title "Someone is guessing SSH passwords"
- [ ] Auto-block is off by default, and turning it on requires an Owner with a step-up
- [ ] The app's own address, allowlisted ranges and LockoutGuard-protected addresses are never blocked, and each has a test
- [ ] Firewall argv tests with hostile address values show each value passed as a single argument and refused if it is not a valid address
- [ ] A system test on Debian 13 (ufw) and Rocky 9 (firewalld) blocks an address from SSH and lets it back in after expiry
- [ ] The card shows counts, top addresses, user names and the blocked list, and has loading, empty and error states. The password banner appears only when sshd accepts passwords
- [ ] The phone shows the attempts and the blocked list
- [ ] An e2e flow on the DevHost seeds failures, sees the alert and the card, and blocks and unblocks an address

## Test plan

Write parser fixture tests first (each distro and version, IPv6, injection names), then reader cursor and rotation tests with a fake file system and fake journal, then window tests with a fake TimeProvider, then never-block tests, then firewall argv tests with hostile values, then endpoint and mapper tests. Then the Debian 13 and Rocky 9 system tests, Vitest tests for the card, settings and banner, the phone tests via mobile-dev, and one Playwright spec with a DevHost seed.

## Risks

Firewall rule order: a deny added after an allow for 22 does nothing, and the system test must prove it works. Auto-blocks must not trigger FirewallRevert's confirm timer. Journald cursors can be lost after a vacuum, so the reader needs a safe fallback window. This is the largest part in M002 and may need a second reviewable commit for the phone task.
