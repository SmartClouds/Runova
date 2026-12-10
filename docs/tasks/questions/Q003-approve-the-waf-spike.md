---
id: Q003
title: Do you approve the WAF spike's recommendation, and how should the nginx module be built?
status: answered
task: T041
---

## Question

The spike for T041 is in `docs/epics/136-web-application-firewall.md` (Spike and
Recommendation), with the numbers in `apps/server-core/test-servers/waf-spike/results/`. The task
may not start building until you approve it. In short:

- **Engine: ModSecurity v3, not Coraza.** On the nginx.org nginx the core installs, Coraza parses
  its rules in each worker after `nginx -t` has passed: a rule it cannot compile passes
  `nginx -t` and then kills every worker, so the site goes down and the core's rollback never
  fires. Its rules cost about 55 MiB per worker, form posts are 10 to 30 times slower than with
  ModSecurity, its audit log hides rule ids in free text, and nothing packages it on Debian or
  Rocky. libmodsecurity comes from Debian main and EPEL 9 with their security updates. (On Debian,
  ModSecurity 3.0.14 lets a rule with a broken regex through `nginx -t` too, but the site stays
  up and that rule simply never matches; Runova writes no regex of its own, and the build adds a
  check that each WAF site answers after a reload.)
- **Cost:** the Core Rule Set adds about 2 ms of CPU to each request on a WAF site, and about
  42 MiB of memory for the whole server.
- **The rules load once for the whole server** (http level, engine off there), and each site only
  adds its mode, paranoia level and exclusions. Loading them per site costs about 33 MiB a site
  (ten sites: 360 MiB); loaded once, ten sites cost the same as one, and sites with the WAF off
  pay nothing.
- **Paranoia level 1 by default**, 2 only when asked: at level 2 eight of fifteen normal requests
  were flagged (an apostrophe in a name, "one or two", a search with "select ... from"), and
  Block refused a plain query string.
- **The Core Rule Set is pinned and shipped by Runova** (the release tarball, sha256 and the CRS
  signature checked), updated with core releases after the tests pass. Debian packages only CRS
  3.3.7, and CRS 4 releases can change setup formats.

Neither Debian's nor EPEL's ModSecurity module loads into nginx.org's nginx (Debian's is built for
nginx 1.26, EPEL's for 1.20 with PCRE1), so the connector has to be compiled against the exact
nginx version on the server, and compiled again whenever nginx is updated. Which way do you want?

1. **Runova builds it** in CI for each supported distro and nginx.org version, signs it, and the
   core downloads it and checks the signature against a key pinned in the core. Nothing is
   compiled on the servers; needs a build job and a place to publish, and an nginx.org release is
   only installable once its module is built. Does not cover an adopted distro nginx.
2. **The core builds it on the server** (about 15 seconds of compiling once the build packages are
   there): installs the compiler and dev packages, builds, then removes them again. Works for any
   nginx, including an adopted one; leaves a compiler on the server for the minute it runs, and
   costs a few hundred MB of downloads each time.
3. **The core builds it in a throwaway container** when Docker is installed (the same steps as
   option 2, nothing left on the host), falling back to option 2 otherwise.

Whichever you pick, the core holds the nginx package (apt-mark hold, dnf versionlock) while a site
uses the WAF, so an unattended upgrade cannot leave nginx with a module it refuses to load; the
app's nginx update builds the matching module first, then upgrades both.

Please answer: approve or not (and anything to change), and 1, 2 or 3.

## Answer

Approved as written, option 3 (2026-12-10): the core builds the module in a throwaway container
when Docker is installed, and on the server itself otherwise.
