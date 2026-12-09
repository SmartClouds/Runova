---
id: T039
title: Load shared blocklists into nginx and keep them current
status: done
specs:
  - docs/epics/110-attack-detection.md
  - docs/epics/14-cloudflare.md
  - docs/epics/95-cloudflare-tunnel.md
priority: p2
size: l
started: 2026-12-09T16:05:54Z
finished: 2026-12-09T18:28:53Z
---

## Goal

The core downloads well-known bad-address lists, filters them safely, and makes nginx refuse those addresses, without touching manual or auto blocks.

## Context

E110 blocking uses an nginx geo map that reads /etc/nginx/runova/blocked.conf (Traffic/BlockList.cs, AddressBlocks.cs), and it works behind Cloudflare, which a firewall rule would not. Cloudflare's ranges are already fetched for the origin lock (Cloudflare/). Core secrets are stored encrypted, and the AbuseIPDB key must follow the same path and never be sent to the app. Note that FireHOL level1 includes bogons and private ranges, which the filter must drop.

## Approach

A source interface (id, name, description, URL, parser) with Spamhaus DROP v4 and v6, FireHOL level1, and AbuseIPDB's blacklist with a key, so another source can be added later. A scheduled fetch (daily by default) uses IHttpClientFactory with ETag or If-Modified-Since, a size cap and a timeout. Parsers are strict and pure. A filter drops entries wider than the block rules allow, private, loopback and other reserved ranges, Cloudflare's ranges, the allowlist, and anything that holds the app's own address. The result is written to lists.conf as a separate geo include, swapped in atomically, checked with nginx -t and reloaded, and the old file is put back on failure. A failing source keeps its last good list and raises a Warning alert. Turning a source on needs an Owner with a step-up. A "Check an address" endpoint says which list holds an address, or that none does.

## Interfaces and files

Traffic/BlockList.cs (second include), new Blocklists area (sources, parsers, filter, fetcher, job, store), core secret storage for the AbuseIPDB key, Cloudflare range provider, AppAddresses, Contracts/AlertContracts.cs (fetch failed kind), contracts and endpoints (sources, toggle, key, status, check address), EF migration, Mapperly mapper, desktop Blocklists card in the traffic or security panel, watcher.ts, problems.ts, help article deploy-attacks.md, a system test, and an e2e spec.

## Scope

The three sources plus the extension point, fetching with caching and limits, parsing, filtering, the separate include with atomic swap and rollback, failure handling, the Blocklists card (switch, one line on what each source is and who runs it, entries in use, last updated, status and error), "Check an address", the note that the server downloads the lists, and the step-up to enable.

## Out of scope

Firewall-level list blocking. Paid feeds other than the optional AbuseIPDB key. Sending the key to the app.

## Acceptance criteria

- [ ] Each parser has real-format fixtures and hostile-input tests: junk lines, huge lines, CIDRs that are too wide, IPv6 oddities, comments and a BOM
- [ ] Filter tests drop wide CIDRs, private, loopback and reserved ranges, Cloudflare ranges, allowlisted ranges, and any range holding the app's address
- [ ] ETag and If-Modified-Since handling is tested with a fake HttpMessageHandler, including 304 and the size cap
- [ ] When nginx -t fails, the old lists.conf is put back and nginx keeps running, with a test
- [ ] A failing source keeps its last good list and raises a Warning alert
- [ ] Manual and auto blocks in blocked.conf are untouched by a lists update
- [ ] The AbuseIPDB key is stored encrypted and never appears in any DTO or log, with a test
- [ ] Turning a source on needs an Owner with a step-up
- [ ] A system test shows a listed address getting 444
- [ ] An e2e flow turns a source on and checks an address

## Test plan

Write the parser fixture and hostile tests first, then filter tests, then fetcher tests with a fake HttpMessageHandler, then the swap and rollback test with a fake nginx runner, then secret redaction and role tests, then mapper and endpoint tests. Then the nginx system test, Vitest tests for the card and the check box, and one Playwright spec with a fake list server.

## Risks

Licence terms of the sources (open question). Large AbuseIPDB lists increase nginx geo memory and reload time. Provider format changes (Spamhaus moved to JSON drop_v4 and drop_v6). Real-IP handling behind Cloudflare must use the visitor's address, not Cloudflare's.
