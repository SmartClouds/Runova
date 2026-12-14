# Deploy: delivery roadmap

This roadmap covers the **Deploy** section of Runova and the **Runova Server Core** that it
talks to. Deploy is an aaPanel-style server panel with one big difference: nothing is served on the
web. A small service (the core) is installed on each server, and every screen lives in the desktop
app.

The work is split into epics under [`docs/epics/`](epics/). Each epic is a vertical slice: server
core, desktop main process, UI and tests together, so `master` stays releasable after every one.
Progress is tracked in [`DELIVERY_STATUS.md`](DELIVERY_STATUS.md) and risks in
[`RISKS.md`](RISKS.md).

## Working rules

- **Test-driven.** Every task starts with a failing test that fails for the right reason, then the
  code that makes it pass, then cleanup. No test is skipped, weakened or deleted to get green.
- **Straight on `master`.** No feature branch. One commit per epic, pushed once every gate passes.
  The body of each epic's final commit carries `[e2e]` so CI runs the end-to-end matrix.
- **TypeScript 7** for everything in the desktop app and `packages/core` (the repo already uses
  `typescript@7.0.2` with the native `tsc`).
- **.NET 10** for the core, latest stable packages, versions pinned centrally.
- **No packages from Chinese authors or repackagers.** Prefer the upstream vendor's own package, or
  write the small piece in-house (this is why `.dockerignore` matching is ours).
- **Model names** only in `packages/core/src/models/catalog.ts`.
- **Copy and docs** never use the em dash character.
- **UI rules:** shimmer per card while loading (a full-page overlay only on cold start),
  `SimpleTooltip` instead of the native `title` attribute, `confirmDialog` for anything
  destructive, status never shown by color alone, reduced motion respected.

## Architecture

```
Desktop (Electron, TS 7)                                   Server (Linux + systemd)
renderer  Deploy section (React)                           runova-core  (.NET 10, root, unix socket)
   |  window.runova.deploy* (IPC, zod-validated)            SignalR /hubs/core (typed API + streams)
main      deploy/connection  ssh2 pool --streamlocal--> sshd ---> /run/runova-core/core.sock
          typed hub client (TypedSignalR) + small REST client, both over the SSH channel
          deploy/bootstrap   install/upgrade/repair via SSH exec + SFTP
          deploy/cloudflare  official SDK                      EF Core + SQLite, Identity, Data Protection
          deploy/assistant   shared AI loop -> StreamExec      Docker API + compose CLI, nginx, ACME,
          deploy/watcher     alerts -> inbox + OS toast        ufw|firewalld, apt|dnf, journald, SELinux
```

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Core location | `apps/server-core` (.NET solution, no package.json, so pnpm ignores it) | Monorepo; the name avoids clashing with `packages/core` |
| Transport | The core listens on a Unix socket `/run/runova-core/core.sock` (0660, group `runova`; the installer adds the SSH user to the group). The app reaches it through an in-process SSH tunnel: `ssh2` `openssh_forwardOutStreamLocal`, or, when sshd disables forwarding, an exec channel running `runova-core bridge` (stdio to the socket). Either channel goes through one socket-shim Duplex behind a custom `http.Agent#createConnection` shared by `node:http` REST, `ws` and the SignalR client. No local listening port. Direct TLS with mTLS arrives in E16, and the core behind its own domain in nginx (still checking the device certificate) in E44 | Zero open ports; OS permissions stop other local users and nginx before any HTTP parsing; no DNS rebinding surface |
| API style | WebSocket first: one SignalR hub (`/hubs/core`, JSON protocol) carries every request/response call and every stream (metrics, stats, logs, jobs, exec, container console, alerts) through typed `ICoreHub` and `ICoreHubReceiver` interfaces. REST minimal APIs remain only for anonymous health, sign-in (challenge, login, renew) and large uploads. JSON uses camelCase, omits nulls and writes enums as camelCase strings, so the wire matches the generated types | One protocol, typed end to end; streaming and reconnect built in |
| Identity | ASP.NET Core Identity on EF Core SQLite (users, password hashes, TOTP 2FA, recovery codes, lockout); custom auth endpoints only (no public `/register`); deny-by-default authorization fallback policy; 15-minute access tokens; roles Owner, Admin, Operator, Viewer | The password lives in the core's SQLite; no open sign-up surface |
| Device enrollment | The desktop generates a P-256 device key (private half sealed with `safeStorage`). The installer pipes the public key and the owner password over SSH **stdin** to `runova-core admin create-owner` and `enroll-device` (never argv). Login is a signed server challenge plus password (and TOTP); renewal is a fresh signed challenge, so no refresh secret exists anywhere. Break-glass over SSH: `admin revoke-all`, `admin reset-password` | Nothing bearer-like to intercept or replay; a copied token dies in 15 minutes; the same key later backs mTLS and command approvals |
| Privileges | The core runs as root under systemd with the hardening options that do not break its job; exposure is contained by the socket, auth, roles and a full audit trail | It administers Docker, nginx, packages and the firewall and offers root exec to the AI, so a helper split adds complexity without a real boundary |
| Platforms | Debian family (Ubuntu 22.04/24.04/26.04, Debian 12/13: apt, ufw, AppArmor) and RHEL family (RHEL, Rocky, Alma 9/10, CentOS Stream 9/10: dnf, firewalld, SELinux), x64 and arm64, behind `IPackageManager`, `IFirewallBackend` and `ISecurityModule` | Both families from day one; pluggable keeps later distros cheap |
| Docker | `Docker.DotNet.Enhanced` 4.3.x (the Testcontainers fork, Engine API 29) over `/var/run/docker.sock`; the `docker compose` CLI for stacks (argument lists only, never shell strings). Docker Engine from `download.docker.com` with the GPG fingerprint pinned | Maintained client; compose has no Engine API |
| Compose apply | The app uploads compose, the rendered `.env` and an optional build-context tarball; the core keeps revisions and writes an override file that replaces proxied services' ports with `127.0.0.1` bindings using compose's `!override` tag (a plain override appends, which would keep the public binding) | Published ports bypass the host firewall; user files stay untouched |
| Container exposure | Controlled at publish time instead of in `DOCKER-USER` (which conflicts with firewalld's docker zone and does not exist under Docker's nftables backend). Runova stacks bind to loopback by default; anything public goes through nginx (HTTP sites, or `stream` TCP/UDP proxies with optional IP allowlists), where the host firewall applies. An exposure inventory flags containers still publishing on `0.0.0.0` or `::` and offers a one-click "make private" redeploy | Works the same on every firewall backend, no third-party scripts |
| TLS certificates | In-house ACME v2 client (RFC 8555 plus ARI, RFC 9773) on BCL crypto, tested against Let's Encrypt's Pebble; HTTP-01 through an nginx webroot, optional DNS-01 through a zone-scoped Cloudflare token; Cloudflare Origin CA and uploaded certificates as alternatives | .NET ACME libraries are stale or were only just revived; Let's Encrypt is moving to 45-day certificates and recommends ARI for renewal timing |
| Cloudflare | Desktop main process with the official `cloudflare` SDK 7.x; the token sits in the existing `SecretEnvelope`, its permissions are checked and shown, and the app guides the user to a minimally scoped token. A server only receives a separate zone-scoped `DNS:Edit` token when the user opts into DNS-01. Proxied sites can be locked to Cloudflare: the firewall allows 80/443 only from Cloudflare's published ranges (refreshed daily), nginx restores the real client IP, and Authenticated Origin Pulls are optional | Zones are account-level; the broad token stays off servers; origin bypass is blocked |
| Private registries | Default: a packages-only GitHub token (a classic PAT with just `read:packages`; the app opens GitHub's new-token page pre-filled and verifies `X-OAuth-Scopes`), kept in the app's secret envelope. The `gh` sign-in token is allowed only after an explicit warning, because it carries repo and workflow scopes. Either way the token travels per deploy into a tmpfs `DOCKER_CONFIG` that is wiped in a `finally`; an optional stored credential (Data Protection encrypted) covers unattended pulls | A compromised server must not become a compromised GitHub account |
| Firewall | ufw (Debian family, `IPV6=yes`) or firewalld (RHEL family) backend; an SSH lockout guard using `sshd -T` plus the live `SSH_CONNECTION` port; "apply, confirm over a new SSH connection, or roll back", where the rollback is a transient systemd timer so it fires even if the core dies | Safety first |
| Deploy AI | Reuse the SSH AI loop (`apps/desktop/src/main/agents/sshTaskRunner.ts`): the same RUN/FINISHED/NEEDS_INPUT protocol, approval flow, and CLI or Settings-provider choice. The loop gets a pluggable command executor, and a new executor runs through the core's `StreamExec` hub stream. Deploy modes: "approve every command" (default) and "auto-run diagnostics", where only a strict read-only allowlist (a single simple command without shell metacharacters, such as `docker ps`, `docker logs`, `docker inspect`, `systemctl status`, `journalctl`, `df`, `free`, `ss -tlnp`) runs unattended. There is no fully autonomous mode, because pattern blocklists can be bypassed with base64 or eval. The core itself refuses any non-allowlisted AI command unless it carries a device-signed approval over the exact command text and a nonce. Output is redacted (stack env values, token shapes) before it reaches the model, and logs enter prompts as delimited untrusted data | Proven UX; exit codes come back directly; prompt injection from logs cannot run anything destructive unattended |
| Protocol types | Tapper and TypedSignalR.Client.TypeScript (pinned local dotnet tool) generate the TypeScript DTO types and a typed hub client straight from the C# contracts into `apps/desktop/src/shared/deploy/protocol/generated/` (Bundler resolution, because the generator emits extensionless imports). CI regenerates and fails on any diff. OpenAPI generators were rejected: `openapi-typescript` and `@hey-api/openapi-ts` need the TypeScript 5 compiler API, which TypeScript 7 does not ship, and Kiota's TypeScript models make every field optional | One source of truth across C# and TypeScript, strict types, TS 7 only |
| WordPress sites (E19) | A plugin, Runova Connector, installed from wp-admin; paired with a one-time key (15 minutes, read or write) that carries the site's Ed25519 public key; every request signed by a per-site desktop key (sealed with the Servers vault) over a canonical string with the bundle's hash, a timestamp and a nonce; every reply signed by the site key. One wire format for every call: `POST multipart/form-data` with `rn_auth` and a gzip `bundle`, over `/wp-json/`, `?rest_route=` or admin-ajax. Plain HTTP only by a per-site opt-in | Many WordPress sites have no SSH or FTP; Ed25519 works on any WordPress through its bundled `sodium_compat`; the wire format survives header-stripping hosts and firewalls that flag PHP in request bodies |
| WordPress deploys (E19) | Staged in a data folder the web server never serves, PHP syntax checked with `token_get_all(TOKEN_PARSE)`, every touched file snapshotted, applied with temp files and renames, health checked against a baseline, rolled back on failure. A guard mu-plugin rolls back at a deadline or on a fatal error in a changed file and answers rescue routes before other plugins load; `rescue.php` is the last resort | A deploy must never leave a site down with no way back in, since there is no SSH to fix it |
| WordPress exclusions (E19, E21) | The project folder keeps the site's layout and only linked items are walked; a hard deny list (agent folders, anything starting with `.claude` or `.runova`, Runova's own files, agent instruction files, `.mcp.json`, secrets, PHP config, version control) is enforced by the desktop and again by the plugin; a default ignore list, plus what the project's and the item's `.gitignore` name, leaves local clutter out unless the site already has it; the user's `.distignore`, `.runovaignore` and the list saved on the project from the deploy review apply both ways | Agent settings, skills and Runova's files must never reach a site |
| Release | CD builds self-contained single-file `linux-x64` and `linux-arm64` binaries (ReadyToRun, not AOT, since EF Core and Identity need reflection) as tar.gz plus SHA-256. A manifest with the hashes is embedded into the desktop build, so the app only installs a core it can verify. A core update needs no SSH: the app gives the core the release's GitHub address with the size and SHA-256 from its own manifest, and the core downloads it, checks it and switches to it from a transient unit that goes back to the previous release if the new one does not stay up. A server that cannot reach GitHub gets the tarball from the app over the core's own connection (`PUT /api/v1/core/update`), checked the same way. A core older than this, or one the app did not install, is updated over SSH as before (where the server also downloads the release itself when it can). The checksum always comes from the app, never from where the file was fetched | Supply-chain safety without key management |

Versions to pin (re-check when each package is first added): .NET SDK 11.0.1xx, ASP.NET Core, EF
Core and Identity 11.0.0, xunit.v3 4.x on Microsoft.Testing.Platform, Docker.DotNet.Enhanced
4.3.x, Testcontainers 4.x, Verify.XunitV3, TypedSignalR.Client.TypeScript 1.17 (generator and
attributes), Tapper 1.14 (attributes), `@microsoft/signalr` 10.0.x, `cloudflare` 7.x, `yaml`
(eemeli), `tar` (npm's own).

## Website decisions

The public site at runovahq.com (E40W), its API (E41) and the Dashboard's News card (E42) are
specified in [`epics/40-website.md`](epics/40-website.md), [`epics/41-website-api.md`](epics/41-website-api.md),
[`epics/42-dashboard-news.md`](epics/42-dashboard-news.md), the
[API contract](website/api-contract.md) and the [design spec](website/design.md). They were built in
the worktree `../Runova-website` (tasks T002 to T027) and merged into `master` in T028.

| Topic | Decision | Why |
|---|---|---|
| Location | `apps/website/web` (Astro) and `apps/website/api` (.NET 10) in this repository. The site is outside the pnpm workspace (two levels under `apps/`), with its own `biome.json`; root Biome ignores `apps/website/**`. Root `website:*` and `website-api:*` scripts call `scripts/website.mjs` and `scripts/website-api.mjs` | The help articles, screenshots and news types are shared with the desktop app, so one repository keeps them in step |
| Site stack | Astro with `@astrojs/node` in standalone mode run by bun, static routes prerendered, React islands only for what is interactive, MDX for feature pages, Tailwind CSS 4 and shadcn/ui, Pagefind for search | Mostly static content; islands keep JavaScript off above-the-fold content so LCP stays under 2.5 s |
| One origin | Caddy sends `/api/`, `/media/` and `/hangfire` to the API and everything else to the site. Server-side rendering reaches the API on the internal network (`WEBSITE_API_INTERNAL_URL`) | First-party cookies, no CORS, admin pages call `/api/v1` with relative URLs |
| API shape | Minimal APIs under `/api/v1`, plural nouns, problem details on every 4xx and 5xx, ETags from PostgreSQL's `xmin`. `docs/website/api-contract.md` is the source of truth, and `ApiConventionTests` holds the OpenAPI document to it | One contract that the site, the desktop client and outside publishers all read |
| Staff identity | ASP.NET Core Identity on bigint keys, roles Admin and Editor, invitations instead of sign-up, TOTP with recovery codes, a `__Host-` cookie with SameSite=Strict, antiforgery on every cookie write, a deny-by-default fallback policy | Only staff sign in, so there is no public account surface at all |
| Programs that publish | API clients sign each request with HMAC-SHA256 over a canonical string (method, path, query, timestamp, nonce, body hash), with scopes, an IP allowlist, nonces and idempotency keys | A leaked request cannot be replayed or changed, and no long-lived bearer token exists |
| Content safety | Markdown through Markdig without raw HTML, then HtmlSanitizer; uploads sniffed and re-encoded to drop metadata. The desktop sanitizes the news body again with DOMPurify | Neither side trusts the other's cleaning alone |
| Observability | Sentry with PII off and a scrubber for cookies, `Authorization` and `X-Runova-*` headers; OpenTelemetry over OTLP without SQL text; an empty setting turns each off. `compose.test.yaml` adds a telemetry sink that the stack tests search for leaked secrets, and production never gets it | Errors and traces without secrets, checked against real output rather than assumed |
| Background work | Hangfire on PostgreSQL with every recurring job registered in one class, jobs on `TimeProvider` so tests run them directly | Scheduled publishing, nonce and idempotency purges and the release sync in one visible place |
| Dashboard news | The desktop's main process polls `GET /api/v1/news` (30 seconds after start, then every 30 minutes, backing off after failures), caches it with its ETag, and matches technologies against detected tool versions on this machine. The request carries no account, machine id or tool list | A developer learns when a security fix applies to them without telling the server what they run |
| Versions | Latest stable releases, pinned exactly (`bun.lock`, `Directory.Packages.props` with lock files), and the same no-Chinese-publisher rule as the app | Same rules as the rest of the repository |
| Monitoring nodes (E54) | Nodes connect out to one Monitoring Gateway over a WebSocket behind nginx and Cloudflare, with no port opened, and prove on every link that they hold the key of their certificate (a private Node CA, 7 day certificates, the node id only from the certificate); monitor secrets travel sealed to each node's own key. The gateway and the API talk through Wolverine on a RabbitMQ with no published port; the API keeps a Postgres inbox and outbox. A node's results wait in its SQLite outbox until the API itself answered for the batch | Nothing inside the website is open to the internet, a stolen node key runs out within a week, and no result is lost to a broker or an API that is down |
| Online monitors (E55) | A monitor's node, track and last result live on a status row apart from the monitor; a problem the two-sample rule confirms is checked once more from another region before an incident opens; results are stored once by their UUIDv7 and roll up into hours kept for good | A result never spoils someone's edit, one node's bad network does not wake a team, and history stays while raw samples follow the account type |
| Desktop online monitors (E56) | The run mode lives on the synced monitor, and for an online one the app builds its usual result record from the server's data; changes go to the server before the local copy | Every computer skips an online monitor, the Monitoring page kept its shape, and a refused change never leaves the two apart |
| Website Monitoring page (E57) | The page listens on the same notifications hub as the app, with the session cookie and the antiforgery header, and reads the list every 30 seconds while it is away | One live channel for the app and the site, and the page stays right when WebSockets are blocked |
| Payments (E53) | Stripe Checkout in subscription mode for cards and NOWPayments invoices for crypto (prepaid 1, 3 or 12 months), keys in an Admin settings row sealed with Data Protection. Webhooks are verified (Stripe's signature, HMAC-SHA512 over the key-sorted IPN) and recorded by event id in the same save as their effect. A team's projects use the team owner's type | No card data touches our server, crypto needs no recurring billing, a replayed or forged webhook changes nothing, and a member never pays for a team |

## Server core at a glance

- **Install layout:** binary `/opt/runova-core/releases/<version>/runova-core` plus a
  `current` symlink (the previous release is kept for rollback); config
  `/etc/runova-core/core.json` (0600); data `/var/lib/runova-core/` (0700: `core.db`, `keys/`,
  `stacks/`, `sites/`, `acme/`, `jobs/`, `backups/`); logs to journald; unit
  `runova-core.service` with `Restart=on-failure`, `UMask=0077`, `LimitCORE=0`,
  `ProtectKernelModules`, `ProtectKernelLogs`, `ProtectClock`, `LockPersonality` and
  `RuntimeDirectory=runova-core` for the socket.
- **Privileged work** that spawns programs (package operations, Docker and nginx installs, reboot,
  `StreamExec` commands) runs in its own transient unit through `systemd-run --collect`, so it gets
  a normal umask and filesystem view, survives a core restart when it must, and is killed as a
  whole cgroup on cancel or timeout.
- **Persistence:** SQLite in WAL mode behind a single writer queue (`BEGIN IMMEDIATE` with a busy
  timeout) so audit appends can never fork the hash chain; timestamps stored as unix milliseconds;
  live metrics kept in memory ring buffers with periodic downsampled writes.
- **Security baseline** (enforced from E01 on, extended by each epic):
  - Unix socket only, with the stdio bridge as the fallback. No TCP listener exists until the
    opt-in direct TLS mode.
  - Host header allowlist. Any request carrying an `Origin` header is refused, because browsers
    are never clients. No CORS.
  - Kestrel header and body limits, streaming uploads with explicit caps, request timeouts.
  - The peer uid from `SO_PEERCRED` is recorded in the audit trail.
  - Deny-by-default authorization with a named policy on every endpoint and hub method, checked by
    a reflection test.
  - Every input re-validated on the server: IDNA domains, compose project and env-key patterns,
    `$` escaping in `.env`, CR/LF and `;{}`/quote rejection in anything rendered into config.
  - Audit of every mutation, exec line and auth event, append-only and hash-chained.
  - A central redactor seeded with each stack's env values runs before anything is stored or
    streamed.
  - Data Protection for stored secrets. `.env` files, private keys and the database are 0600.
  - `IProcessRunner` with argument lists only. `StreamExec` is the single shell entry point.
  - Tarball extraction rejects absolute paths, `..`, escaping links and device files, and enforces
    entry-count and size caps.
  - Bounded stream channels with backpressure.
  - Supply chain: locked NuGet restore, package source mapping, NuGet audit, pinned GPG
    fingerprints.
- **nginx:** the nginx.org stable repo (GPG pinned) on every distro; one include we own,
  `/etc/nginx/runova/current`, is a symlink to a numbered release directory. Apply renders a new
  release, swaps the symlink, runs `nginx -t`, reloads, or swaps back and reports the parsed
  error. Sites render HTTP-only until their certificate exists. Custom snippets pass a directive
  allowlist parser (no `include`, `load_module`, `*_log` paths, `alias` or `root` outside the site
  directory, `lua`, `perl`) and are Owner-only.
- **RHEL specifics:**
  - Before installing Docker, remove the conflicting podman, buildah and runc packages (with
    confirmation).
  - Run `restorecon` on the core binary.
  - Enable `httpd_can_network_connect` so nginx can reach its upstreams.
  - Use `semanage fcontext` plus `restorecon` for the ACME webroot and the cert directories.
  - Label non-standard listen ports as `http_port_t`.
  - The compose linter warns about bind mounts without `:z`/`:Z` while SELinux is enforcing.

## Desktop at a glance

- **SSH foundation:**
  - `main/ssh/connectConfig.ts` is shared host verification, extracted from `sessionManager.ts`.
  - `SshConnection` adds exec with exit codes and stdin, SFTP, `forwardOut`, stream-local
    forwarding and keepalive.
  - A pool keeps one connection per server.
  - sudo passwords are piped through stdin, never argv.
  - An explicit host-key-changed prompt replaces the broken "re-save to trust" flow.
- **Connection:**
  - Each server runs a state machine: not installed, connecting, authenticating, online,
    degraded, offline, needs sign-in, needs re-enroll.
  - It reconnects with backoff, renews through a signed challenge, and resumes streams after a
    reconnect.
  - The device key is stored as a `SecretEnvelope` through `main/ssh/vault.ts`.
- **IPC groups** (two-level names, contract-tested): `deploy`, `deploySystem`, `deployDocker`,
  `deployStacks`, `deployRegistry`, `deployStore`, `deploySites`, `deployCerts`, `deployFirewall`,
  `deployLogs`, `deployAssistant`, `deploySecurity`, `cloudflare`.
  - Handlers take injected services (the Vault pattern).
  - They accept calls only from the main window frame.
  - They validate input with zod schemas from `packages/core/src/deploy`.
- **Renderer:**
  - A "Deploy" nav item after Pipelines, with a server rail.
  - Each server gets a sub-nav: Overview, Apps, Containers, App Store, Websites, Firewall, Logs,
    Security.
  - Cloudflare opens as a dialog over Deploy (`/deploy?dialog=cloudflare`) because it is account-level.
  - An Assistant drawer is available on every Deploy screen.
- **Signature interactions:**
  - A server pulse header.
  - A deploy timeline with rollback.
  - A route map (domain, nginx, service port, containers).
  - A problems feed with "Diagnose with AI" and "Fix in project".
  - A security checklist with previewed one-click fixes.
  - A safe-apply countdown banner.
  - A one-screen App Store install sheet.
  - Command palette actions.

## Testing layers

| Layer | Where | What |
|---|---|---|
| .NET unit | `apps/server-core/tests/Runova.ServerCore.Tests` | Validators, renderers (Verify snapshots), ACME JWS/CSR, stats math, parsers over fixtures, schedulers with `FakeTimeProvider`, audit chain |
| .NET integration | same project | `WebApplicationFactory` with in-memory SQLite and fakes (`FakeDockerEngine`, `FakeProcessRunner`, `FakePlatform`); every endpoint's auth, role, validation and error paths; hub methods through a real `HubConnection` |
| .NET system | `apps/server-core/tests/Runova.ServerCore.SystemTests` | Linux and Docker only (Testcontainers): real Docker, `nginx -t`, Pebble, ufw and firewalld, full installs on the test servers |
| TS unit | colocated `*.test.ts(x)` | `packages/core/src/deploy`, main-process services with fake SSH and a fake core, IPC handlers through `ipcHarness`, renderer components in every state |
| TS integration | `*.int.test.ts` | SSH exec, SFTP and tunnels, and the installer against the test servers (skip without Docker) |
| e2e | `apps/desktop/e2e/*.e2e.ts` | Playwright driving the built app; grows with every epic |

Security-sensitive modules (auth, device enrollment and challenges, approvals, audit, redaction,
upload extraction, tunnel, installer verification, firewall guard) get coverage floors of 90%.

## CI

- `test.yml` gains a `server-core` job on every push: locked restore, `dotnet format
  --verify-no-changes`, build with warnings as errors, unit and integration tests, NuGet
  vulnerability audit, and a contracts drift check (regenerate the TypeScript, fail on any diff).
- A `server-core-system` job (system tests plus the desktop installer integration tests on
  ubuntu-24.04 and rocky-9) runs when the commit message carries `[e2e]`.
- A scheduled workflow runs the full OS matrix. SELinux-enforcing behavior runs in a Rocky VM when
  the runner supports KVM; otherwise it is recorded as unverified.
- `cd.yml` gains `build-server-core` (linux-x64 and linux-arm64, tar.gz, `.sha256`,
  `server-core-manifest.json`, provenance attestation). The desktop builds embed the manifest.
  Releases still only happen on `v*.*.*` tags.

## Milestones and epics

| Epic | Title | Milestone | Depends on |
|---|---|---|---|
| [E00](epics/00-delivery-docs.md) | Delivery docs | M1 Foundations | none |
| [E01](epics/01-server-core-scaffold.md) | Server core scaffold | M1 Foundations | E00 |
| [E02](epics/02-ssh-foundation.md) | SSH foundation | M1 Foundations | E00 |
| [E03](epics/03-walking-skeleton.md) | Walking skeleton: install and see the server | M1 Foundations | E01, E02 |
| [E04](epics/04-identity-and-enrollment.md) | Identity and device enrollment | M1 Foundations | E03 |
| [E05](epics/05-realtime-and-overview.md) | Realtime, jobs and server overview | M1 Foundations | E04 |
| [E06](epics/06-docker-and-containers.md) | Docker engine and containers | M2 Docker, apps and AI | E05 |
| [E07](epics/07-compose-stacks.md) | Compose stacks | M2 Docker, apps and AI | E06 |
| [E08](epics/08-private-registries.md) | Private registries | M2 Docker, apps and AI | E07 |
| [E09](epics/09-logs-problems-deploy-ai.md) | Logs center, problems feed and Deploy AI | M2 Docker, apps and AI | E07 |
| [E10](epics/10-nginx-websites.md) | nginx websites | M3 Web, SSL and app store | E07 |
| [E11](epics/11-lets-encrypt.md) | Let's Encrypt certificates | M3 Web, SSL and app store | E10 |
| [E12](epics/12-app-store.md) | App Store | M3 Web, SSL and app store | E11 |
| [E13](epics/13-firewall.md) | Firewall | M4 Security and operations | E10 |
| [E14](epics/14-cloudflare.md) | Cloudflare | M4 Security and operations | E11, E13 |
| [E15](epics/15-security-center.md) | Security center and maintenance | M4 Security and operations | E13 |
| [E16](epics/16-direct-tls.md) | Direct TLS mode | M4 Security and operations | E15 |
| [E17](epics/17-polish-full-matrix.md) | Polish and full OS matrix | M4 Security and operations | all |
| [E18](epics/18-rdp-ask-ai.md) | Ask AI for Remote Desktop | Standalone (Remote) | none |
| [E19](epics/19-wordpress-connector.md) | WordPress Connector plugin and sync engine | Standalone (Deploy) | E07 patterns |
| [E20](epics/20-wordpress-sites-in-deploy.md) | WordPress sites in Deploy | Standalone (Deploy) | E19 |
| [E21](epics/21-wordpress-projects.md) | WordPress projects | Standalone (Projects) | E19, E20 |
| [E22](epics/22-health-checks.md) | Project monitoring | Standalone (Ship) | none |
| [E23](epics/23-ftp-sftp-sites.md) | FTP and SFTP sites | Standalone (Deploy) | E02, E19 patterns |
| [E24](epics/24-error-tracking.md) | Error tracking | Standalone (Ship) | E22 |
| [E25](epics/25-ssh-sftp-file-manager.md) | SSH SFTP file manager | Standalone (Remote) | E23 |
| [E26](epics/26-relay.md) | Relay: context-sized tasks, handoffs and a task board | Standalone (Build) | Blueprint, Build Prompt |
| [E28](epics/28-server-backups.md) | Server backups: schedules, destinations, full-server restore | Standalone (Deploy) | E15, E27 |
| [E29](epics/29-error-reporting.md) | Error reporting: the core's warnings and errors to Sentry over OpenTelemetry | Standalone (Deploy) | E01, E04, E15 |
| [E30](epics/30-telegram-notifications.md) | Telegram notifications: a server's alerts (failed backups, crash loops, a full disk) to a Telegram chat | Standalone (Deploy) | E01, E04, E06, E09, E28 |
| [E31](epics/31-studio-foundation.md) | Studio foundation: the module, the video library outside project sources, history that never forgets | Standalone (Studio) | none |
| [E32](epics/32-studio-scenario-writer.md) | Studio scenario writer: scenarios from the AI CLIs, edit by typing, generation records | Standalone (Studio) | E31 |
| [E33](epics/33-studio-motion-graphics.md) | Studio motion graphics: the frame-exact runtime, styles, scene code and a sandboxed preview | Standalone (Studio) | E32 |
| [E34](epics/34-studio-render-export.md) | Studio render and export: capture, ffmpeg, resumable renders, Dev Setup's Studio stack | Standalone (Studio) | E33 |
| [E35](epics/35-studio-timeline-editor.md) | Studio timeline editor: media, tracks, captions and timeline edits by typing | Standalone (Studio) | E34 |
| [E36](epics/36-studio-voice.md) | Studio voice: recording, online voices, narration-first timing, voice-timed captions | Standalone (Studio) | E35 |
| [E37](epics/37-studio-local-voices-cloning.md) | Studio local voices and cloning: Piper, OmniVoice (optional), voice profiles with consent | Standalone (Studio) | E36 |
| [E38](epics/38-studio-generated-media.md) | Studio generated images and video: OpenAI and Gemini pictures, Gemini Omni clips | Standalone (Studio) | E35, E36 |
| [E39](epics/39-studio-recipes-history-hardening.md) | Studio recipes, history browser and hardening | Standalone (Studio) | E31 to E38 |
| [E40W](epics/40-website.md) | Website: the public site at runovahq.com | Standalone (Website) | none |
| [E41](epics/41-website-api.md) | Website API: staff sign-in, news, blog, media, signed API clients, releases | Standalone (Website) | none |
| [E42](epics/42-dashboard-news.md) | Dashboard news: the News card and "Affects your system" | Standalone (Website) | E41 |
| [E44](epics/44-core-domain.md) | Core domain: the server core behind a domain in nginx, reachable without SSH | Standalone (Deploy) | E10, E11, E16 |
| [E47](epics/47-sentry-projects.md) | Sentry projects and DSNs: create a project from the Errors tab and get its DSN | Standalone (Ship) | E24 |
| [E48](epics/48-accounts-sync-teams.md) | Accounts, cloud sync and teams: one account on every computer, shared team workspaces, end-to-end encryption | Standalone (Account) | E40W, E41 |
| [E49](epics/49-project-cleanup.md) | Project cleanup: see what each project takes on disk and delete the folders it can rebuild | Standalone (Build) | E31, E21, E23 |
| [E50](epics/50-system-cleanup.md) | Disk Cleanup: find the caches package managers and developer tools keep, and remove old versions or everything | Standalone (Build) | E49 |
| [E51](epics/51-dependency-alerts.md) | Dependency update alerts: a daily check of every project's packages, told in the app, on the website and on Telegram | Standalone (Account) | E41, E48 |
| [E53](epics/53-account-types-billing.md) | Account types and billing: plans with online monitor limits, bought by card (Stripe) or crypto (NOWPayments) | Standalone (Website) | E48, E51, E52 |
| [E54](epics/54-monitoring-nodes.md) | Monitoring nodes: a gRPC gateway with mutual TLS, nodes in Docker with SQLite, an internal RabbitMQ through Wolverine | Standalone (Website) | E53 |
| [E55](epics/55-cloud-monitors.md) | Online monitors on the server: results, history, incidents, alerts in the app and on Telegram, plan limits | Standalone (Website) | E53, E54 |
| [E56](epics/56-desktop-online-monitors.md) | Desktop online monitors: a monitor runs on this computer or on Runova Cloud, with live results | Standalone (Monitoring) | E22, E55 |
| [E57](epics/57-website-monitoring-page.md) | Website Monitoring page: a team's and an account's online monitors, live | Standalone (Website) | E55 |
| [E58](epics/58-studio-pictures.md) | Studio pictures: real screenshots of the project, GPT Image, or prompts in PICTURES.md, built into each scene | Standalone (Studio) | E32, E33, E35, E38 |
| [E59](epics/59-tracking-tags.md) | Tracking tags and site verification: Google Analytics, Ads and Tag Manager, Microsoft Clarity and UET, Search Console and Bing Webmaster verification, and a cookie consent banner, set from the admin panel | Standalone (Website) | E41, E52 |
| [E60](epics/60-remote-ids-signaling.md) | Runova Anywhere IDs and signaling: a nine-digit ID per computer, presence, connection requests and WebRTC signaling through the website's hub | Standalone (Website) | E41, E48, E51 |
| [E61](epics/61-connect-by-id.md) | Runova Anywhere: connect to any computer by ID, as a teammate or with a password, peer to peer and encrypted end to end | Standalone (Remote) | E60 |
| [E62](epics/62-anywhere-relay.md) | Runova Anywhere relay: through the website when two computers can not reach each other directly | Standalone (Remote, Website) | E60, E61 |
| [E63](epics/63-anywhere-cross-platform-input.md) | Runova Anywhere on macOS and Linux: mouse and keyboard control, permissions, Wayland told plainly | Standalone (Remote) | E61 |
| [E64](epics/64-anywhere-agent-windows.md) | Runova Anywhere background agent on Windows: reachable on the lock and sign-in screens, under the same ID | Standalone (Remote, Website) | E60, E61, E62 |
| [E65](epics/65-anywhere-agent-macos-linux.md) | Runova Anywhere background agent on macOS and Linux | Standalone (Remote) | E64 |
| [E66](epics/66-remove-expo-mobile.md) | Remove the Expo mobile app | Standalone (Mobile) | none |
| [E67](epics/67-relay-hub-fixes.md) | Relay reachability and hub limits | Standalone (Website) | E62 |
| [E68](epics/68-server-mobile-clients.md) | Server support for phones: sign-in, controller identity, `manage` intent | Standalone (Mobile, Website) | E60, E61, E67 |
| [E69](epics/69-mobile-rust-core.md) | Rust core foundation and CI | Standalone (Mobile) | E66, E68 |
| [E70](epics/70-mobile-transport-gate.md) | Transport gate: peer to peer and relay from Rust against real hosts | Standalone (Mobile) | E69 |
| [E71](epics/71-manage-bridge.md) | Desktop management bridge: scoped RPC, approve once, audit | Standalone (Mobile, Remote) | E68, E70 |
| [E72](epics/72-mobile-shells-design.md) | App shells and design system on Android and iOS | Standalone (Mobile) | E69 |
| [E73](epics/73-mobile-slice.md) | Slice: sign in, systems, connect, projects | Standalone (Mobile) | E71, E72 |
| [E74](epics/74-mobile-terminals.md) | Terminals and processes | Standalone (Mobile) | E73 |
| [E75](epics/75-mobile-git.md) | Git | Standalone (Mobile) | E73 |
| [E76](epics/76-mobile-status.md) | Status: AI usage, CPU and RAM | Standalone (Mobile) | E73 |
| [E77](epics/77-mobile-vault.md) | Vault | Standalone (Mobile) | E73 |
| [E78](epics/78-mobile-deploy.md) | Deploy | Standalone (Mobile) | E73 |
| [E79](epics/79-mobile-monitoring.md) | Monitoring | Standalone (Mobile) | E73 |
| [E80](epics/80-mobile-pipelines.md) | Pipelines | Standalone (Mobile) | E73 |
| [E81](epics/81-mobile-account.md) | Account, sessions and teams | Standalone (Mobile) | E73 |
| [E82](epics/82-mobile-notifications.md) | Notifications and push | Standalone (Mobile, Website) | E73, E81 |
| [E83](epics/83-mobile-remote.md) | Remote desktop on the phone | Standalone (Mobile) | E73 |
| [E84](epics/84-mobile-release.md) | Hardening and release | Standalone (Mobile) | E74 to E83 |
| [E137](epics/137-gitlab-source-control.md) | GitLab in source control, gitlab.com and self-hosted | Standalone (Build) | E24 |
| [E138](epics/138-boards-server.md) | Boards: the server side | Standalone (Boards) | E48, E51 |
| [E139](epics/139-boards-card-details.md) | Boards: what a card holds | Standalone (Boards) | E138, E82 |
| [E140](epics/140-boards-automation.md) | Boards: automation, templates, import, export and the share link | Standalone (Boards) | E139 |
| [E141](epics/141-boards-website.md) | Boards: the website, with the home, the board and its cards | Standalone (Boards) | E139, E140, E48 |
| [E142](epics/142-boards-website-views.md) | Boards: the other views, My work, search, automation, share links, import and export on the website | Standalone (Boards) | E140, E141 |
| [E143](epics/143-boards-desktop.md) | Boards: everything in the desktop app, drawn by the same files as the website | Standalone (Boards) | E141, E142, E48 |
| [E144](epics/144-boards-android.md) | Boards on the phone: the Rust core and Android | Standalone (Boards, Mobile) | E138 to E140, E69, E119 |
| [E145](epics/145-boards-ios.md) | Boards on the phone: iOS | Standalone (Boards, Mobile) | E144 |
| [E146](epics/146-boards-docs-polish.md) | Boards: the website page, the texts, and the last checks | Standalone (Boards) | E138 to E145, E40 |
| [E147](epics/147-orchestrator-core.md) | Orchestrator: the rules of a team | Standalone (Agents) | E26, E121, E125 |
| [E148](epics/148-orchestrator-activity-log.md) | Orchestrator: the activity log | Standalone (Agents) | E147 |
| [E149](epics/149-orchestrator-engine.md) | Orchestrator: running a team | Standalone (Agents) | E147, E148 |
| [E150](epics/150-orchestrator-page.md) | Orchestrator: the page | Standalone (Agents) | E149 |
| [E151](epics/151-orchestrator-in-tasks.md) | Orchestrator: teams in Tasks | Standalone (Agents) | E150 |
| [E152](epics/152-orchestrator-finish.md) | Orchestrator: proof and polish | Standalone (Agents) | E151 |
| [E153](epics/153-mail-server-foundation.md) | Runova Mail: the server's foundation | Standalone (Runova Mail) | None |
| [E154](epics/154-mail-messages.md) | Runova Mail: messages | Standalone (Runova Mail) | E153 |
| [E155](epics/155-mail-cloudflare.md) | Runova Mail: Cloudflare | Standalone (Runova Mail) | E154 |
| [E156](epics/156-mail-sending.md) | Runova Mail: sending | Standalone (Runova Mail) | E155 |
| [E157](epics/157-mail-operations.md) | Runova Mail: people, addresses, logs, backups and updates | Standalone (Runova Mail) | E156 |
| [E158](epics/158-mail-install.md) | Runova Mail: images, the App Store entry and the installer | Standalone (Runova Mail) | E157 |
| [E159](epics/159-mail-push-relay.md) | Runova Mail: mail servers and push on runovahq.com | Standalone (Runova Mail) | E82, E153, E158 |
| [E160](epics/160-mail-admin-panel.md) | Runova Mail: the admin panel | Standalone (Runova Mail) | E157 to E159 |
| [E161](epics/161-mail-desktop.md) | Runova Mail: the Mail section of the desktop app | Standalone (Runova Mail) | E12, E14, E158 to E160 |
| [E162](epics/162-mail-webmail.md) | Runova Mail: the webmail | Standalone (Runova Mail) | E154, E156, E160 |
| [E163](epics/163-mail-mobile-groundwork.md) | Runova Mail: the phone apps' groundwork | Standalone (Runova Mail) | E153, E69 to E72 |
| [E164](epics/164-mail-phone-core.md) | Runova Mail: the phones' mail core | Standalone (Runova Mail) | E154, E163 |
| [E165](epics/165-mail-android.md) | Runova Mail: the Android app | Standalone (Runova Mail) | E163, E164 |
| [E166](epics/166-mail-ios.md) | Runova Mail: the iPhone app | Standalone (Runova Mail) | E163 to E165 |
| [E167](epics/167-mail-push.md) | Runova Mail: push from end to end | Standalone (Runova Mail) | E159, E164 to E166 |
| [E168](epics/168-mail-finish.md) | Runova Mail: load, security and the texts | Standalone (Runova Mail) | E153 to E167 |
| [E169](epics/169-teams-phone-computer-side.md) | Teams on the phone: the computer's side | Standalone (Agents, Mobile) | E152, E124, E82 |
| [E170](epics/170-teams-phone-android.md) | Teams on the phone: following a run and acting on it | Standalone (Agents, Mobile) | E169, E144 |
| [E171](epics/171-teams-phone-history-start.md) | Teams on the phone: who did what, and starting a team | Standalone (Agents, Mobile) | E170 |
| [E172](epics/172-teams-phone-ios.md) | Teams on the phone: iOS and the docs | Standalone (Agents, Mobile) | E171, E145 |
