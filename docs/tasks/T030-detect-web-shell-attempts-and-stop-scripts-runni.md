---
id: T030
title: Detect web shell attempts and stop scripts running in upload folders
status: done
specs:
  - docs/epics/110-attack-detection.md
  - docs/epics/126-attack-details.md
  - docs/epics/10-nginx-websites.md
  - docs/epics/111-mobile-traffic.md
priority: p1
size: l
started: 2026-12-05T10:21:09Z
finished: 2026-12-06T14:11:49Z
---

## Goal

The attack detector recognises web shell attempts in nginx access logs and raises a separate Critical alert when a shell path answers 2xx. A per-site nginx switch refuses scripts in upload folders.

## Context

apps/server-core/src/Runova.ServerCore/Traffic/AttackDetector.cs classifies requests (Scan, BruteForce, Flood, Injection) and uses Served() to normalise encoded, double-slash and dot-segment paths. AttackMonitor.cs turns hits into alerts, attack events and auto-blocks, and AddressBlocks.cs and BlockList.cs write the nginx geo block map. The enums live in Contracts/TrafficContracts.cs (AttackKind, AttackThresholds) and Contracts/AlertContracts.cs (AlertKind, which already has WebScan and others). The site model is Nginx/NginxModel.cs, with its validator and renderer. nginx system tests use tests/Runova.ServerCore.SystemTests/Nginx/NginxHarness.cs. The desktop side is components/deploy/traffic/SecurityCard.tsx, AttackDetailsDialog.tsx, BlockDetailsDialog.tsx and TrafficSettingsDialog.tsx. Alert titles live in main/deploy/watcher.ts and shared/deploy/problems.ts. The e2e seed is e2e/devTraffic.ts, and the existing flow is e2e/deployTrafficAttacks.e2e.ts. Phone traffic screens are E111 (use the mobile-dev skill). Read E110 and E126 first.

## Approach

Add AttackKind.Shell and AlertKind.WebShell, plus a separate Critical alert kind (or a flag on WebShell, decided in the epic) for "possible shell installed". Signal matching is a pure, table-driven classifier on the Served() path and query: known shell file names, script extensions under upload folders, and command-style parameters. The c= parameter only counts when its value looks like a shell command, so that /c=1 stays quiet. A 403 or 404 counts as an attempt in a sliding window, like Scan, with new ShellAttempts and ShellWindowMinutes thresholds (defaults set in the epic). A 2xx raises the installed alert from one hit, de-duplicated per site and path, with resource site:<id>. Shell joins the kinds that can be auto-blocked. The nginx switch is a bool on NginxSite (default false, with a migration that sets existing sites to false) that renders a regex location returning 403 for script extensions under the upload folders. It must sit before any PHP or proxy location so it wins nginx's location order, and it goes through the existing validate, nginx -t and rollback path. Sites the core recognises as WordPress get a suggestion to turn it on. The attempt and installed split exists because a miss is noise, while a 2xx on a shell path almost always means a compromise.

## Interfaces and files

Contracts/TrafficContracts.cs (AttackKind.Shell, AttackThresholds), Contracts/AlertContracts.cs (WebShell and installed), Traffic/AttackDetector.cs, Traffic/AttackMonitor.cs, Nginx/NginxModel.cs plus its validator and renderer, a core EF migration, Notifications (Telegram title and kind switch), DevHost seed kind "shell", desktop traffic/SecurityCard.tsx, AttackDetailsDialog.tsx, TrafficSettingsDialog.tsx, the site settings UI, main/deploy/watcher.ts, shared/deploy/problems.ts, the transpiled TS contracts, apps/mobile traffic screens, help article deploy-attacks.md, e2e/devTraffic.ts and a new e2e spec.

## Scope

The detector signals and both severity levels, auto-block for Shell, the per-site upload-folder switch with its WordPress suggestion, the Security card colour and label ("Shell upload attempts"), the installed banner in attack details with "What to do now" (block the address, open the file in Files, turn on the switch, check the site's files), the Telegram, desktop and phone mappings, the DevHost seed and the e2e flow.

## Out of scope

Comparing files with the release (T032), scanning file contents (T036), trap paths (T035), escalating block lengths (T034). The "check the site's files" link only starts a check once T032 exists.

## Acceptance criteria

- [ ] Detector tests cover every signal (shell names, script under each upload folder, each command parameter), including URL-encoded, double-encoded, mixed-case, double-slash and dot-segment variants
- [ ] /uploads/photo.jpg, /blog/shell-companies and /c=1 on a normal page do not produce a Shell hit
- [ ] A 403 or 404 shell hit counts toward the attempts window, and one 2xx hit raises the Critical installed alert, separate from the attempts alert
- [ ] Shell can be picked in the auto-block settings and blocks like the other kinds
- [ ] NginxSite has the upload-folder switch, default off for existing and new sites, and the validator and renderer tests cover it
- [ ] A system test shows that with the switch on, a .php under /uploads/ gets 403, a .jpg and a .pdf under /uploads/ are served, and nginx -t passes
- [ ] The Security card shows "Shell upload attempts" with its own colour, and the installed alert opens attack details with a red banner, the path that answered 2xx and the "What to do now" list
- [ ] Telegram, the desktop alert title, the Telegram kind switch and the phone traffic screens map the new kinds
- [ ] The site settings switch explains in one sentence what it blocks and that images and PDFs still work
- [ ] An e2e flow on the DevHost goes from the alert to attack details to Block

## Test plan

Write the xUnit table-driven detector tests first (signals, encodings, false positives, status split), then the AttackMonitor tests for the window, the installed alert and auto-block. Then the NginxSite validator and renderer tests, then the system test with the NginxHarness (403 for .php, 200 for image and PDF). Then Vitest tests for SecurityCard, AttackDetailsDialog and the site setting switch. Then the phone tests via the mobile-dev skill, and one Playwright spec using the DevHost "shell" seed. Finally run deployTrafficAttacks.e2e.ts and deployTraffic.e2e.ts again.

## Risks

nginx location order: a regex location written after an existing PHP location will not win, so the system test must use a PHP-style site config. A /images/ or /files/ folder that really serves scripts would break, which is why the switch is off by default. Unknown enum values on older desktop and phone builds (see plan risks). A command-parameter regex that is too broad produces false positives.
