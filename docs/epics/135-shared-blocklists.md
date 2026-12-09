# E135 Shared blocklists in nginx

Milestone: standalone (Deploy). Depends on: E10 (websites and nginx), E14 (Cloudflare), E110
(attacks and blocked addresses), E30 (Telegram notifications). Task: T039.

## Goal

Most attacks on a website come from addresses that well-known lists already name: hijacked
networks, botnets, scanners many people reported. The server can download those lists itself,
keep them current and have nginx refuse every listed address on every website, before it tries
anything. The Owner chooses which lists, and accepts each provider's terms when turning one on.

## Design

- **Sources** (D023): Spamhaus DROP (its IPv4 and IPv6 JSON feeds), FireHOL level 1 and AbuseIPDB
  (the highest-confidence blacklist, with the Owner's own API key). All off to begin with; each
  links its terms of use. A new source is a new `BlocklistSource` entry.
- **nginx** (D024): the `$runova_blocked` geo map includes `blocked.conf` (manual and automatic
  blocks) and then `lists.conf`. Both sit outside the releases. A list update writes only
  lists.conf, tests the configuration and reloads, and puts the old file back when nginx refuses.
  A release from before T039 reads the lists after its next apply, which the card says.
- **Filtering:** strict parsers per format, then reserved and special-purpose ranges, anything
  wider than /8 or /16, Cloudflare's ranges, the Traffic allowlist and the app's own addresses
  are left out, with a count per reason on each row.
- **Keeping current:** a daily refresh with If-None-Match and If-Modified-Since, a 16 MiB and
  60 second cap, an hourly retry for a failing list that keeps its last good copy, and a Warning
  `BlocklistFetchFailed` alert that resolves on the next success. Telegram: "A blocklist could
  not be updated".
- **Roles:** Viewers see the lists and check an address. The Owner turns a list on and saves the
  AbuseIPDB key, each with a step-up. Admins turn a list off and press Update now.
- **Desktop:** Security's **Blocklists** tab with a row per list (switch, description, operator,
  terms, entries in use, left out, last update, error), the AbuseIPDB key field that never shows
  the key, Update now and Check an address. The inbox entry opens the tab.
- **DevHost:** `--DevHost:BlocklistBaseUrl=<url>` points every feed at a list server of the
  test's own; without it every download fails at once.

## Not in this epic

- Lists the user adds by URL, per-site lists, or a refresh interval setting.
- Letting one listed address in without turning its list off (put it on the Traffic allowlist).
- The phone shows the alert like any other, with no screen of its own.
