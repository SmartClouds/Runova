# E156 Runova Mail: sending

Milestone: standalone (Runova Mail). Depends on: E155.

## Goal

A person writes a message on any device, presses Send, can take it back for a few seconds, and sees
later whether it arrived. An admin enters one key of SendGrid, Resend or Brevo. From then on adding a
domain sets up sending along with receiving, with the same press.

## Decisions

- **HTTP, not SMTP.** Many hosts block the SMTP ports. Each provider is one class behind
  `IMailProvider`, and nothing outside it knows which one it is.
- **A draft is a message** in the Drafts folder, so lists, threads, search and the change feed show it
  with no code of their own. Its body is in the encrypted store like any other. The client picks the
  id, so a phone can write one without a connection and send it later, and saving twice is harmless.
  A draft has a version, and a save over a newer one is refused instead of losing somebody's words.
- **Sending is a state of the message**: `draft`, `scheduled` (also the seconds in which Send can be
  undone), `sending`, `sent`, `failed`. Until it has gone out it stays in Drafts, so a message that can
  not be sent is never in Sent and never lost.
- **One message, one request.** When everybody a message is for has an address on this server, it is
  delivered here and no provider sees it. Otherwise all of it goes through the provider, so the To line
  everybody sees is right. Two ways for one message would show each side half the people.
- **Never twice, never lost.** A refusal for now is tried again for two days, with longer pauses.
  Resend and Brevo are given a key that makes a repeated request harmless. SendGrid has nothing like
  that, so when its answer did not come the message is not sent again by itself: the person is told it
  may have gone out, and an event from SendGrid settles it.
- **Who may send as what.** Only from an address that delivers to your own mailbox. The server checks,
  and the name and signature for each address are the person's own.
- **What goes out** is made from the draft by the server: cleaned HTML, a plain text version, pictures
  pasted into the text as attachments, our own Message-ID, and the ids of the conversation. Open and
  click tracking is turned off wherever the provider lets us.
- **Providers change the Message-ID.** Resend and Brevo put their own in. It is kept next to ours, and
  a reply is matched by either.
- **Events** come to `/hooks/<provider>`, and only when they are signed: Svix's HMAC for Resend, ECDSA
  for SendGrid, and a secret header of ours for Brevo, which has no signature. An event can only move a
  recipient forward (sent, delivered, bounced), so one that comes late or twice changes nothing.
- **DNS.** The provider names its records and the server writes them to Cloudflare. A name that has
  other content is not replaced without a yes. SPF is merged. A DMARC record with `p=none` is added
  when there is none, and one that is there is left as it is. Removing the domain takes out exactly
  what was added.
- **Limits.** 50 recipients a message, 20 MB of attachments, 500 recipients a person a day. A stolen
  password must not turn the server into a spammer, which would cost the domain its name.

## Tasks

- [x] T1 Building the message from a draft.
- [x] T2 Drafts, their attachments, and forwarding what a message had attached.
- [x] T3 The outbox: local delivery, undo, schedule, retries, a crash in the middle.
- [x] T4 Resend, SendGrid and Brevo.
- [x] T5 Connecting a provider, and their events.
- [x] T6 Sending for a domain, in the same press as receiving, and undoing it.
- [x] T7 Names and signatures.
- [x] T8 The doctor: the provider, each domain, and a message that goes the whole way round.
- [ ] T9 One message through each real provider (needs their keys).

## Acceptance criteria

- AC1 A message is sent at most once for one press, over crashes, timeouts and repeated requests.
- AC2 Nobody can send from an address that does not deliver to them, whatever the request says.
- AC3 Blind copies are in no header and no copy that anybody else gets.
- AC4 A message that can not be sent is back in Drafts with the reason, and can be sent again.
- AC5 An event without a valid signature changes nothing.
- AC6 A provider's key is in no answer, log or audit entry.
- AC7 Adding and then removing a domain leaves its DNS zone as it was.
- AC8 A reply to a sent message is in the same conversation, also when the provider changed its id.

## Status

Built and tested against stand-ins of the three services and of Cloudflare, 784 tests, 95.8% of lines.
It was broken on purpose in 33 places. Five went unnoticed at first and have tests now: an old version of
a draft, an unsure message tried again, an event signed by another provider, a second DMARC record, and a
provider's own MX record. One more changes nothing, because a test address is also forgotten at the end.
T9 is open: no message has gone through a real account yet, as that needs a key of each. Four things
can only be seen there: whether Brevo takes the headers that keep a conversation together and pictures
inside a message, whether SendGrid keeps our Message-ID, and how Resend writes the names of its records.
The code handles each way it can go.
