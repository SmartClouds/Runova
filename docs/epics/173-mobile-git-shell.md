# E173 Git on the phone: the header, tabs and changes

Milestone: standalone (Mobile). Depends on: E75, E86, E90.

## Goal

The Git section stops being one long list of cards. It reads like the desktop's source control
panel: where the branch stands at the top, one button to sync, then tabs for changes, branches and
the pull request, with changes grouped the way the desktop groups them.

## Design

- The core decides everything the screens show: the tab on show, each file's name, folder, status
  letter and colour, the groups with their counts and actions, the words on the sync button, which
  files are selected, and a discard that can still be put back.
- One sync button fits the branch: Publish when it has never been pushed, Push 3 or Pull 1 when it
  only moves one way, and Sync for fetch, pull and push together. Fetch, Pull and Push stay at hand
  as chips, and wait while the computer is working.
- A long press starts a selection inside one group. Stage, unstage and discard then act on just
  those files, and each group has Stage all or Unstage all, plus Discard all where that makes sense.
- Discarding keeps the old bytes on the computer for five minutes, as the desktop does. The phone
  gets the token and offers Undo. The computer only accepts a token for the project it came from.
- Committing and stashing open as sheets. A stash can take new files along, keep what is staged, and
  carry a note. A stash can be applied as well as popped.
- When the AI writes a commit message, the commit sheet opens to show it, even if it was closed while
  the AI was still at work.
- The undo bar sits above the commit button rather than over it, and a deleted file's size reads
  "-41" rather than "+0 -41".
- The pull request screen is now the last tab instead of a page on its own.

New methods: `git.sync`, `git.undoDiscard` and `git.stashApply`. `git.stashPush` takes
`includeUntracked` and `keepIndex`, and `git.discard` answers with `undoToken`.

## Acceptance

- [x] AC1 The header shows the branch and what one tap of sync would do
- [x] AC2 Changes are grouped with counts, and each file shows its name, folder, letter and size
- [x] AC3 A whole group, or a selection, can be staged, unstaged or discarded
- [x] AC4 A discard can be undone from the phone, only in the project it came from
- [x] AC5 Commit and stash open as sheets, and stash options reach git
- [x] AC6 Tabs switch through the core and load what they show
- [ ] AC7 Tried end to end against a real computer

## Status

The protocol, the desktop handlers, the core and the Android screens are tested. The iOS screens are
written to match but have never been compiled.
