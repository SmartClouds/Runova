---
id: D024
title: Shared blocklists go in their own lists.conf in the same geo map, filtered when written
status: accepted
task: T039
---

## Context

E110 refuses addresses through the geo map `$runova_blocked`, which includes `blocked.conf`
(manual and automatic blocks) and has every site answer 444. T039 adds tens of thousands of
networks from shared lists that change daily, must never touch the manual and automatic blocks,
must survive a provider being down, and must never lock out the owner, Cloudflare or a private
network.

## Decision

- **A second include.** The geo map includes `blocked.conf` and then `/etc/nginx/runova/lists.conf`.
  Both live outside the releases, so a list update needs no apply. `NginxListFile` is the shared
  writer: atomic write, `nginx -t`, reload, and the old file put back when either fails, under the
  applier's lock. `BlockList` and `ListsFile` both use it, so a list update never rewrites
  `blocked.conf`.
- **No apply by the core.** A release rendered before T039 has no include for lists.conf. The core
  reports `NginxReadsLists = false` (read from the current release's http.conf) and the app says
  the lists start working after the next apply. The core never applies on its own, since pending
  site changes must wait for their owner.
- **Filtered at write time.** Entries are parsed strictly (comments, BOM, CRLF, junk counted, more
  than 10% junk or none at all fails the feed, at most 500,000 entries, lines over 256 characters
  are junk), canonicalized, then dropped when wider than /8 (IPv4) or /16 (IPv6), when they overlap
  a reserved or special-purpose range, a Cloudflare range, an allowlisted range, or hold an address
  the app connects from. Each source keeps its count of entries left out per reason. Networks
  listed by two sources are written once.
- **Stored copies.** The last good parse of every feed is kept in the database with its ETag and
  Last-Modified, sent back as If-None-Match and If-Modified-Since. A 304 keeps the copy. A failed
  download or a broken parse keeps it too, sets the source's error, and raises a Warning
  `BlocklistFetchFailed` alert on `blocklist:<id>` that resolves on the next success. Downloads are
  capped at 16 MiB and 60 seconds.
- **Spamhaus DROP is one source with two feeds** (`drop_v4.json`, `drop_v6.json`).
  **AbuseIPDB** uses `confidenceMinimum=100&plaintext` with the key in the `Key` header, never in
  the URL. The key is sealed with Data Protection (`Runova.Blocklists.Key.v1`), never in a DTO,
  log or audit entry; the app only learns `HasKey`.
- **Timing.** Every list refreshes once a day, a failing one an hour after its last try, checked
  every 15 minutes. These are option defaults with no setting in the app. Each tick rebuilds
  lists.conf only when the filtered text changed, so an allowlist or Cloudflare change lands within
  a tick.
- **Turning off deletes the stored copy** and takes its networks out of nginx at once. Removing the
  AbuseIPDB key turns AbuseIPDB off.
- **Roles.** Reading the sources and checking an address: Viewer. Turning a source on and saving
  a key: Owner with a step-up (see D023). Turning one off and Update now: Admin.

## Consequences

- An address blocked by hand and listed by a source is refused through either file; letting it in
  under Traffic does not override the list. The address check says which list holds it.
- Behind Cloudflare the lists only match visitors while the origin lock or the tunnel is on, since
  only then nginx sees the visitor's real address. The help says so.
- A new source is a new `BlocklistSource` entry with its feeds and parser format.
