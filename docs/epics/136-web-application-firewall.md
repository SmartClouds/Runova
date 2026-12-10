# E136 Web application firewall per site

Milestone: standalone (Deploy). Depends on: E10 (nginx websites), E110 (attack detection), E126
(attack details). Task: T041.

## Goal

Each website can run a web application firewall in front of its app: Off, Detect only or Block,
at paranoia level 1 or 2, with exclusions by rule id and path. What it finds shows up as attack
events next to E110's, with the rule in plain words and the request it stopped, and the person
who runs the server can let a false alarm through from the same place.

## Spike

Status: approved by the user on 2026-12-10 (Q003), with option 3 for the nginx module: built in a
throwaway container when Docker is installed, on the server otherwise.

The spike compares ModSecurity v3 (libmodsecurity with the ModSecurity-nginx connector) and
Coraza (libcoraza with the coraza-nginx connector), both running the OWASP Core Rule Set (CRS)
4.31.0, in the nginx the core installs: nginx.org stable 1.30.9 on Debian 13 and Rocky Linux 9.
The harness is `apps/server-core/test-servers/waf-spike/` (its README says how to run it, about
an hour for all four images), and the raw numbers are in its `results/` folder, one JSON file
per image plus `summary.md`. Each scenario runs nginx limited to 1 CPU and 1 GiB with one worker
(a small VPS) in front of an upstream that only answers "ok", so the numbers are nginx's own
cost. The machine is a desktop under Docker, so absolute numbers are rough; the ratios are what
matter.

### Packaging per distro

| | Debian 13 | Rocky 9 (EPEL 9) |
|---|---|---|
| libmodsecurity | `libmodsecurity3t64` 3.0.14, Debian main, security-supported | `libmodsecurity` 3.0.17, EPEL |
| ModSecurity nginx module | `libnginx-mod-http-modsecurity` 1.0.3, needs `nginx-abi-1.26.3-1` (Debian's own nginx) | `nginx-mod-modsecurity` 1.0.4, needs `nginx(abi) = 1.20.1` (Rocky's own nginx) |
| Coraza | not packaged | not packaged |
| CRS | `modsecurity-crs` 3.3.7 (CRS 3) | not in BaseOS, AppStream or EPEL 9 |

- **Neither distro module loads into nginx.org's nginx.** Debian's (and the ndk module it
  depends on) is refused at `nginx -t` ("version 1026003 instead of 1030009"), EPEL's fails to
  `dlopen` (it was built against PCRE1, nginx.org's nginx uses PCRE2: "undefined symbol:
  pcre_malloc"). Both only work with the
  distro's own nginx, which the core adopts when it finds one but does not install itself.
- **The connector builds cleanly against nginx.org's nginx** as a dynamic module: nginx.org
  builds with `--with-compat`, so `./configure --with-compat --add-dynamic-module=...` on the
  matching nginx source (sha256-pinned) and `make modules` give a module nginx loads. On Debian
  and Rocky that takes about 15 seconds once the compiler and the libmodsecurity headers are in.
  The module must match the nginx version exactly, so every nginx upgrade needs a rebuild first.
- **Coraza** needs Go 1.26 or later (neither distro has it, so the official tarball), builds
  libcoraza 1.8.1 (a cgo shared library of 24 MB) and then coraza-nginx 0.23.0 the same
  way as above. Updates come only from rebuilding.

### Behaviour

On all four images, with the three exclusion forms written as phase 1 rules (so they work
wherever the CRS is loaded): rule ids removed on a path prefix (`@beginsWith /api/` with
`ctl:ruleRemoveById`), a path prefix turned off whole (`ctl:ruleEngine=Off`) and a rule id removed
on the whole site (`SecAction` with `ctl:ruleRemoveById`):

- a SQL injection in the query string gets 403 in Block and 200 with one audit entry in Detect
  only, at paranoia 1 and 2;
- it passes on `/api/` where its rule ids are excluded, and on `/webhook/` where the path is
  excluded whole;
- with the rules loaded once at the http level, a site without the WAF next to one with it lets
  the same request through and costs nothing extra (`shared-plain-site-next-to-waf`).

### A broken rule and nginx -t

The core's apply relies on `nginx -t` failing to roll back. A rule with an unbalanced regex:

- **ModSecurity 3.0.17 (Rocky):** `nginx -t` fails with the file, line and "Invalid regular
  expression". Rollback works.
- **ModSecurity 3.0.14 (Debian):** `nginx -t` passes, nginx serves, and the broken rule silently
  never matches. A rule with a bad directive (not a bad regex) does fail `nginx -t`. So a bad
  regex fails open on Debian: the site stays up but one rule is dead.
- **Coraza (both):** `nginx -t` passes, then every worker fails to build its WAF ("failed to
  build loc WAF in worker") and exits with "fatal code 2 and cannot be respawned". The site
  answers nothing and the core's rollback never fires because `nginx -t` said yes.

Runova only writes exclusions (rule ids and plain paths, no regex of ours), so the build adds a
check of its own anyway: after `nginx -t`, the apply asks the new workers for one request on each
WAF site before it calls the change good, and rolls back if they do not answer.

### False alarms by paranoia level

Fifteen requests a normal site gets (an apostrophe in a name, "select ... from" in a search, "one
or two", HTML in a comment or an editor post, a code sample, JSON), in Detect only. Both engines
flag exactly the same rules:

- **Paranoia 1:** 1 of 15 (an editor post with `<iframe>`-like HTML, rule 941160).
- **Paranoia 2:** 8 of 15, including the apostrophe in a name (932240), a search containing
  "select ... from" (942260), the phrase "one or two" (942390), a comment with a link or bold
  text, and a JSON report. In Block at paranoia 2 the plain query-string load test got 403 on
  every request.

### Memory

PSS of the nginx processes, one worker, idle after the first request (MiB):

| Scenario | Debian ModSecurity | Rocky ModSecurity | Debian Coraza | Rocky Coraza |
|---|---|---|---|---|
| No WAF | 3.9 | 5.5 | 3.6 | 5.5 |
| 1 site, CRS | 46.7 | 45.3 | 58.8 | 59.0 |
| 10 sites, each loading CRS | 362.4 | 335.8 | 89.4 | 91.1 |
| 10 sites, CRS loaded once at http level | 46.9 | 45.4 | 92.0 | 89.7 |
| 1 site, 2 workers | 47.1 | 45.8 | 100.8 | 103.3 |

- ModSecurity's rules cost about 42 MiB, once, shared by every worker (they are parsed in the
  master and the workers inherit them). Loaded per site they cost about 33 MiB per site, so ten
  sites would take a third of a 1 GiB VPS. Loaded once at the http level with the engine off
  there, ten sites cost the same as one.
- Coraza's rules cost about 55 MiB per **worker**: each worker parses its own copy after it
  starts, so a 2-worker server pays twice, and a 4-core VPS four times. Each extra site in a
  worker adds only about 3 MiB.

### Latency and throughput

oha for 10 seconds, concurrency 1, one worker on one CPU; requests per second and the median in
milliseconds. Detect only at paranoia 1 unless it says Block.

| Request | No WAF | Debian ModSecurity | Rocky ModSecurity | Debian Coraza | Rocky Coraza |
|---|---|---|---|---|---|
| GET | 3819 / 0.23 | 420 / 2.1 | 583 / 1.5 | 193 / 2.7 | 188 / 2.6 |
| GET with a query | 3107 / 0.29 | 444 / 2.1 | 401 / 2.3 | 111 / 5.7 | 121 / 4.8 |
| 1 KiB form POST | 1067 / 0.70 | 289 / 3.2 | 332 / 2.9 | 27 / 35 | 26 / 35 |
| 16 KiB form POST | 652 / 1.3 | 70 / 13 | 30 / 32 | 2.2 / 443 | 2.1 / 474 |
| 16 KiB form POST, Block, paranoia 2 | | 32 / 27 | 15 / 63 | 2.9 / 331 | 3.0 / 327 |

(The "No WAF" column is Debian's run; Rocky's is in the same range.)

- The CRS adds about 2 ms of CPU to an ordinary request with either engine. On one core that caps
  a WAF site at a few hundred requests a second, which is plenty for the small sites Runova runs
  but worth saying in the UI ("adds about 2 ms to each request").
- Coraza is 10 to 30 times slower than ModSecurity on form posts: a 16 KiB post takes about
  0.4 s of CPU, so a handful of large posts a second would saturate a core.
- Paranoia 2 makes a form post 2 to 6 times more expensive on ModSecurity.
- `nginx -t` takes 0.2 to 1 s with the rules loaded once (2.3 s with ten per-site copies on
  ModSecurity, 4 s on one Coraza run), which every apply pays.

### The audit log

Both engines write one JSON object per line (`SecAuditLogFormat JSON`, `SecAuditLogType Serial`),
only for requests that tripped a rule (`SecAuditEngine RelevantOnly`).

- **ModSecurity** gives each message a structured `details.ruleId`, `data`, `severity`, `tags`
  and `file`, plus the response code and whether the request was interrupted. With the rules
  loaded once, every site writes to the http level's log, so the site goes into
  `modsecurity_transaction_id` (`site-<request id>`) and the parser reads it from `unique_id`.
- **Coraza** writes the rule id only inside a free-text `error_message`
  (`[id "942100"] [msg "..."]`), lower-cases header names and keeps no response code.
- **Hostile content:** a request whose User-Agent holds `"},{"ruleId":"1"}`, control bytes,
  ANSI escapes and invalid UTF-8. All engines escape the JSON breakers correctly. Debian's
  ModSecurity writes the invalid bytes raw, so the line is not valid UTF-8 and parses only after
  replacing them; Rocky's ModSecurity writes `\xff`-style text; Coraza writes U+FFFD. The parser
  has to read bytes, replace invalid UTF-8, cap line length and field sizes, and treat every
  field (URI, headers, matched data) as hostile text that is shown, never interpreted.
- ModSecurity opens the audit log in the root master; Coraza opens it in each worker as the
  nginx user, so the folder's ownership differs per engine.

### Updates

- **libmodsecurity:** from Debian main and EPEL 9 with their security updates, through the
  server's normal upgrades.
- **The connector module:** has to be rebuilt for every nginx version. nginx.org ships bug-fix
  and security releases of stable several times a year, and the server's unattended upgrades would
  install them: a new nginx with the old module fails to start. So while a site uses the WAF the
  core holds the nginx package (`apt-mark hold`, `dnf versionlock`) and Runova's own nginx
  update builds the matching module first, then upgrades both.
- **CRS:** Debian's package is CRS 3.3.7 (CRS 4 has been out since 2024 and the CRS 3 line only
  gets critical fixes). CRS 4 releases come every month or two, are signed with the CRS GPG key,
  and some change `crs-setup.conf` or rename rules, so dropping a new one in unattended is not
  safe. Runova pins one CRS release in the core, checks its sha256 and signature at install,
  and moves to a new one with a core release after the system tests pass.
- **Coraza:** no packages; every libcoraza or connector fix means rebuilding Go code on the
  server or shipping binaries, and a Go toolchain update for security fixes in Go itself.

## Recommendation

1. **ModSecurity v3, not Coraza.** On Coraza a broken rule passes `nginx -t` and then takes the
   site down, its rules cost a copy per worker, form posts are 10 to 30 times slower, the audit
   log hides rule ids in free text, and nothing packages it. ModSecurity's library is in Debian
   main and EPEL with security updates, its audit log is structured, and its cost is about 2 ms a
   request.
2. **Load the CRS once at the http level** with `modsecurity off` there, and let each WAF site
   turn the engine on and add only its mode, paranoia level and exclusions. Sites with the WAF
   off (and the core's own site) pay nothing; ten WAF sites cost the same as one.
3. **Paranoia 1 by default, 2 only when chosen**, with a warning: at level 2 more than half the
   normal requests were flagged.
4. **New sites Off; turning it on starts in Detect only**, suggesting a week before Block, and
   the Block switch warns when recent detections look like normal traffic.
5. **CRS pinned and shipped by Runova**, checked by sha256 and signature, updated with core
   releases.
6. **The nginx module** has to be compiled for the exact nginx on the server; how is the
   user's call (Q003): built and signed in Runova's CI, built on the server, or built in a
   throwaway container.

## Design (as built)

D026 records the decisions. In short:

- **Model:** `SiteSettings.Firewall` in the site's settings JSON (no table, no migration): mode
  Off, DetectOnly or Block, paranoia 1 or 2, and up to 100 exclusions, each a CRS rule id, a path
  prefix, or both. Mapperly maps it both ways (`SiteMapping`), with tests. A site saved before is
  Off, and Block is refused unless the site is saved in Detect only or Block already.
- **Validation and rendering:** `NginxValidator.ValidateFirewall` refuses an unknown mode,
  paranoia other than 1 or 2, rule ids outside 911000 to 944999 and 950000 to 956999, paths that
  are not plain absolute paths, duplicates, a redirect or core site, and a mode other than Off
  while the server has no firewall installed. The renderer loads the CRS once at the http level
  with the engine off and gives each firewall site `modsecurity on`, its own `waf/<site>.conf`
  (engine mode, paranoia, one phase 1 `ctl:` rule per exclusion) and a transaction id starting
  with the site id. Let's Encrypt's challenge location turns it off. Every change goes through
  `nginx -t` and rollback as before.
- **Installing:** the `WafInstall` job (`WafSetup`) needs nginx managed by Runova and a Debian or
  RHEL family system. It installs libmodsecurity, gets the module (the distribution's package for
  a distribution nginx; built for nginx.org's nginx from nginx.org's signed source package, in a
  throwaway container when Docker is there, on the server otherwise, with the build packages
  removed again), writes the CRS from its pinned release, wires `module.conf` into nginx.conf
  (put back if `nginx -t` refuses it), relabels for SELinux and holds nginx.
- **Audit log:** `FirewallAuditParser` reads ModSecurity's JSON lines strictly (size caps, the
  site from `unique_id`, controls and bidi characters replaced); `FirewallAuditLog` follows the
  file and truncates it past 16 MiB. The traffic tailer turns findings over the blocking score
  into `AttackKind.Firewall` hits (alert `WebFirewall`: a notice in Detect only, a warning once it
  refuses requests). Only refused requests count for auto-block. Each kept request carries the
  rules it tripped and whether it was refused.
- **Findings for the editor:** `GetWafFindings(site)` groups the site's Firewall requests of the
  last 7 days that were let through by rule and path, and counts those that look like normal
  visitors (no other attack kind from the address, a 2xx or 3xx answer, one rule).
- **Hub:** `GetWafStatus` and `GetWafFindings` for every role, `InstallWaf` for Admins.
- **Desktop:** a "Firewall for requests" section in a site's Security tab: install, the three
  modes with one sentence each (Block closed until Detect only is saved), the paranoia level,
  "Would have been blocked" with "Allow this here", whose dialog previews the exclusion in words
  and as the rule the core writes before it is added, the exclusions list, and a warning before
  Block when visitors who look normal tripped it. Mobile apps name the new kind.
- **DevHost:** `/dev/sites/waf` writes audit lines in ModSecurity's shape for the e2e
  (`deployWaf.e2e.ts`: install, Detect only, the list, an exclusion, Block).
- **System tests:** `NginxFirewallSystemTests` on Debian 13 and Rocky 9 install the firewall
  with the core's own code on nginx.org nginx (the on-server build) and check Block (403),
  Detect only (200 and an audit entry the core parses) and an excluded path (200, while another
  path still gets 403).

### Limits found while building

- A site's own rules run after the CRS's phase 1 rules, since ModSecurity-nginx appends the
  server's rules to the http level's. So at Strict, the few paranoia 2 rules the CRS runs in
  phase 1 (some protocol checks) are still skipped, while those in phase 2 and later, where the
  injection rules are, do run. Likewise an exclusion by rule id has no effect on a rule that runs
  in phase 1; the CRS's injection rules run in phase 2, and an exclusion of a whole path turns the
  engine off before anything is decided in phase 2. Loading per-site settings before the CRS would
  need the CRS per server block, at several MB of memory per site (see Memory above).
- A line written to the audit log between the core's last read and the truncate past 16 MiB can
  be lost. At that size that is a rare, single finding.
- Findings are read with attack detection, so a site left out of traffic, or a server with
  detection off, shows none.
- A kept attack event holds up to 25 requests, so the counts in "Would have been blocked" are of
  the kept requests, not every request.

## Not in this epic

- Custom rule sets beyond CRS and its exclusions.
- A WAF in front of the core's own API.
- Coraza, unless ModSecurity stops being maintained.
