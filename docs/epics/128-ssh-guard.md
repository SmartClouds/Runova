# E128 SSH password guessing and blocks at the firewall

Milestone: standalone (Deploy, Mobile). Depends on: E13 (firewall), E15 (Security center and SSH
hardening), E110 (attack detection, allowlist), E30 (Telegram alerts), E111 (traffic on the phone). Task: T031.

## Goal

Every public server gets SSH password guessing. The core reads sshd's log, counts wrong passwords
by address and by user name, raises one alert while someone keeps guessing and sshd still accepts
passwords, and can block a guesser at the firewall (ufw or firewalld) for a while. Nothing it does
can lock the owner out. The desktop shows it all in a new Security tab, the phone shows the attempts
and the blocked list.

## Design

- **One reader (D004).** `Hardening/SshLogReader.cs` reads `journalctl -o json` for sshd,
  sshd-session and sshd-auth from a stored cursor, or `/var/log/auth.log` / `/var/log/secure` from
  an offset plus a fingerprint of the first bytes when there is no journal. It resumes after a
  restart, follows rotation through `.1`, and falls back to a look-back window when journald has
  vacuumed the cursor. T033 subscribes to the same events.
- **Parser.** Every failure form (Failed password, keyboard-interactive/pam, Invalid user, closed
  and reset preauth, too many failures) for OpenSSH before and after 9.8, in the journal and in
  syslog (RFC 3339 and classic time stamps). The address is read from the end of the line, so a
  user name such as `admin from 6.6.6.6 port 22` credits the real address.
- **Detector.** Exact per address: flagged when the N-th newest failure is inside the window
  (10 in 10 minutes by default). IPv6 counts by /64.
- **Alert (D006).** `AlertKind.SshBruteForce`, resource `ssh`, Telegram title "Someone is guessing
  SSH passwords". Raised only while sshd accepts passwords; attempts are always counted and
  auto-block works either way. Critical at five addresses or ten times the threshold; ten quiet
  minutes, or passwords turned off, resolve it.
- **Blocks (D003).** Guard-owned firewall rules outside the confirm flow: ufw `prepend deny` and
  firewalld runtime plus permanent rich rules with `drop`, for every port sshd listens on, each
  with an expiry. The database is the truth; a sweep every minute removes ended rules and puts back
  missing ones. They read back as locked rules on the Firewall screen. Every block and unblock is
  audited.
- **Never block.** Loopback, this server's own addresses, the address the caller connects from,
  every address connected to the core, the traffic allowlist (D005). Auto-block also skips private
  ranges and addresses that signed in to SSH in the last day.
- **Settings.** Admins set the threshold, window and block length; auto-block is off by default
  and is an Owner's call with a step-up.

## Tasks

- [x] T1 Parser with real fixtures (Debian 13, Rocky 9, Ubuntu 24.04 for OpenSSH 9.6; journald and
  syslog; IPv6; injection names); tests.
- [x] T2 Resumable reader with rotation; detector; tests at N-1, N, N+1 and the window edge.
- [x] T3 Storage and migration, alert, Telegram title, settings, never-block rules; tests.
- [x] T4 Firewall guard steps for ufw and firewalld, manager, sweep, hostile argv tests; system
  test on Debian 13 ufw and Rocky 9 firewalld (block, then let back in).
- [x] T5 Hub methods, contracts, mapper; DevHost seeding endpoint `/dev/ssh/failures`.
- [x] T6 Desktop: SSH sign-ins tab, card, settings dialog, alert title and route, Telegram kind,
  help; tests and an e2e on the DevHost.
- [x] T7 Phone: attempts and blocked list on Android and iOS; tests.

## Acceptance criteria

- AC1 Parser fixtures pass for every distro, OpenSSH version, log source and failure form; the
  injection user name credits the real address.
- AC2 The reader resumes after a restart and handles rotation.
- AC3 One SshBruteForce alert, only while passwords are accepted.
- AC4 Auto-block is off by default and needs Owner + step-up; never-block rules each have a test.
- AC5 Hostile addresses never reach the firewall's argv.
- AC6 The system test blocks a real guesser on ufw and firewalld and lets it back in.
- AC7 The card shows counts, top addresses, user names and the blocked list, with loading, empty
  and error states; the password banner shows only while passwords are accepted.
- AC8 The phone shows attempts and the blocked list.

## Desktop notes

- The tab is **SSH sign-ins** in Security, for every role. The card is
  `components/deploy/security/ssh/SshAttemptsCard.tsx`. The password banner's button opens the
  checklist, where the existing **Turn off passwords** fix runs with its keep-or-revert countdown,
  rather than a second copy of that flow.
- The UI says "SSH sign-in settings", not "SSH guard", since the firewall help already uses "SSH
  guard" for the check that stops a firewall change from locking this computer out.
- The alert's inbox entry routes to `/deploy?server=<id>&view=security&tab=ssh`.
- The system test builds a missing test-server image itself (base image first), so the nightly
  system test job needs no build step.

## Phone notes

- Manage methods `deploy.sshAttempts` (read), `deploy.sshBlock` and `deploy.sshUnblock` (danger),
  in `apps/desktop/src/main/remote/manage/sshGuardMethods.ts`. The phone blocks with the reason
  "Blocked from the phone"; settings and auto-block stay on the computer.
- The Rust screen is `crates/ffi/src/ssh_guard.rs`, opened from a "Security" row under the server
  on Android (`ui/Ssh.kt`) and iOS (`UI/Ssh.swift`). Block and Unblock ask first and read the list
  again after. `DeployScreen.ssh` has a uniffi default, so older constructors need no change.
- The iOS screen and its snapshot tests are only checked on CI.
