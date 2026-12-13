# E154 Runova Mail: messages

Milestone: standalone (Runova Mail). Depends on: E153.

## Goal

The server takes a raw message for an address and puts it in the right mailboxes: stored, threaded,
searchable, sorted from spam, and seen at once by every client that is open. Everything a mail client
reads or changes goes through the API of this epic. Getting mail from Cloudflare is E155, sending is
E156, and managing domains and people is E157.

## Decisions

- **What is stored where.** Two encrypted objects per message go to Garage: the raw message exactly
  as it came, and a small body object (text and HTML) so that opening a message does not fetch 25 MB.
  Attachments are read out of the raw message when somebody asks, so they are not stored twice. The
  database holds what lists need: people, subject, a snippet, flags, sizes. The search index is
  contentless, so it holds words but can not give a message back.
- **Objects are encrypted here**, not in Garage. Each object has its own key, derived with HKDF from
  one random key that is sealed with the server's Data Protection keys. The content is AES-256-GCM in
  chunks of 64 KB, each bound to its object, its place and whether it is the last one, so a chunk can
  not be changed, moved, left out or taken from another object.
- **Objects first, rows second.** A crash in between leaves an object nobody points at, never a
  message nobody can open. A daily sweep deletes objects that have had no row for a day.
- **One mail can be delivered once.** Cloudflare may hand over the same message again after a lost
  answer, so a mailbox refuses a second copy of the same bytes within a week.
- **Threads** follow `References` and `In-Reply-To` first. The subject only joins a message to a
  thread when it is a reply, somebody in the thread took part in it, and it is under 30 days old.
- **Folders and labels.** A message is in exactly one folder and can have any number of labels. The
  folders `inbox`, `sent`, `drafts`, `archive`, `spam` and `trash` always exist. People add their own,
  two levels deep. Spam and trash are emptied after 30 days.
- **Changes.** Every write takes the mailbox's next revision and stamps what it touched. A client asks
  for what changed since the revision it has, as Boards does (E138). The hub only says "there is
  something new" with the revision.
- **HTML** is cleaned every time it is read, so a better cleaner also covers old mail. Scripts, forms,
  styles that leave the message and every remote image are taken out. Remote images come back only
  when the person asks, and then their own device loads them.
- **Spam.** Points for failed SPF, DKIM and DMARC, for a few signs in the message, and from a word
  filter that learns from what each person marks. Block and allow lists win over points. A DMARC
  failure with a `reject` policy always goes to spam.
- **Quota** counts raw sizes. A full mailbox makes the sender try again later, it does not lose mail.

## Tasks

Each one starts with its failing tests.

- [x] T1 Encrypted objects: format, keys, tampering, streaming.
- [x] T2 The object store: Garage over S3, the same contract tests for it and for the test store.
- [x] T3 Domains, addresses, mailboxes and folders in the database.
- [x] T4 Reading MIME: people, subject, text, HTML, attachments, broken messages.
- [x] T5 Cleaning HTML.
- [x] T6 Threading.
- [x] T7 Spam.
- [x] T8 Delivery: addresses, copies, quota, filters.
- [x] T9 Reading: folders, threads, messages, attachments, paging.
- [x] T10 Changing: read, star, move, label, spam, trash, restore, delete, empty.
- [x] T11 Search with operators.
- [x] T12 Changes since a revision, and the hub.
- [x] T13 The daily sweep.

## Acceptance criteria

- AC1 An object with any byte changed, cut short, reordered or swapped with another one is refused.
- AC2 The raw message that is read back is byte for byte the one that came in.
- AC3 Nobody can read, change, search or guess a message in somebody else's mailbox. It is a 404.
- AC4 The same message handed over twice, or twice at once, is in the mailbox once.
- AC5 No script, form, remote load or style outside the message survives the cleaner, over a list of
  known attacks.
- AC6 A client that applies the changes since its revision ends with the same mailbox as one that
  reads it whole, whatever happened in between.
- AC7 Search text is only ever text: quotes, operators of the index and SQL in it match nothing else.
- AC8 A broken, empty or hostile message is stored and shown as well as it can be. It never stops the
  delivery of another one.

## Status

Done. 474 tests for the whole server, 97.5% of lines. The same suite passes on Linux (463 of them, the
11 against a real Garage ran on Windows only).

The tests were tested too: the code was broken on purpose in eighteen places. Fourteen were caught at
once. Four were not, and in each the server was right and the test too weak: acting on somebody else's
mail, two copies of a message at the same moment, two conversations becoming one, and a forger with
valid SPF and DKIM of their own whom the person had on their allow list. Those tests are stronger now
and catch it.

Writing the tests first found three faults that would have hurt on a real server, now fixed: 40 KB of
nested HTML ended the whole process, formatting tags copied into every paragraph kept it busy for 27
seconds, and the cleaner threw away all CSS. `BoundedHtml` holds the limits.
