---
id: D026
title: The web application firewall is ModSecurity with the CRS loaded once, settings in the site's JSON, findings as a Firewall attack kind
status: accepted
task: T041
---

## Context

The user approved the T041 spike (Q003) as written, with option 3 for the nginx module: built in a
throwaway container when Docker is installed, and on the server itself otherwise. The spike's
findings are in E136.

## Decision

- **Engine:** ModSecurity v3 (libmodsecurity from the distribution: Debian and Ubuntu
  `libmodsecurity3t64`, EPEL 9 `libmodsecurity`), the ModSecurity-nginx connector 1.0.4 and the
  OWASP CRS 4.31.0, both pinned by sha256 in the core. The sha256 pin of a fixed release is what
  the core trusts; it is stronger than checking the CRS signature, which adds nothing once the
  hash is fixed.
- **The module:** an adopted distribution nginx gets the distribution's module package. nginx.org's
  nginx gets the connector compiled against its exact version, from nginx.org's own signed source
  package (`apt-get source` from deb-src on the nginx.org repository, `dnf download --source` from
  its SRPMS with `rpm -K`), so no per-version hash is needed: the nginx.org key the core already
  pins vouches for it. With Docker, the build runs in a throwaway container of the same
  distribution and release (`docker run --rm`); without it, on the server, and the build packages
  it installed are removed again. The core holds the nginx package while the module is installed
  (`apt-mark hold`, `dnf versionlock`). Installing again rebuilds for the nginx that is there.
- **Files outside the releases** (`/etc/nginx/runova/waf/`, written by the installer):
  `module.conf` (`load_module`, included from the top of nginx.conf), `engine.conf`, `crs/` and
  `rules.conf` (engine settings, the audit log, crs-setup and the rules, DetectionOnly).
- **Rendering:** when any site has the firewall on, http.conf gets `modsecurity off;` and
  `modsecurity_rules_file .../waf/rules.conf;` once. Each server block of a firewall site that
  serves the app gets `modsecurity on;`, its own rules file from the release
  (`waf/<site>.conf`: the mode, the paranoia level and the exclusions) and
  `modsecurity_transaction_id "<site>-$request_id"`. ACME challenge locations turn it off.
- **Settings** live in the site's settings JSON (`SiteSettings.Firewall`: mode Off, DetectOnly or
  Block, paranoia 1 or 2, exclusions), so there is no new table for them. A site saved before is
  Off. A site may only go to Block from Detect only. Exclusions are a CRS rule id on the whole
  site, a rule id under a path prefix, or a whole path prefix; ids are 6 digits in the CRS ranges,
  paths are absolute, plain, at most 200 characters, with no `..`, quotes, spaces or controls.
  Rule ids 1000 to 1999 are the site's own (generated) rules.
- **The audit log** is `/var/log/nginx/runova-waf.audit` (not `*.log`, so nginx's logrotate leaves
  it alone; ModSecurity would keep writing to the rotated file). The core reads it as bytes with a
  strict parser and truncates it once it has read past 16 MiB.
- **Findings** are attack events of a new kind, `AttackKind.Firewall`, with alert kind
  `WebFirewall`. Only entries over the blocking score (rule 949110 fired, or refused) become
  findings; single rule hits under the threshold are ignored. The requests an event keeps carry
  the rule ids and messages and whether the firewall refused the request (`Blocked`, null on
  other kinds and from older cores). The "Would have been blocked" list groups the Detect only
  requests of the site's recent Firewall events by rule and path.
- **Auto-block** takes Firewall hits only when the firewall refused the request, so Detect only
  never blocks anyone. The default kinds for a new server include `firewall`; a server set up
  before keeps its kinds.

## Consequences

- Turning the firewall on for a site needs the install job first; saving a mode other than Off
  is refused until the server has it.
- An nginx upgrade outside Runova is held back; to move nginx on, the person installs the
  firewall again after upgrading, which builds the module for the new version.
- Mobile apps and the desktop name the new attack kind.
- The site's rules come after the CRS's phase 1 rules (E136, Limits found while building).
