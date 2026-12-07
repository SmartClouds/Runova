---
id: D005
title: The SSH guard uses the traffic allowlist
status: accepted
task: T031
---

## Context

The web attack detection (E110) already has an allowlist of addresses and ranges that are never
flagged or blocked. The SSH guard needs the same idea, and the task did not say whether it gets a
list of its own.

## Decision

One allowlist per server. The guard reads `TrafficSetting.Allowlist` through `TrafficManager` and
never blocks a network that overlaps it, by hand or automatically. The SSH settings dialog points
to where the list is edited instead of offering a second one.

## Consequences

An office range trusted for the websites is trusted for SSH too, which is what an owner expects.
Someone who wants to trust an address for SSH only cannot; if that comes up, a second list can be
added later without changing the stored data.
