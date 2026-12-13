# E157 Runova Mail: people, addresses, logs, backups and updates

Milestone: standalone (Runova Mail). Depends on: E156.

## Goal

Everything an admin does after the setup has an API: people, the addresses they get, groups, what
became of a message, how the server is doing, backups that can really be restored, and whether there is
a newer version. The panel (E160) and the desktop app (E161) are drawn over it.

## Decisions

- **A person has one mailbox**, made with the account. Their sign-in address is an address like any
  other when its domain is on this server. The first owner can sign in with an address from elsewhere,
  because at that moment the server has no domain yet.
- **An admin never chooses a password for somebody.** The server makes one, shows it once, and it only
  opens the form to choose another.
- **Who may change whom.** An owner changes anybody. An admin changes users and domain admins. A domain
  admin changes users, and only where every address of that user is at a domain they run. Nobody
  gives a role above their own, and the last owner can not be removed, disabled or made less.
- **An admin can not read mail, and can not do it quietly either.** A password reset ends every session,
  is in the audit trail, and puts a message into that person's mailbox. So does giving their address to
  somebody else as well.
- **Groups** are addresses with more than one mailbox behind them. There is no second kind of object.
- **The mail log** holds one line for each recipient of each message: when, from, to, size, what became
  of it. No subject and no content, as an admin has no business with either. It is kept for 30 days.
- **Two kinds of backup, one format.** A snapshot is the database and the keys that open it, sealed with
  the recovery key. One is made each night into the data folder and before each update, and holds no
  mail files. A complete backup also copies the mail files, which are sealed already and never change,
  so each night only the new ones go. It needs an S3 bucket somewhere else.
- **The recovery key** is made by the server and shown to an owner. Without it a backup can not be opened,
  by the place it is stored at or by anybody else. The server keeps it, sealed, for the nightly run.
- **Restoring** checks everything first and changes nothing until then. The new database takes the place
  of the old one when the server starts next, and the old one is kept beside it. It can be started from
  the setup page of an empty server, or on the command line.
- **What is kept**: at the other place the newest backup of each of the last 7 days, 4 weeks and 6 months,
  and on the server itself those of the last 7 days. Mail files at the other place go when no kept backup
  names them.
- **A restored server is a new one to everybody.** Phones start over and everybody signs in again. Mail
  that was about to go out, and may have since, waits for a person. The old server has to be off first,
  as both would use the same tunnel.
- **Before a new version changes the database** the server keeps a snapshot of it by itself, so whoever
  does the update can not forget. An old version refuses to start on the data of a newer one.
- **Updates.** The server runs without any right over Docker, so it does not replace itself. It looks for
  a newer version once a day, sending nothing about itself, and whoever installed it (Runova or the
  `runova-mail` command) does the update after a snapshot.

## Tasks

- [x] T1 People: list, add, change, reset, sign out, remove, and who may do it to whom.
- [x] T2 Addresses, groups, a domain's catch-all, and domain admins.
- [x] T3 The message from the server into somebody's mailbox.
- [x] T4 The mail log.
- [x] T5 Status: counts, storage, the queue, the last 30 days, the newest warnings of the server.
- [x] T6 Snapshots and complete backups, the nightly run, and what is kept.
- [x] T7 Restoring, from the setup page and the command line.
- [x] T8 Is there a newer version.

## Acceptance criteria

- AC1 Every admin route is refused to everybody below its role, and to a domain admin for anything that is
  not theirs. A test goes through all of them.
- AC2 There is always an owner who can sign in.
- AC3 Removing a person leaves nothing of them in the database or the file store but the audit trail.
- AC4 A temporary password is in one answer, once, and in no log or audit entry.
- AC5 A server built from a backup has every message, attachment, account and setting of the old one.
- AC6 A damaged or incomplete backup is refused before anything of the running server is touched.
- AC7 Neither the recovery key nor the bucket's secret is in an answer, except the recovery key to an
  owner who has just entered their password.
- AC8 The log never holds a subject or any content.

## Status

Built and tested, 903 tests, 96.1% of lines. It was broken on purpose in 44 places. Five went unnoticed at
first and have tests now. Complete backups were tested against a stand-in and a real Garage, not against
the buckets of a commercial S3 provider.
