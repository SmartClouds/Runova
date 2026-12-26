# Website API contract

The REST contract between the website API (`apps/website/api`), the Astro site
(`apps/website/web`), the desktop app's news client and other systems that publish news. Specs:
[E40W Website](../epics/40-website.md), [E41 Website API](../epics/41-website-api.md),
[E42 Dashboard news](../epics/42-dashboard-news.md).

When the code and this file disagree, the code is wrong until this file is changed on purpose in
the same commit.

## Conventions

- **Base path.** Every resource lives under `/api/v1`. Path segments are plural nouns
  (`/news`, `/posts`, `/users`, `/api-clients`, `/accounts`). The only non-plural segments are the fixed
  sub-resources `me`, `current`, `latest`, `two-factor`, `password`, `board-order` and `downloads`, and
  the mass nouns `news`, `media` and `usage`. Verbs never appear in a path.
- **Outside `/api/v1`.** `GET /health/live` (200 while the process runs), `GET /health/ready` (200
  when PostgreSQL answers, 503 problem details when it does not), `GET /_runova/health` (the
  runova-health/1 report for Runova's Health page: `Authorization: Bearer <key>` whose SHA-256 is
  `RUNOVA_HEALTH_TOKEN_SHA256`, else an empty 401; 200 or 503 `application/health+json`; 30 requests
  a minute per address, then an empty 429), `GET /openapi/v1.json` (the built-in OpenAPI
  document), `GET /api/oauth/google/callback`, `POST /api/oauth/apple/callback` and
  `GET /api/oauth/microsoft/callback` (where each provider sends the browser back during "Continue
  with Google", "Apple" or "Microsoft"; handled by the sign-in middleware, not endpoints), `GET /scalar` (the reference page, development and staging only), `/hangfire` (the dashboard, Admin only) and `/media/...` (uploaded images, served as static files).
- **JSON.** UTF-8, camelCase property names, `null` for a missing optional value (never left out of
  a response), enums as the lowercase strings listed below. Ids are JSON numbers (PostgreSQL
  `bigint`; the API never hands out an id above 2^53 - 1 so JavaScript reads them exactly).
- **Time.** RFC 3339 in UTC with a `Z`, to the millisecond: `2026-10-30T12:00:00.000Z`.
- **Content types.** Requests and responses are `application/json`. PATCH takes
  `application/merge-patch+json` (RFC 7396). Errors are `application/problem+json`. Media uploads
  are `multipart/form-data`.
- **Unknown properties** in a request body are refused with 400 (`validation-failed`), so a typo is
  never silently ignored.

### Paging

List endpoints take `page` (1-based, default 1) and `pageSize` (default 20, at most 100). A
`pageSize` above 100, below 1 or a `page` below 1 answers 400 `validation-failed`. A page past the
end answers 200 with an empty `items`.

```json
{
  "items": [],
  "page": 2,
  "pageSize": 20,
  "totalItems": 134,
  "totalPages": 7
}
```

The response also carries a `Link` header (RFC 8288) with `first`, `prev`, `next` and `last`
where they exist, each a path with the same query and another `page`.

### Caching, ETag and If-Match

- Every single-resource response carries a strong `ETag` made from the row's concurrency token
  (`"<version>"`, PostgreSQL `xmin`). The same value appears as `version` in admin DTOs.
- Public lists carry a weak `ETag` (`W/"<hash>"`) computed from the query and the newest
  `updatedAt` and count of the matching rows.
- `If-None-Match` with a matching value answers `304 Not Modified` with no body.
- Public responses: `Cache-Control: public, max-age=60, stale-while-revalidate=300` for lists,
  `public, max-age=300, stale-while-revalidate=600` for single items and releases. Anything for
  staff or an API client: `Cache-Control: private, no-store`.
- `PUT`, `PATCH` and `DELETE` on a resource with a `version` require `If-Match` with its current
  ETag. Missing: `428 precondition-required`. Stale: `412 precondition-failed` (the body's
  `currentVersion` extension says what it is now). A successful write returns the new `ETag`.

### Problem details (RFC 9457)

Every error, including 404 for an unknown route and 405, is `application/problem+json`:

```json
{
  "type": "https://runovahq.com/problems/validation-failed",
  "title": "The request is not valid.",
  "status": 400,
  "detail": "One or more fields are not valid.",
  "instance": "/api/v1/news",
  "traceId": "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
  "errors": {
    "technologies[0].technology": ["Unknown technology slug 'node'."]
  }
}
```

`errors` appears only on `validation-failed`; its keys are the JSON paths of the request fields.
`traceId` is the W3C trace id that also tags the Sentry event and the OpenTelemetry trace. A 500
never carries a stack trace or exception text.

| Type (after `https://runovahq.com/problems/`) | Status | When |
|---|---|---|
| `validation-failed` | 400 | Bad field, bad query parameter, unknown property, bad upload |
| `unauthorized` | 401 | No session, wrong password, or any failed signature check (always the same detail) |
| `two-factor-required` | 401 | Right password, but the account needs a TOTP or recovery code |
| `forbidden` | 403 | Signed in, but the role or scope does not allow it |
| `email-unverified` | 403 | Right password, but the account's email is not confirmed yet |
| `demo-read-only` | 403 | The phone's [demo account](#demo-account) asked for a route it does not answer |
| `not-found` | 404 | No such route or resource, or the resource is not published |
| `conflict` | 409 | Duplicate slug or email, removing or demoting the last Admin |
| `precondition-failed` | 412 | Stale `If-Match` |
| `payload-too-large` | 413 | Image upload over 5 MB, file on a card over 25 MB, JSON body over 1 MB |
| `idempotency-key-reused` | 422 | The same `Idempotency-Key` with a different body |
| `account-locked` | 423 | Five failed sign-ins in a row; `retryAfter` (seconds) extension |
| `precondition-required` | 428 | `If-Match` missing on a write that needs it |
| `rate-limited` | 429 | Over a rate limit; `Retry-After` header in seconds |
| `internal` | 500 | Unhandled error |
| `unavailable` | 503 | The database is down (`/health/ready` and any request that needs it) |

## Authentication

Three ways in, named in the **Auth** column of every table below:

- **Anonymous.** No credentials. Public reads only.
- **Staff session (cookie).** `POST /api/v1/sessions` sets `__Host-runova-session` (HttpOnly,
  Secure, SameSite=Strict, Path=/, 8-hour sliding expiry). Roles are `Admin` and `Editor`; an Admin
  can do everything an Editor can. Every unsafe method (POST, PUT, PATCH, DELETE) with a cookie also
  needs the antiforgery header `X-XSRF-TOKEN`, whose value comes from the readable `XSRF-TOKEN`
  cookie that `GET /api/v1/csrf-tokens/current` (and every sign-in and sign-out) sets. Missing or
  wrong: 400 `validation-failed` with `errors.antiforgery`. A token belongs to whoever was signed in
  when it was issued, so a page that gets this answer asks for a new token and sends once more.
- **Account session (cookie).** The same sign-in and cookie for a Runova account (E48), which is a
  user with no staff role. An account reaches only its own resources, marked `Account` below; staff
  are accounts too. Every route not marked otherwise is for staff only, so an account gets 403 there.
- **Device token (desktop app).** `Authorization: Bearer rd1...` from the Runova desktop app (E48.5),
  got from [device tokens](#desktop-sign-in). It reaches `Account` routes only (never a staff route,
  even for staff) and needs no antiforgery header.
- **Demo token (phone app).** `Authorization: Bearer rdm1...` for the phone's
  [demo account](#demo-account). It works on `/api/v1` only, never on the hubs or the relay, passes
  `Account` and nothing above it, and needs no antiforgery header.
- **Mail server secret.** `Authorization: Bearer rms1...` from somebody's own Runova Mail server
  ([Runova Mail](#runova-mail)). It carries no account, reaches only the rows marked `Mail server`,
  and needs no antiforgery header.
- **Signed request (API client).** For other systems that publish. See
  [Signed requests](#signed-requests). Scopes are `news:write` and `posts:write`. A signed request
  never uses cookies or antiforgery.

Auth column values: `Anonymous`, `Account` (any signed-in user, staff included), `Staff` (Editor or Admin session), `Admin` (Admin session),
`Editor or news:write` (an Editor or Admin session, or a client with that scope), `Editor or
posts:write` (likewise), `Mail server` (a registered mail server's own secret). Anything not marked `Anonymous` answers 401 when no credentials come with
it (the fallback policy denies by default).

## Enums

### News categories

| Value | Meaning | Allowed severities |
|---|---|---|
| `security` | A vulnerability, advisory or exploited bug | `low`, `medium`, `high`, `critical` |
| `release` | A new version of a tool or runtime | `info` |
| `deprecation` | Something is going away or changing its default | `info` |
| `end-of-life` | A version stops getting fixes | `info` |
| `ai` | AI models, agent CLIs and their limits or prices | `info` |
| `tooling` | Editors, build tools, package managers, CI | `info` |
| `industry` | Everything else worth knowing | `info` |

### Severity levels

Ordered from lowest to highest: `info`, `low`, `medium`, `high`, `critical`. `minSeverity`
filters use this order. When an item has a CVSS score the editor suggests the matching level
(0.1 to 3.9 low, 4.0 to 6.9 medium, 7.0 to 8.9 high, 9.0 to 10.0 critical) but does not force it.

### Item status

`draft`, `scheduled` (has a future `publishedAt`; the publish job makes it `published` at that
time), `published`, `archived` (what DELETE does; archived items are never public).

### Release platforms, architectures and kinds

- `platform`: `windows`, `macos`, `linux`
- `arch`: `x64`, `arm64`, `universal`
- `kind`: `nsis`, `dmg`, `zip`, `appimage`, `deb`

## Technology slugs

`GET /api/v1/technologies` serves this list; it is seeded by a migration and only changes with a new
migration. A news item may name only these slugs. `detectable: true` means the desktop app can read
the installed version and match it (see [E42](../epics/42-dashboard-news.md)). The slugs of the AI
CLIs are the ids in `packages/core/src/cli/registry.ts`, so the desktop matches them directly.

| Slug | Name | Kind | Detectable |
|---|---|---|---|
| `runova` | Runova | app | yes |
| `electron` | Electron | runtime | yes |
| `nodejs` | Node.js | runtime | yes |
| `git` | Git | tool | yes |
| `dotnet` | .NET | runtime | yes |
| `docker` | Docker | tool | yes |
| `claude-code` | Claude Code | ai-cli | yes |
| `codex-cli` | Codex CLI | ai-cli | yes |
| `gemini-cli` | Gemini CLI | ai-cli | yes |
| `grok-cli` | Grok CLI | ai-cli | yes |
| `cursor-cli` | Cursor CLI | ai-cli | yes |
| `opencode` | OpenCode | ai-cli | yes |
| `openclaude` | OpenClaude | ai-cli | yes |
| `copilot-cli` | GitHub Copilot CLI | ai-cli | yes |
| `aider` | Aider | ai-cli | yes |
| `goose` | Goose | ai-cli | yes |
| `cline-cli` | Cline CLI | ai-cli | yes |
| `continue-cli` | Continue CLI | ai-cli | yes |
| `pi` | Pi | ai-cli | yes |
| `muse-code` | Muse Code | ai-cli | yes |
| `freebuff-cli` | FreeBuff | ai-cli | yes |
| `qwen-cli` | Qwen Code | ai-cli | yes |
| `python` | Python | runtime | no |
| `bun` | Bun | runtime | no |
| `deno` | Deno | runtime | no |
| `java` | Java | runtime | no |
| `go` | Go | runtime | no |
| `rust` | Rust | runtime | no |
| `php` | PHP | runtime | no |
| `npm` | npm | tool | no |
| `pnpm` | pnpm | tool | no |
| `typescript` | TypeScript | tool | no |
| `vscode` | Visual Studio Code | tool | no |
| `github-actions` | GitHub Actions | service | no |
| `android-sdk` | Android SDK | tool | no |
| `flutter` | Flutter | tool | no |
| `openssh` | OpenSSH | server | no |
| `openssl` | OpenSSL | library | no |
| `nginx` | nginx | server | no |
| `postgresql` | PostgreSQL | server | no |
| `mysql` | MySQL | server | no |
| `redis` | Redis | server | no |
| `wordpress` | WordPress | app | no |
| `kubernetes` | Kubernetes | server | no |
| `linux-kernel` | Linux kernel | os | no |
| `ubuntu` | Ubuntu | os | no |
| `debian` | Debian | os | no |
| `rocky-linux` | Rocky Linux | os | no |
| `windows` | Windows | os | no |
| `macos` | macOS | os | no |

Kinds: `app`, `runtime`, `tool`, `ai-cli`, `service`, `server`, `library`, `os`.

### Version ranges

An affected technology carries a `versionRange` and an optional `fixedIn`. The grammar is shared by
the API's validation and the desktop matcher, and both have table tests over the same cases:

- A range is one or more comparator sets joined by ` || `. A comparator set is one or more
  comparators separated by a single space, all of which must hold. `*` matches every version.
- A comparator is `<`, `<=`, `>`, `>=` or `=` followed by a version: `>=2.40.0 <2.47.1 || =2.39.5`.
- A version is compared by its leading numeric parts: up to four dot-separated integers, read until
  the first character that is not a digit or a dot (`2.47.1.windows.1` is `2.47.1`, `v24.3.0` is
  `24.3.0` after one leading `v` is dropped, `10.0.401` is `10.0.401`). Missing parts count as 0.
- A version with no numeric part never matches. An unparseable range is a 400 on write.
- `fixedIn` is the first version that is not affected, shown to the reader as the version to
  update to. It must not satisfy the range.

## Resources

### Sessions and CSRF tokens

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/csrf-tokens/current` | Anonymous | none | 200 `{ "token": string }` and sets the `XSRF-TOKEN` cookie |
| POST | `/api/v1/sessions` | Anonymous (with antiforgery) | `SignInRequest` | 204 and the session cookie; 400; 401 `unauthorized`; 401 `two-factor-required`; 403 `email-unverified`; 423 `account-locked`; 429 |
| DELETE | `/api/v1/sessions/current` | Account | none | 204 and the cookie cleared; 401 |

`SignInRequest`: `{ "email": string, "password": string, "twoFactorCode": string | null,
"recoveryCode": string | null, "captchaToken": string | null }`. `captchaToken` is needed only
while an Admin has the [captcha](#sign-in-settings-admin) on, on every attempt, the two-factor step
included. A wrong email and a wrong password give the same 401. Sign-in is
rate-limited to 10 attempts a minute per IP (429), a limit shared with the account routes that
send email. An account whose email is not confirmed gets 403 `email-unverified`, and only once its
password is right.

### The signed-in user

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/users/me` | Account | none | 200 `UserDto`; 401 |
| PUT | `/api/v1/users/me/password` | Account | `{ "currentPassword": string, "newPassword": string }` | 204; 400; 401 |
| GET | `/api/v1/users/me/two-factor` | Account | none | 200 `{ "enabled": bool, "recoveryCodesLeft": int }`; 401 |
| POST | `/api/v1/users/me/two-factor` | Account (browser session only) | none | 200 `{ "sharedKey": string, "authenticatorUri": string }` (starts setup, not yet on); 401 (also for a desktop or phone token) |
| PUT | `/api/v1/users/me/two-factor` | Account (browser session only) | `{ "code": string }` and the proof of a `StepUpRequest` (`password`, or `passkeyChallengeId` and `passkeyCredential`) | 200 `{ "recoveryCodes": string[10] }` (turns it on); 400 step-up failed or wrong code; 401 (also for a desktop or phone token) |
| DELETE | `/api/v1/users/me/two-factor` | Account | `{ "password": string }` | 204; 400; 401 |
| POST | `/api/v1/users/me/two-factor/recovery-codes` | Account | `{ "code": string }` | 201 `{ "recoveryCodes": string[10] }` (the old ones stop working); 400; 401 |

TOTP follows RFC 6238 (SHA-1, 6 digits, 30 seconds, one step of drift), and each code works once.
Turning two-factor on checks the step-up proof (see `StepUpRequest`) before the code, so a code is
not spent on a request whose proof fails. An account with no password proves itself with a passkey
or a sign-in in the last 10 minutes.

### Users (Admin)

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/users` | Admin | query `page`, `pageSize`, `q` (email or name), `role` (`Admin`, `Editor`, or `Account` for the users with no staff role), `disabled`, `sort` (`name`, `-name`, `lastSignInAt`, `-lastSignInAt`; default: oldest account first; a user who never signed in sorts last both ways) | 200 `Page<UserDto>`; 400; 401; 403 |
| POST | `/api/v1/users` | Admin | `{ "email": string, "displayName": string, "roles": string[] }` | 201 `UserInvitedDto`, `Location: /api/v1/users/{id}`; 400; 401; 403; 409 email taken |
| GET | `/api/v1/users/{id}` | Admin | none | 200 `UserDto`; 401; 403; 404 |
| PATCH | `/api/v1/users/{id}` | Admin | merge patch of `displayName`, `roles`, `disabled`; `If-Match` | 200 `UserDto`; 400; 401; 403; 404; 409 last Admin; 412; 428 |
| DELETE | `/api/v1/users/{id}` | Admin | `If-Match` | 204; 401; 403; 404; 409 last Admin; 412; 428 |
| POST | `/api/v1/users/{id}/password-resets` | Admin | none | 201 `SetupLinkDto`; 401; 403; 404 |
| DELETE | `/api/v1/users/{id}/two-factor` | Admin | none | 204 (two-factor off, recovery codes gone); 401; 403; 404 |
| POST | `/api/v1/users/{id}/invitations` | Admin | none | 201 `SetupLinkDto` (a new link; the old one stops working); 401; 403; 404; 409 already accepted |
| POST | `/api/v1/users/{id}/email-verifications` | Admin | none | 200 `UserDto` with its `ETag` (email confirmed; the emailed link stops working); 401; 403; 404; 409 verified already or staff |
| POST | `/api/v1/users/{id}/verification-emails` | Admin | none | 202 (a new verification email is queued; the old link stops working); 401; 403; 404; 409 verified already, staff or disabled |
| POST | `/api/v1/password-setups` | Anonymous (with antiforgery) | `{ "token": string, "password": string }` | 204 (password set, email confirmed); 400 bad password; 404 unknown, used or expired token; 429 |

`UserInvitedDto`: `{ "user": UserDto, "setupLink": SetupLinkDto }`. `SetupLinkDto`:
`{ "url": string, "expiresAt": time }`. The link is
`https://runovahq.com/admin/set-password#token=<token>`: the token sits in the fragment so it never
reaches a server log. It is 32 random bytes in base64url, stored only as its SHA-256, single use,
and expires after 24 hours. Disabling a user ends their sessions. An Admin can not disable,
demote or delete themselves if they are the last Admin (409), and no route ever removes the last
Admin. An Editor gets 403 on every route in this table.

`email-verifications` and `verification-emails` are for a Runova account (no staff role) whose
email was never confirmed, when its verification email went missing. Confirming it lets the
account sign in at once and keeps the unverified-account cleanup from deleting it; staff confirm
their email by setting a password from their invitation link instead.

`UserDto`:

```json
{
  "id": 7,
  "email": "editor@runovahq.com",
  "displayName": "Sam Editor",
  "roles": ["Editor"],
  "disabled": false,
  "emailConfirmed": true,
  "twoFactorEnabled": true,
  "lockedOutUntil": null,
  "lastSignInAt": "2026-10-30T09:12:44.000Z",
  "createdAt": "2026-10-01T08:00:00.000Z",
  "version": "1234"
}
```

No user DTO ever carries a password hash, security stamp, concurrency stamp, authenticator key,
recovery code or token.

### Accounts

Runova accounts (E48): signing up, confirming the email, a forgotten password, and the account
itself. Every anonymous route here answers the same whether or not an address has an account.

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| POST | `/api/v1/accounts` | Anonymous (with antiforgery) | `RegisterRequest` | 202 (a link is on its way); 400; 429 |
| POST | `/api/v1/email-verifications` | Anonymous (with antiforgery) | `{ "token": string }` | 200 `{ "signedIn": bool }` and the session cookie when signed in; 400; 404 unknown, used or expired token; 429 |
| POST | `/api/v1/verification-emails` | Anonymous (with antiforgery) | `{ "email": string }` | 202; 400; 429 |
| POST | `/api/v1/password-resets` | Anonymous (with antiforgery) | `{ "email": string }` | 202; 400; 429 |
| GET | `/api/v1/accounts/me` | Account | none | 200 `AccountDto`; 401 |
| PATCH | `/api/v1/accounts/me` | Account | merge patch of `displayName`; `If-Match` | 200 `AccountDto`; 400; 401; 412; 428 |
| DELETE | `/api/v1/accounts/me` | Account | `StepUpRequest` | 204 (the account and everything only it owns are gone); 400 step-up failed; 401; 409 staff, or a team still needs it |

`RegisterRequest`: `{ "email": string, "password": string (12 or more), "displayName": string (1 to
100), "captchaToken": string | null }`. `POST /verification-emails` and `POST /password-resets` also
take `captchaToken` next to `email`; it is needed only while the captcha is on. A new address gets an account with no role and a link to
`https://runovahq.com/account/verify-email#token=<token>` (24 hours, one use). An address whose
account was never confirmed gets a new link, and the account is left with no password: neither the
earlier password nor the new one works, since neither proves who owns the address. Confirming signs
that person in, and they add a password from a `POST /password-resets` link. A confirmed address gets an email saying it already has an account, and nothing changes.
Confirming signs in, unless the account has two-factor on. Accounts never confirmed are deleted
after 7 days.

`POST /password-resets` sends a link to `https://runovahq.com/account/reset-password#token=<token>`
(one hour, one use), redeemed at `POST /password-setups`. An email verification token never sets a
password. Setting a password ends every other session.

`AccountDto`:

```json
{
  "id": 42,
  "email": "sam@example.com",
  "displayName": "Sam",
  "emailConfirmed": true,
  "hasPassword": true,
  "twoFactorEnabled": false,
  "logins": ["google"],
  "passkeyCount": 1,
  "staff": false,
  "createdAt": "2026-11-05T08:00:00.000Z",
  "lastSignInAt": "2026-11-05T09:12:44.000Z",
  "version": "1234"
}
```

Emails wait in an outbox saved with the change that sends them and go out through SendGrid's Mail
Send API or Brevo's transactional email API. `Email__Provider` (`EMAIL_PROVIDER` in the env file)
picks one, `SendGrid` by default or `Brevo`, and only that one's key is used
(`Email__SendGridApiKey` or `Email__BrevoApiKey`). `Email__From` and `Email__FromName` apply to
both, and `Email__SandboxMode` (staging) only to SendGrid, since Brevo has none. With
`Email__Required` on, as in production, the API will not start without the chosen provider's key.
SendGrid's click and open tracking are off per email, so one-time links reach the reader as
written. Brevo can only turn click tracking off in its account settings, which has to be done
before switching to it. A failed
send is retried with a growing wait, up to ten times. A sent email keeps its subject but loses its
body, which held a one-time link.

### Continue with Google, Apple or Microsoft

Sign-in for accounts with a Google, Apple or Microsoft account (E48.3, E116), as browser
redirects. `{provider}` is `google`, `apple` or `microsoft`. Each is offered when its keys are
there (saved in the [sign-in settings](#sign-in-settings-admin), or else
`Authentication__Google__ClientId` and `__ClientSecret`; `Authentication__Apple__ServicesId`,
`__TeamId`, `__KeyId` and `__PrivateKey`; `Authentication__Microsoft__ClientId` and
`__ClientSecret`) and an Admin has not turned it off. Only an email the provider says is verified
is trusted.

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/sign-in-providers` | Anonymous | none | 200 `{ "items": string[], "captcha": { "provider": "turnstile", "siteKey": string } \| null }` (the providers that are set up, always in the order `google`, `apple`, `microsoft`; `captcha` while the captcha is on) |
| GET | `/api/v1/external-sign-ins/{provider}` | Anonymous | query `returnUrl` (a path on this site), `link` (`true` to add the provider to the account of this browser's session, which needs a link grant) | 302 to the provider, or to `returnUrl` with `error=step-up-needed` (a link with no grant); 404 not set up |
| GET | `/api/v1/external-sign-ins/current` | Anonymous (the provider's external cookie) | query `returnUrl` | 302 to `returnUrl`, or to `/account/sign-in?error=...` or `?step=two-factor` |
| POST | `/api/v1/two-factor-sign-ins` | Anonymous (with antiforgery, after a provider) | `{ "code": string or null, "recoveryCode": string or null }` | 204 and the session cookie; 401 `unauthorized` (start again); 401 `two-factor-required`; 423; 429 |
| DELETE | `/api/v1/accounts/me/logins/{provider}` | Account | none | 204; 401; 404 not linked; 409 it is the only way in |
| POST | `/api/v1/accounts/me/login-link-grants` | Account (browser session only) | `StepUpRequest` | 204 (this session may start one link in the next 2 minutes); 400 step-up failed; 401 (also for a desktop or phone token) |

Rules: a login already linked signs in to its account (two-factor still applies). A new address
gets a new confirmed account with no password. An address whose account someone confirmed is never
linked by email alone: the redirect carries `error=link-needed`, and the owner signs in with their
password and links the provider from Security (`link=true`), which only finishes for the account
that started it. An address nobody confirmed goes to the provider's owner, and the password it was
registered with stops working. Errors in the redirect: `{provider}-failed` (such as
`google-failed`; Cancel at the provider, or a token that did not check out), `email-unverified`,
`link-needed`, `disabled`, `locked`, and `login-taken` (on a link, when another account has that
login). Linking a provider is a chain of redirects that can not carry step-up proof, so the
Security page sends the proof to `login-link-grants` first. The grant is for the browser session
that asked, works for one link start within 2 minutes, and is used up when the link starts. A failed sign-in that was going anywhere but `/account` also carries `next` with that
path, so an app's authorize page can still finish. A `returnUrl` that is not a path on this site
becomes `/account`.

- **Microsoft** uses the `common` endpoint, so personal and work or school accounts both work. A
  personal account (tenant `9188040d-6c67-4c5b-b112-36a304b66dad`) has a verified email. A work or
  school account's email counts as verified only when the ID token carries `xms_edov: true`, an
  optional claim the app registration must ask for. The issuer must name the token's own tenant.
- **Apple** posts the code back (`response_mode=form_post`) and sends the name only on the first
  sign-in. The client secret is an ES256 JWT signed with the saved key for each exchange, valid 5
  minutes. Apple's refresh token is kept sealed and revoked (`/auth/revoke`) when the account is
  deleted or Apple is unlinked; a failed revoke is logged and never stops either.

### Passkeys

An account can sign in with a passkey (WebAuthn) on the website, and the phone app can too through
`POST /device-tokens`. Every ceremony starts with a challenge: 32 random bytes kept only as their
SHA-256, with the server's state, good for five minutes and one answer, for its own purpose and
user. The relying party id is the host of `Website:SiteUrl`; an answer must come from that origin
(never from inside another site's frame) or, for the Android app, from
`android:apk-key-hash:<base64url SHA-256>` of a certificate listed in
`Website:Passkeys:AndroidCertFingerprints`. Every passkey needs user verification (fingerprint, face
or PIN), so a passkey sign-in never asks for a two-factor code.

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| POST | `/api/v1/passkey-challenges` | Anonymous for `sign-in`; Account for `register` and `step-up` | `{ "purpose": "sign-in" \| "register" \| "step-up" }` | 201 `PasskeyChallengeDto`; 400; 401 (`register` or `step-up` signed out); 429 |
| POST | `/api/v1/passkey-sign-ins` | Anonymous (with antiforgery) | `{ "challengeId": string, "credential": object }` | 204 and the session cookie; 400; 401 `unauthorized` (passkey not accepted); 403 `email-unverified`; 423 `account-locked`; 429 |
| GET | `/api/v1/users/me/passkeys` | Account | none | 200 `{ "items": PasskeyDto[] }`, oldest first; 401 |
| POST | `/api/v1/users/me/passkeys` | Account | `AddPasskeyRequest` | 201 `PasskeyDto`; 400 (step-up failed, name too long, or the answer not accepted); 401 |
| PATCH | `/api/v1/users/me/passkeys/{id}` | Account | merge patch `{ "name": string }` (1 to 50) | 200 `PasskeyDto`; 400; 401; 404 not this account's |
| DELETE | `/api/v1/users/me/passkeys/{id}` | Account | `StepUpRequest` | 204; 400 step-up failed; 401; 404 not this account's |

`PasskeyChallengeDto`: `{ "id": string, "options": object, "expiresAt": time }`, where `options` is
`PublicKeyCredentialCreationOptions` for `register` (the user handle is the account id, and the
account's passkeys are excluded) or `PublicKeyCredentialRequestOptions` for `sign-in` (no
`allowCredentials`, so the browser offers the passkeys it holds) and `step-up` (the account's
passkeys), in the WebAuthn JSON form. `credential` is the answer in the form of
`PublicKeyCredential.toJSON()`. `AddPasskeyRequest`: `{ "challengeId": string, "credential":
object, "name": string | null (up to 50; empty becomes "Passkey") }` and the `StepUpRequest`
fields. `PasskeyDto`: `{ "id": string (the credential id, base64url), "name": string, "createdAt":
time, "synced": bool }`; the public key and the attestation stay on the server. A passkey sign-in is
in the activity as `sign-in` with `method: "passkey"`; a refused answer for a passkey the site knows
is `sign-in-failed` with `reason: "passkey"` on that account.

The site also serves, for the phone apps, `GET /.well-known/assetlinks.json`
(`delegate_permission/common.get_login_creds` for `com.runovahq.app` and the fingerprints in
`Website:Passkeys:AndroidCertFingerprints`) and `GET /.well-known/apple-app-site-association`
(`webcredentials.apps` from `Website:Passkeys:AppleAppIds`, such as `TEAMID.com.runovahq.app`). Each
is 404 while its setting is empty. They are outside `/api/v1` and not in the OpenAPI document.

### Sign-in settings (Admin)

The switches and keys for the sign-in captcha (Cloudflare Turnstile), Google, Apple and Microsoft
(E52, E116), kept in the
database so an Admin can change them without a redeploy. Secrets are sealed with Data Protection
and never come back; only whether one is saved.

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/sign-in-settings` | Admin | none | 200 `SignInSettingsDto`; 401; 403 |
| PATCH | `/api/v1/sign-in-settings` | Admin | merge patch of `captchaEnabled`, `turnstileSiteKey`, `turnstileSecret`, `googleEnabled`, `googleClientId`, `googleClientSecret`, `appleEnabled`, `appleServicesId`, `appleTeamId`, `appleKeyId`, `applePrivateKey`, `appleBundleId`, `microsoftEnabled`, `microsoftClientId`, `microsoftClientSecret`, plus `captchaToken`; `If-Match` | 200 `SignInSettingsDto`; 400; 401; 403; 412; 428 |

`SignInSettingsDto`:

```json
{
  "captchaEnabled": true,
  "turnstileSiteKey": "0x4AAAAAAA...",
  "hasTurnstileSecret": true,
  "googleEnabled": true,
  "googleActive": true,
  "googleClientId": "123.apps.googleusercontent.com",
  "hasGoogleClientSecret": true,
  "googleFromEnvironment": false,
  "googleCallbackUrl": "https://runovahq.com/api/oauth/google/callback",
  "appleEnabled": true,
  "appleActive": true,
  "appleServicesId": "com.runovahq.web",
  "appleTeamId": "TEAM123456",
  "appleKeyId": "KEY1234567",
  "hasApplePrivateKey": true,
  "appleBundleId": "com.runovahq.app",
  "appleFromEnvironment": false,
  "appleCallbackUrl": "https://runovahq.com/api/oauth/apple/callback",
  "microsoftEnabled": true,
  "microsoftActive": false,
  "microsoftClientId": null,
  "hasMicrosoftClientSecret": false,
  "microsoftFromEnvironment": false,
  "microsoftCallbackUrl": "https://runovahq.com/api/oauth/microsoft/callback",
  "externalOnlyAccounts": 3,
  "updatedAt": "2026-11-06T10:00:00.000Z",
  "version": "1234"
}
```

Rules:

- A secret given replaces the saved one; `null` or an empty string removes it. Keys are trimmed:
  the site key up to 100 characters, a client id, Services ID or bundle id up to 300, Apple's team
  and key ids up to 20, a secret up to 200, and Apple's private key (the whole .p8 file, a P-256
  key in PEM) up to 2000. A private key that is not one is 400 with `errors.applePrivateKey`.
  `appleBundleId` is the phone app's bundle id, `com.runovahq.app` unless changed (E117).
- The captcha can only be on with both keys. Turning it on, or giving it new keys while it is on,
  needs `captchaToken`: a token the settings page's own widget got with the new site key (action
  `settings-check`), which Cloudflare must accept with the new secret. Otherwise 400 with
  `errors.captchaToken`. So a wrong key can never lock everyone out. Turning it off needs nothing.
- While it is on, `POST /sessions`, `/accounts`, `/verification-emails` and `/password-resets` need
  a `captchaToken` for their own form (actions `sign-in`, `register`, `verification-email`,
  `password-reset`). A token works once. Missing, used, for another form, or refused by Cloudflare
  (an outage included, since the check fails closed): 400 `validation-failed` with
  `errors.captchaToken`, before anything else about the request is checked. The captcha is checked
  after the rate limit.
- `googleActive`, `appleActive` and `microsoftActive` say whether each button shows: on, with
  every key from here or, for a key left empty here, from the environment (`googleFromEnvironment`
  and the others). Turned off, a provider is gone even with keys in the environment. New keys work
  without a restart. Each `*CallbackUrl` is the redirect URI to give that provider's console.
- `externalOnlyAccounts` counts accounts that have a linked login and no password. With their
  provider off, they get back in by setting a password through `POST /password-resets`.
- Every change writes a `sign-in-settings.update` audit entry naming the fields, never their values.
- `admin captcha-off` (the CLI) turns the captcha off and keeps its keys, for when nobody can sign in.

### Analytics settings (Admin)

The tracking tags and site verifications of the public site (E59), kept in the database so an
Admin can change them without a rebuild: Google Analytics 4, Google Ads, Google Tag Manager,
Microsoft Clarity, the Microsoft Advertising (Bing) UET tag, Search Console and Bing Webmaster
verification, and a cookie consent banner. The pages are prerendered, so the browser reads the tags
through the site's `/nav/analytics.json` (which reads `GET /site-analytics`) and loads them itself.
The site serves the verifications as `/<googleSiteVerification>.html` and `/BingSiteAuth.xml`. The
admin pages and the account panel never load a tag.

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/analytics-settings` | Admin | none | 200 `AnalyticsSettingsDto`; 401; 403 |
| PATCH | `/api/v1/analytics-settings` | Admin | merge patch of any field of `AnalyticsSettingsDto` but `updatedAt` and `version`; `If-Match` | 200 `AnalyticsSettingsDto`; 400; 401; 403; 412; 428 |
| GET | `/api/v1/site-analytics` | Anonymous | none | 200 `SiteAnalyticsDto` |

`AnalyticsSettingsDto`:

```json
{
  "tagsEnabled": true,
  "googleAnalyticsIds": ["G-ABC123XYZ9"],
  "googleAdsIds": ["AW-123456789"],
  "googleTagManagerId": "GTM-ABC1234",
  "clarityProjectId": "abcd1234ef",
  "bingUetTagId": "187654321",
  "googleSiteVerification": "google1234567890abcdef",
  "bingSiteVerification": "0123456789ABCDEF0123456789ABCDEF",
  "consentBannerEnabled": true,
  "updatedAt": "2026-11-07T10:00:00.000Z",
  "version": "1234"
}
```

`SiteAnalyticsDto`: `{ "googleAnalyticsIds": string[], "googleAdsIds": string[],
"googleTagManagerId": string | null, "clarityProjectId": string | null, "bingUetTagId": string |
null, "consentRequired": boolean, "googleSiteVerification": string | null,
"bingSiteVerification": string | null }`. The tags are empty and `consentRequired` is false while
the tags are off; the verifications are there either way.

Rules:

- Every value is trimmed; `null` or an empty string removes it, and a list is replaced whole (blanks
  and repeats dropped, at most 5). The shapes, after tidying: `googleAnalyticsIds` `G-` and 4 to 20
  letters or digits (upper case); `googleAdsIds` `AW-` and 6 to 15 digits; `googleTagManagerId`
  `GTM-` and 4 to 12 letters or digits; `clarityProjectId` 6 to 20 letters or digits (lower case);
  `bingUetTagId` 4 to 12 digits; `googleSiteVerification` the name of Search Console's HTML file
  (`google` and 8 to 54 letters or digits, a leading `/` and a trailing `.html` dropped);
  `bingSiteVerification` 16 to 64 letters or digits. Anything else: 400 with `errors.<field>`.
- `tagsEnabled` needs at least one tag (the verifications are not tags); otherwise 400 with
  `errors.tagsEnabled`.
- With `consentBannerEnabled`, the site loads no tag until the visitor allows it, and tells Google
  and Clarity that they did.
- `GET /site-analytics` is cached for 30 seconds by the API and sent with
  `Cache-Control: public, max-age=60, stale-while-revalidate=300`, so a change reaches visitors
  within a few minutes. A save clears the API's copy at once.
- Every change writes an `analytics-settings.update` audit entry naming the fields.

### Desktop sign-in

The desktop app signs in the way RFC 8252 describes for a native app: it opens
`https://runovahq.com/account/authorize?client_id=runova-desktop&redirect_uri=http://127.0.0.1:<port>/callback&response_type=code&code_challenge=<S256>&code_challenge_method=S256&state=...&device_name=...&platform=windows|macos|linux&app_version=...&device_id=<uuid>`
in the browser. The signed-in person approves the computer there, the page calls
`POST /device-authorizations` and sends the browser to the redirect it gets back, and the app trades
the code at `POST /device-tokens`.

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| POST | `/api/v1/device-authorizations` | Account (cookie, with antiforgery) | `DeviceAuthorizationRequest` | 201 `{ "redirectUrl": string, "expiresAt": time }`; 400; 401 |
| POST | `/api/v1/device-tokens` | Anonymous (no cookie, no antiforgery) | `DeviceTokenRequest` | 200 `DeviceTokenDto`; 400; 401 `unauthorized` (code or token not valid, or the demo is off); 401 `two-factor-required` (`id_token`: finish in the browser); 403 `email-unverified` (`id_token`); 409 `conflict` (`id_token`: an account has that email); 429 |
| POST | `/api/v1/sign-in-nonces` | Anonymous (no cookie, no antiforgery) | `{ "provider": "google" \| "apple" }` | 201 `{ "nonce": string, "expiresAt": time, "clientId": string \| null }`; 400; 404 not set up; 429 |
| POST | `/api/v1/qr-sign-ins` | Account | none | 201 `QrSignInDto`; 401 |
| GET | `/api/v1/qr-sign-ins/{id}` | Account | none | 200 `QrSignInStatusDto`; 401; 404 |
| POST | `/api/v1/qr-sign-ins/{id}/decisions` | Account | `{ "approve": boolean }` | 204; 400; 401; 404; 409 |
| POST | `/api/v1/qr-sign-in-claims` | Anonymous (no cookie, no antiforgery) | `QrSignInClaimRequest` | 200 `QrSignInClaimDto`; 400; 401 `unauthorized` (code not valid); 429 |
| POST | `/api/v1/qr-sign-in-polls` | Anonymous (no cookie, no antiforgery) | `QrSignInPollRequest` | 200 `QrSignInPollDto`; 400; 401 `unauthorized` (code or verifier not valid); 429 |

A signed-in browser or desktop app can also let the Runova app in with a QR code. `QrSignInDto`:
`{ "id": number, "qrText": "rq1." + code, "expiresAt": time }`. The code is 32 random bytes, kept
only as its SHA-256, good for two minutes and one claim, and asking for a new one retires any code
of that person nobody has scanned. `QrSignInClaimRequest`: `{ "code": string, "codeChallenge":
string (base64url SHA-256), "codeChallengeMethod": "S256", "platform": "android" | "ios",
"appVersion": string | null, "deviceId": uuid | null }`. `QrSignInClaimDto`: `{ "matchCode": four
digits, "expiresAt": time }`, and a claim gives two more minutes. `QrSignInStatusDto`: `{ "status":
"waiting" | "scanned" | "approved" | "declined" | "expired", "matchCode": string | null,
"expiresAt": time }`. Both screens show the match code, and only the signed-in side can approve.
Approving needs a scan; declining before a scan closes the code. `QrSignInPollRequest`: `{ "code":
string, "codeVerifier": string }`. `QrSignInPollDto`: `{ "status": "waiting" | "approved" |
"declined", "code": string | null }`, where `code` is an ordinary one-time code for
`POST /device-tokens` with the redirect URI `com.runovahq.app:/auth/callback`, handed over once.

`DeviceAuthorizationRequest`: `{ "clientId": "runova-desktop" | "runova-mobile" | "runova-mail", "redirectUri":
string (for the desktop only http://127.0.0.1:<port>/callback or http://[::1]:<port>/callback, port
1024 to 65535; for the phone only com.runovahq.app:/auth/callback; for the mail app only
com.runovahq.mail:/auth/callback), "codeChallenge": string
(base64url SHA-256), "codeChallengeMethod": "S256", "state": string, "deviceName": string (1 to
100), "platform": "windows" | "macos" | "linux", or "android" | "ios" for the phone and the mail app, "appVersion":
string | null, "deviceId": uuid | null }`. A phone's session has kind `mobile`, is named
`Runova app` and has the platform `Phone`, whatever the app sent. The Runova Mail app's has kind
`mail` and is named `Runova Mail app`; it signs in through the browser only, and its token reaches
only the rows that [Runova Mail](#runova-mail) lists. The code is 32 random bytes, kept only as its SHA-256, good for two
minutes and one use.

`DeviceTokenRequest`: `{ "grantType": "authorization_code" | "refresh_token" | "passkey" |
"id_token" | "demo", "code": string | null, "codeVerifier": string | null, "redirectUri": string | null,
"refreshToken": string | null, "challengeId": string | null, "credential": object | null,
"platform": "android" | "ios" | null, "appVersion": string | null, "deviceId": uuid | null,
"provider": "google" | "apple" | null, "idToken": string | null, "nonce": string | null,
"authorizationCode": string | null, "name": string | null }`. A code needs the verifier that
matches its challenge and the same redirect URI. The `passkey` grant is the phone app's: it answers
a `sign-in` [passkey challenge](#passkeys) and gets a phone session (`mobile`, `Runova app`,
`Phone`) as a browser approval would, with no two-factor code.

The `id_token` grant (E117) is the phone app's too, for the system's own Google sheet (Android
Credential Manager) or Sign in with Apple (iOS). The app first asks `POST /sign-in-nonces` for a
nonce for that provider, which is 32 random bytes kept only as a SHA-256, good for 5 minutes, one
use and that provider; for Google the answer's `clientId` is the web client id Credential Manager
needs. The sheet puts the nonce in the ID token. The grant checks the token's signature against
the provider's published keys, its issuer, its audience (the Google web client id, or
`appleBundleId` from the [sign-in settings](#sign-in-settings-admin) for Apple), its lifetime and
the nonce, then applies the same account rules as [Continue with
Google](#continue-with-google-apple-or-microsoft): 409 when a confirmed account already has that
email, 403 when the email is not verified. An account with two-step sign-in gets 401
`two-factor-required` and finishes in the browser sign-in, which asks for the code. For Apple, the
app also sends the authorization code, which the API trades for Apple's refresh token to revoke
later, and the name Apple gives the app only the first time. `DeviceTokenDto`:
`{ "accessToken": string, "refreshToken": string, "expiresIn": 900, "sessionId": number,
"account": AccountDto }`.

The access token lasts 15 minutes and names its session, which must still be live. The refresh
token lasts 60 days from its last use and is replaced by every refresh; only its SHA-256 is kept. A
refresh token used again more than 30 seconds after it was replaced ends its session (it was
copied), and earlier than that it is only refused (a lost answer). A computer or an app that signs in
again with the same `deviceId` replaces its old session of that kind. Each new computer is in the activity
(`device-sign-in`) and sends the owner a "new sign-in" email. Disabling a user ends all their
sessions at once.

### Demo account

App store reviewers and anyone curious can try the phone app on a demo account. The `demo` grant
of `POST /device-tokens` takes `{ "grantType": "demo", "platform": "android" | "ios",
"appVersion": string | null, "deviceId": uuid | null }`, with no credentials, under the same
per-address limit as the other grants (429 over it), and answers 200 with a `DeviceTokenDto` whose
`sessionId` and `account.id` are -1 and whose account is `Demo`, `demo@runovahq.com`. The access
token is `rdm1.` and the refresh token `rrm1.`, each a Data Protection seal of its expiry and
nothing else: 15 minutes and 30 days. A `refresh_token` grant with an `rrm1.` token answers a fresh
pair while it lasts, and can be used again until then, since nothing about it is stored. Any other
platform is 400.

The demo account is in no table. Its requests are answered after authorization, before any
endpoint, so it never writes anything: no session, activity, email, push device, idempotency
record or row of any kind. The routes the phone calls answer mock data in their usual DTOs (a team
called Northwind with four members and a pending invitation, three sessions, recent activity and
notifications, online monitors in mixed states, and three computers with remote ids from
`000000001` to `000000003`, which a real one never has). Their changes answer as the real route
would, with its status, body and validation problems, and are dropped, so reading again shows the
mock data unchanged. A step-up takes any password or code. Every other `Account` route answers 403
`demo-read-only`, a staff route 403 `forbidden`, and the hubs and the relay 401.

`Demo:Enabled` (default `true`, `Demo__Enabled` in the environment) turns it off: the `demo` grant
and an `rrm1.` refresh then answer 401 `unauthorized`, and an `rdm1.` token is refused with 401.

### Sync

Each account has one personal scope, made on first use, and each team it is in has one more
(E48.7). A scope holds the newest record of every synced item, by `collection` and `itemId`. Every
accepted record takes the scope's next revision, and the changes feed returns records after a
revision in order. A push names the revision each record was based on (0 for a new item); a stale
one is not written and comes back in `conflicts` with the stored copy, and the rest of the push is
written. Payloads are opaque text the desktop app made (shared fields in the clear and a sealed
part, or all sealed): the server stores them as they are and never reads or logs them. A scope an
account can not see answers 404.

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/sync-scopes` | Account | none | 200 `{ "items": SyncScopeDto[] }`; 401 |
| PATCH | `/api/v1/sync-scopes/{id}` | Account (scope managers) | `{ "policy": { "servers"?: bool, "environments"?: bool, "everything"?: bool } }` | 200 `SyncScopeDto`; 400; 401; 403; 404 |
| GET | `/api/v1/sync-scopes/{id}/changes` | Account | query `since` (revision, default 0), `limit` (1 to 1000, default 500) | 200 `{ "records": SyncRecordDto[], "next": number, "more": bool }`; 400; 401; 404 |
| POST | `/api/v1/sync-scopes/{id}/records` | Account (not a Viewer) | `{ "records": SyncPushRecord[] }` (1 to 100) | 200 `{ "accepted": [{ "collection", "itemId", "revision" }], "conflicts": SyncRecordDto[] }`; 400; 401; 403; 404; 409 the key changed; 413 a record over 1 MB, or the scope full; 429 |
| DELETE | `/api/v1/sync-scopes/{id}/records` | Account (scope managers) | `StepUpRequest` | 204 (every record gone, new epoch); 400; 401; 403; 404 |
| GET | `/api/v1/sync-scopes/{id}/usage` | Account | none | 200 `{ "records": int, "bytes": number, "quotaBytes": number, "collections": { [name]: int } }`; 401; 404 |
| GET | `/api/v1/sync-scopes/{id}/keys/current` | Account | none | 200 `{ "version": int, "envelope": object, "setAt": time }`; 401; 404 no key yet |
| PUT | `/api/v1/sync-scopes/{id}/keys/current` | Account (scope managers) | `{ "version": int, "envelope": object }` | 200 the same shape; 400; 401; 403; 404; 409 not the next version |
| DELETE | `/api/v1/sync-scopes/{id}/keys/current` | Account (scope managers) | `StepUpRequest` | 204 (key and sealed records gone, new epoch); 400; 401; 403; 404 |

`SyncScopeDto`: `{ "id": number, "kind": "personal" | "team", "teamId": number | null, "name":
string, "canWrite": bool, "canManage": bool, "latestRevision": number, "epoch": int, "keyVersion":
int | null, "policy": { "servers": bool, "environments": bool, "everything": bool } }`. For a
personal scope the account is its manager; for a team, its Owners and Admins are. A Viewer has
`canWrite: false`.

`SyncPushRecord`: `{ "collection": string (2 to 40 of a-z, 0-9 and -, starting with a letter),
"itemId": string (1 to 64 of letters, digits, . : - _), "baseRevision": number, "deleted": bool,
"encryption": "none" | "e2ee", "keyVersion": int | null, "payload": string | null }`. A delete has
no payload and anything else has one, up to 1 MB. An `e2ee` record must use the scope's current
`keyVersion`. A team scope takes only the collections the desktop app can share (`projects`,
`environments`, `ssh-servers`, `rdp-servers`, `database-connections`, `vault-entries`,
`health-targets`, `api-collections`, `error-tracking`, `prompt-templates`); a record of any other
collection, such as `settings`, makes the push a 400. `SyncRecordDto` is the stored record: `{ "collection", "itemId", "revision",
"deleted", "encryption", "keyVersion", "payload", "updatedAt" }`. Deletes stay in the feed for 90
days. A scope holds up to `Sync__QuotaBytes` of payload (200 MB unless set), and an account may push
`Sync__PushesPerMinute` times a minute (120 unless set).

The key envelope is the scope's end-to-end key, wrapped by the desktop app with the passphrase and
with the recovery key; the server can not open it. The first key is version 1. Sending the current
version again stores a new wrapping of the same key (a new passphrase); the next version is a new
key (after someone left a team), and the app seals the scope's records again under it. Deleting the
key (a lost passphrase and recovery key) deletes every sealed record, which nobody can open any
more. Deleting the key or the records starts a new `epoch`, which tells each computer to forget
what it knew of the scope and send what it holds again.

### Teams

Accounts in a team share its sync scope. Roles: `owner` (everything, the only role that changes or
removes Owners and Admins or deletes the team), `admin` (invites, and manages Members and Viewers),
`member` (reads and writes the team's items) and `viewer` (reads them only). A team always keeps an
Owner. A team an account is not in answers 404. Invitations go to an email address and only an
account with that address confirmed sees and accepts them, so the email links to
`https://runovahq.com/account/invitations` and carries no secret. They last 7 days, and inviting
an address again replaces its invitation.

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/teams` | Account | none | 200 `{ "items": TeamDto[] }`; 401 |
| POST | `/api/v1/teams` | Account | `{ "name": string (1 to 80) }` | 201 `TeamDto` (the caller is its Owner); 400; 401 |
| GET | `/api/v1/teams/{id}` | Account (member) | none | 200 `TeamDto`; 401; 404 |
| PATCH | `/api/v1/teams/{id}` | Account (Owner or Admin) | merge patch of `name` | 200 `TeamDto`; 400; 401; 403; 404 |
| DELETE | `/api/v1/teams/{id}` | Account (Owner) | `StepUpRequest` | 204 (members, invitations, scope and records gone); 400; 401; 403; 404 |
| GET | `/api/v1/teams/{id}/members` | Account (member) | none | 200 `{ "items": TeamMemberDto[] }`; 401; 404 |
| PATCH | `/api/v1/teams/{id}/members/{userId}` | Account (Owner or Admin) | `{ "role": string, "password"?: string, "code"?: string }` (a step-up) | 200 `TeamMemberDto`; 400; 401; 403; 404; 409 the last Owner |
| DELETE | `/api/v1/teams/{id}/members/{userId}` | Account (the member, or an Owner or Admin) | `StepUpRequest` (not needed to leave) | 204; 400; 401; 403; 404; 409 the last Owner |
| GET | `/api/v1/teams/{id}/invitations` | Account (Owner or Admin) | none | 200 `{ "items": TeamInvitationDto[] }`; 401; 403; 404 |
| POST | `/api/v1/teams/{id}/invitations` | Account (Owner or Admin) | `{ "email": string, "role": string }` | 201 `TeamInvitationDto`; 400; 401; 403; 404; 409 already a member; 429 |
| DELETE | `/api/v1/teams/{id}/invitations/{invitationId}` | Account (Owner or Admin) | none | 204; 401; 403; 404 |
| GET | `/api/v1/teams/{id}/activities` | Account (Owner or Admin) | query `page`, `pageSize` | 200 `Page<ActivityDto>`; 400; 401; 403; 404 |
| GET | `/api/v1/invitations` | Account | none | 200 `{ "items": [{ "id", "teamId", "teamName", "role", "invitedBy", "expiresAt" }] }`; 401 |
| POST | `/api/v1/invitations/{id}/acceptances` | Account | none | 201 `TeamDto`; 401; 404 not for this account, or expired |
| DELETE | `/api/v1/invitations/{id}` | Account | none | 204 (declined); 401; 404 |

`TeamDto`: `{ "id": number, "name": string, "role": string, "memberCount": int, "scopeId": number,
"createdAt": time }`. `TeamMemberDto`: `{ "userId": number, "email": string, "displayName":
string, "role": string, "joinedAt": time }`. `TeamInvitationDto`: `{ "id": number, "email": string,
"role": string, "createdAt": time, "expiresAt": time }`. Removing a member ends their access to the
team's scope at once; the app then suggests rotating the team key. Deleting an account that is the
only Owner of a team with other members is a 409 until the team has another Owner or is deleted;
a team of one goes with its account.

### Boards

A team plans its work on boards (E138): lists of cards, with labels and people on them. Boards are
on every account type and are stored readable by the server: they are not part of sync. A board
belongs to one team. What a person may do on it, its `access`, is `read`, `write` or `manage`:

- A `team` board: the team's Owners and Admins manage it, Members change it, Viewers read it. The
  board role `admin` raises a Member to `manage`, and `viewer` lowers one to `read`.
- A `private` board: only the people added to it, by their board role (`admin`, `member`,
  `viewer`). A team Viewer only ever reads.
- An Owner of the team who was not added to a private board has `access` `name`: the board is in
  their list with its name, and they can claim it. To anyone else it is not there.

A board the caller can not read answers 404, and one they can read but not change 403. A closed
board answers 409 to every change but opening it again and deleting it. Over 600 changes a minute
by one account is a 429.

Every change to a board raises its `revision`. A client reads the board once, then
`GET /boards/{id}/changes?since=` with the revision it has. Rows come whole, an archived one with
its `archivedAt`, and `deleted` names the ones that are gone. The archived lists and cards of a
board are not in the board itself, and the cards of an archived list go with it. `reload: true`
means read the board again. The hub at `/hubs/notifications` sends `BoardChanged`
(`{ "teamId", "boardId", "revision", "home": bool }`) to everyone who can read the board and to the
team's Owners. `home` says the list of boards changed too.

A new or moved row goes to `"place"`: `"top"` or `"bottom"` (the default), or right after
`"afterId"`. The server keeps a `position` per row; sort by it, then by `id`.

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/boards` | Account | query `state`: `open` (the default) or `closed` | 200 `{ "items": BoardSummaryDto[] }`, in the order the caller put them in, then the others by name; 400; 401 |
| PUT | `/api/v1/accounts/me/board-order` | Account | `{ "boardIds": number[] }` (1 to 1000, each once) | 204; 400; 401; 429. The boards named take the places they already had, in the order they are named, and the others stay where they are. Boards the caller can not see are passed over. The order is the caller's own, and their other devices hear `BoardChanged` with `home` |
| POST | `/api/v1/boards` | Account (not a Viewer of the team) | `{ "teamId": number, "name": string (1 to 120), "description"?: string (up to 5000), "background"?: string, "visibility"?: "team" or "private", "lists"?: string[] or "template"?: string (a key of `board-templates`, whose name the board has unless given) }` | 201 `BoardSummaryDto` (the caller is its admin); 400; 401; 403; 404 not in that team; 409 the team has 500 boards; 422; 429 |
| GET | `/api/v1/boards/{id}` | Account (`read`) | none | 200 `BoardDto`; 401; 404 |
| PATCH | `/api/v1/boards/{id}` | Account (`manage`) | merge patch of `name`, `description`, `background`, `visibility`, `closed`, `isTemplate` | 200 `BoardSummaryDto`; 400; 401; 403; 404; 409; 429 |
| DELETE | `/api/v1/boards/{id}` | Account (`manage`) | none | 204; 401; 403; 404; 409 not closed; 429 |
| GET | `/api/v1/boards/{id}/changes` | Account (`read`) | query `since` (a revision) | 200 `BoardChangesDto`; 400; 401; 404 |
| GET | `/api/v1/boards/{id}/activities` | Account (`read`) | query `page`, `pageSize` | 200 `Page<BoardActivityDto>`, newest first; 400; 401; 404 |
| POST | `/api/v1/boards/{id}/claims` | Account (Owner of the team) | none | 201 `BoardSummaryDto` (the caller is now its admin); 401; 403; 404; 429 |
| PUT | `/api/v1/boards/{id}/stars/current` | Account (`read`) | none | 204; 401; 404; 429 |
| DELETE | `/api/v1/boards/{id}/stars/current` | Account (`read`) | none | 204; 401; 404; 429 |
| PUT | `/api/v1/boards/{id}/watches/current` | Account (`read`) | none | 204; 401; 404; 429 |
| DELETE | `/api/v1/boards/{id}/watches/current` | Account (`read`) | none | 204; 401; 404; 429 |
| POST | `/api/v1/boards/{id}/visits` | Account (`read`) | none | 204 (`lastOpenedAt` is now); 401; 404; 429 |
| PUT | `/api/v1/boards/{id}/members/{userId}` | Account (`manage`) | `{ "role": "admin", "member" or "viewer" }` | 200 `BoardPersonDto`; 400; 401; 403; 404 not in the team; 409 the last admin of a private board; 429 |
| DELETE | `/api/v1/boards/{id}/members/{userId}` | Account (the person, or `manage`) | none | 204; 401; 403; 404; 409 the last admin of a private board; 429 |
| POST | `/api/v1/boards/{id}/lists` | Account (`write`) | `{ "name": string (1 to 120), "color"?: string, "place"?: string, "afterId"?: number }` | 201 `BoardListDto`; 400; 401; 403; 404; 409 the board has 100 lists; 422; 429 |
| GET | `/api/v1/boards/{id}/archived-lists` | Account (`read`) | none | 200 `{ "items": BoardListDto[] }`, the last archived first; 401; 404 |
| PATCH | `/api/v1/board-lists/{id}` | Account (`write`) | merge patch of `name`, `color`, `wipLimit` (1 to 999), `archived` | 200 `BoardListDto`; 400; 401; 403; 404; 409; 429 |
| DELETE | `/api/v1/board-lists/{id}` | Account (`write`) | none | 204 (its cards too); 401; 403; 404; 409 not archived; 429 |
| POST | `/api/v1/board-lists/{id}/moves` | Account (`write`, on both boards) | `{ "place"?: string, "afterId"?: number, "boardId"?: number }` | 200 `BoardListDto`; 400; 401; 403; 404; 409; 429 |
| POST | `/api/v1/board-lists/{id}/copies` | Account (`write`) | `{ "name"?: string }` | 201 `BoardListDto`, right after the original and with its open cards; 400; 401; 403; 404; 409; 429 |
| POST | `/api/v1/board-lists/{id}/sorts` | Account (`write`) | `{ "by": "title", "due", "created" or "newest" }` | 204; 400; 401; 403; 404; 409; 429 |
| POST | `/api/v1/board-lists/{id}/card-moves` | Account (`write`) | `{ "toListId": number }`, on the same board | 204 (every open card moved to the end of that list); 400; 401; 403; 404; 409; 429 |
| POST | `/api/v1/board-lists/{id}/card-archives` | Account (`write`) | none | 204 (every open card archived); 401; 403; 404; 409; 429 |
| POST | `/api/v1/boards/{id}/labels` | Account (`write`) | `{ "name"?: string (up to 50), "color": string }` | 201 `BoardLabelDto`; 400; 401; 403; 404; 409 the board has 100 labels; 429 |
| PATCH | `/api/v1/board-labels/{id}` | Account (`write`) | merge patch of `name`, `color` | 200 `BoardLabelDto`; 400; 401; 403; 404; 409; 429 |
| DELETE | `/api/v1/board-labels/{id}` | Account (`write`) | none | 204 (off every card too); 401; 403; 404; 409; 429 |
| POST | `/api/v1/board-lists/{id}/cards` | Account (`write`) | `{ "title": string (1 to 500), "description"?: string (Markdown, up to 50000), "coverColor"?: string, "startAt"?: time, "dueAt"?: time, "labelIds"?: number[], "memberIds"?: number[], "place"?: string, "afterId"?: number }` | 201 `CardDto`; 400; 401; 403; 404; 409 the board is full; 422; 429 |
| GET | `/api/v1/boards/{id}/archived-cards` | Account (`read`) | query `q` (in the title), `page`, `pageSize` | 200 `Page<CardDto>`, the last archived first; 400; 401; 404 |
| GET | `/api/v1/cards/{id}` | Account (`read`) | none | 200 `CardDetailDto` with an ETag; 401; 404 |
| PATCH | `/api/v1/cards/{id}` | Account (`write`) | merge patch of `title`, `description`, `coverColor`, `coverFileId` (one of its own pictures), `location` (up to 300), `startAt`, `dueAt`, `remindMinutes` (before it is due, 0 to 40320), `repeat`, `completed`, `archived`, `isTemplate`; `If-Match` when it has `title` or `description` | 200 `CardDetailDto` with an ETag; 400; 401; 403; 404; 409; 412 someone else changed the title or the description; 428; 429 |
| DELETE | `/api/v1/cards/{id}` | Account (`write`) | none | 204; 401; 403; 404; 409 not archived; 429 |
| POST | `/api/v1/cards/{id}/moves` | Account (`write`, on both boards) | `{ "listId": number, "place"?: string, "afterId"?: number }` | 200 `CardDto`; 400; 401; 403; 404; 409; 429 |
| POST | `/api/v1/cards/{id}/copies` | Account (`write`, on both boards) | `{ "listId"?: number, "title"?: string, "place"?: string, "afterId"?: number }` | 201 `CardDto`, right after the original when no list or place is given; 400; 401; 403; 404; 409; 422; 429 |
| PUT | `/api/v1/cards/{id}/labels/{labelId}` | Account (`write`) | none | 204; 401; 403; 404; 409; 429 |
| DELETE | `/api/v1/cards/{id}/labels/{labelId}` | Account (`write`) | none | 204; 401; 403; 404; 409; 429 |
| PUT | `/api/v1/cards/{id}/members/{userId}` | Account (`write`) | none | 204; 401; 403; 404 they can not read the board; 409; 429 |
| DELETE | `/api/v1/cards/{id}/members/{userId}` | Account (`write`) | none | 204; 401; 403; 404; 409; 429 |
| GET | `/api/v1/cards/{id}/activities` | Account (`read`) | query `page`, `pageSize` | 200 `Page<BoardActivityDto>`, newest first; 400; 401; 404 |
| POST | `/api/v1/cards/{id}/checklists` | Account (`write`) | `{ "name"?: string (1 to 120), "copyOfId"?: number (a checklist to copy, unticked), "place"?: string, "afterId"?: number }` | 201 `ChecklistDto`; 400; 401; 403; 404; 409 the card has 50; 422; 429 |
| PATCH | `/api/v1/checklists/{id}` | Account (`write`) | merge patch of `name` | 200 `ChecklistDto`; 400; 401; 403; 404; 409; 429 |
| DELETE | `/api/v1/checklists/{id}` | Account (`write`) | none | 204; 401; 403; 404; 409; 429 |
| POST | `/api/v1/checklists/{id}/moves` | Account (`write`) | `{ "place"?: string, "afterId"?: number }` | 200 `ChecklistDto`; 400; 401; 403; 404; 409; 429 |
| POST | `/api/v1/checklists/{id}/items` | Account (`write`) | `{ "text": string (1 to 1000), "assigneeId"?: number, "dueAt"?: time, "place"?: string, "afterId"?: number }` | 201 `ChecklistItemDto`; 400; 401; 403; 404; 409 the checklist has 200; 422; 429 |
| PATCH | `/api/v1/checklist-items/{id}` | Account (`write`) | merge patch of `text`, `completed`, `assigneeId`, `dueAt` | 200 `ChecklistItemDto`; 400; 401; 403; 404; 409; 429 |
| DELETE | `/api/v1/checklist-items/{id}` | Account (`write`) | none | 204; 401; 403; 404; 409; 429 |
| POST | `/api/v1/checklist-items/{id}/moves` | Account (`write`) | `{ "checklistId"?: number (on the same card), "place"?: string, "afterId"?: number }` | 200 `ChecklistItemDto`; 400; 401; 403; 404; 409; 429 |
| POST | `/api/v1/checklist-items/{id}/cards` | Account (`write`) | none | 201 `CardDto`: the item is now a card of its own, right below its old one, with its person and due date; 401; 403; 404; 409; 422; 429 |
| GET | `/api/v1/cards/{id}/comments` | Account (`read`) | query `page`, `pageSize` | 200 `Page<CardCommentDto>`, newest first; 400; 401; 404 |
| POST | `/api/v1/cards/{id}/comments` | Account (`write`) | `{ "text": string (Markdown, 1 to 10000) }` | 201 `CardCommentDto`; 400; 401; 403; 404; 409; 422; 429 |
| PATCH | `/api/v1/card-comments/{id}` | Account (who wrote it, with `write`) | merge patch of `text` | 200 `CardCommentDto`; 400; 401; 403; 404; 409; 429 |
| DELETE | `/api/v1/card-comments/{id}` | Account (who wrote it, or `manage`) | none | 204; 401; 403; 404; 409; 429 |
| PUT | `/api/v1/card-comments/{id}/reactions/{name}` | Account (`write`) | none | 204; 401; 403; 404 no such comment or reaction; 409; 429 |
| DELETE | `/api/v1/card-comments/{id}/reactions/{name}` | Account (`write`) | none | 204; 401; 403; 404; 409; 429 |
| PUT | `/api/v1/cards/{id}/votes/current` | Account (`write`) | none | 204; 401; 403; 404; 409; 429 |
| DELETE | `/api/v1/cards/{id}/votes/current` | Account (`write`) | none | 204; 401; 403; 404; 409; 429 |
| PUT | `/api/v1/cards/{id}/watches/current` | Account (`read`) | none | 204; 401; 404; 429 |
| DELETE | `/api/v1/cards/{id}/watches/current` | Account (`read`) | none | 204; 401; 404; 429 |
| POST | `/api/v1/cards/{id}/files` | Account (`write`) | multipart: `file` (up to 25 MB) | 201 `BoardAttachmentDto`; 400; 401; 403; 404; 409 the card has 100, or the team 2 GB; 413; 415; 429 |
| POST | `/api/v1/cards/{id}/links` | Account (`write`) | `{ "url": string (http or https), "name"?: string (up to 200) }` | 201 `BoardAttachmentDto`; 400; 401; 403; 404; 409; 422; 429 |
| PATCH | `/api/v1/card-attachments/{id}` | Account (`write`) | merge patch of `name` | 200 `BoardAttachmentDto`; 400; 401; 403; 404; 409; 429 |
| DELETE | `/api/v1/card-attachments/{id}` | Account (`write`) | none | 204; 401; 403; 404; 409; 429 |
| GET | `/api/v1/card-attachments/{id}/downloads` | Account (`read`) | none | 200 the file, always as a download of type `application/octet-stream`; 206 for a range; 401; 404 |
| GET | `/api/v1/card-attachments/{id}/previews` | Account (`read`) | none | 200 `image/webp`, at most 1200 pixels on a side; 401; 404 it is not a picture |
| PUT | `/api/v1/boards/{id}/backgrounds/current` | Account (`manage`) | multipart: `file`, a PNG, JPEG or WebP | 200 `BoardSummaryDto`; 400; 401; 403; 404; 409; 413; 415; 429 |
| DELETE | `/api/v1/boards/{id}/backgrounds/current` | Account (`manage`) | none | 204; 401; 403; 404; 409; 429 |
| GET | `/api/v1/boards/{id}/backgrounds/current` | Account (`read`) | none | 200 `image/webp`; 401; 404 it has none |
| POST | `/api/v1/boards/{id}/fields` | Account (`write`) | `{ "name": string (1 to 50), "type": "text", "number", "checkbox", "date" or "select", "options"?: [{ "name": string, "color"?: string }] (1 to 50, for a select), "onCard"?: bool }` | 201 `BoardFieldDto`; 400; 401; 403; 404; 409 the board has 50; 429 |
| PATCH | `/api/v1/board-fields/{id}` | Account (`write`) | merge patch of `name`, `onCard`, `options` (all of them; one that names the `id` it had is kept, and cards lose a choice that is gone) | 200 `BoardFieldDto`; 400; 401; 403; 404; 409; 429 |
| DELETE | `/api/v1/board-fields/{id}` | Account (`write`) | none | 204 (its values too); 401; 403; 404; 409; 429 |
| POST | `/api/v1/board-fields/{id}/moves` | Account (`write`) | `{ "place"?: string, "afterId"?: number }` | 200 `BoardFieldDto`; 400; 401; 403; 404; 409; 429 |
| PUT | `/api/v1/cards/{id}/fields/{fieldId}` | Account (`write`) | `{ "value": string or null }` | 204; 400; 401; 403; 404; 409; 429 |
| PUT | `/api/v1/cards/{id}/relations/{otherId}` | Account (`write`, and `read` on the other card) | `{ "kind": "relates" or "blocks" }` | 204 (in place of the relation the two had); 400; 401; 403; 404; 409; 429 |
| DELETE | `/api/v1/cards/{id}/relations/{otherId}` | Account (`write`) | none | 204 (whichever way round it was); 401; 403; 404; 409; 429 |
| GET | `/api/v1/cards` | Account | query `q`, `page`, `pageSize` | 200 `Page<CardHitDto>`, the last changed first, from every open board the person can read; 400; 401 |
| GET | `/api/v1/accounts/me/assignments` | Account | none | 200 `{ "cards": CardHitDto[], "items": AssignedItemDto[] }`: what is open and theirs, what is due first at the top, up to 500 of each; 401 |
| GET | `/api/v1/accounts/me/board-preferences` | Account | none | 200 `{ "emails": "off", "hourly" (the default) or "instant" }`; 401 |
| PUT | `/api/v1/accounts/me/board-preferences` | Account | `{ "emails": string }` | 200 the same; 400; 401; 429 |
| GET | `/api/v1/board-templates` | Account | none | 200 `{ "items": [{ "key", "name", "about", "background", "lists": string[], "cards": int }] }`; 401 |
| POST | `/api/v1/boards/{id}/copies` | Account (`read`, and not a Viewer of the team it goes to) | `{ "name"?: string, "teamId"?: number, "visibility"?: string, "cards"?: bool (true unless given) }` | 201 `BoardSummaryDto`; 400; 401; 403; 404; 409 the team has 500 boards; 422; 429 |
| POST | `/api/v1/board-imports` | Account (not a Viewer of the team) | query `teamId`, `name`, `visibility`; multipart: `file`, the JSON export of a Trello or Runova board (up to 25 MB) | 201 `{ "board": BoardSummaryDto, "lists", "cards", "comments": int, "notes": string[] }`, where `notes` says what was left out; 400; 401; 403; 404; 409; 413; 415; 429 |
| GET | `/api/v1/boards/{id}/exports/{format}` | Account (`read`) | none | 200 the board as a download, `json` (which can be imported) or `csv` (a row per card); 401; 404 |
| GET | `/api/v1/boards/{id}/rules` | Account (`read`) | none | 200 `{ "items": BoardRuleDto[] }`; 401; 404 |
| POST | `/api/v1/boards/{id}/rules` | Account (`manage`) | `{ "name": string (1 to 120), "enabled"?: bool, "trigger": RulePart, "conditions"?: RulePart[] (up to 10), "actions": RulePart[] (1 to 10) }` | 201 `BoardRuleDto`; 400; 401; 403; 404; 409 the board has 100 rules; 422; 429 |
| PATCH | `/api/v1/board-rules/{id}` | Account (`manage`) | merge patch of `name`, `enabled`, `trigger`, `conditions`, `actions` | 200 `BoardRuleDto`; 400; 401; 403; 404; 409; 429 |
| DELETE | `/api/v1/board-rules/{id}` | Account (`manage`) | none | 204; 401; 403; 404; 409; 429 |
| GET | `/api/v1/board-rules/{id}/runs` | Account (`read`) | query `page`, `pageSize` | 200 `Page<BoardRuleRunDto>`, newest first, of the last 30 days; 400; 401; 404 |
| POST | `/api/v1/board-rules/{id}/runs` | Account (`write`) | `{ "cardId"?: number (for a button on a card) }` | 201 `BoardRuleRunDto`: the button was pressed; 400; 401; 403; 404; 409 it is no button, it is off, or the card does not meet its conditions; 429 |
| GET | `/api/v1/boards/{id}/shares/current` | Account (`manage`) | none | 200 `BoardShareDto`; 401; 403; 404 no such board, or no link |
| PUT | `/api/v1/boards/{id}/shares/current` | Account (`manage`) | none | 200 `BoardShareDto`, the same link if it was on; 401; 403; 404; 409; 429 |
| DELETE | `/api/v1/boards/{id}/shares/current` | Account (`manage`) | none | 204 (the link stops working at once); 401; 403; 404; 409; 429 |
| GET | `/api/v1/shared-boards/{token}` | Anonymous | `If-None-Match` | 200 `SharedBoardDto`; 304; 404; 429 |
| GET | `/api/v1/shared-boards/{token}/cards/{id}` | Anonymous | none | 200 `SharedCardDetailDto`; 404; 429 |
| GET | `/api/v1/shared-boards/{token}/previews/{id}` | Anonymous | none | 200 `image/webp`, a picture on a card; 404; 429 |
| GET | `/api/v1/shared-boards/{token}/backgrounds/current` | Anonymous | none | 200 `image/webp`; 404; 429 |

A card or list that moves to another board keeps its description, checklists, files, links and
comments, its labels by name and color, and its field values by the field's name and type (what the
other board lacks is made there). People who can not read the other board come off it, and it gets
that board's next `number`. A copy takes the same along, without the comments and votes. A card that
is a template is on nobody's list of work, no rule touches it and its copies are plain cards. On a
board that is one, nothing happens by itself: no reminders, no schedules. A copy of a board has its
open lists, labels, fields, picture and rules, and its open cards if they are wanted.

A rule (E140) is a trigger, conditions and actions. Each is a `RulePart`: `{ "type": string }` and the
fields that type uses, with a `?` where one may be left out. Other fields are dropped.

| Triggers | Fields |
|---|---|
| `card-created`, `card-added` (made in the list or moved to it) | `listId?` |
| `card-moved` | `listId?`, `fromListId?` |
| `card-completed`, `card-reopened`, `card-archived`, `dates-changed` | |
| `label-added`, `label-removed` | `labelId?` |
| `member-added`, `member-removed` | `userId?` |
| `checklist-completed`, `comment-added` | `text?` (that its name or the comment contains) |
| `field-changed` | `fieldId`, `value?` |
| `due` | `minutes` after the due date, before it when negative |
| `schedule` | `unit` (`day`, `weekday`, `week` or `month`), `every?`, `day?` (0 for Sunday, or the day of the month), `minutes` (after midnight), `timeZone` (an IANA name) |
| `card-button`, `board-button` | `color?` |

| Conditions, each with `not?` | Fields |
|---|---|
| `list`, `label` | `listId`, or `labelId` |
| `member` | `userId?` (anyone at all without it) |
| `due` | `value`, as `due:` in a search |
| `completed`, `checklists` (it has items and all are ticked) | |
| `text` (in the title or the description) | `text` |
| `field` | `fieldId`, `value?` (filled in at all without it) |
| `idle` | `days` without a change |

| Actions | Fields |
|---|---|
| `move` | `listId`, `place?` |
| `complete`, `reopen`, `archive`, `clear-due` | |
| `add-label`, `remove-label` | `labelId` (all of them without it, when removing) |
| `add-member`, `remove-member` | `userId?` (whoever set off the rule, or everyone when removing) |
| `set-due` | `days` from today, `minutes` (after midnight), `timeZone` |
| `set-cover` | `color?` |
| `set-field` | `fieldId`, `value?` |
| `add-checklist` | `text` (its name), `items` (string[], up to 50) |
| `comment`, `notify` | `text` (up to 2000), and `userId?` for who is told |
| `create-card` | `listId`, `text?` (the title), `cardId?` (a template to copy), `place?` |
| `sort-list` | `listId`, `value` (`title`, `due`, `created` or `newest`) |

Texts can hold `{card}`, `{number}`, `{list}`, `{board}`, `{person}` and `{date}`. Rules run in the change
that set them off, so a client gets both as one revision. A rule can set off another, but runs once
per card in one change, and one change sets off 200 runs at most (or, when it changes many cards at
once, as many as those need). A `schedule` and a `board-button`
have no card: the actions go to the open cards that meet the conditions, up to 500 a run, and there
has to be a condition unless the actions are only `create-card` and `sort-list`. After a pause a
schedule runs once. A rule that names a list, label, person, field or card that is gone does nothing,
and its `problem` says what is missing.

A share link opens `/b/{token}` on the website, for anyone who has it and without an account. It is
off until a board's admin turns it on. What it shows has no people, comments, activity or files, only
the pictures on cards. Every answer says `X-Robots-Tag: noindex, nofollow`, and everything that can
not be read that way is the same 404. One address gets 600 reads a minute.

A mention in a comment is `@[Name](user:12)`, or `@[Everyone](user:all)`. Only the id counts.
Reactions: `thumbs-up`, `thumbs-down`, `heart`, `party`, `laugh`, `confused`, `eyes`, `rocket`.

`repeat` is `{ "unit": "day", "weekday", "week", "month" or "year", "every"?: 1 to 99,
"offsetMinutes"?: the person's distance from UTC }`, or null, and needs a due date. Completing the
card makes the next one in the list it was set to repeat in, and the completed one stops repeating.

`q` takes words and `"a phrase"` (in the title, description, checklists and comments), `#12`, `@me`,
`@name`, `label:`, `list:`, `board:`, `due:` (`overdue`, `day`, `week`, `month`, `none`, `any`), `is:`
(`open`, `done`, `archived`, `starred`, `watching`, `template`) and `has:` (`description`, `checklist`,
`comments`, `files`, `members`, `labels`, `cover`), and `-` before any of them. A card has to match
them all. Archived cards are only found with `is:archived`.

People are told about a card through [Notifications](#notifications), category `boards`: when they
are put on it or on an item (`board-assigned`), when a comment names them (`board-mentioned`), when
someone comments on a card they are on or watch (`board-commented`), when it is moved, completed,
archived or gets other dates (`board-changed`), and when it is nearly due (`board-due`). The
`itemId` is `card-{id}`. Nobody is told about their own change, or about a board they can not read.

`BoardSummaryDto`: `{ "id", "teamId", "teamName", "name", "description": string | null,
"background": string, "backgroundFileId": number | null, "visibility": "team" | "private", "access": string, "starred": bool,
"watching": bool, "lastOpenedAt": time | null, "openCards": int | null, "isTemplate": bool,
"shared": bool (its link is on), "createdAt": time,
"closedAt": time | null, "revision": int }`; with `access` `name`, the description and the number of
cards are null. `BoardDto`: `{ "board": BoardSummaryDto, "lists": BoardListDto[], "labels":
BoardLabelDto[], "fields": BoardFieldDto[], "people": BoardPersonDto[], "buttons": BoardButtonDto[],
"cards": CardDto[] }`. `BoardButtonDto`: `{ "id" (of the rule), "name", "trigger": "card-button" |
"board-button", "color": string | null }`. `BoardChangesDto`: the same seven with `"revision"`, `"reload": bool` and `"deleted": [{ "kind":
"list" | "card" | "label" | "field", "id" }]`;
`board` and `people` are always whole, and `buttons` is whole or, when no rule changed, null. `BoardPersonDto`: `{ "userId", "displayName", "teamRole",
"boardRole": string | null, "access" }`, with no email address. `BoardListDto`: `{ "id", "boardId",
"name", "color": string | null, "position", "wipLimit": int | null, "archivedAt": time | null,
"revision" }`. `BoardLabelDto`: `{ "id", "boardId", "name", "color", "position", "revision" }`.

`CardDto`: `{ "id", "boardId", "listId", "number": int, "title", "hasDescription": bool,
"isTemplate": bool, "coverColor": string | null, "coverFileId": number | null, "location": string | null, "startAt",
"dueAt", "completedAt": time | null, "repeats": bool, "labelIds": number[], "memberIds": number[],
"fields": [{ "fieldId", "value": string }], "checklistItems", "checklistDone", "comments",
"attachments", "votes": int, "position", "createdAt", "updatedAt", "archivedAt": time | null,
"revision" }`. A field value is text in one form per type: `12.5`, `true`, `2026-12-24`, or the id of
an option.
`CardDetailDto`: `{ "card": CardDto, "description": string | null, "createdBy": number | null,
"createdByName": string | null, "version": string, "checklists": ChecklistDto[], "attachments":
BoardAttachmentDto[], "relations": CardRelationDto[], "voterIds": number[], "watching": bool,
"remindMinutes": int | null, "repeat": { "unit", "every" } | null }`, where `version` is the ETag and
changes only with the title and the description.

`ChecklistDto`: `{ "id", "cardId", "name", "position", "items": ChecklistItemDto[] }`.
`ChecklistItemDto`: `{ "id", "checklistId", "text", "position", "completedAt": time | null,
"assigneeId": number | null, "dueAt": time | null }`. `CardCommentDto`: `{ "id", "cardId", "authorId",
"authorName": string | null (their account is gone), "via": "rule" | "import" | null (then nobody here
wrote it, and the name is the rule's or the one in the file), "text", "createdAt", "editedAt": time | null,
"reactions": [{ "name", "userIds": number[] }] }`. `BoardAttachmentDto`: `{ "id", "cardId", "name",
"url": string | null (a file), "size": int, "previewWidth", "previewHeight": int | null (not a
picture), "createdBy", "createdByName", "createdAt" }`. `BoardFieldDto`: `{ "id", "boardId", "name",
"type", "options": [{ "id": string, "name", "color": string | null }], "onCard": bool, "position",
"revision" }`. `CardRelationDto`: `{ "cardId", "kind": "relates" | "blocks" | "blocked-by", "title",
"number", "boardId", "boardName", "listName", "completedAt", "archivedAt" }`; a card the caller can
not read is left out. `CardHitDto`: `{ "card": CardDto, "boardName", "background", "listName",
"teamId", "teamName" }`. `AssignedItemDto`: `{ "id", "text", "dueAt", "cardId", "cardTitle",
"cardNumber", "boardId", "boardName", "background" }`. `BoardActivityDto`: `{ "id", "cardId": number | null, "actorId":
number | null (a clock), "actorName": string | null (their account is gone), "rule": string | null
(the name of the rule that did it), "action": string, "at": time, "details": object | null }`; names
in it are as they were then.

`BoardRuleDto`: `{ "id", "boardId", "name", "enabled": bool, "trigger": RulePart, "conditions",
"actions": RulePart[], "createdBy", "createdByName", "createdAt", "nextRunAt": time | null (a
schedule), "lastRunAt": time | null, "runCount": int, "problem": string | null }`. `BoardRuleRunDto`:
`{ "id", "ruleId", "cardId": number | null, "cardTitle", "cards": int (it acted on), "problem": string |
null, "actorId", "actorName", "at" }`. `BoardShareDto`: `{ "url": string | null (the key to show it is
gone: turn it off and on), "createdAt", "createdByName" }`.

`SharedBoardDto`: `{ "name", "description", "background", "hasPicture": bool, "revision", "lists": [{
"id", "name", "color", "position" }], "labels": [{ "id", "name", "color", "position" }], "fields": [{ "id",
"name", "type", "options", "onCard", "position" }], "cards": SharedCardDto[] }`. `SharedCardDto` is a
`CardDto` without `boardId`, `isTemplate`, `repeats`, `memberIds`, `comments`, `attachments`, `votes` and
the times it was made, changed and archived. `SharedCardDetailDto`: `{ "card": SharedCardDto, "description",
"checklists": [{ "name", "items": [{ "text", "completed": bool, "dueAt" }] }], "pictures": [{ "id", "name",
"previewWidth", "previewHeight" }], "links": [{ "name", "url" }] }`.

Colors of labels, covers and lists: `green`, `yellow`, `orange`, `red`, `purple`, `blue`, `sky`,
`lime`, `pink`, `gray`. Backgrounds: `runova` (the default), `slate`, `ocean`, `plum`, `ember`, `sand`, `dawn`, `aurora`,
`dusk`, `lagoon`, `meadow`, `nebula`.

### Dependency alerts

The desktop app uploads the direct dependencies of each project (E51) into the sync scope the
project lives in, by the project's sync `itemId`: only `ecosystem`, `name`, `version` and `dev`,
never a path or a file. Everyone who can see the scope (the account, or each member of the team)
hears about it. Once a day, at a time that moves by up to 3 hours either way from one day to the
next, the server asks npm, NuGet, pub.dev and OSV about each package (once per package for every
project, through a 6 hour cache) and keeps what holds now as the project's findings. Each person is
told about the new ones they asked for, once, in the app, on the website and on Telegram when they
linked a chat. Turning alerts off deletes the inventories in the account's own scope; a team's stay
for its other members. An upload while alerts are off is a 409.

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| PUT | `/api/v1/sync-scopes/{scopeId}/package-inventories/{itemId}` | Account (not a Viewer) | `{ "projectName": string (1 to 200), "packages": [{ "ecosystem": "npm", "nuget" or "pub", "name": string, "version": string (1 to 100), "dev": bool }] }` (up to 5000) | 201 `PackageInventoryDto` (new); 200 `PackageInventoryDto` (replaced, or the same upload again, which changes nothing); 400; 401; 403; 404; 409 alerts are off |
| DELETE | `/api/v1/sync-scopes/{scopeId}/package-inventories/{itemId}` | Account (not a Viewer) | none | 204; 401; 403; 404 |
| GET | `/api/v1/dependency-findings` | Account | none | 200 `{ "enabled": bool, "total": int, "items": ProjectFindingsDto[] }`; 401 |
| GET | `/api/v1/accounts/me/dependency-alert-settings` | Account | none | 200 `DependencyAlertSettingsDto` with an ETag; 401 |
| PATCH | `/api/v1/accounts/me/dependency-alert-settings` | Account | merge patch of `DependencyAlertSettingsDto`, `If-Match` | 200 `DependencyAlertSettingsDto`; 400; 401; 412; 428 |
| PUT | `/api/v1/accounts/me/muted-projects/{inventoryId}` | Account | none | 204 (muted); 401; 404 |
| DELETE | `/api/v1/accounts/me/muted-projects/{inventoryId}` | Account | none | 204 (told again); 401; 404 |

`PackageInventoryDto`: `{ "id": number, "scopeId": number, "itemId": string, "projectName": string,
"packageCount": int, "uploadedAt": time, "lastCheckedAt": time | null }`.
`DependencyAlertSettingsDto`: `{ "enabled": bool, "securityMinSeverity": "critical" | "high" |
"moderate" | "low" | "off", "deprecated": bool, "major": bool, "minor": bool, "patch": bool,
"inApp": bool, "telegram": bool }`; the defaults are on, `high`, deprecated and major on, minor and
patch off, both channels on. `ProjectFindingsDto`: `{ "inventoryId": number, "scopeId": number,
"itemId": string, "projectName": string, "muted": bool, "lastCheckedAt": time | null, "total":
int (0 when muted), "worstSeverity": string | null, "counts": { "security", "deprecated", "major",
"minor", "patch" }, "findings": FindingDto[] }`, with only the kinds the settings ask for.
`FindingDto`: `{ "ecosystem", "name", "kind": "security" | "deprecated" | "major" | "minor" |
"patch", "currentVersion", "targetVersion": string | null (the fix, or the newer release),
"advisoryId": string | null, "severity": string | null, "summary": string | null, "firstSeenAt":
time }`.

### Notifications

Messages for one account, newest first: one per project and check listing what is new
(`kind: "dependency-updates"`), online monitor changes, plan notices (`kind: "plan"`), and the
events a signed-in computer forwards. A connected app hears each one at once on the SignalR hub at
`/hubs/notifications` (outside `/api/v1`, Account auth: the session cookie, or the device token
as a bearer header or, on the hub path only, as the `access_token` query value the SignalR clients
send). The hub sends `NotificationCreated(UserNotificationDto)`,
`DependencySummaryChanged({ "total": int, "projects": int })` and the online monitor messages (see
Online monitors); clients call nothing on it. Ending a session closes its hub connections.

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/notifications` | Account | query `page`, `pageSize`, `unread` (bool) | 200 `Page<UserNotificationDto>` plus `"unread": int`; 400; 401 |
| PATCH | `/api/v1/notifications/{id}` | Account | `{ "read": bool }` | 200 `UserNotificationDto`; 400; 401; 404 |
| POST | `/api/v1/notification-read-markers` | Account | `{ "before": time or null }` (now when null) | 201 `{ "marked": int }`; 400; 401 |

`UserNotificationDto`: `{ "id": number, "kind": string, "title": string, "body": string (one line
per package), "severity": string | null (the worst advisory in it), "scopeId": number | null,
"itemId": string | null, "inventoryId": number | null, "createdAt": time, "readAt": time | null,
"category": string }`.

### Push notifications

Each account switches notification **categories** on or off; they all start on, and a category
applies to the push services and to a phone's live hub connection. Category ids: `agent-needs-input`,
`agent-finished`, `tasks`, `boards`, `pipelines`, `deploys`, `monitors`, `dependencies`, `relay`, `ai-limits`,
`security-news`, `tool-updates`, `remote`, `account`. Messages made on the server carry their own
`kind` and map onto a category (`dependency-updates` to `dependencies`, the `monitor-*` kinds to
`monitors`, the `board-*` kinds to `boards`, `plan` to `account`); a forwarded message's `kind` is its category.

A computer forwards an event as a category and short named fields, never a message: the server
composes the one line a phone shows from a fixed template. Field values must be plain names (no
control characters, line breaks or shell punctuation, `agent` up to 40 characters and `project`
and `subject` up to 80); unknown properties are refused, so nothing else can be added to the
line. Terminal output and secrets have no field to go in. Forwarded messages are visible only to
phones and the account's sessions of kind `mobile`. When no phone is signed in, or the category is
off, nothing is stored and `notificationId` is null.

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/accounts/me/notification-preferences` | Account | none | 200 `{ "items": NotificationPreferenceDto[] }`, one per category in display order; 401 |
| PUT | `/api/v1/accounts/me/notification-preferences/{category}` | Account | `{ "enabled": bool }` | 200 `NotificationPreferenceDto`; 400; 401; 404 unknown category |
| PUT | `/api/v1/accounts/me/push-devices/current` | Account, `mobile` or `mail` session | `{ "platform": "android" \| "ios", "pushToken": string, "sealKeyId": string \| null, "accountTag": string \| null }` | 200 `PushDeviceDto`; 400; 401; 403 |
| DELETE | `/api/v1/accounts/me/push-devices/current` | Account | none | 204; 401 |
| GET | `/api/v1/accounts/me/notification-listeners` | Account | none | 200 `{ "count": int, "sealing": bool }` (signed-in phones; a computer forwards nothing at 0; `sealing` is whether notifications are to be end-to-end encrypted); 401 |
| GET | `/api/v1/accounts/me/encryption-preferences` | Account | none | 200 `EncryptionDto`; 401 |
| PUT | `/api/v1/accounts/me/encryption-preferences/{item}` | Account | `{ "enabled": bool }` | 200 `EncryptionDto`; 400; 401; 403 (`plan-required`); 404; 409 (`needs-key`) |
| POST | `/api/v1/notification-events` | Account, `desktop` session | `NotificationEventRequest` | 201 `{ "notificationId": number \| null }`; 400; 401; 403; 429 |

`NotificationPreferenceDto`: `{ "category": string, "label": string, "enabled": bool }`.
`PushDeviceDto`: `{ "id": number, "platform": string, "updatedAt": time }`; the token itself is
write-only. `pushToken` is the FCM registration token on Android and the APNs device token on
iOS. A session has at most one push device, and registering again replaces it. Several accounts
can be signed in on one phone, each with its own `mobile` session, and each registers the same
token for itself: every account gets its own pushes. An account holds a token once, so when the
same person signs in again on that phone the token moves from their earlier session to the new
one, and other accounts keep theirs. Ending the session removes the device, so a signed-out
account gets no more pushes on that phone. A token the push service says is gone is removed for
every account that held it.

`accountTag` is an opaque name the phone picks for the account, 8 to 32 letters, digits, dashes or
underscores (anything else is a 400 on `accountTag`). It comes back in every push to that
account, so a phone with several accounts knows whose push it is. Registering without it clears
it. Neither the token nor the tag is ever returned.

`NotificationEventRequest`: `{ "category": string, "status": string | null, "agent": string | null,
"project": string | null, "subject": string | null, "itemId": string | null }`. `status` is one of
the statuses the category has (see the table in the source: pipelines has `failed`, `passed`,
`fixed`, `attention`, `gave-up`; tasks has `finished`, `failed`, `needs-input`, `added`; deploys has
`critical`, `warning`, `info`, `review`; monitors has `failed`, `recovered`; relay has `attention`,
`finished`, `planner-ready`, `planner-questions`, `planner-failed`; ai-limits has `threshold`,
`reset`; remote has `connected`, `locked`; the others have none). `itemId` is the desktop's id of the project
or target, up to 64 letters, digits, dots, dashes or underscores.

A push is sent through FCM (Android) or APNs (iOS) with the line as its text and `category`,
`notificationId` and (when present) `itemId` as data; the same message arrives as
`NotificationCreated` for a phone that is connected, so the app can collapse the two by
`notificationId`. When the device has an `accountTag`, the push also carries `account` set to it.
On FCM such a push is data only (no `notification` block, the line goes in `data.fallback`, and
`data.account` is the tag), so the app decides what to show. On APNs `account` sits at the top
level next to `category`, and `aps.mutable-content` is 1 so the app's extension runs. A device with
no tag gets the same push as before. The push services read `Push__Fcm__ProjectId`, `Push__Fcm__ClientEmail`,
`Push__Fcm__PrivateKey`, `Push__Apns__KeyId`, `Push__Apns__TeamId`, `Push__Apns__PrivateKey` and
`Push__Apns__BundleId` (default `com.runovahq.app`, and `Push__Apns__MailBundleId`, default
`com.runovahq.mail`, for the mail app); without them that service is off and logs it
once.

### Runova Mail

A Runova Mail server belongs to whoever installed it. This website never sees its mail, its
addresses or its people. All it does is wake the phones that asked for that (E159).

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/mail-servers` | Account | none | 200 `{ "items": MailServerDto[], "limit": int }`; 401 |
| POST | `/api/v1/mail-servers` | Account | `{ "name": string (1 to 100) }` | 201 `MailServerKeyDto`; 400; 401; 409 (the account has `limit` servers) |
| PATCH | `/api/v1/mail-servers/{id}` | Account (owner) | merge patch of `name` | 200 `MailServerDto`; 400; 401; 404 |
| DELETE | `/api/v1/mail-servers/{id}` | Account (owner) | none | 204 (its secret and its phones' subscriptions stop working); 401; 404 |
| POST | `/api/v1/mail-servers/{id}/keys` | Account (owner) | none | 201 `MailServerKeyDto` (the secret in use works until the new key is used); 401; 404 |
| POST | `/api/v1/mail-server-registrations` | Anonymous (no cookie, no antiforgery) | `{ "key": string }` | 201 `{ "serverId": uuid, "secret": string }`; 401 (a key nobody made, or used, or older than a day); 429 |
| DELETE | `/api/v1/mail-servers/current` | Mail server | none | 204 (it is forgotten, with its subscriptions); 401 |
| POST | `/api/v1/mail-events` | Mail server | `{ "events": [{ "subscription": uuid, "message": string }] }` (1 to 100) | 200 `{ "gone": uuid[] }`; 400; 401; 429 (60 requests a minute for each server) |
| POST | `/api/v1/mail-subscriptions` | Account, `mail` session | `{ "serverId": uuid, "accountTag": string }` | 200 `{ "id": uuid, "serverId": uuid }`; 400; 401; 403; 404 (no such registered server); 409 (the server has 500) |
| DELETE | `/api/v1/mail-subscriptions/{id}` | Account, `mail` session | none | 204; 401 |

`MailServerDto`: `{ "id": number, "serverId": uuid, "name": string, "registered": bool,
"keyExpiresAt": time | null, "phones": int, "createdAt": time, "lastEventAt": time | null }`.
`MailServerKeyDto`: `{ "server": MailServerDto, "key": string }`.

**Connecting a server.** The owner makes a key (`rmk1.` and 32 random bytes), which is shown once, and
gives it to the server. The server trades it within a day for its secret (`rms1.`, its id and 32
random bytes). The key works once, and only the SHA-256 of either is kept. An account has at most 5
servers, and one whose key ran out unused makes room by itself. Disabling an account shuts its
servers out.

**Listening.** Anyone with a mailbox on the server can listen, with their own Runova account: the mail
app signs in (session kind `mail`), registers its push token, asks its own mail server for the
`serverId`, and gives that server the subscription's `id`. `accountTag` is an opaque name the phone
picks for the mailbox, 8 to 32 letters, digits, dashes or underscores, and comes back in its pushes.
Asking again with the same tag gives the same subscription. A subscription ends with its sign-in.

**Events.** `message` is the server's own id of the message, 1 to 40 letters, digits, dashes or
underscores. Any other field is a 400, so there is no place for an address, a sender, a subject or a
word of the text. `gone` names the subscriptions that ended or never were this server's, for the
server to forget. The events wait in the database, one row for each subscription: mail that arrives
within 10 seconds of a push waits and shares the next one, and a push service that does not answer
is tried again for an hour.

**The push** reads "New mail" under the app's name, with `category` `mail`, `itemId` the message's id,
`notificationId` 0 and `account` the tag: data only on FCM, and `aps.mutable-content` 1 on APNs. The
app fetches the sender and the subject from its own server and shows those.

**What a `mail` session reaches:** `GET /accounts/me`, `DELETE /sessions/current`, its push device and
its subscriptions. Everything else answers 403, the hubs included.

### Telegram

The RunovaHQ bot (`Telegram__BotToken`, `Telegram__BotUsername`, `Telegram__WebhookSecret`) sends
dependency alerts to a chat the account linked. Without them the bot is off: `available` is false
and a link code is a 503. The account page asks for a link code, the person opens the `t.me` link
and presses Start, and the bot's `/start <code>` links that chat; the code works once, for 15
minutes. `/stop` in the chat unlinks it. A chat that blocks the bot is unlinked on the next send.
On start the API points the bot's webhook at `/api/v1/telegram-updates`.

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/accounts/me/telegram-links/current` | Account | none | 200 `{ "available": bool, "linked": bool, "botUsername": string or null, "chatName": string or null, "linkedAt": time or null }`; 401 |
| DELETE | `/api/v1/accounts/me/telegram-links/current` | Account | none | 204; 401; 404 none linked |
| POST | `/api/v1/accounts/me/telegram-link-codes` | Account | none | 201 `{ "url": string, "expiresAt": time }`; 401; 503 the bot is not set up |
| POST | `/api/v1/telegram-updates` | Anonymous (the `X-Telegram-Bot-Api-Secret-Token` header) | a Telegram update | 200 (always, once the secret matches); 401; 404 the bot is not set up |

### Account types and plans

An account's **type** (E53) sets what online monitoring (E55) allows it: how many active online
monitors (`maxCloudMonitors`, null for unlimited), the shortest interval (`minIntervalSec`), and
how many days of raw results are kept (`historyDays`). Admins define the types; the seeded ones are
Free (1, 300 s, 7 days), Go (10, 300 s, 30 days), Pro (50, 60 s, 90 days) and Ultra (unlimited,
30 s, 365 days). An account without a subscription that is active or past due, inside its period,
is on Free. A team's scope uses the type of its owner (the most generous one, with several owners).

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/account-types` | Anonymous (Admin for `includeInactive`) | query `includeInactive` (bool) | 200 `AccountTypeDto[]`, cheapest first; 403 |
| POST | `/api/v1/account-types` | Admin | `AccountTypeWrite` with `key` and `name` | 201 `AccountTypeDto`; 400; 401; 403; 409 the key is taken |
| GET | `/api/v1/account-types/{id}` | Admin | none | 200 `AccountTypeDto` with an ETag; 401; 403; 404 |
| PATCH | `/api/v1/account-types/{id}` | Admin | merge patch of `AccountTypeWrite`; `If-Match` | 200 `AccountTypeDto`; 400; 401; 403; 404; 412; 428 |
| DELETE | `/api/v1/account-types/{id}` | Admin | `If-Match` | 204; 401; 403; 404; 409 it is Free, or accounts had it; 412; 428 |
| GET | `/api/v1/accounts/me/subscriptions/current` | Account | none | 200 `AccountPlanDto`; 401 |
| GET | `/api/v1/accounts/me/payments` | Account | query `page`, `pageSize` | 200 `Page<PaymentDto>`; 400; 401 |
| POST | `/api/v1/accounts/me/checkout-sessions` | Account | `{ "accountTypeId": number, "interval": "month" or "year" }` | 201 `{ "url": string }` (Stripe Checkout); 400; 401; 409 already on a paid type; 503 card payments are not set up, or Stripe failed |
| POST | `/api/v1/accounts/me/billing-portal-sessions` | Account | none | 201 `{ "url": string }` (the Stripe portal); 401; 404 never paid by card; 503 |
| POST | `/api/v1/accounts/me/crypto-invoices` | Account | `{ "accountTypeId": number, "months": int }` (one of `cryptoMonths`) | 201 `{ "url": string }` (the NOWPayments invoice); 400; 401; 409 pays by card; 503 crypto payments are not set up, or NOWPayments failed |
| GET | `/api/v1/users/{id}/subscriptions/current` | Admin | none | 200 `{ "accountType": AccountTypeDto, "subscription": SubscriptionDto or null }`; 401; 403; 404 |
| PUT | `/api/v1/users/{id}/subscriptions/current` | Admin | `{ "accountTypeId": number, "endsAt": time or null }` | 200 as GET; 400; 401; 403; 404; 409 the account pays by card |
| DELETE | `/api/v1/users/{id}/subscriptions/current` | Admin | none | 204; 401; 403; 404 none; 409 the account pays by card |
| GET | `/api/v1/payments` | Admin | query `page`, `pageSize`, `userId`, `status`, `sort` (`-createdAt` default, `createdAt`, `amountCents`, `-amountCents`, `email`, `-email`; amounts compare as cents, whatever the currency) | 200 `Page<AdminPaymentDto>`; 400; 401; 403 |
| GET | `/api/v1/payment-settings` | Admin | none | 200 `PaymentSettingsDto`; 401; 403 |
| PATCH | `/api/v1/payment-settings` | Admin | merge patch of `stripeEnabled`, `stripePublishableKey`, `stripeSecretKey`, `stripeWebhookSecret`, `nowPaymentsEnabled`, `nowPaymentsApiKey`, `nowPaymentsIpnSecret`, `nowPaymentsSandbox`, `cryptoMonths`; `If-Match` | 200 `PaymentSettingsDto`; 400; 401; 403; 412; 428 |
| POST | `/api/v1/payment-connection-checks` | Admin | `{ "provider": "stripe" or "nowpayments" }` | 200 `{ "provider", "ok": bool, "detail": string }`; 400; 401; 403 |
| POST | `/api/v1/stripe-events` | Anonymous (the `Stripe-Signature` header) | a Stripe event | 200 (also for an event already handled or not ours); 401; 404 not set up |
| POST | `/api/v1/nowpayments-events` | Anonymous (the `x-nowpayments-sig` header) | a NOWPayments IPN | 200 (likewise); 401; 404 not set up |

`AccountTypeDto`: `{ "id": number, "key": string, "name": string, "description": string,
"features": string[], "sortOrder": int, "isFree": bool, "isActive": bool, "highlight": bool,
"maxCloudMonitors": int | null, "minIntervalSec": int, "historyDays": int, "monthlyPriceCents":
int | null, "yearlyPriceCents": int | null, "currency": string, "version": string }`.
`AccountTypeWrite` has the same fields less `id`, `isFree` and `version`; `key` (2 to 32 lower-case
letters, digits and dashes, starting with a letter) is given once and never changes.
`AccountPlanDto`: `{ "accountType": AccountTypeDto, "subscription": SubscriptionDto | null,
"cardPayments": bool, "cryptoPayments": bool, "cryptoMonths": int[], "canManageCard": bool }`.
`SubscriptionDto`: `{ "id": number, "accountTypeId": number, "provider": "stripe" | "nowpayments" |
"manual", "status": "active" | "past_due" | "canceled" | "expired", "startedAt": time,
"currentPeriodEnd": time | null, "cancelAtPeriodEnd": bool, "endedAt": time | null }`.
`PaymentDto`: `{ "id": number, "provider": string, "accountTypeId": number, "accountTypeName":
string, "months": int | null, "amountCents": number, "currency": string, "status": "pending" |
"paid" | "failed" | "expired", "providerStatus": string | null, "invoiceUrl": string | null (while
pending), "createdAt": time, "paidAt": time | null }`. `AdminPaymentDto` adds `userId`, `email` and
`orderId` and leaves out `invoiceUrl`. `PaymentSettingsDto`: `{ "stripeEnabled": bool,
"stripePublishableKey": string | null, "hasStripeSecretKey": bool, "hasStripeWebhookSecret": bool,
"stripeWebhookUrl": string, "nowPaymentsEnabled": bool, "hasNowPaymentsApiKey": bool,
"hasNowPaymentsIpnSecret": bool, "nowPaymentsSandbox": bool, "nowPaymentsIpnUrl": string,
"cryptoMonths": int[], "updatedAt": time | null, "version": string }`.

Rules:

- An account has at most one subscription that gives it a type. A card one (Stripe) renews by
  itself and is changed or canceled in Stripe's portal; a prepaid one (crypto, or given by an
  Admin) has an end date. While one is on a paid type, card checkout is a 409; crypto on top of a
  card subscription is a 409.
- Card: the first checkout makes the Stripe customer, and the type's product and price; a new
  price makes a new Stripe price and archives the old one. The subscription's own events
  (`customer.subscription.created`, `.updated`, `.deleted`) set the type, the status and the
  period end; `invoice.paid` and `invoice.payment_failed` add to the payments. A card
  subscription past its period is ended three days later if Stripe said nothing.
- Crypto: the invoice's price is the monthly price times the months, or the yearly price for 12.
  Only an IPN with `payment_status` `finished`, our `order_id`, and the invoice's amount and
  currency credits the account. The same type again adds the months to its end date; another
  type starts now, with the time left on the old one added at the ratio of their monthly prices.
- Every webhook event is acted on once (by Stripe's event id, or NOWPayments' payment id and
  status). A wrong signature is 401 and changes nothing. The Stripe signature has a 5 minute
  tolerance. The NOWPayments one is HMAC-SHA512, hex, over the body with its keys sorted at every
  level and no spaces, keyed with the IPN secret.
- A provider can only be on with its keys: Stripe's secret key and webhook signing secret,
  NOWPayments' API key and IPN secret. Secrets are write-only, sealed, and never in the audit log.
  `cryptoMonths` is 1 to 4 different periods of 1 to 24 months.
- `minIntervalSec` is from `Monitoring__MinIntervalSec` (30 unless set) to 86400; `historyDays` 1
  to 3650; prices 0 to 10000000 cents or null; Free has no price and can not be archived or
  removed. A type an account ever had can be archived (`isActive: false`) but not removed.
- Prepaid crypto plans are reminded a week and a day before they end, once each, in the app, by
  email and on Telegram (`kind: "plan"`). An ended plan says so the same ways.
- Changes write `account-type.create`, `account-type.update`, `account-type.delete`,
  `payment-settings.update`, `subscription.assign` and `subscription.remove` audit entries.

### Monitoring nodes (Admin)

Online checks (E54, E55) run on **monitoring nodes**: small services in Docker that connect out to
the Monitoring Gateway over a WebSocket (`wss://<gateway address>/link`, through nginx and
Cloudflare like any site) and prove on every link that they hold the key of their certificate.
Nothing else of the website is open to them. An
Admin adds a node here and gets a one-time enrollment token (24 hours, kept as its SHA-256 only);
the node makes its own ECDSA key, sends a certificate request with the token to
`/monitoring-node-enrollments`, and gets a 7 day client certificate from the private Node CA with
`urn:runova:node:{id}` in its subject alternative name. The private key never leaves the node, and
the CA's key never leaves the API. A node renews over its link with the certificate it has, for the
key it has. Monitor access keys reach a node sealed to its own seal key, never in the clear.

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/monitoring-nodes` | Admin | none | 200 `MonitoringNodeDto[]`, by region then name; 401; 403 |
| POST | `/api/v1/monitoring-nodes` | Admin | `MonitoringNodeWrite` with `name` and `region` | 201 `{ "node": MonitoringNodeDto, "enrollment": EnrollmentTokenDto }`; 400; 401; 403; 409 the name is taken |
| GET | `/api/v1/monitoring-nodes/{id}` | Admin | none | 200 `MonitoringNodeDto` with an ETag; 401; 403; 404 |
| PATCH | `/api/v1/monitoring-nodes/{id}` | Admin | merge patch of `MonitoringNodeWrite`; `If-Match` | 200 `MonitoringNodeDto`; 400; 401; 403; 404; 409 the node is revoked or the name is taken; 412; 428 |
| DELETE | `/api/v1/monitoring-nodes/{id}` | Admin | `If-Match` | 204; 401; 403; 404; 409 it enrolled and is not revoked; 412; 428 |
| POST | `/api/v1/monitoring-nodes/{id}/enrollment-tokens` | Admin | none | 201 `EnrollmentTokenDto` (replaces an unused one); 401; 403; 404; 409 the node is revoked |
| POST | `/api/v1/monitoring-nodes/{id}/revocations` | Admin | none | 200 `MonitoringNodeDto`; 401; 403; 404 |
| POST | `/api/v1/monitoring-node-enrollments` | Anonymous (the token), rate limited like sign-in | `{ "token": string, "csr": base64 DER PKCS#10 }` | 201 `NodeEnrollmentDto`; 400 the request or its key (ECDSA below P-256, RSA below 3072 bits) is refused; 401 the token is wrong, used or ran out; 429; 503 online monitoring is not set up |

`MonitoringNodeDto`: `{ "id": number, "name": string, "region": string, "capacity": int, "status":
"pending" | "online" | "offline" | "revoked", "draining": bool, "softwareVersion": string | null,
"remoteAddress": string | null, "enrolledAt": time | null, "connectedAt": time | null,
"lastSeenAt": time | null, "monitors": int, "checksLastMinute": int, "queuedResults": int,
"lagMs": int, "allowedAddresses": string[], "enrollmentTokenExpiresAt": time | null (while a token
is unused), "certificateExpiresAt": time | null, "createdAt": time, "revokedAt": time | null,
"version": string }`. A node that sent no heartbeat for 45 seconds shows as `offline` at once;
the liveness job writes it every minute and moves its monitors.
`MonitoringNodeWrite`: `{ "name": string (1 to 60), "region": string (2 to 32 lower-case letters,
digits and dashes), "capacity": int (1 to 10000, 100 is a normal node), "allowedAddresses":
string[] (IP addresses or CIDR ranges, 20 at most; empty allows any), "draining": bool }`.
Draining keeps the node connected but gives it nothing to check.
`EnrollmentTokenDto`: `{ "token": string (starts with rnn_, shown once), "expiresAt": time,
"apiUrl": string }`.
`NodeEnrollmentDto`: `{ "nodeId": number, "certificate": base64 DER, "caCertificates": base64 DER[],
"gatewayAddress": string, "expiresAt": time }`. Enrolling again with a new token revokes the
node's older certificates.

Revoking a node marks it and all its certificates revoked and tells every gateway, which closes
its stream at once and refuses those certificates from then on. The gateways and the API talk only
through Wolverine on the internal RabbitMQ, which has no published port; the gateway acks a node's
result batch only after the API answered that it has it. All changes write `monitoring-node.create`,
`monitoring-node.update`, `monitoring-node.enrollment-token`, `monitoring-node.drain`,
`monitoring-node.revoke` and `monitoring-node.delete` audit entries, which never hold a token.

### Online monitors

An online monitor (E55) is a desktop monitor that Runova's nodes check day and night instead of
the computer. It lives in a sync scope (personal, or a team's) and names the desktop monitor by
its item id. Synced records are sealed, so the desktop also sends the project, environment and
monitor names in plain text, and the access key, which is sealed with Data Protection, given only
to the node that checks it, and never sent back. Everyone who can see the scope reads its
monitors; Owners, Admins and Members change them; a Viewer only reads, and can mute a monitor for
themselves. A scope or monitor the account can not see answers 404.

The scope's account type sets the limits (a team's is its owner's; with several owners, the most
generous): creating an active monitor, resuming one, or setting an interval checks them, and
breaking one answers 409 (`limit` and `accountType` extensions) or 400 on `intervalSec`. A paused
monitor does not count. No type checks more often than every 30 seconds.

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/cloud-monitors` | Account | query `scopeId` (optional; all the account sees without it) | 200 `{ "items": CloudMonitorDto[] }`, by project, environment and name; 401; 404 no such scope |
| POST | `/api/v1/cloud-monitors` | Account | `CloudMonitorWrite` with `scopeId`, `itemId`, `name`, `projectName`, `url` and `intervalSec` | 201 `CloudMonitorDto` with an ETag; 400; 401; 403 a Viewer; 404 no such scope; 409 over the type's limit, or this item is online already |
| GET | `/api/v1/cloud-monitors/usage` | Account | none | 200 `MonitoringUsageDto`; 401 |
| GET | `/api/v1/cloud-monitors/{id}` | Account | none | 200 `CloudMonitorDto` with an ETag; 401; 404 |
| PATCH | `/api/v1/cloud-monitors/{id}` | Account | merge patch of `CloudMonitorWrite` (not `scopeId` or `itemId`); `If-Match` | 200 `CloudMonitorDto`; 400; 401; 403 a Viewer; 404; 409 resuming goes over the limit; 412; 428 |
| DELETE | `/api/v1/cloud-monitors/{id}` | Account | `If-Match` | 204, with its history; 401; 403 a Viewer; 404; 412; 428 |
| PUT | `/api/v1/cloud-monitors/{id}/secrets/current` | Account | `{ "secret": string }` | 204; 400 the monitor sends no key, or the key is not one; 401; 403 a Viewer; 404 |
| GET | `/api/v1/cloud-monitors/{id}/samples` | Account | query `from`, `to` (ISO 8601; the last 24 hours by default, 31 days at most) | 200 `{ "items": CloudMonitorSampleDto[] }`, oldest first, the newest 2000; 400; 401; 404 |
| GET | `/api/v1/cloud-monitors/{id}/hours` | Account | query `from`, `to` (the last 30 days by default, 400 at most) | 200 `{ "items": CloudMonitorHourDto[] }`, oldest first; 400; 401; 404 |
| GET | `/api/v1/cloud-monitors/{id}/incidents` | Account | query `page`, `pageSize` | 200 `Page<CloudMonitorIncidentDto>`, newest first; 400; 401; 404 |
| PUT | `/api/v1/cloud-monitors/{id}/mutes/me` | Account | none | 204 (no alerts about it for this account; the same again changes nothing); 401; 404 |
| DELETE | `/api/v1/cloud-monitors/{id}/mutes/me` | Account | none | 204; 401; 404 |

`CloudMonitorWrite`: `{ "scopeId": number, "itemId": string (1 to 64 letters, digits and . : - _),
"name": string, "projectName": string, "environmentName": string | null (each up to 200),
"url": string (http or https, up to 2048; a public address: not this computer, a private network
or a name that only works on one; http only with allowInsecure), "intervalSec": int (the type's
floor to 86400), "timeoutSec": int (2 to 60, shorter than the interval; 10 by default),
"authMode": "none" | "bearer" | "basic" (none by default), "secret": string (the bearer key, or
user:password for basic; required unless none, up to 1024), "allowInsecure": bool, "paused":
bool, "notifyInApp": bool (true by default), "notifyTelegram": bool (false by default) }`.
Changing `authMode` drops the stored key. Resuming clears `suspendedReason`.
`CloudMonitorDto`: the fields above but `secret`, and `"id": number, "hasSecret": bool,
"secretChangedAt": time | null, "suspendedReason": "over-limit" | null (Runova paused it when the
type went down), "muted": bool (for this account), "canWrite": bool, "status":
CloudMonitorStatusDto, "createdAt": time, "updatedAt": time, "version": string`.
`CloudMonitorStatusDto`: `{ "verdict": "up" | "down" | "degraded" | "paused" | "unknown",
"state": "pass" | "warn" | "fail" | "unreachable" | "unauthorized" | "invalid" | null,
"lastCheckedAt": time | null, "latencyMs": int | null, "httpStatus": int | null, "problem": string
| null (redacted by the node), "region": string | null, "confirming": bool (a change waits for its
second sample or a second opinion), "openIncident": CloudMonitorIncidentDto | null, "uptime24h":
number | null (0 to 1), "services": CloudMonitorServiceDto[] (the last check's services, passing
ones too; empty before the first check and from a node too old to send them) }`.
`CloudMonitorServiceDto`: `{ "key": string, "status": "pass" | "warn" | "fail", "componentType":
string | null, "observedValue": string | null (as text, such as "26.4"), "observedUnit": string |
null, "message": string | null, "code": string | null, "hint": string | null }`, all redacted by
the node.
`CloudMonitorSampleDto`: `{ "at": time, "state": string, "latencyMs": int | null, "httpStatus":
int | null, "region": string | null, "problem": string | null }`.
`CloudMonitorHourDto`: `{ "hour": time (UTC), "checks": int, "failures": int, "warnings": int,
"avgLatencyMs": int | null, "maxLatencyMs": int | null }`.
`CloudMonitorIncidentDto`: `{ "id": number, "monitorId": number, "openedAt": time, "resolvedAt":
time | null, "state": string, "problem": string | null, "region": string | null (the node that
saw it), "confirmedFrom": string | null (the region of the second opinion; none with one node) }`.
`MonitoringUsageDto`: `{ "scopes": [{ "scopeId": number, "kind": "personal" | "team", "name":
string, "canWrite": bool, "accountTypeKey": string, "accountTypeName": string, "maxMonitors": int
| null (no limit), "minIntervalSec": int, "historyDays": int, "active": int, "paused": int }] }`.

A monitor goes down when two checks in a row on its node find a problem (warn is degraded, not
down) and a second node, in another region when there is one, finds it too; with no other node, or
no answer within two minutes, the first node's word stands. It comes back up after two good checks.
Each change saves a `monitor-down` or `monitor-recovered` notification (`itemId` is the desktop
monitor) for every member who did not mute it, when `notifyInApp` is on, and queues the RunovaHQ
Telegram message for those who linked a chat, when `notifyTelegram` is on. When a scope's type
goes down (it ended, an Admin changed it or the type, a team changed owners), the newest monitors
over the limit are paused with `suspendedReason` `over-limit`, intervals under the floor are
lengthened, and every member gets a `monitor-plan` notification. Raw samples are kept for the
type's `historyDays`; hours and incidents are kept for good. The notifications hub also sends
`CloudMonitorUpdated(CloudMonitorLiveDto)` after each result, with `{ "id": number, "scopeId":
number, "itemId": string, "paused": bool, "status": CloudMonitorStatusDto }`, and
`CloudMonitorsChanged({ "scopeId": number })` when a scope's monitors were added, changed or
removed. The website connects to the hub with its session cookie; the negotiation is a POST, so it
carries the antiforgery header.

### Runova Anywhere

Connecting to a computer by its Runova ID, as a teammate or with an unattended-access password
(E60). Each signed-in desktop app registers its computer once and gets a Runova ID: nine digits
that never start with 0, drawn at random and never given out again. A new computer takes no
requests until its owner allows something. The owner's own computers may connect without anyone
accepting (`allowOwnDevices`); members of the teams it is shown to (`teamIds`, only teams the
owner is in) may ask; and anyone signed in may try the password once the owner set one on the
computer (`unattendedEnabled`). The password, and anything derived from it, never reaches the
server: the two computers check it between themselves with a PAKE. These flags only let the server
turn away what the computer would refuse anyway; the computer always decides.

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/remote-devices` | Account | none | 200 `{ "items": RemoteDeviceDto[] }`; 401 |
| POST | `/api/v1/remote-devices` | Account | `{ "deviceId": uuid, "name": string (1 to 100), "platform": "windows", "macos", "linux", "android" or "ios", "identityKey": string (Ed25519 public key, base64url) }` | 201 `RemoteDeviceDto` (new); 200 `RemoteDeviceDto` (this computer registered before: name, platform and key updated, same ID); 400; 401. `android` and `ios` register a phone (kind `phone`): it can ask to connect, goes online only to take files (E114), is a target only for a `send` from its owner's own devices, is left out of `/remote-devices`, and is listed under `phones` in `/reachable-devices` |
| PATCH | `/api/v1/remote-devices/{id}` | Account (owner) | merge patch of `name`, `allowOwnDevices`, `unattendedEnabled`, `teamIds` | 200 `RemoteDeviceDto`; 400 (a team the owner is not in); 401; 404 |
| DELETE | `/api/v1/remote-devices/{id}` | Account (owner) | none | 204 (the ID is retired, and the computer goes offline); 401; 404 |
| POST | `/api/v1/remote-devices/{id}/agents` | Account (owner) | `{ "identityKey": string }` (the agent's own Ed25519 public key) | 201 `{ "identityKey": string, "agentSecret": string }` (the secret is shown this once; turning the agent on again gives a new one and retires the old one and its tokens); 400; 401; 404 |
| DELETE | `/api/v1/remote-devices/{id}/agents` | Account (owner) | none | 204 (the agent goes offline and its tokens stop working); 401; 404 |
| POST | `/api/v1/remote-agent-tokens` | none | `{ "remoteId": string, "secret": string }` | 200 `{ "accessToken": string, "expiresIn": 3600 }`; 401; 429 |
| GET | `/api/v1/reachable-devices` | Account | none | 200 `{ "mine": RemoteDirectoryEntryDto[], "teammates": RemoteDirectoryEntryDto[], "phones": RemoteDirectoryEntryDto[] }` (`phones`, E114: the caller's own phones, online while their app is open, with what they take); 401 |
| GET | `/api/v1/remote-sessions` | Account | query `page`, `pageSize` | 200 `Page<RemoteSessionDto>` (the last 30 days, either side); 400; 401 |
| DELETE | `/api/v1/remote-sessions/{id}` | Account (either side) | none | 204; 401; 404 |

`RemoteDeviceDto`: `{ "id": number, "remoteId": string, "name": string, "platform": string,
"kind": "app" | "agent", "identityKey": string, "allowOwnDevices": bool, "unattendedEnabled":
bool, "teamIds": number[], "online": bool, "agentIdentityKey": string | null, "createdAt": time,
"lastSeenAt": time }`.
`RemoteDirectoryEntryDto`: `{ "id", "remoteId", "name", "platform", "kind", "identityKey",
"unattendedEnabled", "online", "lastSeenAt", "owner": { "userId": number, "displayName": string,
"email": string }, "teams": [{ "id": number, "name": string }], "features": string[] }`; `features` is what the
computer's app said it can do when it went online (`receive-files`: it takes files sent to it,
E112), empty while it is offline; the hub keeps it in memory with the presence and stores it
nowhere. A teammate's computer is listed
while it is shown to a team both accounts are in. `RemoteSessionDto`: `{ "id": number, "role":
"host" | "controller", "mode": "ask" | "password", "transport": "direct" | "relay" | null,
"hostRemoteId": string, "hostName": string, "hostOwnerName": string, "controllerName": string,
"controllerEmail": string, "startedAt": time, "endedAt": time | null }`. A session record says only
who connected to which computer, how and when: never what was on screen, typed or copied, and no
address. Records are kept 30 days.

The background agent (E64) keeps a computer reachable while no one is signed in to it, under the
same ID. Its owner turns it on from the app, which hands the one-time secret to the agent it
installs; the server keeps only the secret's SHA-256. The agent trades it at
`/api/v1/remote-agent-tokens` for an `ra1.` token that lasts an hour and is accepted on the remote
hub only, anywhere else it is a 401. There it can go online for its own computer and host, never ask
to connect. A request goes to the app when the app is online and to the agent otherwise; the
`host` in the answer then says `"kind": "agent"` with the agent's own key.

Connecting goes through the SignalR hub at `/hubs/remote` (outside `/api/v1`, Account auth as for
the notifications hub, including the `access_token` query value on the hub path). The app calls:

- `GoOnline(deviceId)`: this connection now reaches one of the account's computers; it replaces any
  earlier connection for it. A computer that is not the account's is an error.
- `GoOnlineWithFeatures(deviceId, features)` (E112): the same, saying too what the app can do.
  Only `receive-files` is known; other names are dropped, and a background agent's are ignored.
  The features live with the presence in memory, go when the connection does, and are passed on
  in `PresenceChanged` as `features`.
- `RequestConnect({ "remoteId", "mode": "ask" | "password", "controllerDeviceId"?, "intent":
  "control" | "files" | "manage" | "send" })` returns `{ "status", "sessionId"?, "relation"?, "host"? }`. `status` is
  `ringing`, `offline`, `unavailable` (no such ID, or the computer does not take this request; the
  two are the same answer on purpose), `rate-limited` or `self`. `relation` is `own`, `teammate`
  or `other`; `host` is `{ "remoteId", "name" (empty for `other`), "platform", "kind",
  "identityKey" }`. An account makes 20 requests a minute; a computer takes 30 password requests
  in 10 minutes from everyone together; a connection has 8 sessions open at most. `send` (E112)
  rings only by asking, from an app or a phone (`controllerDeviceId` of kind `app` or `phone`,
  E113) of the owner or a teammate, to a computer whose app went online with `receive-files`; when only its background
  agent is online the answer is `offline`. The files, their names and sizes go over the encrypted
  link and never pass the hub, and a send leaves no session record: `Connected` records nothing
  for it. A phone (E114) goes online with `GoOnlineWithFeatures` and `receive-files` only (plain
  `GoOnline` or no `receive-files` is refused), which writes nothing: not even its last seen time.
  It is rung only for a `send` and only from its owner's own devices; it answers over the relay.
- `Respond(sessionId, accept)`: the computer accepts or declines a ringing request. Unanswered
  requests stop ringing after 60 seconds.
- `Signal(sessionId, payload)`: a WebRTC signaling message (up to 64 KiB, 600 a minute) to the
  other side, once the computer accepted. It is passed on untouched and never logged or stored.
- `Connected(sessionId, "direct" | "relay")`: the computer says the encrypted handshake succeeded
  and how the two are connected. Only then is the session recorded.
- `End(sessionId)`: either side ends a session, ringing or live.
- `CreateRelayTicket(sessionId)` returns `{ "path": "/relay/remote/{sessionId}", "ticket": string }`
  for one side of an accepted session (E62). The ticket works once, for one minute, for that
  session only.

The hub calls `IncomingRequest({ "sessionId", "mode", "relation", "intent", "controller": {
"userId", "displayName", "email", "deviceName"?, "platform"?, "remoteId"?, "identityKey"? },
"teams": string[] })` on the computer, `RequestResolved({ "sessionId", "accepted", "reason":
"declined" | "timeout" | null })` on the controller, `Signal(sessionId, payload)` on either,
`SessionEnded({ "sessionId", "reason": "ended" | "cancelled" | "left" | "timeout" })` on the other
side, and `PresenceChanged({ "deviceId", "remoteId", "online", "features" })` on the owner and everyone the
computer is shown to.

When the two computers can not reach each other directly, both open a WebSocket to the relay at
`GET {path}?ticket={ticket}` (outside `/api/v1`, no other auth; 400 when it is not a WebSocket
request, 401 for a missing, used, expired or foreign ticket). When the other side arrives within
30 seconds the relay sends each side the text message `ready`, then copies binary messages of up to
128 KiB between them, one at a time in each direction, for at most 12 hours. A text message, a
larger message or either side closing ends it for both. The two computers seal every frame with
keys from their own handshake, so the relay never reads or changes what it carries, and it logs
only that a session paired and how long it lasted.

### Account sessions and activity

Every browser and every computer signed in to an account is a session. The session cookie (and a
computer's tokens) name it, and each request checks it is still live, so ending one signs that
browser or computer out at its next request. Changing or resetting the password ends every other
session at once. A sign-in from a browser and address the account has not used in 30 days sends
the owner a "new sign-in" email (not for the very first session).

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/sessions` | Account | none | 200 `{ "items": SessionDto[] }`, this session first; 401 |
| DELETE | `/api/v1/sessions` | Account | `StepUpRequest` | 204 (every other session ended); 400 step-up failed; 401 |
| DELETE | `/api/v1/sessions/{id}` | Account | none | 204; 401; 404 not this account's, or ended already |
| GET | `/api/v1/activities` | Account | query `page`, `pageSize`, `action` | 200 `Page<ActivityDto>`, newest first; 400; 401 |

`SessionDto`: `{ "id": number, "kind": "web" | "desktop" | "mobile" | "mail", "deviceName": string, "platform": string,
"appVersion": string | null, "ip": string | null, "createdAt": time, "lastSeenAt": time,
"current": bool }`. `ip` is the address last seen; `lastSeenAt` is kept to within 5 minutes.

`ActivityDto`: `{ "id": number, "action": string, "teamId": number | null, "ip": string | null,
"device": string | null, "at": time, "details": object | null }`. Actions: `sign-in`,
`sign-in-failed`, `sign-out`, `device-sign-in`, `session-ended`, `sessions-ended`,
`refresh-token-reused`, `email-verified`, `password-changed`, `password-reset`, `two-factor-on`,
`two-factor-off`, `login-linked`, `login-unlinked`, `passkey-added`, `passkey-removed`, `account-updated`, `key-set`, `key-changed`,
`key-reset`, `sync-reset`, `sync-policy-changed`, `team-created`, `team-updated`, `team-deleted`, `member-invited`,
`member-joined`, `member-removed`, `member-role-changed`, `team-left`, `board-created`, `board-deleted`,
`board-claimed`, `board-visibility-changed` (a private board without its name), `mail-server-added`,
`mail-server-removed`. No entry holds a password,
code, token or key.

`StepUpRequest`: `{ "password": string | null, "code": string | null, "passkeyChallengeId": string
| null, "passkeyCredential": object | null }`. An answer to a `step-up` [passkey
challenge](#passkeys) from one of the account's passkeys is enough on its own. Without one, an
account with a password gives it; one with none but two-factor gives a current code; one with
neither (a provider only) must have signed in within the last 10 minutes. A failure is 400
`validation-failed` naming `passkey`, `password`, `code` or `signIn`.

### Audit entries (Admin)

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/audit-entries` | Admin | query `page`, `pageSize`, `actorId`, `actorKind`, `action`, `targetType`, `since` | 200 `Page<AuditEntryDto>`; 400; 401; 403 |

`AuditEntryDto`: `{ "id": number, "at": time, "actorKind": "user" | "api-client" | "system",
"actorId": number | null, "action": string, "targetType": string, "targetId": string,
"ip": string | null }`. Actions are `<resource>.<verb>`: `user.invite`, `user.update`,
`user.delete`, `user.password-reset`, `user.two-factor-reset`, `user.email-verify`,
`user.verification-email`, `news.create`, `news.update`,
`news.archive`, `news.publish`, `post.create`, `post.update`, `post.archive`, `post.publish`,
`media.upload`, `media.delete`, `api-client.create`, `api-client.update`, `api-client.revoke`,
`api-client.rotate`, `sign-in-settings.update`, `account-type.create`, `account-type.update`,
`account-type.delete`, `payment-settings.update`, `subscription.assign`, `subscription.remove`,
`monitoring-node.create`, `monitoring-node.update`, `monitoring-node.enrollment-token`, `monitoring-node.drain`,
`monitoring-node.revoke`, `monitoring-node.delete`, `analytics-settings.update`. Entries are never changed or deleted through the API. No entry holds a secret,
token, password or signature.

### Reports (Admin)

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/reports/current` | Admin | query `days` (1 to 365, default 30) | 200 `ReportDto`; 400; 401; 403 |

The numbers behind the admin Reports page, counted when asked and never cached. The period is the
last `days` whole UTC days, today included. `ReportDto`:

```json
{
  "generatedAt": "2026-11-06T09:00:00.000Z",
  "days": 30,
  "users": {
    "total": 120, "accounts": 115, "admins": 2, "editors": 3, "disabled": 1,
    "unconfirmed": 4, "twoFactor": 9, "joined": 31, "active": 57
  },
  "signUps": [{ "date": "2026-10-08", "count": 2 }],
  "newestUsers": [
    { "id": 120, "displayName": "Ada", "email": "ada@example.com", "staff": false, "createdAt": "2026-11-06T08:12:00.000Z" }
  ],
  "sessions": {
    "web": 40, "desktop": 22,
    "platforms": [{ "name": "windows", "count": 14 }],
    "appVersions": [{ "name": "3.3.0", "count": 18 }]
  },
  "teams": { "total": 6, "members": 19, "pendingInvitations": 2 },
  "sync": { "scopes": 70, "items": 1400, "bytes": 5242880 },
  "content": {
    "newsPublished": 48, "newsScheduled": 1, "newsDrafts": 3,
    "postsPublished": 12, "postsScheduled": 0, "postsDrafts": 2, "media": 30
  },
  "apiClients": { "active": 2, "inactive": 1 },
  "latestRelease": "3.3.0"
}
```

`accounts` are the users with no staff role; an Admin counts once, under `admins`, even with the
Editor role too. `joined` counts the users made in the period and `active` the users who signed in
or were seen on a session in it. `signUps` has one entry per day of the period, oldest first, zero
included. `sessions` counts the sessions not ended and seen in the period, with the computers'
platforms and app versions (an empty name is a computer that sent none), the eight most common.
`sync` leaves out deleted items. An Editor gets 403.

### News

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/news` | Anonymous | query below | 200 `Page<NewsListItemDto>`, weak `ETag`; 304; 400 |
| GET | `/api/v1/news/{slug}` | Anonymous | `If-None-Match` | 200 `NewsItemDto`, `ETag`; 304; 404 when missing or not published |
| GET | `/api/v1/news/{id}` | Editor or news:write | none | 200 `NewsItemAdminDto` in any status; 401; 403; 404 |
| POST | `/api/v1/news` | Editor or news:write | `NewsItemWriteDto`; `Idempotency-Key` optional | 201 `NewsItemAdminDto`, `Location: /api/v1/news/{id}`, `ETag`; 400; 401; 403; 409 slug taken; 422; 429 |
| PUT | `/api/v1/news/{id}` | Editor or news:write | `NewsItemWriteDto`; `If-Match` | 200 `NewsItemAdminDto`, `ETag`; 400; 401; 403; 404; 409; 412; 428 |
| PATCH | `/api/v1/news/{id}` | Editor or news:write | merge patch of `NewsItemWriteDto`; `If-Match` | 200 `NewsItemAdminDto`, `ETag`; 400; 401; 403; 404; 409; 412; 428 |
| DELETE | `/api/v1/news/{id}` | Editor or news:write | `If-Match` | 204 (archived, not deleted); 401; 403; 404; 412; 428 |

`{id}` and `{slug}` share a position: `{id}` is all digits (route constraint `long`) and a slug
must contain a letter, so they never clash. Slugs are 3 to 120 characters of `a-z`, `0-9` and
single hyphens, unique among news items (archived ones included).

`GET /api/v1/news` query:

| Parameter | Type | Meaning |
|---|---|---|
| `category` | category, repeatable | Any of these categories |
| `severity` | severity, repeatable | Any of these severities |
| `minSeverity` | severity | This level or higher |
| `technology` | slug, repeatable | Items naming any of these technologies |
| `tag` | string, repeatable | Items with any of these tags |
| `since` | time | `publishedAt` at or after this time |
| `q` | string, 2 to 100 chars | Full-text search over title, summary and body (PostgreSQL `websearch_to_tsquery`, English) |
| `sort` | `-publishedAt` (default), `publishedAt`, `-severity`, `title`, `-title` | `-severity` sorts by severity, then newest first. Newest first lists drafts (no `publishedAt`) at the top |
| `status` | status, repeatable | Staff and `news:write` only (401 or 403 otherwise); default is published |
| `page`, `pageSize` | int | See [Paging](#paging) |

Different parameters combine with AND; repeated values of one parameter combine with OR. An
unknown category, severity or technology value is a 400. Anonymous callers see only items with
status `published` and `publishedAt` at or before now.

`NewsListItemDto`:

```json
{
  "id": 42,
  "slug": "openssh-10-3-fixes-a-pre-auth-crash",
  "url": "https://runovahq.com/news/openssh-10-3-fixes-a-pre-auth-crash",
  "title": "OpenSSH 10.3 fixes a pre-auth crash",
  "summary": "A crafted key exchange can crash sshd before sign-in. Update to 10.3.",
  "category": "security",
  "severity": "high",
  "technologies": [
    { "technology": "openssh", "name": "OpenSSH", "versionRange": ">=9.8.0 <10.3.0", "fixedIn": "10.3.0" }
  ],
  "cveIds": ["CVE-2026-41234"],
  "cvssScore": 7.5,
  "tags": ["ssh", "servers"],
  "publishedAt": "2026-10-29T08:00:00.000Z",
  "updatedAt": "2026-10-29T09:30:00.000Z"
}
```

A list asked for with `status` (staff and `news:write`) also gives each item
`"status": status` and `"version": string`, the ETag without quotes for `If-Match`. A public list
has neither.

`NewsItemDto` adds `"bodyHtml": string` (rendered by Markdig and cleaned by HtmlSanitizer: no
script, iframe, object, embed, form, style attribute, event handler attribute or `javascript:`
URL; links get `rel="noopener noreferrer nofollow"` when external) and
`"sourceLinks": [{ "title": string, "url": string }]`.

`NewsItemAdminDto` adds `"bodyMarkdown": string`, `"status": status`, `"createdAt": time`,
`"createdBy": { "kind": "user" | "api-client", "id": number, "name": string }` and
`"version": string`.

`NewsItemWriteDto`:

```json
{
  "slug": "openssh-10-3-fixes-a-pre-auth-crash",
  "title": "OpenSSH 10.3 fixes a pre-auth crash",
  "summary": "A crafted key exchange can crash sshd before sign-in. Update to 10.3.",
  "bodyMarkdown": "## What happened\n...",
  "category": "security",
  "severity": "high",
  "technologies": [{ "technology": "openssh", "versionRange": ">=9.8.0 <10.3.0", "fixedIn": "10.3.0" }],
  "cveIds": ["CVE-2026-41234"],
  "cvssScore": 7.5,
  "sourceLinks": [{ "title": "OpenSSH 10.3 release notes", "url": "https://www.openssh.com/txt/release-10.3" }],
  "tags": ["ssh", "servers"],
  "status": "scheduled",
  "publishedAt": "2026-10-31T08:00:00.000Z"
}
```

Validation (400 with the field named in `errors`): title 5 to 160 characters, summary 20 to 400,
body up to 100,000; category and severity from the enums with the category's allowed severities
(`security` needs `low` or higher, every other category needs `info`); technology slugs from the
list, valid ranges, at most 20 entries; CVE ids match `CVE-\d{4}-\d{4,}`; `cvssScore` 0.0 to 10.0
with one decimal; source links absolute `https` URLs, at most 10; at most 10 tags of 2 to 32
characters in `a-z0-9-`; `scheduled` needs a future `publishedAt`; `published` with no
`publishedAt` takes the current time; `published` with a future `publishedAt` is a 400 (use
`scheduled`). A security item with no technology is a 400.

### Technologies

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/technologies` | Anonymous | none | 200 `TechnologyDto[]` (not paged), `ETag`; 304 |

`TechnologyDto`: `{ "slug": string, "name": string, "kind": kind, "detectable": bool }`.

### Blog posts

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/posts` | Anonymous | query `tag`, `q`, `sort` (`-publishedAt` default, `publishedAt`, `title`, `-title`), `page`, `pageSize`, `status` (staff and `posts:write` only) | 200 `Page<PostListItemDto>`, weak `ETag`; 304; 400 |
| GET | `/api/v1/posts/{slug}` | Anonymous | `If-None-Match` | 200 `PostDto`, `ETag`; 304; 404 |
| GET | `/api/v1/posts/{id}` | Editor or posts:write | none | 200 `PostAdminDto`; 401; 403; 404 |
| POST | `/api/v1/posts` | Editor or posts:write | `PostWriteDto`; `Idempotency-Key` optional | 201 `PostAdminDto`, `Location: /api/v1/posts/{id}`, `ETag`; 400; 401; 403; 409; 422; 429 |
| PUT | `/api/v1/posts/{id}` | Editor or posts:write | `PostWriteDto`; `If-Match` | 200 `PostAdminDto`; 400; 401; 403; 404; 409; 412; 428 |
| PATCH | `/api/v1/posts/{id}` | Editor or posts:write | merge patch; `If-Match` | 200 `PostAdminDto`; 400; 401; 403; 404; 409; 412; 428 |
| DELETE | `/api/v1/posts/{id}` | Editor or posts:write | `If-Match` | 204 (archived); 401; 403; 404; 412; 428 |
| GET | `/api/v1/tags` | Anonymous | none | 200 `[{ "slug": string, "name": string, "postCount": int }]` for published posts; 304 |

`PostListItemDto`: `{ "id", "slug", "url", "title", "excerpt", "coverImage": { "url", "width",
"height", "alt" } | null, "tags": [{ "slug", "name" }], "author": { "displayName" },
"publishedAt", "updatedAt", "readingTimeMinutes": int }`. Reading time is the body's word count
over 230, rounded up, at least 1. A list asked for with `status` also gives each post `status` and
`version` (the ETag without quotes, for `If-Match`); a public list has neither.
`PostDto` adds `bodyHtml` (same sanitizer as news).
`PostAdminDto` adds `bodyMarkdown`, `status`, `createdAt`, `createdBy` and `version`.
`PostWriteDto`: `slug`, `title` (5 to 160), `excerpt` (20 to 300), `bodyMarkdown`, `coverMediaId`
(a media id or null), `tags` (names; unknown ones are created), `status`, `publishedAt`. The
author is the signed-in user, or the API client's name.

### Media

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/media` | Editor or posts:write | query `page`, `pageSize` | 200 `Page<MediaDto>`; 400; 401; 403 |
| POST | `/api/v1/media` | Editor or posts:write | multipart: `file`, `alt` (1 to 200 chars) | 201 `MediaDto`, `Location: /api/v1/media/{id}`; 400 wrong or disguised type; 401; 403; 413 over 5 MB |
| DELETE | `/api/v1/media/{id}` | Editor or posts:write | none | 204; 401; 403; 404; 409 still a post's cover |

PNG, JPEG, WebP and AVIF only, decided by the file's leading bytes, never by its name or the
part's `Content-Type`. EXIF, XMP and ICC comments are stripped on save (the image is re-encoded).
Files land in the configured media folder under a random name and are served at
`/media/<yyyy>/<mm>/<random>.<ext>` with `Cache-Control: public, max-age=31536000, immutable`.
`MediaDto`: `{ "id", "url", "contentType", "width", "height", "size", "alt", "createdAt" }`.

### API clients (Admin)

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/api-clients` | Admin | query `page`, `pageSize`, `revoked`, `sort` (`name`, `-name`, `lastUsedAt`, `-lastUsedAt`; default: oldest client first; a client never used sorts last both ways) | 200 `Page<ApiClientDto>`; 400; 401; 403 |
| POST | `/api/v1/api-clients` | Admin | `{ "name": string, "scopes": string[], "ipAllowlist": string[], "expiresAt": time or null }` | 201 `ApiClientCreatedDto`, `Location`; 400; 401; 403; 409 name taken |
| GET | `/api/v1/api-clients/{id}` | Admin | none | 200 `ApiClientDto`; 401; 403; 404 |
| PATCH | `/api/v1/api-clients/{id}` | Admin | merge patch of `name`, `scopes`, `ipAllowlist`, `expiresAt`; `If-Match` | 200 `ApiClientDto`; 400; 401; 403; 404; 412; 428 |
| DELETE | `/api/v1/api-clients/{id}` | Admin | `If-Match` | 204 (revoked at once, kept for the audit trail); 401; 403; 404; 412; 428 |
| POST | `/api/v1/api-clients/{id}/secrets` | Admin | `{ "overlapMinutes": int }` (0 to 10080, default 1440) | 201 `ApiClientSecretDto`; 400; 401; 403; 404 revoked or missing |

`ApiClientDto`:

```json
{
  "id": 3,
  "name": "Advisory importer",
  "scopes": ["news:write"],
  "ipAllowlist": ["203.0.113.0/24"],
  "keys": [
    { "keyId": "rk_5f2c9a1e7b3d4c60", "createdAt": "2026-10-01T08:00:00.000Z", "expiresAt": null }
  ],
  "expiresAt": null,
  "revokedAt": null,
  "lastUsedAt": "2026-10-30T11:58:02.000Z",
  "createdAt": "2026-10-01T08:00:00.000Z",
  "version": "887"
}
```

`ApiClientCreatedDto`: `{ "client": ApiClientDto, "keyId": string, "secret": string }`.
`ApiClientSecretDto`: `{ "keyId": string, "secret": string, "previousKeyExpiresAt": time }`.
The secret appears in these two responses only, never again. A key id is `rk_` and 16 lowercase
hex characters; a secret is `rnv_sk_` and 43 base64url characters (32 random bytes). After a
rotation the old key keeps working until `previousKeyExpiresAt`, then only the new one does.
`ipAllowlist` takes IPv4 and IPv6 addresses and CIDR ranges; empty means any address.

### Releases

| Method | Path | Auth | Request | Responses |
|---|---|---|---|---|
| GET | `/api/v1/releases/latest` | Anonymous | `If-None-Match` | 200 `ReleaseDto`, `ETag`; 304; 503 when no release was ever fetched |
| GET | `/api/v1/releases/latest/assets` | Anonymous | query `platform`, `arch`, `kind` | 200 `ReleaseAssetDto[]`; 400 unknown value; 503 |
| GET | `/api/v1/releases/latest/downloads/{platform}` | Anonymous | query `arch`, `kind` (both optional) | 302 `Location:` the asset's GitHub download URL; 404 unknown platform or no such asset; 503 |

`ReleaseDto`:

```json
{
  "version": "2.2.0",
  "tagName": "v2.2.0",
  "name": "Runova 2.2.0",
  "publishedAt": "2026-10-20T10:00:00.000Z",
  "notesUrl": "https://github.com/SmartClouds/Runova/releases/tag/v2.2.0",
  "fetchedAt": "2026-10-30T11:45:00.000Z",
  "assets": [
    {
      "name": "Runova-Setup-2.2.0.exe",
      "platform": "windows",
      "arch": "x64",
      "kind": "nsis",
      "size": 262371947,
      "sha256": "9f1c...",
      "downloadUrl": "https://github.com/SmartClouds/Runova/releases/download/v2.2.0/Runova-Setup-2.2.0.exe"
    }
  ]
}
```

`sha256` comes from the GitHub asset's `digest` field (`sha256:<hex>`) and is `null` when GitHub
has none. Asset names come from `apps/desktop/electron-builder.yml`. Only names matching this table
are ever returned; every other file in a release (updater metadata, blockmaps, server core
archives, checksum files, plugin zips and anything else) is left out:

| Pattern (`{v}` is the version) | Platform | Arch | Kind |
|---|---|---|---|
| `Runova-Setup-{v}.exe` | windows | x64 | nsis |
| `Runova-{v}.dmg` | macos | x64 | dmg |
| `Runova-{v}-arm64.dmg` | macos | arm64 | dmg |
| `Runova-{v}-universal.dmg` | macos | universal | dmg |
| `Runova-{v}-mac.zip` | macos | x64 | zip |
| `Runova-{v}-arm64-mac.zip` | macos | arm64 | zip |
| `Runova-{v}.AppImage` | linux | x64 | appimage |
| `Runova-{v}-arm64.AppImage` | linux | arm64 | appimage |
| `Runova-{v}-amd64.deb` | linux | x64 | deb |
| `Runova-{v}-arm64.deb` | linux | arm64 | deb |

The best asset for `/downloads/{platform}`: windows gives `nsis` x64; macos gives `dmg` for the
asked `arch`, else `arm64`, else `universal`, else `x64`; linux gives `appimage` for the asked
`arch` (default `x64`). `kind` overrides the default kind. The release is read from
`https://api.github.com/repos/SmartClouds/Runova/releases/latest` every 15 minutes with
`If-None-Match`; when GitHub fails, the last stored release keeps being served.

## Idempotency and rate limits

- `Idempotency-Key` (1 to 255 visible ASCII characters) on POST to `/news`, `/posts`, `/media`,
  `/boards`, `/boards/{id}/lists`, `/board-lists/{id}/cards` and `/cards/{id}/copies`. The API keeps the key, a SHA-256 of the body and the response for 24 hours per caller
  (per API client, or per user). The same key with the same body replays the first response with
  `Idempotent-Replayed: true` and creates nothing; the same key with another body is a 422.
- API clients: 60 requests a minute each (token bucket, burst 20). Over it: 429 with `Retry-After`.
- Sign-in and the anonymous account routes (`/accounts`, `/email-verifications`,
  `/verification-emails`, `/password-resets`, `/password-setups`): 10 requests a minute per IP
  together. Anonymous reads: 300 a minute per IP.

## Signed requests

An API client signs every request with HMAC-SHA256. The scheme is version `v1`.

### Headers

| Header | Value |
|---|---|
| `X-Runova-Key-Id` | The key id, `rk_` and 16 hex characters |
| `X-Runova-Timestamp` | Unix time in whole seconds |
| `X-Runova-Nonce` | 16 or more random bytes in base64url without padding (22 to 64 characters of `A-Za-z0-9_-`), new for every request |
| `X-Runova-Content-SHA256` | Lowercase hex SHA-256 of the exact body bytes (of the empty string when there is no body) |
| `X-Runova-Signature` | `v1=` and the lowercase hex HMAC-SHA256 of the canonical string |

### Signing key

The client never uses the secret directly as the HMAC key. The signing key is the 32-byte SHA-256
of the secret string's UTF-8 bytes (the whole string, `rnv_sk_` prefix included). The server keeps
only that signing key, sealed with ASP.NET Core Data Protection whose key ring lives outside the
database, and never the secret, so the secret can not be read back and a database dump alone can
not sign.

### Canonical string

Seven lines joined by a single `\n` (LF), with no newline at the end:

```text
RUNOVA-HMAC-SHA256
<method in upper case>
<path>
<canonical query>
<timestamp, as sent>
<nonce, as sent>
<content SHA-256, as sent>
```

- **Path:** the request path as sent, without the query, starting with `/api/v1/`. The reverse
  proxy passes it through unchanged.
- **Canonical query:** split the raw query on `&`; split each part at its first `=` (a part with
  no `=` has an empty value); percent-decode name and value, reading `+` as a space; encode both
  again per RFC 3986 (only `A-Z a-z 0-9 - . _ ~` stay as they are, everything else becomes `%XX`
  with upper-case hex from its UTF-8 bytes); sort by encoded name, then encoded value, by ordinal
  byte order; join as `name=value` with `&`. No query gives an empty line.

### Verification

The server refuses the request with 401 `unauthorized` and one fixed detail ("The request could not
be authenticated.") when any of these fail, and never says which: the five headers are present and
well formed; the key id belongs to a client that is not revoked or expired, and the key is current
or within its overlap; the timestamp is within 300 seconds of the server clock; the nonce has not
been seen for this key id in the last 10 minutes (nonces are stored, and a Hangfire job deletes
those older than 10 minutes); the body's SHA-256 equals `X-Runova-Content-SHA256`; the caller's IP
is in the allowlist; the signature matches, compared in constant time. A valid signature without the
needed scope gets 403 `forbidden`. Success updates `lastUsedAt` (at most once a minute).

### Test vectors

Both vectors use one secret. The body of vector 1 is kept short for reading; the API would answer
400 to it because fields are missing, but the signature is valid. Reproduce with openssl:

```sh
SECRET='rnv_sk_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8'
KEY=$(printf %s "$SECRET" | openssl dgst -sha256 -r | cut -d' ' -f1)
# vector 1
BODY_SHA=$(printf %s '<the body below>' | openssl dgst -sha256 -r | cut -d' ' -f1)
printf 'RUNOVA-HMAC-SHA256\nPOST\n/api/v1/news\n\n1793361600\nAAECAwQFBgcICQoLDA0ODw\n%s' "$BODY_SHA" \
  | openssl dgst -sha256 -mac HMAC -macopt hexkey:$KEY
```

#### Vector 1: POST with a body

- Secret: `rnv_sk_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8`
- Signing key (hex): `78bc032006bcf9367830b2d91c2abf86ea4d334972e2ad6a9fd8c0e646f583bb`
- Key id: `rk_00000000000000a1`
- Request: `POST /api/v1/news`, timestamp `1793361600` (2026-10-30T12:00:00Z), nonce `AAECAwQFBgcICQoLDA0ODw`
- Body: `{"slug":"openssh-10-3-fixes-a-pre-auth-crash","title":"OpenSSH 10.3 fixes a pre-auth crash","category":"security","severity":"high"}`
- Body SHA-256: `8e4afa4190017c2893f9af2cd4dce8f52e69c22490083ce787849a95bb922147`

Canonical string:

```text
RUNOVA-HMAC-SHA256
POST
/api/v1/news

1793361600
AAECAwQFBgcICQoLDA0ODw
8e4afa4190017c2893f9af2cd4dce8f52e69c22490083ce787849a95bb922147
```

- Signature header: `v1=ff628625fe8c31a13fda3a8c74b3e4864249c0a36c266b8698de7a89e43d4284`

#### Vector 2: a query to canonicalize, no body

- Secret: `rnv_sk_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8`
- Signing key (hex): `78bc032006bcf9367830b2d91c2abf86ea4d334972e2ad6a9fd8c0e646f583bb`
- Key id: `rk_00000000000000a1`
- Request: `GET /api/v1/news?technology=openssh&q=open+ssh&category=security&technology=nodejs&page=2`, timestamp `1793361600`, nonce `EBESExQVFhcYGRobHB0eHw`
- Body: ``
- Body SHA-256: `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`

Canonical string:

```text
RUNOVA-HMAC-SHA256
GET
/api/v1/news
category=security&page=2&q=open%20ssh&technology=nodejs&technology=openssh
1793361600
EBESExQVFhcYGRobHB0eHw
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
```

- Signature header: `v1=5e21809896d8ca8d6aa37226007ad4c786b61f5ac3756ed364e69fdee515e20e`

The reference clients (C# in the integration tests, TypeScript in
`docs/website/examples/sign-request.ts`, added by T008) must produce both signatures, and the
handler must accept both requests with its clock fixed at the timestamp.
