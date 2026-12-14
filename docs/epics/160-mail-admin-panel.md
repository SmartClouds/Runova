# E160 Runova Mail: the admin panel

Milestone: standalone (Runova Mail). Depends on: E157, E158, E159.

## Goal

Whoever installed the mail server runs all of it from a browser: the first setup, domains in one press,
people, addresses, sending, the log, backups and updates. The same screens go into the desktop app (E161).

## Decisions

- **Written once.** `packages/mail-ui` has the typed client of the API and every admin screen. What differs
  between a browser and the desktop app (how a request travels, how a link opens, where the screens hang)
  is handed to them once, as the host of `MailProvider`.
- **It looks like Runova**, because it draws with the desktop app's own components. `apps/mail/web` finds
  them through an alias and has no copy of a button.
- **The types come from the server.** A script writes them from the OpenAPI snapshot, and a test fails when
  they are old. A renamed field is then an error of the compiler and not an empty cell.
- **The mail server hands out the web app itself**: the same address, the same cookie, no second container.
  Files with a hash in their name are kept for a year, the page itself is asked for each time, and a strict
  content security policy lets no script in but its own.
- **The address bar is the state.** Every screen, search and open person has an address, so reload, back and
  a link in a message work.
- **A password again only when it matters.** The server says when it wants one (`step-up-required`). The
  client asks once and repeats the request, so no screen has to know which of its buttons need it.
- **One question before anything is replaced.** When the server answers `in-use`, the screen lists what is
  there in plain words, and the second press says yes to exactly that.
- **The setup is a short row of steps**: code, owner, Cloudflare, address, domain, sending. Each can be done
  later, and the overview lists what is left until nothing is. An empty server offers a restore as well.
- **A domain admin sees only what the server lets them do**: people, addresses, domains and the log.

## Tasks

- [x] T1 The types and the client: requests, problems, the password question.
- [x] T2 The server hands out the web app, and the image has it.
- [x] T3 Signing in, two-factor codes, a new password that is owed, the account, the shell and both themes.
- [x] T4 The setup, and restoring from a backup.
- [x] T5 Domains: Cloudflare, the address, adding and removing in one press, what is in the way.
- [x] T6 People and addresses.
- [x] T7 Sending services.
- [x] T8 Overview, checks and repairs, the log, the audit trail.
- [x] T9 Backups, updates, notifications.
- [x] T10 End-to-end tests against the real server, with stand-ins of Cloudflare and a sending service.

## Acceptance criteria

- AC1 From an empty server to a domain that receives and sends, without leaving the panel but for a token
  and a key.
- AC2 Adding a second domain is one press.
- AC3 Every screen has its loading, empty and failed state, works with the keyboard alone, and at the width
  of a phone.
- AC4 No secret that was entered is shown again, stays in the address bar, or is kept in the browser.
- AC5 A domain admin gets to no screen that the server would refuse.
- AC6 The page runs under its content security policy without a violation.

## Status

Done, except for what needs a real Cloudflare account (E155 T9).

- `apps/mail/server/tests/Runova.Mail.Stand` runs the real mail server for the browser tests, with
  stand-ins of Cloudflare, the sending services, the tunnel and the mail files. E161 and E162 use it too.
- 107 tests of the screens and the client, 10 of the web app, and 6 in a browser against the real server.
  Those visit every screen in both themes and as narrow as a phone, and fail on a control without a name,
  on anything wider than the screen, and on a violation of the security policy.
- The browser tests found that the guide jumped past the domains as soon as the first one was added, so a
  second could not be added there. It stays now until somebody goes on.
- CI runs all of it in the mail server's job, and the image builds the web app in a stage of its own.
  Neither has run on CI yet.
