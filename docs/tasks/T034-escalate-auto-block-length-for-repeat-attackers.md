---
id: T034
title: Escalate auto-block length for repeat attackers
status: done
depends: [T030, T031]
specs:
  - docs/epics/110-attack-detection.md
  - docs/epics/126-attack-details.md
priority: p2
size: m
started: 2026-12-08T09:40:52Z
finished: 2026-12-08T16:48:11Z
---

## Goal

An address that comes back after its block ended is blocked for longer each time, following an editable ladder, for both nginx and SSH firewall blocks.

## Context

Traffic/AddressBlocks.cs auto-blocks with one fixed duration (settings.Minutes). Expired rows are deleted by PruneExpiredAsync and when an address is blocked again, so no block history survives today. A history table is needed (EF migration with DevHost as the startup project; EF 11 rewrites the whole snapshot, so merge only the new blocks). AttackMonitor.cs decides when to block. T031 adds firewall blocks for SSH. The desktop side is TrafficSettingsDialog.tsx (auto-block settings), BlockDetailsDialog.tsx and the blocked list.

## Approach

Add a block history table (network, source nginx or ssh, kind, reason, started, ended, forgiven) written on every auto-block, and kept when the active row is pruned. A pure ladder function takes the offences within the lookback (default 30 days) and the steps (default 1 hour, 1 day, 7 days, optional permanent) and returns the duration for offence N, repeating the last step. AddressBlocks and T031's firewall blocks both use it. The Unblock dialog offers "Forgive (reset the count)" or "Just let them in now", and forgiving marks the history rows. The cap and never-block rules are not touched. The settings UI edits the steps (add, remove, reorder) and shows a live sentence that explains them.

## Interfaces and files

Traffic/AddressBlocks.cs, Traffic/AttackMonitor.cs, T031's firewall block store, new BlockHistory entity and migration, contracts for the ladder settings and offence counts, Mapperly mapper, desktop TrafficSettingsDialog.tsx, BlockDetailsDialog.tsx, the blocked list (offence chip and popover), the Unblock dialog, the SSH card's blocked list, help article deploy-attacks.md, and an e2e spec.

## Scope

The history table, the ladder, forgive versus let in, applying it to nginx and SSH blocks, ladder settings with the live sentence, the offence chip with a popover of earlier blocks and why, and the Unblock dialog choice.

## Out of scope

Trap instant blocks (T035 uses this ladder). Blocklist sources (T039). Changing the cap or the never-block rules.

## Acceptance criteria

- [ ] Ladder tests with a fake TimeProvider cover the first offence, an offence just inside and just outside the lookback, past the last step, and the permanent step
- [ ] Forgiving resets the count and "just let in" does not, with tests for both
- [ ] The cap and never-block rules behave exactly as before, and the existing AddressBlocks tests pass unchanged
- [ ] A migration test proves the history table is created and existing blocks keep working
- [ ] SSH firewall blocks follow the same ladder
- [ ] Settings edit the steps (add, remove, reorder) and the live sentence updates, for example "A second offence within 30 days is blocked for 1 day"
- [ ] The blocked list shows an offence chip ("3rd time") with a popover listing the earlier blocks and why
- [ ] An e2e flow seeds two attacks from one address and sees a longer second block

## Test plan

Write the pure ladder tests first, then the AddressBlocks history and forgive tests, then the migration test, then the SSH block ladder tests. Then Vitest tests for the ladder editor, the live sentence, the chip popover and the Unblock dialog, one Playwright spec, and deployTrafficAttacks.e2e.ts again.

## Risks

History grows without bound unless it is pruned past the lookback. A forgiven address hit again inside the lookback must start at step 1. Must not run at the same time as T030 or T035 (shared monitor and blocks).
