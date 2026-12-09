---
id: D023
title: Shared blocklists are off by default and the Owner accepts each provider's terms when turning one on
status: accepted
task: T039
---

## Context

T039 loads well-known lists of bad addresses (Spamhaus DROP, FireHOL level 1, AbuseIPDB) into
nginx. Each list comes with its own terms of use. Spamhaus DROP is free for most users but has
terms, FireHOL level 1 aggregates lists that carry their own terms, and AbuseIPDB's blacklist
endpoint needs each user's own API key and account. Runova cannot accept those terms for anyone,
and it should not ship the lists. The user decided (2026-12-09): "Link terms, Owner accepts".

## Decision

- Every source is off on a new core and after an update. Nothing turns one on by itself.
- Each source row in the app links its provider's terms of use (and the list's own page when that
  is another page). The links come from the core (`BlocklistSourceInfo.Terms`, `Homepage`), so a
  new source brings its own.
- Turning a source on is an Owner-only call with a step-up. Before the step-up the app asks
  "Turn on <name>?" and says that turning it on means accepting the terms of use of that list,
  with the button "Accept the terms and turn on". The step-up dialog itself reads "Accepting the
  terms of <name> and using it". The core records who turned it on and when (`EnabledBy`,
  `EnabledAt`) and audits `blocklist.enable`.
- Nothing is bundled: no list data ships with Runova. The server downloads each list itself,
  straight from its provider, only while the source is on.
- AbuseIPDB is used only with the Owner's own key, saved the same way (Owner and step-up).

## Consequences

- A fresh server blocks nothing from shared lists until its Owner chooses to.
- An Admin can turn a source off (that accepts nothing) but cannot turn one on.
- A later source needs only its entry in `BlocklistSources` with its terms URL; the acceptance
  flow is the same for every source.
