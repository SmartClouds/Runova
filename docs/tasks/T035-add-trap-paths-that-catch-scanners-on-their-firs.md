---
id: T035
title: Add trap paths that catch scanners on their first request
status: done
depends: [T034]
specs:
  - docs/epics/110-attack-detection.md
  - docs/epics/109-website-traffic.md
priority: p2
size: m
started: 2026-12-08T16:48:11Z
finished: 2026-12-08T18:40:18Z
---

## Goal

Each site can have trap paths. A request to one alerts at once and, if the person chose to, blocks the address with no threshold, while real visitors are never caught.

## Context

Traffic/AttackDetector.cs normalises paths with Served(). AttackMonitor.cs and AddressBlocks.cs block, and T034's ladder sets block lengths. The site model is Nginx/NginxModel.cs, but traps add no nginx rule, so the site's answer does not change and a trap is invisible from outside. Traffic/TrafficStore.cs and TrafficAggregator.cs hold the traffic statistics. Check what per-path, per-status history they keep, because the real-traffic check needs 2xx counts per path for the last 7 days.

## Approach

Store traps per site (path, exact or prefix) in the core database. Matching is pure, on the Served() path. The epic decides between a new AttackKind.Trap and Scan with a trap flag, and records why. The likely choice is a separate kind, because it needs its own auto-block switch and colour. A trap hit skips the window and goes to AttackMonitor's instant path, using T034's ladder when auto-block for traps is on. Adding a trap checks 2xx hits on that path on that site over the last 7 days and refuses it with a clear reason when real visitors used it. If TrafficStore does not keep this data, add a bounded per-path 2xx counter and say so in the epic. Suggested defaults depend on the site kind: /wp-login.php and /wp-admin/ for non-WordPress sites, /phpmyadmin/, /.git/config.

## Interfaces and files

Traffic/AttackDetector.cs, AttackMonitor.cs, AddressBlocks.cs, TrafficStore.cs (real-traffic query), Contracts/TrafficContracts.cs, a new trap store with migration and endpoints, Mapperly mapper, Telegram and alert mappings if a new kind is added, desktop site view (Traps card, add dialog, "Add suggested traps"), SecurityCard.tsx colour, watcher.ts, problems.ts, help article deploy-attacks.md, and an e2e spec.

## Scope

Trap storage and matching, the instant alert and block, the separate auto-block switch, the real-traffic check, suggested defaults, the Traps card (chips, count of addresses caught, last catches), and the add dialog that checks as you type.

## Out of scope

Any nginx change. Ladder logic (T034). Phone screens beyond showing the new kind if one is added.

## Acceptance criteria

- [ ] Matching tests cover encoded, case-changed, double-slash and dot-segment paths, and exact versus prefix
- [ ] The epic records the Trap versus Scan-flag decision with its reason
- [ ] A trap hit with trap auto-block on blocks at once through AttackMonitor, with a length from T034's ladder
- [ ] Adding a path that answered 2xx on that site in the last 7 days is refused with the visitor count and a clear reason
- [ ] The site's nginx config is byte for byte the same with or without traps (renderer test)
- [ ] "Add suggested traps" adds the right set for the site's kind, and never /wp-login.php on a WordPress site
- [ ] The add dialog checks the path as it is typed and shows last week's real visitor count
- [ ] An e2e flow adds a trap, seeds a hit and sees the block

## Test plan

Write the pure matching tests first, then real-traffic check tests over a seeded TrafficStore, then AttackMonitor instant-block tests with a fake TimeProvider, then the unchanged-render test, then endpoint and mapper tests. Then Vitest tests for the card and the add dialog, and one Playwright spec.

## Risks

Traffic statistics may be aggregated (top-N, HyperLogLog), so a per-path 2xx history may not exist yet. Shared links or old bookmarks can hit a trap path that had no 2xx last week. Must not run at the same time as T030 or T034.
