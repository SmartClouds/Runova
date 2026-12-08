---
id: D008
title: One gzipped manifest row per release, with text originals kept by hash
status: accepted
task: T032
---

## Context

A release can hold tens of thousands of files, and the check runs every hour. A row per file would
make the table large and every save slow, and a diff of a changed file needs the release's copy,
which the release folder no longer holds once the file changed.

## Decision

`FileManifests` has one row per release: counts and a gzipped JSON list of entries (path, kind,
size, SHA-256, mode, mtime, link target). The last check's result is one row per site in
`FileChecks` (gzipped changes, the script paths already alerted, a problem). Text files up to 256 KB
are kept as `stacks/<id>/originals/<sha>.gz`, up to 32 MB a release, never `.env`, so files with the
same content share one copy. A release with more than 200,000 entries is refused with a problem
instead of being scanned.

## Consequences

Removing a stack removes its originals with its folder; the hourly round sweeps manifest rows whose
release is gone. Releases deployed before T032 have no manifest; the card says so and only their
containers are checked until the next deploy.
