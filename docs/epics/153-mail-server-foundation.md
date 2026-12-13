# E153 Runova Mail: the server's foundation

Milestone: standalone (Runova Mail, E153 to E168). Depends on: nothing. The server is its own product
with its own database and shares no running part with the server core or the website.

## Goal

A .NET service that starts on an empty folder, creates its own SQLite database, lets the first person
become its Owner with a one-time setup code, and signs people in from a browser, a phone and the
desktop app. Every later epic adds to this host.

## Decisions

- **One assembly, a folder per feature**, as in `apps/server-core`. .NET 11, the same build rules.
- **SQLite only**, in write-ahead mode, at `<data>/mail.db`. Times are Unix milliseconds, because
  SQLite can not order `DateTimeOffset`.
- **One role per person** (`owner`, `admin`, `domainAdmin`, `user`), a column on the user. Roles nest
  from top to bottom. Which domains a domain admin has comes with the admin API (E157).
- **One session table for every client.** A browser holds a sealed session cookie. An app holds a
  15-minute access token and a refresh token that changes on every use. Ending a session ends both at
  once, because the session is read on every request.
- **Cross-site requests** are refused by the `Origin` header on every request a cookie signs in, the
  WebSocket included, next to `SameSite=Strict`. The website's antiforgery tokens would need a second
  round trip after each sign-in and protect nothing more here, since the panel is always same-origin.
- **The caller's address** is `CF-Connecting-IP` only when the connection comes from loopback, which
  is where cloudflared runs (E155). From anywhere else the header is ignored.
- **Setup** needs a code that the installer makes. Without one in the configuration the server makes
  its own and writes it to its log. The code stops working once there is an Owner.

## Tasks

- [x] T1 Solution, build rules, `scripts/mail-server.mjs`, CI job.
- [x] T2 Database, encryption keys, migrations on start, private files.
- [x] T3 People, passwords, second factor, lockout.
- [x] T4 Sessions, cookie, access and refresh tokens, step-up.
- [x] T5 Setup code and the first Owner.
- [x] T6 Audit trail.
- [x] T7 Problem details, OpenAPI document and its snapshot, the route coverage test.
- [x] T8 Command line: health check and password reset for a locked-out Owner.

## Acceptance criteria

- AC1 Starting on an empty folder makes a working database that only its owner can read.
- AC2 The setup code makes exactly one Owner, even when it is used twice at once.
- AC3 A wrong password, an unknown address and a disabled account can not be told apart.
- AC4 A refresh token used twice ends its session. A retry right after a lost answer does not.
- AC5 A password change ends every other session at once.
- AC6 A request another site makes with the person's cookie is refused.
- AC7 Every route names its policy or is on the short list of anonymous ones.
- AC8 No secret is in an API answer, the audit trail or the log.

## Status

Done. 117 tests, 97.7% of lines. The code of this epic was written before its tests, so it was also
broken on purpose in twelve places (the cross-site check, disabled accounts, a reused refresh token, a
second setup, a code used twice, sessions after a password change, the caller's address, the stored
authenticator key, step-up, an owed password, the setup code, the audit trail's policy) and the tests
caught every one. From E154 on every task starts with a failing test.

That the database and the data folder are readable by their owner alone (AC1) can only be checked on
Linux. It was, in a container. The Mail server CI job runs the same test and has not run yet.

The tests found two faults, now fixed: an unknown API path answered 401 instead of 404, and the sign-in
throttle had no bound on its memory. Identity's own lockout was dropped while designing, because it only
exists for real accounts and would have shown which addresses exist. `SignInThrottle` replaces it.
