import type { WorktreeInfo } from '@runova/core';
import { describe, expect, it, vi } from 'vitest';
import type { GitOpResult, WorkspaceGitState } from '../../../shared/apiTypes';
import {
  conflictLines,
  gitMethods,
  type ManageGitDeps,
  nextVersions,
  parseUnifiedDiff,
  tagChannels,
  untrackedLines,
} from './gitMethods';
import { ManageError } from './session';

const context = { phone: { key: 'k', name: 'Runova app', scopes: ['git' as const] } };
const done: GitOpResult = { ok: true, message: 'Done.' };

const state: WorkspaceGitState = {
  isRepo: true,
  branch: 'master',
  detached: false,
  head: 'abc1234',
  upstream: 'origin/master',
  ahead: 1,
  behind: 2,
  hasRemote: true,
  operation: null,
  conflicts: [],
  staged: [{ path: 'a.ts', status: 'M', additions: 3, deletions: 1 }],
  unstaged: [],
  untracked: [],
  untrackedTruncated: false,
  tagsSignature: '',
  projectPrefix: 'apps/web',
};

const FILE_CHANGE = {
  path: 'package.json',
  kind: 'modified' as const,
  beforeId: 'a',
  afterId: 'b',
  beforeRawId: 'ra',
  afterRawId: 'rb',
  additions: 1,
  deletions: 1,
  diff: '',
};

function worktreeOf(change: Partial<WorktreeInfo> = {}): WorktreeInfo {
  return {
    id: 'w1',
    projectId: 'p1',
    path: 'C:\\Users\\sam\\code\\shop-feat-a',
    branch: 'feat/a',
    baseBranch: 'main',
    createdAt: '2026-12-01T10:00:00Z',
    createdByApp: true,
    missing: false,
    locked: false,
    status: { changes: 2, ahead: 3, behind: 1, merged: false, unpushed: 3 },
    ...change,
  };
}

function git(change: Partial<ManageGitDeps> = {}): ManageGitDeps {
  return {
    state: async () => state,
    host: async () => ({ forge: null }),
    diff: async () => ({ binary: false, tooLarge: false, raw: '', untracked: null }),
    applyLines: async () => done,
    imageDiff: async (_projectId, path) => ({
      path,
      original: null,
      modified: null,
      tooLarge: false,
    }),
    history: async (_projectId, branch) => ({
      branch: branch ?? 'master',
      commits: [],
      activity: [],
    }),
    commitDetail: async (_projectId, hash) => ({
      hash,
      shortHash: hash.slice(0, 7),
      author: 'Sam',
      email: 'sam@example.com',
      date: '2026-12-01T10:00:00Z',
      subject: 'Fix',
      body: '',
      parents: [],
      tags: [],
      files: [],
    }),
    commitDiff: async () => ({ binary: false, tooLarge: false, raw: '', untracked: null }),
    commitImageDiff: async (_projectId, _hash, path) => ({
      path,
      original: null,
      modified: null,
      tooLarge: false,
    }),
    branches: async () => [],
    stashes: async () => [],
    stage: async () => done,
    unstage: async () => done,
    discard: async () => done,
    commit: async () => done,
    fetch: async () => done,
    pull: async () => done,
    push: async () => done,
    checkout: async () => done,
    createBranch: async () => done,
    deleteBranch: async () => done,
    renameBranch: async () => done,
    setDefaultBranch: async () => done,
    worktrees: async () => [],
    worktreeCreate: async (projectId, input) => worktreeOf({ projectId, branch: input.branch }),
    worktreeRemovePreflight: async () => ({
      branch: 'feat/a',
      baseBranch: 'main',
      missing: false,
      changes: 0,
      ahead: 0,
      unpushed: null,
      merged: true,
    }),
    worktreeRemove: async () => 'Removed the worktree for feat/a.',
    worktreeMergePreflight: async () => ({ ok: true }),
    worktreeMerge: async () => ({ ok: true, message: 'Merged feat/a into main.' }),
    worktreeMergeBaseIn: async () => ({ ok: true, message: 'Brought main in.' }),
    worktreePrune: async () => undefined,
    stashPush: async () => done,
    stashPop: async () => done,
    stashApply: async () => done,
    stashDrop: async () => done,
    sync: async () => done,
    undoDiscard: async () => done,
    resolve: async () => done,
    abort: async () => done,
    tags: async () => ({
      latestTag: 'web-v1.4.2',
      recentTags: ['web-v1.4.2', 'web-v1.4.1'],
      commitsSinceLatestTag: 3,
      hasRemote: true,
      prefixes: ['web-v'],
    }),
    suggestTag: async () => ({
      ok: true,
      tag: 'web-v1.5.0',
      reason: 'New feature',
      message: 'Notes',
      cliName: 'Claude Code',
    }),
    createTag: async () => done,
    deleteTag: async () => done,
    suggestCommitMessage: async () => ({ ok: true, text: 'fix: a thing', cliName: 'Codex' }),
    suggestBranchName: async () => ({ ok: true, text: 'fix/a-thing', cliName: 'Codex' }),
    resolveWithAi: async () => ({ ok: true, message: 'Resolved.', summary: 'Kept both' }),
    cancelAi: () => true,
    prStatus: async () =>
      ({
        cliAvailable: true,
        authenticated: true,
        github: { owner: 'a', repo: 'b' },
        branch: 'x',
        defaultBranch: 'main',
        onDefaultBranch: false,
        ahead: 1,
        hasUpstream: true,
        dirty: false,
        pr: {
          number: 12,
          title: 'T',
          url: 'u',
          state: 'OPEN',
          isDraft: false,
          base: 'main',
          head: 'x',
          mergeable: 'MERGEABLE',
          mergeStateStatus: 'CLEAN',
          reviewDecision: 'APPROVED',
          additions: 1,
          deletions: 2,
          checks: [],
          threads: [
            { id: 't', isResolved: false, isOutdated: false, path: 'a', line: 1, comments: [] },
          ],
        },
      }) as never,
    suggestPrText: async () => ({ ok: true, title: 'T', body: 'B', cliName: 'Codex' }),
    createPr: vi.fn(async () => ({ ok: true, url: 'u' })),
    reviewPr: async () => ({ ok: true, text: 'Fine', cliName: 'Codex' }),
    prComment: vi.fn(async () => ({ ok: true })),
    prReply: async () => ({ ok: true }),
    prResolveThread: async () => ({ ok: true }),
    prMarkReady: async () => ({ ok: true }),
    prMerge: async () => ({
      ok: true,
      merged: true,
      steps: [{ step: 'merge' as const, ok: true, message: 'Merged #12.' }],
    }),
    prCleanup: async () => ({
      ok: true,
      merged: true,
      steps: [{ step: 'checkout' as const, ok: true, message: 'Switched to main.' }],
    }),
    applyVersion: vi.fn(async (_input, onLines) => {
      onLines(['Reading']);
      return { ok: true, output: '', changes: [FILE_CHANGE] };
    }),
    cancelVersion: () => true,
    swapVersionFile: vi.fn(async () => done),
    ...change,
  };
}

function call(deps: ManageGitDeps, method: string, params: unknown) {
  return gitMethods(deps)[method](params, context);
}

describe('parseUnifiedDiff', () => {
  const raw = [
    'diff --git a/a.ts b/a.ts',
    'index 111..222 100644',
    '--- a/a.ts',
    '+++ b/a.ts',
    '@@ -1,2 +1,2 @@ function top',
    ' same',
    '-old',
    '+new',
    '\\ No newline at end of file',
    '',
  ].join('\n');

  it('keeps the hunks and leaves out the file headers', () => {
    expect(parseUnifiedDiff(raw)).toEqual({
      tooLarge: false,
      lines: [
        { kind: 'hunk', text: '@@ -1,2 +1,2 @@ function top' },
        { kind: 'ctx', text: 'same', oldLine: 1, newLine: 1 },
        { kind: 'del', text: 'old', oldLine: 2 },
        { kind: 'add', text: 'new', newLine: 2 },
      ],
    });
  });

  it('numbers each line from its hunk, on the side it belongs to', () => {
    const two = [
      '@@ -10,3 +12,4 @@',
      ' a',
      '-b',
      '+c',
      '+d',
      ' e',
      '@@ -40 +43,0 @@',
      '-gone',
    ].join('\n');

    expect(parseUnifiedDiff(two).lines).toEqual([
      { kind: 'hunk', text: '@@ -10,3 +12,4 @@' },
      { kind: 'ctx', text: 'a', oldLine: 10, newLine: 12 },
      { kind: 'del', text: 'b', oldLine: 11 },
      { kind: 'add', text: 'c', newLine: 13 },
      { kind: 'add', text: 'd', newLine: 14 },
      { kind: 'ctx', text: 'e', oldLine: 12, newLine: 15 },
      { kind: 'hunk', text: '@@ -40 +43,0 @@' },
      { kind: 'del', text: 'gone', oldLine: 40 },
    ]);
  });

  it('does not mistake changed lines that look like headers for headers', () => {
    const tricky = ['@@ -1 +1 @@', '---- a comment', '++++ more'].join('\n');

    expect(parseUnifiedDiff(tricky).lines).toEqual([
      { kind: 'hunk', text: '@@ -1 +1 @@' },
      { kind: 'del', text: '--- a comment', oldLine: 1 },
      { kind: 'add', text: '+++ more', newLine: 1 },
    ]);
  });

  it('gives up on too many lines rather than filling a phone', () => {
    const long = ['@@ -1 +1 @@', ...Array.from({ length: 5000 }, () => '+x')].join('\n');

    expect(parseUnifiedDiff(long)).toEqual({ tooLarge: true, lines: [] });
  });

  it('gives up on a few enormous lines too', () => {
    const wide = ['@@ -1 +1 @@', `+${'x'.repeat(400 * 1024)}`].join('\n');

    expect(parseUnifiedDiff(wide)).toEqual({ tooLarge: true, lines: [] });
  });
});

describe('untrackedLines', () => {
  it('shows a new file as all added', () => {
    expect(untrackedLines('one\ntwo\n').lines).toEqual([
      { kind: 'add', text: 'one', newLine: 1 },
      { kind: 'add', text: 'two', newLine: 2 },
    ]);
  });
});

describe('conflictLines', () => {
  it('shows a conflicted file as it is on disk, with the markers picked out', () => {
    const text = [
      'top',
      '<<<<<<< HEAD',
      'mine',
      '=======',
      'theirs',
      '>>>>>>> dev',
      'end',
      '',
    ].join('\n');

    expect(conflictLines(text).lines).toEqual([
      { kind: 'ctx', text: 'top', newLine: 1 },
      { kind: 'marker', text: '<<<<<<< HEAD', newLine: 2 },
      { kind: 'ctx', text: 'mine', newLine: 3 },
      { kind: 'marker', text: '=======', newLine: 4 },
      { kind: 'ctx', text: 'theirs', newLine: 5 },
      { kind: 'marker', text: '>>>>>>> dev', newLine: 6 },
      { kind: 'ctx', text: 'end', newLine: 7 },
    ]);
  });

  it('does not take a longer run of the same character for a marker', () => {
    expect(conflictLines('========\n').lines).toEqual([
      { kind: 'ctx', text: '========', newLine: 1 },
    ]);
  });
});

describe('git methods', () => {
  it('shows the state without where the project sits on the computer', async () => {
    const result = (await call(git(), 'git.state', { projectId: 'p1' })) as Record<string, unknown>;

    expect(result.branch).toBe('master');
    expect(result.ahead).toBe(1);
    expect(result).not.toHaveProperty('projectPrefix');
    expect(result).not.toHaveProperty('head');
  });

  it('needs a project', async () => {
    await expect(call(git(), 'git.state', {})).rejects.toBeInstanceOf(ManageError);
  });

  it('turns a diff into lines for the phone', async () => {
    const deps = git({
      diff: async () => ({
        binary: false,
        tooLarge: false,
        raw: '@@ -1 +1 @@\n-a\n+b\n',
        untracked: null,
      }),
    });

    const result = await call(deps, 'git.diff', {
      projectId: 'p1',
      path: 'a.ts',
      side: 'unstaged',
    });

    expect(result).toEqual({
      path: 'a.ts',
      binary: false,
      tooLarge: false,
      lines: [
        { kind: 'hunk', text: '@@ -1 +1 @@' },
        { kind: 'del', text: 'a', oldLine: 1 },
        { kind: 'add', text: 'b', newLine: 1 },
      ],
    });
  });

  it('hands back the versions the lines were read from, for a line action', async () => {
    const diff = vi.fn(async () => ({
      binary: false,
      tooLarge: false,
      raw: '@@ -1 +1 @@\n-a\n+b\n',
      untracked: null,
      originalId: 'a'.repeat(40),
      modifiedId: 'b'.repeat(40),
    }));

    const result = await call(git({ diff }), 'git.diff', {
      projectId: 'p1',
      path: 'a.ts',
      side: 'unstaged',
    });

    expect(diff).toHaveBeenCalledWith('p1', 'a.ts', 'unstaged', undefined, {
      hideWhitespace: false,
    });
    expect(result).toMatchObject({ originalId: 'a'.repeat(40), modifiedId: 'b'.repeat(40) });
  });

  it('can leave whitespace out, and then offers no line actions', async () => {
    const diff = vi.fn(async () => ({
      binary: false,
      tooLarge: false,
      raw: '',
      untracked: null,
      originalId: 'a'.repeat(40),
      modifiedId: 'b'.repeat(40),
    }));

    const result = await call(git({ diff }), 'git.diff', {
      projectId: 'p1',
      path: 'a.ts',
      side: 'unstaged',
      whitespace: 'hide',
    });

    expect(diff).toHaveBeenCalledWith('p1', 'a.ts', 'unstaged', undefined, {
      hideWhitespace: true,
    });
    expect(result).not.toHaveProperty('originalId');
    expect(result).not.toHaveProperty('modifiedId');
    await expect(
      call(git(), 'git.diff', { projectId: 'p1', path: 'a', side: 'staged', whitespace: 'some' }),
    ).rejects.toBeInstanceOf(ManageError);
  });

  it('shows a conflicted file with its markers', async () => {
    const diff = vi.fn(async () => ({
      binary: false,
      tooLarge: false,
      raw: '',
      untracked: null,
      conflict: '<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> dev\n',
    }));

    const result = (await call(git({ diff }), 'git.diff', {
      projectId: 'p1',
      path: 'a.ts',
      side: 'conflict',
    })) as { lines: { kind: string }[] };

    expect(diff).toHaveBeenCalledWith('p1', 'a.ts', 'conflict', undefined, {
      hideWhitespace: false,
    });
    expect(result.lines.map((line) => line.kind)).toEqual([
      'marker',
      'ctx',
      'marker',
      'ctx',
      'marker',
    ]);
  });

  it('says a file is too large instead of sending it', async () => {
    const deps = git({
      diff: async () => ({ binary: false, tooLarge: true, raw: '', untracked: null }),
    });

    const result = await call(deps, 'git.diff', { projectId: 'p1', path: 'a', side: 'staged' });

    expect(result).toEqual({ path: 'a', binary: false, tooLarge: true, lines: [] });
  });

  it('refuses a side it does not know', async () => {
    await expect(
      call(git(), 'git.diff', { projectId: 'p1', path: 'a', side: 'theirs' }),
    ).rejects.toBeInstanceOf(ManageError);
  });

  it('passes what to stage along', async () => {
    const stage = vi.fn(async () => done);

    await call(git({ stage }), 'git.stage', { projectId: 'p1', paths: ['a.ts', 'b.ts'] });

    expect(stage).toHaveBeenCalledWith('p1', ['a.ts', 'b.ts']);
  });

  it('refuses paths that are not a list of names', async () => {
    await expect(
      call(git(), 'git.stage', { projectId: 'p1', paths: ['a', 1] }),
    ).rejects.toBeInstanceOf(ManageError);
    await expect(call(git(), 'git.stage', { projectId: 'p1', paths: [] })).rejects.toBeInstanceOf(
      ManageError,
    );
  });

  it('commits and pushes when asked', async () => {
    const commit = vi.fn(async () => done);

    await call(git({ commit }), 'git.commit', { projectId: 'p1', message: 'Fix', push: true });

    expect(commit).toHaveBeenCalledWith('p1', 'Fix', true);
  });

  it('does not accept an empty commit message', async () => {
    await expect(
      call(git(), 'git.commit', { projectId: 'p1', message: '   ' }),
    ).rejects.toBeInstanceOf(ManageError);
  });

  it('hands back why git refused', async () => {
    const push = async () => ({ ok: false, message: 'rejected: non-fast-forward' });

    await expect(call(git({ push }), 'git.push', { projectId: 'p1' })).resolves.toEqual({
      ok: false,
      message: 'rejected: non-fast-forward',
    });
  });

  it('discards only from a side it knows', async () => {
    const discard = vi.fn(async () => done);

    await call(git({ discard }), 'git.discard', {
      projectId: 'p1',
      paths: ['a'],
      side: 'untracked',
    });

    expect(discard).toHaveBeenCalledWith('p1', ['a'], 'untracked');
    await expect(
      call(git({ discard }), 'git.discard', { projectId: 'p1', paths: ['a'], side: 'staged' }),
    ).rejects.toBeInstanceOf(ManageError);
  });

  it('keeps one side of a conflict', async () => {
    const resolve = vi.fn(async () => done);

    await call(git({ resolve }), 'git.resolve', { projectId: 'p1', path: 'a', pick: 'theirs' });

    expect(resolve).toHaveBeenCalledWith('p1', 'a', 'theirs');
    await expect(
      call(git({ resolve }), 'git.resolve', { projectId: 'p1', path: 'a', pick: 'both' }),
    ).rejects.toBeInstanceOf(ManageError);
  });

  it('checks out, creates and deletes branches by name', async () => {
    const checkout = vi.fn(async () => done);
    const createBranch = vi.fn(async () => done);
    const deleteBranch = vi.fn(async () => done);
    const deps = git({ checkout, createBranch, deleteBranch });

    await call(deps, 'git.checkout', { projectId: 'p1', name: 'dev' });
    await call(deps, 'git.createBranch', { projectId: 'p1', name: 'new' });
    await call(deps, 'git.deleteBranch', { projectId: 'p1', name: 'old' });

    expect(checkout).toHaveBeenCalledWith('p1', 'dev');
    expect(createBranch).toHaveBeenCalledWith('p1', 'new');
    expect(deleteBranch).toHaveBeenCalledWith('p1', 'old', { deleteRemote: false, force: false });
  });

  it('stashes with an optional message, and only what it is told to', async () => {
    const stashPush = vi.fn(async () => done);

    await call(git({ stashPush }), 'git.stashPush', { projectId: 'p1' });
    await call(git({ stashPush }), 'git.stashPush', {
      projectId: 'p1',
      message: 'Half done',
      includeUntracked: true,
      keepIndex: true,
    });

    expect(stashPush).toHaveBeenNthCalledWith(1, 'p1', {
      message: undefined,
      includeUntracked: false,
      keepIndex: false,
    });
    expect(stashPush).toHaveBeenNthCalledWith(2, 'p1', {
      message: 'Half done',
      includeUntracked: true,
      keepIndex: true,
    });
    await expect(
      call(git({ stashPush }), 'git.stashPush', { projectId: 'p1', includeUntracked: 'yes' }),
    ).rejects.toBeInstanceOf(ManageError);
  });

  it('applies a stash without dropping it', async () => {
    const stashApply = vi.fn(async () => done);

    await call(git({ stashApply }), 'git.stashApply', { projectId: 'p1', ref: 'stash@{2}' });

    expect(stashApply).toHaveBeenCalledWith('p1', 'stash@{2}');
  });

  it('syncs in one go: fetch, pull, then push', async () => {
    const sync = vi.fn(async () => ({ ok: true, message: 'Pushed master.' }));

    await expect(call(git({ sync }), 'git.sync', { projectId: 'p1' })).resolves.toEqual({
      ok: true,
      message: 'Pushed master.',
    });
    expect(sync).toHaveBeenCalledWith('p1');
  });

  it('hands back the token that puts a discard back, and takes it again to undo', async () => {
    const discard = vi.fn(async () => ({ ...done, undoToken: 'tok-1' }));
    const undoDiscard = vi.fn(async () => ({ ok: true, message: 'Restored.' }));
    const deps = git({ discard, undoDiscard });

    await expect(
      call(deps, 'git.discard', { projectId: 'p1', paths: ['a'], side: 'unstaged' }),
    ).resolves.toEqual({ ok: true, message: 'Done.', undoToken: 'tok-1' });
    await call(deps, 'git.undoDiscard', { projectId: 'p1', token: 'tok-1' });

    expect(undoDiscard).toHaveBeenCalledWith('p1', 'tok-1');
    await expect(call(deps, 'git.undoDiscard', { projectId: 'p1' })).rejects.toBeInstanceOf(
      ManageError,
    );
    await expect(
      call(deps, 'git.undoDiscard', { projectId: 'p1', token: 'x'.repeat(200) }),
    ).rejects.toBeInstanceOf(ManageError);
  });

  it('says nothing of an undo when there is none', async () => {
    await expect(
      call(git(), 'git.discard', { projectId: 'p1', paths: ['a'], side: 'unstaged' }),
    ).resolves.toEqual({ ok: true, message: 'Done.', undoToken: null });
  });

  it('pops and drops a stash by its reference', async () => {
    const stashPop = vi.fn(async () => done);
    const stashDrop = vi.fn(async () => done);

    await call(git({ stashPop }), 'git.stashPop', { projectId: 'p1', ref: 'stash@{1}' });
    await call(git({ stashDrop }), 'git.stashDrop', { projectId: 'p1', ref: 'stash@{0}' });

    expect(stashPop).toHaveBeenCalledWith('p1', 'stash@{1}');
    expect(stashDrop).toHaveBeenCalledWith('p1', 'stash@{0}');
  });

  it('runs every method the protocol names for git', async () => {
    const { MANAGE_METHODS } = await import('@runova/protocol');
    const named = Object.keys(MANAGE_METHODS).filter((name) => name.startsWith('git.'));

    expect(Object.keys(gitMethods(git())).sort()).toEqual(named.sort());
  });
});

describe('tags and AI on a phone', () => {
  it('offers the next version of each size, keeping the prefix', async () => {
    await expect(call(git(), 'git.tags', { projectId: 'p1' })).resolves.toMatchObject({
      latest: 'web-v1.4.2',
      commitsSince: 3,
      channels: [
        {
          channel: 'stable',
          options: [
            { kind: 'patch', tag: 'web-v1.4.3' },
            { kind: 'minor', tag: 'web-v1.5.0' },
            { kind: 'major', tag: 'web-v2.0.0' },
          ],
        },
        {
          channel: 'beta',
          options: [
            { kind: 'patch', tag: 'web-v1.4.3-beta.1' },
            { kind: 'minor', tag: 'web-v1.5.0-beta.1' },
            { kind: 'major', tag: 'web-v2.0.0-beta.1' },
          ],
        },
        {
          channel: 'preview',
          options: [
            { kind: 'patch', tag: 'web-v1.4.3-preview.1' },
            { kind: 'minor', tag: 'web-v1.5.0-preview.1' },
            { kind: 'major', tag: 'web-v2.0.0-preview.1' },
          ],
        },
      ],
    });
  });

  it('starts a repository with no tags at the beginning', () => {
    expect(nextVersions(null)).toEqual({ patch: 'v0.0.1', minor: 'v0.1.0', major: 'v1.0.0' });
  });

  it('finishes a pre-release instead of skipping past it', () => {
    expect(nextVersions('v2.0.0-beta.3')).toEqual({
      patch: 'v2.0.0',
      minor: 'v2.0.0',
      major: 'v2.0.0',
    });
  });

  it('passes a tag on and refuses one with no decision about pushing', async () => {
    const createTag = vi.fn(async () => ({ ok: true, message: 'Created.' }));
    await call(git({ createTag }), 'git.createTag', {
      projectId: 'p1',
      tag: 'v1.0.0',
      message: 'Notes',
      push: true,
    });
    expect(createTag).toHaveBeenCalledWith({
      projectId: 'p1',
      tag: 'v1.0.0',
      message: 'Notes',
      push: true,
    });
    await expect(
      call(git({ createTag }), 'git.createTag', { projectId: 'p1', tag: 'v1' }),
    ).rejects.toThrow('Push it');
  });

  it('runs a suggestion on the computer and sends the answer back', async () => {
    await expect(
      call(git(), 'git.suggestCommitMessage', {
        projectId: 'p1',
        requestId: 'r1',
        scope: 'staged',
      }),
    ).resolves.toMatchObject({
      ok: true,
      text: 'fix: a thing',
      cliName: 'Codex',
      cancelled: false,
    });
  });

  it('turns down a scope it does not know', async () => {
    await expect(
      call(git(), 'git.suggestCommitMessage', {
        projectId: 'p1',
        requestId: 'r1',
        scope: 'everything',
      }),
    ).rejects.toThrow('scope');
  });

  it('never sends an undo token to the phone', async () => {
    const result = await call(
      git({
        resolveWithAi: async () => ({
          ok: true,
          message: 'Resolved.',
          summary: 'Kept both',
          undoToken: 'secret',
        }),
      }),
      'git.resolveWithAi',
      { projectId: 'p1', path: 'a.ts', requestId: 'r1' },
    );
    expect(result).toEqual({
      ok: true,
      message: 'Resolved.',
      summary: 'Kept both',
      cancelled: false,
    });
  });

  it('deletes a tag only once told whether the remote goes too', async () => {
    const deleteTag = vi.fn(async () => ({ ok: true, message: 'Deleted.' }));
    await call(git({ deleteTag }), 'git.deleteTag', {
      projectId: 'p1',
      tag: 'v1.0.0',
      remote: true,
    });
    expect(deleteTag).toHaveBeenCalledWith('p1', 'v1.0.0', true);
    await expect(
      call(git({ deleteTag }), 'git.deleteTag', { projectId: 'p1', tag: 'v1.0.0' }),
    ).rejects.toThrow('there too');
  });

  it('counts past the pre-releases already tagged', () => {
    const channels = tagChannels('v1.4.2', ['v1.4.3-beta.1', 'v1.4.3-beta.2']);
    expect(channels[1]?.options[0]).toEqual({ kind: 'patch', tag: 'v1.4.3-beta.3' });
  });

  it('stops a suggestion by its request', async () => {
    const cancelAi = vi.fn(() => true);
    await expect(call(git({ cancelAi }), 'git.cancelAi', { requestId: 'r1' })).resolves.toEqual({
      cancelled: true,
    });
    expect(cancelAi).toHaveBeenCalledWith('r1');
  });
});

const GITLAB = {
  kind: 'gitlab' as const,
  key: 'gitlab:git.acme.dev/team/app',
  label: 'team/app',
  url: 'https://git.acme.dev/team/app',
  host: 'git.acme.dev',
  baseUrl: 'https://git.acme.dev',
};

describe('the host a project is on, for the words on the phone', () => {
  it('goes with the git state', async () => {
    const onGitlab = git({ host: async () => ({ forge: GITLAB }) });
    expect(await call(onGitlab, 'git.state', { projectId: 'p1' })).toMatchObject({
      host: 'gitlab',
    });
    expect(await call(git(), 'git.state', { projectId: 'p1' })).toMatchObject({ host: null });
  });

  it('goes with a merge request, and a server to connect is said in its own words', async () => {
    const base = await git().prStatus('p1');
    const connected = git({ prStatus: async () => ({ ...base, github: null, forge: GITLAB }) });
    expect(await call(connected, 'git.pr', { projectId: 'p1' })).toMatchObject({
      host: 'gitlab',
      repo: 'team/app',
      hostProblem: null,
    });
    expect(await call(git(), 'git.pr', { projectId: 'p1' })).toMatchObject({ host: 'github' });

    const cases: [Record<string, unknown>, RegExp][] = [
      [{ authenticated: false, access: 'connect' }, /Connect git\.acme\.dev in Runova/],
      [{ authenticated: false, access: 'locked' }, /locked/],
      [{ authenticated: false, access: 'token' }, /git\.acme\.dev needs a new token/],
    ];
    for (const [change, problem] of cases) {
      const deps = git({
        prStatus: async () => ({ ...base, github: null, forge: GITLAB, pr: null, ...change }),
      });
      const answer = (await call(deps, 'git.pr', { projectId: 'p1' })) as { hostProblem: string };
      expect(answer.hostProblem).toMatch(problem);
      expect(answer.hostProblem).not.toMatch(/GitHub|gh /);
    }

    const unknown = git({
      prStatus: async () => ({
        ...base,
        github: null,
        pr: null,
        unknownServer: 'https://code.acme.dev',
      }),
    });
    expect(await call(unknown, 'git.pr', { projectId: 'p1' })).toMatchObject({
      host: null,
      hostProblem: expect.stringMatching(/code\.acme\.dev a GitLab server/),
    });
  });
});

describe('pull requests and version updates on a phone', () => {
  it('sums up a pull request', async () => {
    const status = (await call(git(), 'git.pr', { projectId: 'p1' })) as {
      repo: string;
      pr: Record<string, unknown>;
    };
    expect(status.repo).toBe('a/b');
    expect(status.pr).toMatchObject({
      number: 12,
      review: 'APPROVED',
      unresolved: 1,
      checksTotal: 0,
    });
  });

  it('opens a pull request with what it was given', async () => {
    const createPr = vi.fn(async () => ({ ok: true, url: 'u' }));
    await call(git({ createPr }), 'git.createPr', {
      projectId: 'p1',
      title: 'T',
      body: 'B',
      base: 'main',
      draft: true,
    });
    expect(createPr).toHaveBeenCalledWith({
      projectId: 'p1',
      title: 'T',
      body: 'B',
      base: 'main',
      draft: true,
    });
  });

  it('runs the version update in the background and keeps the result', async () => {
    const deps = git();
    const methods = gitMethods(deps);
    const invoke = (name: string, params: unknown) =>
      (methods[name] as (p: unknown) => Promise<never>)(params);
    await expect(
      invoke('git.applyVersion', { projectId: 'p1', tag: 'v1', requestId: 'r1' }),
    ).resolves.toEqual({ ok: true });
    await vi.waitFor(async () => {
      const run = (await invoke('git.versionRun', { requestId: 'r1' })) as {
        status: string;
        lines: string[];
        changes: unknown[];
      };
      expect(run.status).toBe('done');
      expect(run.lines).toEqual(['Reading']);
      expect(run.changes).toEqual([
        { path: 'package.json', kind: 'modified', additions: 1, deletions: 1, kept: true },
      ]);
    });
  });

  it('puts a file back and brings it back again', async () => {
    const swapVersionFile = vi.fn(async () => ({ ok: true, message: 'Done' }));
    const methods = gitMethods(git({ swapVersionFile }));
    const invoke = (name: string, params: unknown) =>
      (methods[name] as (p: unknown) => Promise<never>)(params);
    await invoke('git.applyVersion', { projectId: 'p1', tag: 'v1', requestId: 'r2' });
    await vi.waitFor(async () => {
      expect(
        ((await invoke('git.versionRun', { requestId: 'r2' })) as { status: string }).status,
      ).toBe('done');
    });

    await invoke('git.versionToggle', { requestId: 'r2', path: 'package.json' });
    expect(swapVersionFile).toHaveBeenLastCalledWith(
      expect.objectContaining({ fromId: 'b', toId: 'a', toRawId: 'ra' }),
    );
    await invoke('git.versionToggle', { requestId: 'r2', path: 'package.json' });
    expect(swapVersionFile).toHaveBeenLastCalledWith(
      expect.objectContaining({ fromId: 'a', toId: 'b', toRawId: 'rb' }),
    );
  });

  it('only touches files that were part of the run', async () => {
    const methods = gitMethods(git());
    const invoke = (name: string, params: unknown) =>
      (methods[name] as (p: unknown) => Promise<never>)(params);
    await invoke('git.applyVersion', { projectId: 'p1', tag: 'v1', requestId: 'r3' });
    await expect(
      invoke('git.versionToggle', { requestId: 'r3', path: '../secret' }),
    ).rejects.toThrow('not part');
  });
});

describe('lines and pictures (E174)', () => {
  const ids = { originalId: 'a'.repeat(40), modifiedId: 'b'.repeat(40) };
  const ranges = { original: [[3, 4]], modified: [[5, 5]] };

  it('stages or unstages just the lines picked', async () => {
    const applyLines = vi.fn(async () => ({ ok: true, message: 'Staged 3 lines.' }));

    const result = await call(git({ applyLines }), 'git.applyLines', {
      projectId: 'p1',
      path: 'a.ts',
      side: 'unstaged',
      action: 'stage',
      ranges,
      ...ids,
    });

    expect(result).toEqual({ ok: true, message: 'Staged 3 lines.' });
    expect(applyLines).toHaveBeenCalledWith('p1', {
      path: 'a.ts',
      side: 'unstaged',
      action: 'stage',
      ranges,
      ...ids,
      origPath: undefined,
    });
  });

  it('keeps a discard of lines to its own method, which hands back an undo token', async () => {
    const applyLines = vi.fn(async () => ({
      ok: true,
      message: 'Discarded 1 line.',
      undoToken: 't1',
    }));

    const result = await call(git({ applyLines }), 'git.discardLines', {
      projectId: 'p1',
      path: 'a.ts',
      side: 'untracked',
      ranges,
      ...ids,
      origPath: 'old.ts',
    });

    expect(result).toEqual({ ok: true, message: 'Discarded 1 line.', undoToken: 't1' });
    expect(applyLines).toHaveBeenCalledWith('p1', {
      path: 'a.ts',
      side: 'untracked',
      action: 'discard',
      ranges,
      ...ids,
      origPath: 'old.ts',
    });
    await expect(
      call(git(), 'git.applyLines', {
        projectId: 'p1',
        path: 'a.ts',
        side: 'unstaged',
        action: 'discard',
        ranges,
        ...ids,
      }),
    ).rejects.toBeInstanceOf(ManageError);
  });

  it('refuses lines it cannot read and versions that are not blob ids', async () => {
    const base = { projectId: 'p1', path: 'a.ts', side: 'unstaged', action: 'stage', ...ids };
    const bad = [
      { ...base, ranges: { original: [[0, 1]], modified: [] } },
      { ...base, ranges: { original: [[4, 2]], modified: [] } },
      { ...base, ranges: { original: [[1.5, 2]], modified: [] } },
      { ...base, ranges: { original: 'all', modified: [] } },
      { ...base, ranges: { original: [], modified: [] } },
      { ...base, ranges, originalId: 'HEAD' },
      { ...base, ranges, modifiedId: undefined },
      { ...base, ranges, side: 'staged', action: 'stage' },
    ];
    for (const params of bad) {
      await expect(
        call(git(), 'git.applyLines', params),
        JSON.stringify(params),
      ).rejects.toBeInstanceOf(ManageError);
    }
  });

  it('sends both sides of a changed picture', async () => {
    const imageDiff = vi.fn(async (_projectId: string, path: string) => ({
      path,
      original: { dataUrl: 'data:image/png;base64,AAAA', bytes: 3 },
      modified: null,
      tooLarge: false,
    }));

    const result = await call(git({ imageDiff }), 'git.imageDiff', {
      projectId: 'p1',
      path: 'logo.png',
      side: 'unstaged',
    });

    expect(imageDiff).toHaveBeenCalledWith('p1', 'logo.png', 'unstaged', undefined);
    expect(result).toEqual({
      path: 'logo.png',
      original: { dataUrl: 'data:image/png;base64,AAAA', bytes: 3 },
      modified: null,
      tooLarge: false,
    });
  });

  it('says a picture is too large for a phone past a megabyte a side', async () => {
    const imageDiff = vi.fn(async (_projectId: string, path: string) => ({
      path,
      original: { dataUrl: 'data:image/png;base64,AAAA', bytes: 3 },
      modified: { dataUrl: 'data:image/png;base64,BBBB', bytes: 1024 * 1024 + 1 },
      tooLarge: false,
    }));

    const result = await call(git({ imageDiff }), 'git.imageDiff', {
      projectId: 'p1',
      path: 'logo.png',
      side: 'staged',
    });

    expect(result).toEqual({ path: 'logo.png', original: null, modified: null, tooLarge: true });
  });
});

describe('history and commits (E175)', () => {
  const HASH = 'c0ffee1234567890c0ffee1234567890c0ffee12';

  function commitOf(n: number) {
    return {
      hash: `${n}`.padStart(40, '0'),
      shortHash: `${n}`.padStart(7, '0'),
      author: 'Sam',
      date: '2026-12-01T10:00:00Z',
      subject: `change ${n}`,
      parents: [],
      tags: n === 1 ? ['v1.0.0'] : [],
    };
  }

  it('reads a page of history and says whether more follows', async () => {
    const history = vi.fn(async (_projectId: string, branch: string | undefined) => ({
      branch: branch ?? 'master',
      commits: [1, 2, 3].map(commitOf),
      activity: [{ date: '2026-12-01', count: 3 }],
    }));

    const result = await call(git({ history }), 'git.history', { projectId: 'p1', limit: 2 });

    // One more than the page is read, to know whether another page follows.
    expect(history).toHaveBeenCalledWith('p1', undefined, { skip: 0, limit: 3 });
    expect(result).toEqual({
      branch: 'master',
      commits: [commitOf(1), commitOf(2)],
      more: true,
      activity: [{ date: '2026-12-01', count: 3 }],
    });
  });

  it('leaves the activity off later pages and reads another branch when asked', async () => {
    const history = vi.fn(async (_projectId: string, branch: string | undefined) => ({
      branch: branch ?? 'master',
      commits: [commitOf(4)],
      activity: [{ date: '2026-12-01', count: 3 }],
    }));

    const result = await call(git({ history }), 'git.history', {
      projectId: 'p1',
      branch: 'dev',
      skip: 50,
    });

    expect(history).toHaveBeenCalledWith('p1', 'dev', { skip: 50, limit: 51 });
    expect(result).toEqual({ branch: 'dev', commits: [commitOf(4)], more: false, activity: [] });
  });

  it('refuses a page it cannot read', async () => {
    for (const page of [{ skip: -1 }, { skip: 1.5 }, { limit: 0 }, { limit: 101 }, { skip: '2' }]) {
      await expect(
        call(git(), 'git.history', { projectId: 'p1', ...page }),
        JSON.stringify(page),
      ).rejects.toBeInstanceOf(ManageError);
    }
  });

  it('reads one commit in full, with what each file changed', async () => {
    const commitDetail = vi.fn(async (_projectId: string, hash: string) => ({
      hash,
      shortHash: 'c0ffee1',
      author: 'Sam',
      email: 'sam@example.com',
      date: '2026-12-01T10:00:00Z',
      subject: 'Fix the total',
      body: 'Gift cards now count.',
      parents: ['a'.repeat(40)],
      tags: ['v1.2.0'],
      files: [
        { path: 'src/total.ts', status: 'M' as const, additions: 3, deletions: 1 },
        { path: 'logo.png', status: 'A' as const, binary: true },
        {
          path: 'src/new.ts',
          origPath: 'src/old.ts',
          status: 'R' as const,
          additions: 0,
          deletions: 0,
        },
      ],
    }));

    const result = await call(git({ commitDetail }), 'git.commitDetail', {
      projectId: 'p1',
      hash: HASH,
    });

    expect(commitDetail).toHaveBeenCalledWith('p1', HASH);
    expect(result).toEqual({
      hash: HASH,
      shortHash: 'c0ffee1',
      author: 'Sam',
      email: 'sam@example.com',
      date: '2026-12-01T10:00:00Z',
      subject: 'Fix the total',
      body: 'Gift cards now count.',
      parents: ['a'.repeat(40)],
      tags: ['v1.2.0'],
      files: [
        { path: 'src/total.ts', status: 'M', additions: 3, deletions: 1, binary: false },
        { path: 'logo.png', status: 'A', additions: 0, deletions: 0, binary: true },
        {
          path: 'src/new.ts',
          origPath: 'src/old.ts',
          status: 'R',
          additions: 0,
          deletions: 0,
          binary: false,
        },
      ],
      truncated: false,
    });
  });

  it('sends a phone at most 500 files of one commit', async () => {
    const files = Array.from({ length: 501 }, (_, i) => ({
      path: `f${i}.ts`,
      status: 'M' as const,
    }));
    const base = await git().commitDetail('p1', HASH);
    const result = (await call(
      git({ commitDetail: async () => ({ ...base, files }) }),
      'git.commitDetail',
      { projectId: 'p1', hash: HASH },
    )) as { files: unknown[]; truncated: boolean };

    expect(result.files).toHaveLength(500);
    expect(result.truncated).toBe(true);
  });

  it('takes only a commit id, never an option or a ref name', async () => {
    for (const hash of ['--output=x', 'HEAD', 'abc', 'g'.repeat(40), '', 42]) {
      await expect(
        call(git(), 'git.commitDetail', { projectId: 'p1', hash }),
        String(hash),
      ).rejects.toBeInstanceOf(ManageError);
      await expect(
        call(git(), 'git.commitDiff', { projectId: 'p1', hash, path: 'a.ts' }),
        String(hash),
      ).rejects.toBeInstanceOf(ManageError);
    }
  });

  it('reads one file of a commit as numbered lines, with nothing to pick', async () => {
    const commitDiff = vi.fn(async () => ({
      binary: false,
      tooLarge: false,
      raw: ['--- a/a.ts', '+++ b/a.ts', '@@ -1 +1 @@', '-old', '+new', ''].join('\n'),
      untracked: null,
      originalId: 'a'.repeat(40),
      modifiedId: 'b'.repeat(40),
    }));

    const result = await call(git({ commitDiff }), 'git.commitDiff', {
      projectId: 'p1',
      hash: HASH,
      path: 'a.ts',
      origPath: 'old.ts',
    });

    expect(commitDiff).toHaveBeenCalledWith('p1', HASH, 'a.ts', 'old.ts');
    expect(result).toEqual({
      path: 'a.ts',
      binary: false,
      tooLarge: false,
      lines: [
        { kind: 'hunk', text: '@@ -1 +1 @@' },
        { kind: 'del', text: 'old', oldLine: 1 },
        { kind: 'add', text: 'new', newLine: 1 },
      ],
    });
  });

  it('reads a picture a commit changed, within what a phone is sent', async () => {
    const side = (bytes: number) => ({ dataUrl: 'data:image/png;base64,AA', bytes, extra: 1 });
    const small = await call(
      git({
        commitImageDiff: async (_p, _h, path) => ({
          path,
          original: side(10),
          modified: side(20),
          tooLarge: false,
        }),
      }),
      'git.commitImageDiff',
      { projectId: 'p1', hash: HASH, path: 'logo.png' },
    );
    expect(small).toEqual({
      path: 'logo.png',
      original: { dataUrl: 'data:image/png;base64,AA', bytes: 10 },
      modified: { dataUrl: 'data:image/png;base64,AA', bytes: 20 },
      tooLarge: false,
    });

    const large = await call(
      git({
        commitImageDiff: async (_p, _h, path) => ({
          path,
          original: null,
          modified: side(2 * 1024 * 1024),
          tooLarge: false,
        }),
      }),
      'git.commitImageDiff',
      { projectId: 'p1', hash: HASH, path: 'logo.png' },
    );
    expect(large).toEqual({ path: 'logo.png', original: null, modified: null, tooLarge: true });
  });
});

describe('branches and worktrees (E176)', () => {
  it('deletes a branch on the remote too, or by force, only when asked', async () => {
    const deleteBranch = vi.fn(async () => done);

    await call(git({ deleteBranch }), 'git.deleteBranch', {
      projectId: 'p1',
      name: 'old',
      deleteRemote: true,
      force: true,
    });

    expect(deleteBranch).toHaveBeenCalledWith('p1', 'old', { deleteRemote: true, force: true });
  });

  it('says when a branch was kept because its commits are nowhere else', async () => {
    const deleteBranch = vi.fn(async () => ({
      ok: false,
      message: "The branch 'old' is not fully merged.",
      reason: 'unmerged' as const,
    }));

    const result = await call(git({ deleteBranch }), 'git.deleteBranch', {
      projectId: 'p1',
      name: 'old',
    });

    expect(result).toEqual({
      ok: false,
      message: "The branch 'old' is not fully merged.",
      reason: 'unmerged',
    });
  });

  it('renames a branch, on the remote too when asked', async () => {
    const renameBranch = vi.fn(async () => done);
    const deps = git({ renameBranch });

    await call(deps, 'git.renameBranch', { projectId: 'p1', name: 'old', to: 'new' });
    await call(deps, 'git.renameBranch', {
      projectId: 'p1',
      name: 'old',
      to: 'new',
      updateRemote: true,
    });

    expect(renameBranch).toHaveBeenNthCalledWith(1, 'p1', 'old', 'new', false);
    expect(renameBranch).toHaveBeenNthCalledWith(2, 'p1', 'old', 'new', true);
    await expect(
      call(deps, 'git.renameBranch', { projectId: 'p1', name: 'old', to: '  ' }),
    ).rejects.toBeInstanceOf(ManageError);
  });

  it('makes a branch the default one', async () => {
    const setDefaultBranch = vi.fn(async () => done);

    await call(git({ setDefaultBranch }), 'git.setDefaultBranch', {
      projectId: 'p1',
      name: 'main',
    });

    expect(setDefaultBranch).toHaveBeenCalledWith('p1', 'main');
  });

  it('lists worktrees by the name of their folder, never where it is', async () => {
    const result = await call(
      git({
        worktrees: async () => [
          worktreeOf(),
          worktreeOf({
            id: 'w2',
            path: '/home/sam/code/shop-old',
            branch: null,
            missing: true,
            status: null,
          }),
        ],
      }),
      'git.worktrees',
      { projectId: 'p1' },
    );

    expect(result).toEqual([
      {
        id: 'w1',
        folder: 'shop-feat-a',
        branch: 'feat/a',
        base: 'main',
        missing: false,
        locked: false,
        changes: 2,
        ahead: 3,
        behind: 1,
        merged: false,
        unpushed: 3,
      },
      { id: 'w2', folder: 'shop-old', branch: null, base: 'main', missing: true, locked: false },
    ]);
    expect(JSON.stringify(result)).not.toContain('sam');
  });

  it('creates a worktree on a new or an existing branch, where Settings puts it', async () => {
    const worktreeCreate = vi.fn(async (projectId: string, input: { branch: string }) =>
      worktreeOf({ projectId, branch: input.branch }),
    );
    const deps = git({ worktreeCreate });

    const made = await call(deps, 'git.worktreeCreate', {
      projectId: 'p1',
      branch: 'feat/a',
      mode: 'new',
      base: 'dev',
    });
    await call(deps, 'git.worktreeCreate', { projectId: 'p1', branch: 'feat/b', mode: 'existing' });

    expect(worktreeCreate).toHaveBeenNthCalledWith(1, 'p1', {
      branch: 'feat/a',
      mode: 'new',
      base: 'dev',
    });
    expect(worktreeCreate).toHaveBeenNthCalledWith(2, 'p1', {
      branch: 'feat/b',
      mode: 'existing',
      base: null,
    });
    expect(made).toMatchObject({ ok: true, message: 'Made shop-feat-a on feat/a.' });
    await expect(
      call(deps, 'git.worktreeCreate', { projectId: 'p1', branch: 'x', mode: 'detached' }),
    ).rejects.toBeInstanceOf(ManageError);
  });

  it("passes on git's own reason when a worktree cannot be made", async () => {
    const result = await call(
      git({
        worktreeCreate: async () => {
          throw new Error("fatal: 'feat/a' is already checked out");
        },
      }),
      'git.worktreeCreate',
      { projectId: 'p1', branch: 'feat/a', mode: 'existing' },
    );

    expect(result).toEqual({ ok: false, message: "fatal: 'feat/a' is already checked out" });
  });

  it('says what removing a worktree would lose, then removes it as told', async () => {
    const worktreeRemove = vi.fn(async () => 'Removed the worktree for feat/a.');
    const deps = git({
      worktreeRemovePreflight: async () => ({
        branch: 'feat/a',
        baseBranch: 'main',
        missing: false,
        changes: 4,
        ahead: 2,
        unpushed: 2,
        merged: false,
      }),
      worktreeRemove,
    });

    expect(await call(deps, 'git.worktreeRemovePreflight', { projectId: 'p1', id: 'w1' })).toEqual({
      branch: 'feat/a',
      base: 'main',
      missing: false,
      changes: 4,
      ahead: 2,
      unpushed: 2,
      merged: false,
    });
    expect(
      await call(deps, 'git.worktreeRemove', {
        projectId: 'p1',
        id: 'w1',
        force: true,
        deleteBranch: true,
      }),
    ).toEqual({ ok: true, message: 'Removed the worktree for feat/a.' });
    expect(worktreeRemove).toHaveBeenCalledWith('p1', 'w1', { force: true, deleteBranch: true });
    await expect(call(deps, 'git.worktreeRemove', { projectId: 'p1' })).rejects.toBeInstanceOf(
      ManageError,
    );
  });

  it('checks a merge first, then merges or names the files that clashed', async () => {
    const blocked = git({
      worktreeMergePreflight: async () => ({
        ok: false,
        blocker: { kind: 'main-not-on-base', current: 'dev' },
      }),
    });
    expect(
      await call(blocked, 'git.worktreeMergePreflight', { projectId: 'p1', id: 'w1' }),
    ).toEqual({
      ok: false,
      blocker: 'main-not-on-base',
      current: 'dev',
    });

    const dirty = git({
      worktreeMergePreflight: async () => ({
        ok: false,
        blocker: { kind: 'worktree-dirty', changes: 3 },
      }),
    });
    expect(await call(dirty, 'git.worktreeMergePreflight', { projectId: 'p1', id: 'w1' })).toEqual({
      ok: false,
      blocker: 'worktree-dirty',
      changes: 3,
    });

    const clash = git({
      worktreeMerge: async () => ({ ok: false, conflicts: ['src/cart.ts', 'README.md'] }),
    });
    expect(await call(clash, 'git.worktreeMerge', { projectId: 'p1', id: 'w1' })).toEqual({
      ok: false,
      message: 'The merge was backed out. These files clashed: src/cart.ts, README.md.',
      conflicts: ['src/cart.ts', 'README.md'],
    });

    expect(await call(git(), 'git.worktreeMerge', { projectId: 'p1', id: 'w1' })).toEqual({
      ok: true,
      message: 'Merged feat/a into main.',
      conflicts: [],
    });
    expect(await call(git(), 'git.worktreeMergeBaseIn', { projectId: 'p1', id: 'w1' })).toEqual({
      ok: true,
      message: 'Brought main in.',
      conflicts: [],
    });
  });

  it('turns a refused merge into a message', async () => {
    const result = await call(
      git({
        worktreeMerge: async () => {
          throw new Error('This worktree is on a detached HEAD, not a branch.');
        },
      }),
      'git.worktreeMerge',
      { projectId: 'p1', id: 'w1' },
    );

    expect(result).toEqual({
      ok: false,
      message: 'This worktree is on a detached HEAD, not a branch.',
      conflicts: [],
    });
  });

  it('clears worktrees whose folders are gone', async () => {
    const worktreePrune = vi.fn(async () => undefined);

    expect(await call(git({ worktreePrune }), 'git.worktreePrune', { projectId: 'p1' })).toEqual({
      ok: true,
      message: 'Cleared worktrees whose folders are gone.',
    });
    expect(worktreePrune).toHaveBeenCalledWith('p1');
  });
});

describe('a pull request worked from a phone (E177)', () => {
  const comment = (author: string, body: string) => ({
    author,
    body,
    createdAt: '2026-12-19T10:00:00Z',
    url: 'https://github.com/a/b/pull/12#c',
  });

  async function prWith(change: Record<string, unknown>) {
    const base = await git().prStatus('p1');
    return git({
      prStatus: async () => ({
        ...base,
        pr: { ...(base.pr as NonNullable<typeof base.pr>), ...change },
      }),
    });
  }

  it('sends the checks, the review threads and what stands in the way of a merge', async () => {
    const deps = await prWith({
      isDraft: true,
      head: 'feat/cart',
      mergeStateStatus: 'BLOCKED',
      checks: [
        {
          name: 'build',
          workflow: 'CI',
          status: 'completed',
          conclusion: 'success',
          detailsUrl: 'https://ci/1',
          runId: 1,
        },
        {
          name: 'test',
          workflow: 'CI',
          status: 'completed',
          conclusion: 'failure',
          detailsUrl: null,
          runId: null,
        },
        {
          name: 'lint',
          workflow: 'CI',
          status: 'in_progress',
          conclusion: null,
          detailsUrl: null,
          runId: null,
        },
      ],
      threads: [
        {
          id: 't1',
          isResolved: false,
          isOutdated: false,
          path: 'src/cart.ts',
          line: 12,
          comments: [comment('ana', 'Round this?'), comment('sam', 'Done.')],
        },
      ],
      mergeMethods: ['squash'],
    });

    const status = (await call(deps, 'git.pr', { projectId: 'p1' })) as {
      pr: Record<string, unknown>;
    };

    expect(status.pr).toMatchObject({
      base: 'main',
      head: 'feat/cart',
      checks: [
        { name: 'build', state: 'passed', url: 'https://ci/1' },
        { name: 'test', state: 'failed', url: null },
        { name: 'lint', state: 'running', url: null },
      ],
      threads: [
        {
          id: 't1',
          path: 'src/cart.ts',
          line: 12,
          resolved: false,
          outdated: false,
          comments: [
            { author: 'ana', body: 'Round this?', at: '2026-12-19T10:00:00Z' },
            { author: 'sam', body: 'Done.', at: '2026-12-19T10:00:00Z' },
          ],
        },
      ],
      mergeMethods: ['squash'],
    });
    expect(status.pr.blockers).toEqual([
      { kind: 'draft', message: 'It is still a draft. Mark it ready for review.' },
      { kind: 'failing-checks', message: '1 check failed.' },
      { kind: 'running-checks', message: '1 check still running.' },
      expect.objectContaining({ kind: 'unresolved-threads' }),
    ]);
  });

  it('keeps a long thread and a long comment within what a phone is sent', async () => {
    const many = Array.from({ length: 80 }, (_, i) => comment('ana', `note ${i}`));
    const deps = await prWith({
      threads: [
        {
          id: 't1',
          isResolved: false,
          isOutdated: true,
          path: 'a.ts',
          line: null,
          comments: [comment('sam', 'x'.repeat(20_000)), ...many],
        },
      ],
    });

    const status = (await call(deps, 'git.pr', { projectId: 'p1' })) as {
      pr: { threads: { comments: { body: string }[] }[] };
    };

    const kept = status.pr.threads[0]?.comments ?? [];
    expect(kept.length).toBe(50);
    expect(kept[0]?.body.length).toBeLessThanOrEqual(8_001);
    expect(kept[0]?.body.endsWith('…')).toBe(true);
  });

  it('every way of merging is offered when the host does not say', async () => {
    const status = (await call(git(), 'git.pr', { projectId: 'p1' })) as {
      pr: { mergeMethods: string[] };
    };
    expect(status.pr.mergeMethods).toEqual(['squash', 'merge', 'rebase']);
  });

  it('replies to a thread and resolves or reopens it', async () => {
    const prReply = vi.fn(async () => ({ ok: true }));
    const prResolveThread = vi.fn(async () => ({ ok: true }));
    const deps = git({ prReply, prResolveThread });

    expect(
      await call(deps, 'git.prReply', { projectId: 'p1', threadId: 't1', body: 'Fixed in 3f2a.' }),
    ).toEqual({ ok: true, message: 'Replied.' });
    expect(
      await call(deps, 'git.prResolveThread', { projectId: 'p1', threadId: 't1', resolved: true }),
    ).toEqual({ ok: true, message: 'Resolved.' });
    expect(
      await call(deps, 'git.prResolveThread', { projectId: 'p1', threadId: 't1', resolved: false }),
    ).toEqual({ ok: true, message: 'Opened again.' });

    expect(prReply).toHaveBeenCalledWith({
      projectId: 'p1',
      threadId: 't1',
      body: 'Fixed in 3f2a.',
    });
    expect(prResolveThread).toHaveBeenLastCalledWith({
      projectId: 'p1',
      threadId: 't1',
      resolved: false,
    });
    await expect(
      call(deps, 'git.prReply', { projectId: 'p1', threadId: 't1', body: '  ' }),
    ).rejects.toBeInstanceOf(ManageError);
  });

  it("says the host's own reason when a reply does not go", async () => {
    const deps = git({ prReply: async () => ({ ok: false, error: 'Thread is locked.' }) });

    expect(
      await call(deps, 'git.prReply', { projectId: 'p1', threadId: 't1', body: 'Hi' }),
    ).toEqual({ ok: false, message: 'Thread is locked.' });
  });

  it('marks a draft ready', async () => {
    const prMarkReady = vi.fn(async () => ({ ok: true }));

    expect(
      await call(git({ prMarkReady }), 'git.prMarkReady', { projectId: 'p1', number: 12 }),
    ).toEqual({
      ok: true,
      message: 'Ready for review.',
    });
    expect(prMarkReady).toHaveBeenCalledWith('p1', 12);
    await expect(
      call(git(), 'git.prMarkReady', { projectId: 'p1', number: -1 }),
    ).rejects.toBeInstanceOf(ManageError);
  });

  it('merges the way it is told, cleaning up after when asked, and says how each step went', async () => {
    const prMerge = vi.fn(async () => ({
      ok: false,
      merged: true,
      steps: [
        { step: 'merge' as const, ok: true, message: 'Merged #12.' },
        { step: 'checkout' as const, ok: true, message: 'Switched to main.' },
        { step: 'delete' as const, ok: false, message: 'feat/cart has commits nowhere else.' },
      ],
    }));

    const result = await call(git({ prMerge }), 'git.prMerge', {
      projectId: 'p1',
      number: 12,
      base: 'main',
      head: 'feat/cart',
      method: 'squash',
      cleanup: true,
    });

    expect(prMerge).toHaveBeenCalledWith({
      projectId: 'p1',
      number: 12,
      base: 'main',
      head: 'feat/cart',
      method: 'squash',
      cleanup: true,
    });
    expect(result).toEqual({
      ok: false,
      merged: true,
      message: 'feat/cart has commits nowhere else.',
      steps: [
        { step: 'merge', ok: true, message: 'Merged #12.' },
        { step: 'checkout', ok: true, message: 'Switched to main.' },
        { step: 'delete', ok: false, message: 'feat/cart has commits nowhere else.' },
      ],
    });
    await expect(
      call(git(), 'git.prMerge', {
        projectId: 'p1',
        number: 12,
        base: 'main',
        head: 'feat/cart',
        method: 'octopus',
      }),
    ).rejects.toBeInstanceOf(ManageError);
  });

  it('cleans up after a merge made elsewhere', async () => {
    const prCleanup = vi.fn(async () => ({
      ok: true,
      merged: true,
      steps: [{ step: 'checkout' as const, ok: true, message: 'Switched to main.' }],
    }));

    expect(
      await call(git({ prCleanup }), 'git.prCleanup', {
        projectId: 'p1',
        base: 'main',
        head: 'feat/cart',
      }),
    ).toEqual({
      ok: true,
      merged: true,
      message: 'Switched to main.',
      steps: [{ step: 'checkout', ok: true, message: 'Switched to main.' }],
    });
    expect(prCleanup).toHaveBeenCalledWith({ projectId: 'p1', base: 'main', head: 'feat/cart' });
  });
});
