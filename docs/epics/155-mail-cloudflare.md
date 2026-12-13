# E155 Runova Mail: Cloudflare

Milestone: standalone (Runova Mail). Depends on: E154.

## Goal

Mail sent to a domain arrives in this server's mailboxes, and the server answers on its own HTTPS
address, without an open port. An admin gives the server a Cloudflare token once. After that, one
press adds a domain.

## Decisions

- **The Worker** only passes mail on. It is one plain JavaScript module with no build step, shipped
  inside the server and uploaded by it, once per Cloudflare account. It looks at the size and at
  nothing else, signs the envelope and streams the raw message to `POST /ingest`.
- **Temporary and permanent.** The Worker throws unless the server took the message, so the sending
  server keeps it and tries again. It refuses a message for good only when the answer carries the mail
  server's own mark (`X-Runova-Mail: refused`). A 404 from a tunnel that is down, or from Cloudflare
  itself, must never bounce somebody's mail.
- **The signature** is an HMAC-SHA256 over a version, the time, a nonce, the size, the sender and the
  recipient, each on its own line. The server takes a message within five minutes of its time and each
  nonce once. The size is checked against the bytes that came, so a message cut off on the way is
  refused and sent again. The body itself is not in the signature: the Worker would have to read it
  all first, and TLS covers it.
- **The tunnel** is cloudflared, run by the server as a child process in its own container, with the
  token in its environment and never among its arguments. It dials out, so nothing listens.
- **The token** is sealed in the database and never given back by any route. It needs these rights, and
  the panel links to Cloudflare's page with them listed: Zone Read, DNS Write, Email Routing Rules
  Write, Zone Settings Write (to turn Email Routing on), Workers Scripts Write and Cloudflare Tunnel
  Write.
- **Adding a domain** is a list of steps that can each be done again: Email Routing on, its DNS
  records, the catch-all to the Worker. What was there before is kept, so removing the domain puts it
  back.
- **Nothing is replaced silently.** MX records of another mail service, or a catch-all that already
  does something, stop the step with a question. Only a yes goes on.
- **The doctor** looks at every part from the token to the catch-all, asks the public address
  something only this server can answer, says what is wrong in words, and can repair what the server
  set up itself. A test message that goes the whole way round needs sending, so it comes with E156.
- **The watch** finishes domains that are on their way every minute, and looks at all of them after a
  start and every hour. It sends a new Worker up after an update. It never undoes what somebody
  changed at Cloudflare: the domain is marked as broken, with the reason.
- **Chunks.** Cloudflare streams a message with no length in front, and the web server counts the
  headers of the chunks as body. So the size is held by the server's own check and not by the web
  server's limit. Only a run in Cloudflare's own runtime showed this, and CI does that run every time.

## Tasks

- [x] T1 The Worker.
- [x] T2 `/ingest`: signature, time, nonce, size, answers.
- [x] T3 The Cloudflare client: errors in words, paging, retries.
- [x] T4 The token: checking, sealing, forgetting.
- [x] T5 The tunnel: create, configure, DNS name, run, watch, stop.
- [x] T6 Uploading the Worker with its secret.
- [x] T7 Adding and removing a domain, with the questions.
- [x] T8 The doctor.
- [ ] T9 A run against a real account and a real sender (needs a test domain).

## Acceptance criteria

- AC1 Mail the server did not take is never bounced by the Worker, whatever the answer was.
- AC2 A request to `/ingest` without a fresh, valid, unused signature changes nothing.
- AC3 No token or secret is in a route's answer, a log, the audit trail or a process's arguments.
- AC4 Adding a domain twice, or again after it stopped halfway, ends the same as adding it once.
- AC5 Existing MX records and an existing catch-all are only replaced after a yes, and come back when
  the domain is removed.
- AC6 The tunnel comes back by itself after a crash, and stops with the server.
- AC7 Stopping the server for an hour delays mail and loses none (T9, with a real sender).

## Status

T1 to T8 are done. T9 is open: nothing here has spoken to the real Cloudflare yet. The tests use a
stand-in written from Cloudflare's own SDK and docs, the Worker runs in Cloudflare's runtime
(miniflare), and the tunnel is a small program that takes cloudflared's place. What T9 has to prove:

- AC7, that a Worker that throws makes real senders try again. Cloudflare does not document it.
- Which permission names the page for making a token understands for Email Routing and the tunnel.
- What turning Email Routing on does in a zone that has an SPF record already.
