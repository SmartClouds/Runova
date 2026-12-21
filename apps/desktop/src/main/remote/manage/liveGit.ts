import { forgeRefOf } from '@runova/core';
import { cancelHeadlessPrompt } from '../../cli/headlessPrompt';
import { whereIs } from '../../forge/resolve';
import {
  checkoutBranch,
  createBranch,
  deleteBranch,
  readBranchHistory,
  readBranchTracking,
  readStatus,
  renameBranch,
  setDefaultBranch,
  readTagInfo,
  git as runGit,
  runGitOp,
} from '../../git/plumbing';
import {
  abortOperation,
  assertCommitHash,
  assertConflicted,
  assertRepoPaths,
  assertUntracked,
  listStashes,
  readCommitDetail,
  readCommitFileDiff,
  readCommitFileImageDiff,
  readFileDiff,
  readFileImageDiff,
  readWorkspaceGitState,
  resolveConflict,
  stagePaths,
  stashDrop,
  stashPush,
  stashRestore,
  undoDiscard,
  unstagePaths,
} from '../../git/workspaceGit';
import {
  applyProjectLines,
  branchHost,
  cancelApplyVersion,
  commitStagedChanges,
  createPullRequest,
  createTag,
  deleteProjectTag,
  discardChanges,
  getProjectPath,
  pushProject,
  requireRepo,
  resolveConflictWithAi,
  runApplyVersion,
  suggestBranchName,
  suggestCommitMessage,
  suggestTag,
  swapVersionFile,
  syncProject,
  workspaceGitOp,
} from '../../ipc/git';
import {
  cleanupProjectAfterMerge,
  commentOnProjectPullRequest,
  markPullRequestReady,
  mergeProjectPullRequest,
  readStatus as readPullRequestStatus,
  replyToThread,
  resolveThread,
  reviewPullRequestLocally,
  suggestPullRequestText,
} from '../../ipc/pullRequests';
import {
  createWorktree,
  listProjectWorktrees,
  mergeBaseIntoProjectWorktree,
  mergeWorktree,
  pruneProjectWorktrees,
  removePreflight,
  removeProjectWorktree,
  worktreeMergePreflight,
} from '../../worktrees/service';
import type { ManageGitDeps } from './gitMethods';

/** The same git the desktop's changes panel runs. */
export const liveGit: ManageGitDeps = {
  tags: async (projectId) => readTagInfo(await getProjectPath(projectId)),
  suggestTag: (projectId, requestId) => suggestTag(projectId, requestId),
  createTag,
  deleteTag: deleteProjectTag,
  prStatus: readPullRequestStatus,
  suggestPrText: suggestPullRequestText,
  createPr: createPullRequest,
  reviewPr: reviewPullRequestLocally,
  prComment: commentOnProjectPullRequest,
  prReply: replyToThread,
  prResolveThread: resolveThread,
  prMarkReady: markPullRequestReady,
  prMerge: mergeProjectPullRequest,
  prCleanup: cleanupProjectAfterMerge,
  applyVersion: runApplyVersion,
  cancelVersion: cancelApplyVersion,
  swapVersionFile,
  suggestCommitMessage,
  suggestBranchName,
  resolveWithAi: resolveConflictWithAi,
  cancelAi: cancelHeadlessPrompt,
  state: async (projectId) => readWorkspaceGitState(await getProjectPath(projectId)),
  host: async (projectId) => {
    const home = await whereIs(await getProjectPath(projectId));
    if (home.kind === 'github' || home.kind === 'gitlab') return { forge: forgeRefOf(home.repo) };
    return home.kind === 'unknown' ? { forge: null, unknownServer: home.baseUrl } : { forge: null };
  },
  diff: async (projectId, path, side, origPath, { hideWhitespace }) => {
    const { root } = await requireRepo(projectId);
    const [safe] = assertRepoPaths(root, [path]);
    const [orig] = origPath ? assertRepoPaths(root, [origPath]) : [undefined];
    if (side === 'untracked') await assertUntracked(root, safe);
    if (side === 'conflict') await assertConflicted(root, safe);
    const file = await readFileDiff(root, safe, side, orig);
    if (file.binary || file.tooLarge) {
      return { binary: file.binary, tooLarge: file.tooLarge, raw: '', untracked: null };
    }
    const ids = { originalId: file.originalId, modifiedId: file.modifiedId };
    if (side === 'conflict') {
      return { binary: false, tooLarge: false, raw: '', untracked: null, conflict: file.modified };
    }
    if (side === 'untracked') {
      return { binary: false, tooLarge: false, raw: '', untracked: file.modified, ...ids };
    }
    const raw = await runGit(root, [
      '--literal-pathspecs',
      'diff',
      '--no-color',
      '--no-ext-diff',
      '-M',
      ...(hideWhitespace ? ['-w'] : []),
      ...(side === 'staged' ? ['--cached'] : []),
      '--',
      ...(orig ? [orig] : []),
      safe,
    ]);
    return { binary: false, tooLarge: false, raw, untracked: null, ...ids };
  },
  applyLines: (projectId, input) => applyProjectLines({ projectId, ...input }),
  imageDiff: async (projectId, path, side, origPath) => {
    const { root } = await requireRepo(projectId);
    const [safe] = assertRepoPaths(root, [path]);
    const [orig] = origPath ? assertRepoPaths(root, [origPath]) : [undefined];
    if (side === 'untracked') await assertUntracked(root, safe);
    return readFileImageDiff(root, safe, side, orig);
  },
  branches: async (projectId) => {
    const cwd = await getProjectPath(projectId);
    const [status, tracking] = await Promise.all([readStatus(cwd), readBranchTracking(cwd)]);
    return status.branches.map((branch) => {
      const upstream = branch.local ? tracking.get(branch.name) : undefined;
      // Only the folder's name goes to the phone, never where it is.
      const worktree = branch.worktreePath?.split(/[\\/]/).filter(Boolean).pop();
      return {
        name: branch.name,
        current: branch.name === status.branch,
        local: branch.local,
        remote: branch.remote,
        default: branch.name === status.defaultBranch,
        ...(upstream ?? {}),
        ...(worktree ? { worktree } : {}),
      };
    });
  },
  stashes: async (projectId) => {
    const { root } = await requireRepo(projectId);
    return (await listStashes(root)).map(({ ref, message, hash, untrackedHash }) => ({
      ref,
      message,
      hash,
      ...(untrackedHash ? { untrackedHash } : {}),
    }));
  },
  history: async (projectId, branch, page) => {
    const { root } = await requireRepo(projectId);
    const name = branch ?? (await readWorkspaceGitState(root)).branch;
    if (!name) throw new Error('Check out a branch to see its history.');
    return readBranchHistory(root, name, page);
  },
  commitDetail: async (projectId, hash) => {
    const { root } = await requireRepo(projectId);
    return readCommitDetail(root, hash);
  },
  commitDiff: async (projectId, hash, path, origPath) => {
    const { root } = await requireRepo(projectId);
    const commit = assertCommitHash(hash);
    const [safe] = assertRepoPaths(root, [path]);
    const [orig] = origPath ? assertRepoPaths(root, [origPath]) : [undefined];
    // The same size and binary checks as the desktop's own commit view, before any text is read.
    const file = await readCommitFileDiff(root, commit, safe, orig);
    if (file.binary || file.tooLarge) {
      return { binary: file.binary, tooLarge: file.tooLarge, raw: '', untracked: null };
    }
    const raw = await runGit(root, [
      '--literal-pathspecs',
      'diff-tree',
      '-p',
      '--root',
      '--no-commit-id',
      '-M',
      '--diff-merges=first-parent',
      '--no-color',
      '--no-ext-diff',
      commit,
      '--',
      ...(orig ? [orig] : []),
      safe,
    ]);
    return { binary: false, tooLarge: false, raw, untracked: null };
  },
  commitImageDiff: async (projectId, hash, path, origPath) => {
    const { root } = await requireRepo(projectId);
    const [safe] = assertRepoPaths(root, [path]);
    const [orig] = origPath ? assertRepoPaths(root, [origPath]) : [undefined];
    return readCommitFileImageDiff(root, assertCommitHash(hash), safe, orig);
  },
  stage: (projectId, paths) =>
    workspaceGitOp(projectId, async ({ root }) => {
      await stagePaths(root, assertRepoPaths(root, paths));
      return 'Staged.';
    }),
  unstage: (projectId, paths) =>
    workspaceGitOp(projectId, async ({ root }) => {
      await unstagePaths(root, assertRepoPaths(root, paths));
      return 'Unstaged.';
    }),
  discard: discardChanges,
  undoDiscard: (projectId, token) =>
    workspaceGitOp(projectId, async ({ root }) => {
      await undoDiscard(token, root);
      return 'Put back.';
    }),
  commit: commitStagedChanges,
  fetch: async (projectId) => {
    const cwd = await getProjectPath(projectId);
    return runGitOp(() => runGit(cwd, ['fetch', '--all', '--prune']));
  },
  pull: async (projectId) => {
    const cwd = await getProjectPath(projectId);
    return runGitOp(() => runGit(cwd, ['pull']));
  },
  push: pushProject,
  sync: syncProject,
  checkout: async (projectId, name) => {
    const cwd = await getProjectPath(projectId);
    return runGitOp(() => checkoutBranch(cwd, name));
  },
  createBranch: async (projectId, name) => {
    const cwd = await getProjectPath(projectId);
    return runGitOp(() => createBranch(cwd, name));
  },
  deleteBranch: async (projectId, name, options) => {
    const cwd = await getProjectPath(projectId);
    return runGitOp(() => deleteBranch(cwd, name, options));
  },
  renameBranch: async (projectId, from, to, updateRemote) => {
    const cwd = await getProjectPath(projectId);
    return runGitOp(async () => renameBranch(cwd, from, to, updateRemote, await branchHost(cwd)));
  },
  setDefaultBranch: async (projectId, name) => {
    const cwd = await getProjectPath(projectId);
    return runGitOp(async () => setDefaultBranch(cwd, name, await branchHost(cwd)));
  },
  worktrees: (projectId) => listProjectWorktrees(projectId),
  worktreeCreate: (projectId, input) => createWorktree({ projectId, ...input, path: null }),
  worktreeRemovePreflight: (projectId, id) => removePreflight(projectId, id),
  worktreeRemove: (projectId, id, options) =>
    removeProjectWorktree({ projectId, worktreeId: id, ...options }),
  worktreeMergePreflight: (projectId, id) => worktreeMergePreflight(projectId, id),
  worktreeMerge: (projectId, id) => mergeWorktree(projectId, id),
  worktreeMergeBaseIn: (projectId, id) => mergeBaseIntoProjectWorktree(projectId, id),
  worktreePrune: (projectId) => pruneProjectWorktrees(projectId),
  stashPush: (projectId, options) =>
    workspaceGitOp(projectId, ({ root }) => stashPush(root, options)),
  stashPop: (projectId, ref) =>
    workspaceGitOp(projectId, ({ root }) => stashRestore(root, ref, 'pop')),
  stashApply: (projectId, ref) =>
    workspaceGitOp(projectId, ({ root }) => stashRestore(root, ref, 'apply')),
  stashDrop: (projectId, ref) => workspaceGitOp(projectId, ({ root }) => stashDrop(root, ref)),
  resolve: (projectId, path, pick) =>
    workspaceGitOp(projectId, async ({ root }) => {
      const [safe] = assertRepoPaths(root, [path]);
      await assertConflicted(root, safe);
      await resolveConflict(root, safe, pick);
      return `Kept ${pick === 'ours' ? 'your' : 'their'} version of ${safe}.`;
    }),
  abort: (projectId) =>
    workspaceGitOp(projectId, ({ root, gitDir }) => abortOperation(root, gitDir)),
};
