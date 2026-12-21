# E177 Git on the phone: the whole pull request

Milestone: standalone (Mobile). Depends on: E173, E90.

## Goal

The Pull request tab does on the phone what the desktop's pull request panel does. Besides opening
a pull request and reviewing it with AI (E90), it shows every check and how it went, reads the
review threads with their file and line, answers and resolves them, marks a draft ready, merges in
any of the ways the project allows, and cleans up afterwards. A GitLab merge request gets the same
tab in GitLab's words.

## Design

- `git.pr` now sends the pull request's head branch, its checks (name, how it went, link), its
  review threads (file, line, resolved, outdated, comments), what stands in the way of a merge
  (from `mergeBlockers` in `@runova/core`) and the merge methods the project allows. A phone gets
  at most 100 checks, 100 threads, 50 comments a thread and 8,000 characters a comment.
- The desktop's pull request actions in `ipc/pullRequests.ts` are lifted into exported functions
  (`replyToThread`, `resolveThread`, `markPullRequestReady`, `mergeProjectPullRequest`,
  `cleanupProjectAfterMerge`). The window's handlers and the phone run the same code, which already
  picks between GitHub and GitLab.
- The core sorts checks failed first, then running, then passed, and keeps open threads apart from
  resolved ones. Blockers are split the way the desktop's merge card splits them: a pull request
  that isn't open, a draft or conflicts stop a merge, while failing checks or a missing review are
  warnings, since the host has the last word.
- Merging asks first, saying what the chosen way does on the host and, with cleanup on, that this
  computer then switches to the base, pulls it and deletes the branch. Cleanup is held back while
  the tree has changes. The result shows each step (merge, switch, pull, delete) and how it went,
  and when the merge went through but a later step failed, the cleanup can run again.
- A merged pull request whose branch is still checked out offers the cleanup on its own.
- Replies and resolving go straight through, since they are easy to undo or answer again. Marking
  ready and merging ask first.
- The comment box is always there under the threads. The AI review fills it, and posting asks
  first ("Post this comment?").

New methods:
- `git.prReply`, `git.prResolveThread` and `git.prCleanup` (write)
- `git.prMarkReady` and `git.prMerge` (danger)

## Acceptance

- [x] AC1 Checks are listed failed first, each with a link to its run
- [x] AC2 Review threads show where they are and their comments, open ones before resolved ones
- [x] AC3 A thread can be answered, resolved and opened again
- [x] AC4 A draft can be marked ready, and can't be merged until it is
- [x] AC5 A merge goes the chosen way, among those the project allows, and asks first
- [x] AC6 Cleanup after a merge is optional, held back by changes, and shown step by step
- [x] AC7 A cleanup that stopped can run again, and a merged branch still checked out offers it
- [x] AC8 GitLab merge requests use GitLab's words
- [ ] AC9 Tried end to end against a real computer and a real pull request

## Status

The protocol, the desktop handlers, the core and the Android screens are tested. The iOS screens
are written to match but have never been compiled. Nothing has been tried against a real GitHub or
GitLab pull request from a phone yet.
