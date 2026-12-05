# E127 Web shell detection and scripts in upload folders

Milestone: standalone (Deploy, Mobile). Depends on: E110 (attack detection), E126 (attack
details), E10 (nginx websites), E111 (traffic on the phone). Task: T030.

## Goal

The core notices when someone looks for a web shell on a site (a script dropped in an upload
folder, a known shell's file name, a command passed in the query) and says so. A miss (403, 404)
is an attempt, counted like a scan. A shell path that answers 2xx almost always means the site is
compromised, so one such answer raises its own Critical alert at once. Each site can also tell
nginx to refuse scripts in its upload folders, so a shell that does get uploaded never runs.

## Design

- **Signals.** A pure, table-driven matcher (`Traffic/ShellSignals.cs`) looks at the path as
  written and as served (decoded, slashes merged, dot segments resolved, then decoded once more
  for double encoding), lowercase:
  1. a known shell's file name (c99, r57, wso, b374k, alfa, indoxploit and more, plus shell, cmd,
     webshell and backdoor) with a script extension;
  2. a script extension (php, php3 to php8, phtml, phar, pht, phps, asp, aspx, ashx, asmx, jsp,
     jspx, cgi, pl, py, sh), also followed by `/more`, under an upload folder;
  3. a command parameter (`cmd`, `command`, `exec`, `execute`, `shell`, `c`) whose value looks
     like a shell command: its first word is a command (id, whoami, uname, ls, cat, wget, curl and
     so on) or it carries `;`, `|`, a backtick or `$(`. So `?c=1` and `/c=1` stay quiet, and so do
     `/uploads/photo.jpg` and `/blog/shell-companies`.
- **Upload folders.** `/wp-content/uploads/`, `/uploads/`, `/upload/`, `/files/`, `/images/`,
  `/media/`, `/assets/uploads/`, `/sites/default/files/`. One list, used by the detector and by the
  nginx rule.
- **Attempts.** A shell signal on a request that did not answer 2xx counts in a sliding window per
  site and address: 5 in 10 minutes by default (`ShellAttempts`, `ShellWindowMinutes`), the same
  way as injection probes. Over it, the address is flagged as `AttackKind.Shell` and
  `AlertKind.WebShell` opens: Warning, Critical at five addresses or ten times the threshold, ten
  quiet minutes resolve it.
- **Answered.** A shell signal that answered 2xx skips the window: it is a hit at once, marked
  answered, and opens `AlertKind.WebShellAnswered` (always Critical) for the site, resource
  `site:<id>`. It is a separate alert from the attempts one, with its own attack event. It is
  raised again only when another path answers (one alert per site, de-duplicated by path) and
  resolves after 24 quiet hours, not ten minutes, so a compromise does not vanish from the inbox on
  its own. Acknowledge works as for any alert.
- **Auto-block.** Shell is one of the kinds an Owner can pick. A new setup offers it with the
  others; a saved choice is kept as it is. Answered hits are offered too.
- **Upload scripts switch.** `SiteSettings.BlockUploadScripts`, a `bool?` that is off unless set
  (old saved sites read it as off, since settings are stored as JSON). On, every server block of the site (port 80,
  443, the tunnel) gets, before any other location and before the custom snippet,
  `location ~* ^/(?:<upload folders>)/.*\.(?:<script extensions>)(?:/|$) { return 403; }`. nginx
  checks regex locations in the order they appear, before falling back to the longest prefix
  match, so this wins over `location /` and over a PHP location in the snippet. It is refused for a
  redirect site and the core's own site, and goes through the usual validate, `nginx -t` and
  rollback path.
- **WordPress.** `SiteInfo.WordPress` is true when the upstream's service label says WordPress (the
  App Store names it after the app and service), or the service of a running app revision that
  publishes the site's port is named after WordPress. The desktop suggests the switch for those
  sites.

## Tasks

- [x] T1 Signals, detector window and answered hits; tests.
- [x] T2 Contracts, thresholds migration, monitor alerts and auto-block; tests.
- [x] T3 Telegram titles; DevHost seed kind `shell`.
- [x] T4 nginx switch: model, validator, renderer, golden and system test; WordPress flag.
- [x] T5 Desktop: kind label and colour, settings, details banner, alert titles and routing, site
  switch; tests.
- [x] T6 Phone: kind words, explanation, colours; tests.
- [x] T7 End to end on the DevHost; help.

## Acceptance criteria

- AC1 Every signal is recognised in plain, URL-encoded, double-encoded, mixed-case, double-slash
  and dot-segment forms; `/uploads/photo.jpg`, `/blog/shell-companies` and `/c=1` are not.
- AC2 Misses count toward the attempts window; one 2xx raises the Critical answered alert,
  separate from the attempts alert.
- AC3 Shell can be auto-blocked.
- AC4 With the switch on, a `.php` under `/uploads/` gets 403, a `.jpg` and a `.pdf` are served.
- AC5 The Security card, attack details (red banner with the path and what to do now), Telegram,
  desktop alerts and the phone name the new kinds.

## Desktop notes

- The kind is "Shell upload attempts" with its own chart colour. The answered alert's inbox entry
  routes to `/deploy?...&panel=security&attack=shell`, and the Security card opens the site's
  newest shell attack. Its details show a red banner for an answered shell: the paths that answered
  and what to do now (block the address, open the file in Files, turn on "Block scripts in upload
  folders", check the site's files).
- The switch is in the site editor's Security tab, with a suggestion for WordPress sites.
- The Security card opens the newest attack of the kind the route names once one is listed, so an
  alert that arrives while the card already shows an older list still opens its attack.

## Phone notes

- The core's words for the kind are "web shell attempts", with its own explanation. An answered shell
  replaces the answered-probes warning with "A web shell answered: <site> may be compromised..." and
  the paths. The kind's colour is `severityLow` (teal) on Android and iOS, the one slot no other kind
  uses there.
