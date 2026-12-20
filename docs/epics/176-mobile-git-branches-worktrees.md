# E176 Git on the phone: branches, stashes and worktrees

Milestone: standalone (Mobile). Depends on: E173, E175.

## Goal

The Branches tab manages branches the way the desktop does, and holds the project's worktrees.
The branch list can be searched. The current and the default branch sit pinned at the top, then
the rest on this computer, then those only on the remote. Each branch says how it stands against
its upstream. A branch can be switched to, renamed (on the remote too), made the default, opened
in a worktree of its own, or deleted (on the remote too). Worktrees can be made, merged back,
brought up to date with their base, removed and cleared.

## Design

- `git.branches` now sends, for each branch, whether it is on the remote, whether it is the
  default, what it tracks, how far ahead and behind it is, whether its upstream was deleted, and
  the folder name of another worktree that has it checked out. Tracking comes from one
  `for-each-ref` pass (`readBranchTracking`). Only folder names cross the link, never paths.
- The core works out each branch's line ("origin/main · 2 to push", "origin/fix/old was
  deleted", "Only on the remote") and the groups. A search narrows every group, and the full list
  stays for the other places that pick a branch.
- Switching branch with changed files asks first, since they come along. A clean tree switches
  straight away.
- Deleting asks first. When git keeps a branch because its commits are on no other branch
  (`reason: 'unmerged'`), the phone asks again and then deletes by force.
- Renaming and making a branch the default use the desktop's own functions, so GitLab's default
  branch is set on GitLab too.
- New branch is a sheet with the AI name suggestion, and it can start the branch in a new worktree
  from the default branch. A worktree goes where the desktop's Settings put new ones.
- Removing a worktree first reads what it would lose (`git.worktreeRemovePreflight`), then asks in
  words: uncommitted changes thrown away, commits not on the base yet, and whether the branch goes
  too. With changes, the removal is forced, since the question already said they go.
- Merging a worktree checks first (`git.worktreeMergePreflight`) and says what is in the way:
  changes in the worktree or the main checkout, the main checkout on another branch, or nothing to
  merge. When files clash, the merge is backed out and the phone names them.

New methods:
- `git.renameBranch` and `git.setDefaultBranch` (danger)
- `git.worktrees` (read)
- `git.worktreeCreate` (write)
- `git.worktreeRemovePreflight` (read) and `git.worktreeRemove` (danger)
- `git.worktreeMergePreflight` (read), `git.worktreeMerge` (danger) and `git.worktreeMergeBaseIn`
  (write)
- `git.worktreePrune` (write)

`git.deleteBranch` gains `deleteRemote` and `force`, and passes on the `unmerged` reason.

## Acceptance

- [x] AC1 Branches are pinned, then grouped by where they are, each with how it stands
- [x] AC2 A search narrows the list, and says when nothing matches
- [x] AC3 Switching with changes asks first
- [x] AC4 A branch can be renamed (on the remote too) and made the default
- [x] AC5 Deleting asks, can delete on the remote too, and offers force for an unmerged branch
- [x] AC6 A new branch can start in its own worktree
- [x] AC7 Worktrees show their changes and how far they are from their base
- [x] AC8 A worktree merges into its base, or brings the base in, with blockers in words
- [x] AC9 Removing a worktree says what is lost, with or without its branch
- [ ] AC10 Tried end to end against a real computer

## Status

The protocol, the desktop handlers (with real repository tests for tracking, renaming and a
worktree made and removed), the core and the Android screens are tested. The iOS screens are
written to match but have never been compiled.
