# E174 Git on the phone: reviewing a diff

Milestone: standalone (Mobile). Depends on: E173.

## Goal

A diff on the phone stops being a plain list of coloured lines. It reads like the desktop's diff
viewer: numbered lines, one band per hunk, and the same line actions. You can stage, unstage or
discard a single hunk or just the lines you tap, then step on to the next file without going back
to the list.

## Design

- The computer sends each line's number in the old and the new version, worked out from the hunk
  headers, and the blob ids of both versions it read. A line action hands the ids back, so the
  computer refuses lines picked in a version of the file that has since changed. That check is the
  desktop's own `applyLineChange`.
- Staging and unstaging lines is `git.applyLines` (a write). Throwing lines away is its own
  `git.discardLines` (a danger), so a phone allowed to write can't discard by asking to stage. A
  discard of lines keeps the old bytes for a few minutes and the phone offers Undo, as E173 does
  for whole files.
- The core owns the picking. A tap on a changed line picks it, a tap on a hunk's ring picks the
  whole hunk, and the picked lines become old and new line ranges in the core, where they are
  tested. While lines are picked, the hunk bands hide their buttons so the bar at the bottom is the
  one place to act.
- Whitespace can be hidden (`git diff -w`). With it hidden some changes are not on show, so the
  computer leaves the ids out and no line can be picked. The screen says why.
- Long lines wrap, or scroll sideways together, and the choice stays as you move between files.
- Previous and next file step through the same group, with "2 of 5" between them. Up and down jump
  between hunks.
- A file in conflict opens as it is on disk, with its markers picked out and a count of its
  conflicts, plus Keep mine, Keep theirs and AI.
- A changed picture shows before and after on a checkerboard, with each side's size. Each side is
  capped at 1 MB for a phone, and past that the screen says so.

New methods: `git.applyLines`, `git.discardLines` and `git.imageDiff`. `git.diff` gains the
`conflict` side, `whitespace: 'hide'`, line numbers and the two ids.

## Acceptance

- [x] AC1 Every line shows its old and new number, and each hunk names its lines and what it is in
- [x] AC2 A hunk, or lines picked by tapping, can be staged, unstaged or discarded
- [x] AC3 A line action on a file that changed since it was read is refused, and says so
- [x] AC4 Discarded lines can be put back from the phone
- [x] AC5 Whitespace can be hidden, and then no line can be picked
- [x] AC6 Previous and next file move through the group and keep wrap and whitespace
- [x] AC7 A conflict shows its markers with ways out, and a picture shows both sides
- [ ] AC8 Tried end to end against a real computer

## Status

The protocol, the desktop handlers (with real repository tests), the core and the Android screens
are tested. The iOS screens are written to match but have never been compiled.
