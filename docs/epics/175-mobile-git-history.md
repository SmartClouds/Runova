# E175 Git on the phone: history and commits

Milestone: standalone (Mobile). Depends on: E173, E174.

## Goal

The phone can look back as well as at what is changing now. A History tab shows the branch's
commits on a line, newest first, under a strip of its last 12 weeks. A commit opens in full with
its whole message, who made it and when, its parents and tags, and the files it touched. Each file
opens in the diff screen of E174, read only. A stash opens the same way, with Apply, Pop and Drop.

## Design

- `git.history` reads a page of a branch, 50 commits unless the phone asks for up to 100. The
  computer reads one more than the page to know whether another follows, and sends the 12 weeks
  of activity only with the first page. With no branch named it reads the one checked out.
  `readBranchHistory` gained `skip` and `limit`; with neither it reads as the desktop always has.
- `git.commitDetail` sends a commit in one call: the fields of a history row, the author's email,
  the message after its first line (read with `git show -s` and an argument list), and at most
  500 files with their line counts. A stash is a commit, so it opens through the same call.
- `git.commitDiff` and `git.commitImageDiff` read one file of a commit, against its first parent,
  through the same parsing and the same 1 MB picture cap as the changes. No blob ids go along, so
  nothing in history can be picked.
- Every method that takes a commit takes only a commit id (7 to 64 hex digits), never a ref name
  or anything git could read as an option.
- The stash list now carries each stash's commit, and the commit of its new files when it has
  any. Those show as added files of the stash. A computer too old to send it says to update.
- The core works out the "3h ago" labels, the author's own date ("1 Dec 2026 at 10:04"), the
  squares of the strip (0 to 4 against the busiest day) and the files line.
- A branch in the branch list opens its own history, with a way back to the current branch.
- A commit made, pulled or synced from the phone reads the history again. A stash on show closes
  after any change, since popping or dropping one numbers the rest again.

New methods: `git.history`, `git.commitDetail`, `git.commitDiff` and `git.commitImageDiff`, all
reads. `git.stashes` gains `hash` and `untrackedHash`.

## Acceptance

- [x] AC1 The History tab lists the branch's commits, newest first, with who, when, tags and merges
- [x] AC2 The last 12 weeks show as a strip of days, with a count
- [x] AC3 Older commits load a page at a time, and the end says so
- [x] AC4 A commit opens with its whole message, author, date, parents, tags and files
- [x] AC5 A file of a commit reads as a diff, steps to the commit's other files and changes nothing
- [x] AC6 A stash opens with its files, new files included, and can be applied, popped or dropped
- [x] AC7 Another branch's history opens from the branch list
- [ ] AC8 Tried end to end against a real computer

## Status

The protocol, the desktop handlers (with real repository tests for paging, a commit, a root
commit and a stash), the core and the Android screens are tested. The iOS screens are written to
match but have never been compiled.
