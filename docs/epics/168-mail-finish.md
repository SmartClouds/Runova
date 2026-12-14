# E168 Runova Mail: load, security and the texts

Milestone: standalone (Runova Mail). Depends on: E153 to E167.

## Goal

Runova Mail stays quick with a mailbox of 100,000 letters, has been read by somebody who looks for holes, and
is explained everywhere a person would look: the website, the privacy policy, Help, the README and the stores.

## Decisions

- **Big mailboxes are held by their query plans, not by a clock.** A test asks SQLite how it answers every
  question the apps ask, and fails when one walks through a whole mailbox or opens letters to count them. That
  says the same on a slow build machine, where a limit in milliseconds would not.
- **The HTML of strangers is read in a process of its own.** The parser we use can be kept busy for minutes by
  a megabyte of `<`, and a style sheet nested deep enough ends the whole process, which no code can catch. So
  reading, cleaning and writing HTML happens in a helper (`runova-mail read-html`) with little memory, no
  secrets in its environment and ten seconds for each letter. A letter it gives up on is shown as plain text.
  What people write goes through helpers of its own, so mail from outside cannot hold them up.
- **A message is counted before it is taken apart**: 2,000 parts and 20,000 header lines, and what comes after
  is cut off.
- **The mail server's port on the host is 880, not 8480.** Runova talks to it over SSH, and anybody with a shell
  on the server can listen on a port above 1023 while the mail server is down. They would be taken for it and
  told the owner's password. Below 1024 only root can listen. The installer and the App Store refuse a higher one.
- **One Runova account holds at most 20 of the 500 places for notifications** at a mail server, or a single
  person could take them all.
- **Somebody whose address is taken away, or whose sign-in email an admin changes, is told**, and the notice goes
  out even when whoever did it hangs up right away.
- **Taking a draft back does not give its place in the daily limit back.**
- **What only the phone has outlives everything else in its database.** Letters that wait to go out, drafts and
  settings stay through a change of the tables, and only a file that is damaged is replaced. Any other error is
  an error, and nothing is deleted for it.
- **Taking a domain out puts back what somebody would miss**: MX records of another service also when Email
  Routing was on already, an SPF record to the letter when nobody touched it since, and no rule for an address
  that was changed meanwhile.
- **Moving a domain to another sending service asks and checks first.** It sends through the old one until the
  new one has taken it and nothing is in the way.
- **The webmail keeps every letter that was not saved**, each on its own, until the server has it.
- "Always from this sender" loads no pictures for a letter whose sender nothing proves.
- **The key that connects a server for notifications stays an argument of the installer.** Others on the server
  can see it in the list of processes, but it works once, for a day, and only lets a server wake phones.
- The store texts live in `docs/mobile/mail-store-listing.md`, with a test for the lengths the stores allow.

## Tasks

Each one starts with its failing tests.

- [x] T1 100,000 letters: measured, indexes, and a test on the query plans.
- [x] T2 A review of the server by somebody who did not write it, and its fixes.
- [x] T3 A review of the install, the desktop app, the phones and push, and its fixes.
- [x] T4 A review of what the first two left out, and its fixes.
- [x] T5 The feature page with two pictures, taken by `apps/mail/web/e2e/website.e2e.ts` from a real server.
- [x] T6 The privacy policy: what passes through runovahq.com, what does not, and who else sees mail.
- [x] T7 README, roadmap, status, and the texts for the stores.

## Seen working

- 100,000 letters in one mailbox, in a debug build on a busy desktop. The folders with their counts went from 160
  to 35 ms, a phone's first page of changes from about 900 to 35 to 120, people for an address from about 430 to
  150, a search from about 320 to 250. The inbox itself takes as long as before, about 200 ms, as it looks at one
  row for each conversation.
- Three reviews by readers who had not written the code. The first two found that mail from a stranger could stop
  the server, that the daily limit could be passed, that another mail server could take an account on the phone
  over, and the port. The third found no way in and several ways to lose data. All of it has tests now.
- What they left out, restoring a backup and the phones' text editor, was read by the one who wrote it. Of the
  admin screens only what puts text on the page was read. Nobody from outside the project has tested the server.
- The installer on a clean Ubuntu server without Docker, with the server on port 880: install, updates that work
  and fail, backup, restore and removal. The helper that reads HTML starts in the image, which is read-only there.
