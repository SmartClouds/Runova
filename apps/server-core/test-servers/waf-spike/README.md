# WAF spike (T041)

A reproducible measurement of what a web application firewall costs the nginx the core installs,
for the spike in `docs/epics/136-web-application-firewall.md`. It compares ModSecurity v3 (with
the ModSecurity-nginx connector) and Coraza (libcoraza with the coraza-nginx connector), both
running the OWASP Core Rule Set, on Debian 13 and Rocky Linux 9. Never shipped.

## What is in here

- `Dockerfile.<distro>-<engine>`: each builds on the nginx -t harness image of its distro
  (`../nginx-debian-13`, `../nginx-rocky-9`: nginx.org stable, wired like the core's install),
  compiles the connector as a dynamic module against that exact nginx version (`--with-compat`)
  and adds the Core Rule Set. The ModSecurity images take libmodsecurity from the distro (Debian
  main, EPEL 9) and also try the distro's own nginx module in the nginx.org nginx, keeping what
  nginx said in `/spike/distro-module/`. The Coraza images build libcoraza with Go.
- `sources.sh`, `coraza-build.sh`, `crs.sh`: downloads, all pinned by sha256.
- `modsecurity.conf`, `coraza.conf`: engine settings from each project's recommended file, kept
  as close as the engines allow.
- `entrypoint.sh`: lets a scenario replace `worker_processes`/`load_module` and the sites.
- `measure.py`: runs every scenario and writes `results/`.

## Run it

```sh
# The harness base images (the system tests build them too).
docker build -t runova-nginx-harness:debian-13 ../nginx-debian-13
docker build -t runova-nginx-harness:rocky-9 ../nginx-rocky-9
for v in debian-13-modsecurity rocky-9-modsecurity debian-13-coraza rocky-9-coraza; do
  docker build -f Dockerfile.$v -t runova-waf-spike:$v .
done
python -I measure.py            # about an hour; --quick and --seconds 5 for a fast pass
```

`sources.sh` pins the sha256 of each nginx version it knows. When nginx.org has moved on, add
the new version's line there first.

## What it measures

Each scenario runs nginx limited to 1 CPU and 1 GiB with one worker (a small VPS), behind an
nginx upstream that answers "ok", so the numbers are nginx's own cost:

- **Behaviour**: a SQL injection gets 403 in Block and 200 with an audit entry in Detect only; it
  passes on `/api/` (rule ids excluded on a path) and on `/webhook/` (the path excluded whole).
- **Normal requests flagged**: 15 requests a normal site gets (an apostrophe in a name, "select
  ... from" in a search, HTML in a comment or an editor post, JSON) in Detect only at paranoia 1
  and 2, with the rules each one tripped.
- **nginx -t**: seconds to parse the configuration with the rules, which every apply and reload
  pays.
- **Memory**: PSS and RSS of the nginx processes, and the container's memory, idle and after
  load; also with 10 sites each loading the rules, and with 2 workers.
- **Latency and throughput**: oha for 10 seconds per run: a plain GET, a GET with a query string
  and a 16 KiB form POST, at concurrency 1 and 16, with no WAF, Detect only at paranoia 1, and
  Block at paranoia 1 and 2.
