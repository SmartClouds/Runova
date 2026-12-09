---
id: T041
title: Spike, then add an optional web application firewall per site
status: in-progress
specs:
  - docs/epics/10-nginx-websites.md
  - docs/epics/110-attack-detection.md
  - docs/epics/126-attack-details.md
priority: p3
size: xl
started: 2026-12-09T21:23:12Z
---

## Goal

After an approved spike, each site can run a WAF in Off, Detect only or Block mode, with exclusions, and its findings appear as attack events next to E110's.

## Context

The nginx renderer and validator live in Nginx/, and every nginx change goes through validation, nginx -t and rollback. Attack events and attack details come from E110 and E126 (Traffic/AttackMonitor.cs, desktop AttackDetailsDialog.tsx). nginx system tests use NginxHarness on Debian 13 and Rocky 9. Debian 13 ships libnginx-mod-http-modsecurity. Rocky 9 and EPEL packaging has to be checked, and so does how the core installs nginx on each distro.

## Approach

Step 1, spike: compare ModSecurity v3 with the nginx connector against Coraza, both with the OWASP Core Rule Set. Check packaging on the supported distros, dynamic module compatibility with the nginx the core installs, memory and latency cost on a small VPS, and how updates arrive. Write the findings and a recommendation into the epic, then stop for the user's approval. Step 2, build (only after approval): a per-site mode (Off for new sites, Detect only when first turned on, with a suggested week before Block), paranoia level 1 or 2, and exclusions by rule id and path, all rendered through the existing renderer with validation, nginx -t and rollback. The WAF audit log is parsed with a strict, hostile-safe parser into the existing attack events. The UI is a per-site "Firewall for requests" card with a segmented mode control (one sentence per mode), a "Would have been blocked" list in Detect only with the rule in plain words, the request, and "Allow this here" (which shows a preview of the scoped exclusion before saving), and a warning before Block when recent detections came from normal-looking traffic.

## Interfaces and files

The epic's spike section, Nginx/NginxModel.cs, validator and renderer, a WAF installer step for each distro, a new audit log reader and parser, Traffic/AttackMonitor.cs and the attack event contracts (WAF findings), EF migration for settings and exclusions, Mapperly mapper, desktop site view (Firewall for requests card), AttackDetailsDialog.tsx, help article, system tests, DevHost fake WAF findings, and an e2e spec.

## Scope

The spike and its written recommendation, then after approval: modes, paranoia, exclusions, rendering, installing, audit log parsing into attack events, and the card with the Detect-only list and the Block warning.

## Out of scope

Writing custom rule sets beyond CRS. A WAF in front of the core's own API. Any build work before the user approves the spike.

## Acceptance criteria

- [ ] The epic holds the spike findings (packaging per distro, module compatibility, memory and latency, updates) and a recommendation, and the user's approval is recorded before any build code is committed
- [ ] Renderer and validator tests cover every mode, both paranoia levels and every exclusion form, and refuse bad rule ids and paths
- [ ] Audit log parsing has hostile-content tests and maps findings to attack events
- [ ] New sites start on Off, and turning the WAF on starts on Detect only
- [ ] A system test on Debian 13 and Rocky 9 shows a SQL injection getting 403 in Block, passing but logged in Detect only, and passing on an excluded path
- [ ] "Allow this here" shows a preview of the scoped exclusion before saving
- [ ] Switching to Block warns when recent detections came from normal-looking traffic
- [ ] An e2e flow on the DevHost with fake WAF findings goes from the list to an exclusion to switching mode

## Test plan

Spike: a reproducible script that measures memory and latency, with its results in the epic. Build: renderer and validator tests first, then audit log parser tests with hostile content, then attack event mapping and mapper tests, then the Debian 13 and Rocky 9 system tests, then Vitest tests for the card, the list, the preview and the warning, and one Playwright spec.

## Risks

No working module for the nginx build on Rocky 9. CRS false positives at paranoia 2. Memory use on small servers. The approval wait leaves the part paused between its steps.
