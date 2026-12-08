---
id: T033
title: Notify on SSH sign-ins, louder from new places
status: done
depends: [T031]
specs:
  - docs/epics/15-security-center.md
  - docs/epics/30-telegram-notifications.md
priority: p2
size: l
started: 2026-12-08T01:29:20Z
finished: 2026-12-08T09:40:51Z
---

## Goal

Every accepted SSH sign-in is recorded, and the owner is told about it, with a Warning when it comes from a new country or network.

## Context

T031 builds a shared, resumable SSH log reader that emits Accepted events (user, method, address, port, and the key fingerprint when sshd logs one). Use it, do not read the log a second time. GeoCountry.cs does country lookups, AppAddresses.cs and Firewall/CallerConnections.cs identify the app's own connection, and Alerts/AlertCenter.cs and Notifications/ send Telegram messages. The "Block" action reuses T031's firewall block.

## Approach

A sign-in table (user, method, fingerprint, address, country, time) with bounded retention and a pruning job. Known places per user are networks (/24 for IPv4, /64 for IPv6) and countries. A pure function decides new country, new network, first ever sign-in or unknown country. The notification policy (every sign-in, only new places, never) and the trusted addresses or ranges are settings. The app's own connection never notifies. A new place raises a Warning, and with "every sign-in" a known place sends an Info notification. The Telegram text is short, names the user, address, country and method, and says what to do if it was not you (block the address, rotate keys). Address details show other sign-ins from it and a Block button.

## Interfaces and files

The shared SSH reader from T031, a new sign-in store, known-places logic and pruning job, EF migration, Mapperly mapper, contracts and endpoints (list, address details, settings), Notifications/Telegram text, AlertContracts if a new kind is needed, desktop components/deploy/security (Recent sign-ins list and settings), watcher.ts, problems.ts, apps/mobile, help article deploy-firewall-security.md, and an e2e spec with the fake Bot API.

## Scope

Recording, known places, the notification policy, trusted ranges, retention and pruning, the Telegram text, the "Recent sign-ins" list (user, method, address with flag, "New place" badge, time), address details with Block, settings, and the phone list.

## Out of scope

Failed attempts and auto-block (T031). Changes to keys and users (T037).

## Acceptance criteria

- [ ] Every Accepted event is stored with user, method, fingerprint when present, address, country and time
- [ ] Known-place tests cover the first ever sign-in, the same /24, the same /64, a new country, and an unknown country
- [ ] The app's own address and trusted ranges never notify
- [ ] "Every sign-in", "only from new places" and "never" each behave as named, with tests
- [ ] Rows older than the retention limit are pruned, with a test
- [ ] The Telegram text is checked by a snapshot test, is short, and says how to act if it was not you
- [ ] The list shows a "New place" badge, clicking an address shows its other sign-ins and a Block button, and Block uses T031's firewall block
- [ ] The phone shows the sign-in list
- [ ] An e2e flow seeds a sign-in from a new country and sees the notification arrive at the fake Bot API

## Test plan

Write the known-place function tests first, then app-address and trusted-range silence, then policy tests, pruning with a fake TimeProvider, notification text tests, and mapper and endpoint tests. Then Vitest tests for the list, address details and settings, phone tests via mobile-dev, and one Playwright spec with the fake Bot API.

## Risks

sshd does not always log a fingerprint, so the UI must cope when it is missing. Carrier-grade NAT and mobile networks make /24 noisy and may cause repeat "new place" warnings. Telling the app's own connection apart when it comes through a tunnel. Must not run at the same time as T031 (shared reader).
