import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ManageGitBranch,
  ManageGitCommitDetail,
  ManageGitDiff,
  ManageGitHistory,
  ManageGitImageDiff,
  ManageGitStash,
  ManageGitWorktree,
  ManageGitWorktreeRemoval,
} from '@runova/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasGit, initGitRepo, tempDir } from '../../../test/main/fixtures';
import { useTempUserData } from '../../../test/main/ipcHarness';
import { gitMethods } from './gitMethods';

/**
 * The phone's diff review against a real repository: line numbers and versions from real git
 * output, staging one line of a file, whitespace left out, and a conflicted file as it is on disk.
 */

const userData = useTempUserData();

vi.mock('../../pipelines/watcher', () => ({ schedulePipelineCheck: vi.fn() }));

// Loading the live deps brings most of the main process along; do it once, outside a hook's limit.
const { liveGit } = await import('./liveGit');

const PROJECT_ID = 'p1';
const context = { phone: { key: 'k', name: 'Runova app', scopes: ['git' as const] } };
const git = hasGit();

let repo: ReturnType<typeof initGitRepo>;

const call = (method: string, params: Record<string, unknown>) =>
  gitMethods(liveGit)[method]({ projectId: PROJECT_ID, ...params }, context);

/** Reads a file back with Windows line endings folded, as git may check it out either way. */
const read = (name: string) => readFileSync(join(repo.dir, name), 'utf8').replace(/\r\n/g, '\n');

beforeEach(() => {
  if (!git) return;
  repo = initGitRepo({ 'a.txt': 'one\ntwo\nthree\nfour\n' });
  repo.git('config', 'core.autocrlf', 'false');
  userData.writeData('projects.json', [
    {
      id: PROJECT_ID,
      name: 'App',
      folderPath: repo.dir,
      cliId: 'claude',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ]);
});

describe.runIf(git)('reviewing a diff from a phone', () => {
  it('numbers the lines and stages just the one picked', async () => {
    writeFileSync(join(repo.dir, 'a.txt'), 'one\nTWO\nthree\nFOUR\n');

    const diff = (await call('git.diff', { path: 'a.txt', side: 'unstaged' })) as ManageGitDiff;
    const added = diff.lines.filter((line) => line.kind === 'add');
    const removed = diff.lines.filter((line) => line.kind === 'del');
    expect(added.map((line) => [line.text, line.newLine])).toEqual([
      ['TWO', 2],
      ['FOUR', 4],
    ]);
    expect(removed.map((line) => [line.text, line.oldLine])).toEqual([
      ['two', 2],
      ['four', 4],
    ]);
    expect(diff.originalId).toMatch(/^[0-9a-f]{40}$/);
    expect(diff.modifiedId).toMatch(/^[0-9a-f]{40}$/);

    const result = await call('git.applyLines', {
      path: 'a.txt',
      side: 'unstaged',
      action: 'stage',
      ranges: { original: [[2, 2]], modified: [[2, 2]] },
      originalId: diff.originalId,
      modifiedId: diff.modifiedId,
    });

    expect(result).toMatchObject({ ok: true });
    expect(repo.git('show', ':a.txt').replace(/\r\n/g, '\n')).toBe('one\nTWO\nthree\nfour\n');
    expect(read('a.txt')).toBe('one\nTWO\nthree\nFOUR\n');
  });

  it('refuses lines picked in a version of the file that has since changed', async () => {
    writeFileSync(join(repo.dir, 'a.txt'), 'one\nTWO\nthree\nfour\n');
    const diff = (await call('git.diff', { path: 'a.txt', side: 'unstaged' })) as ManageGitDiff;
    writeFileSync(join(repo.dir, 'a.txt'), 'one\nTWO\nthree\nfour\nfive\n');

    const result = await call('git.discardLines', {
      path: 'a.txt',
      side: 'unstaged',
      ranges: { original: [[2, 2]], modified: [[2, 2]] },
      originalId: diff.originalId,
      modifiedId: diff.modifiedId,
    });

    expect(result).toMatchObject({ ok: false, undoToken: null });
    expect(read('a.txt')).toBe('one\nTWO\nthree\nfour\nfive\n');
  });

  it('discards one line and can put it back', async () => {
    writeFileSync(join(repo.dir, 'a.txt'), 'one\nTWO\nthree\nFOUR\n');
    const diff = (await call('git.diff', { path: 'a.txt', side: 'unstaged' })) as ManageGitDiff;

    const result = (await call('git.discardLines', {
      path: 'a.txt',
      side: 'unstaged',
      ranges: { original: [[4, 4]], modified: [[4, 4]] },
      originalId: diff.originalId,
      modifiedId: diff.modifiedId,
    })) as { ok: boolean; undoToken: string | null };

    expect(result.ok).toBe(true);
    expect(read('a.txt')).toBe('one\nTWO\nthree\nfour\n');
    expect(result.undoToken).toEqual(expect.any(String));

    await call('git.undoDiscard', { token: result.undoToken });
    expect(read('a.txt')).toBe('one\nTWO\nthree\nFOUR\n');
  });

  it('can leave out a change that is only whitespace', async () => {
    writeFileSync(join(repo.dir, 'a.txt'), 'one\ntwo  \nthree\nFOUR\n');

    const shown = (await call('git.diff', { path: 'a.txt', side: 'unstaged' })) as ManageGitDiff;
    const hidden = (await call('git.diff', {
      path: 'a.txt',
      side: 'unstaged',
      whitespace: 'hide',
    })) as ManageGitDiff;

    const changed = (diff: ManageGitDiff) =>
      diff.lines.filter((line) => line.kind === 'add').map((line) => line.text);
    expect(changed(shown)).toEqual(['two  ', 'FOUR']);
    expect(changed(hidden)).toEqual(['FOUR']);
    expect(hidden.originalId).toBeUndefined();
  });

  it('shows a conflicted file with its markers', async () => {
    repo.git('checkout', '-b', 'dev');
    writeFileSync(join(repo.dir, 'a.txt'), 'one\ntheirs\nthree\nfour\n');
    repo.commitAll('theirs');
    repo.git('checkout', 'main');
    writeFileSync(join(repo.dir, 'a.txt'), 'one\nmine\nthree\nfour\n');
    repo.commitAll('mine');
    try {
      repo.git('merge', 'dev');
    } catch {
      // A merge that stops on a conflict exits with an error; the conflict is what this needs.
    }

    const diff = (await call('git.diff', { path: 'a.txt', side: 'conflict' })) as ManageGitDiff;

    expect(diff.lines.filter((line) => line.kind === 'marker')).toHaveLength(3);
    expect(diff.lines.find((line) => line.text === 'mine')).toMatchObject({ kind: 'ctx' });
    await expect(call('git.diff', { path: 'README.md', side: 'conflict' })).rejects.toThrow();
  });

  it('sends both sides of a changed picture', async () => {
    const before = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]);
    writeFileSync(join(repo.dir, 'logo.png'), before);
    repo.commitAll('logo');
    writeFileSync(join(repo.dir, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 2, 3]));

    const image = (await call('git.imageDiff', {
      path: 'logo.png',
      side: 'unstaged',
    })) as ManageGitImageDiff;

    expect(image.tooLarge).toBe(false);
    expect(image.original).toEqual({
      dataUrl: `data:image/png;base64,${before.toString('base64')}`,
      bytes: 6,
    });
    expect(image.modified?.bytes).toBe(7);
  });
});

describe.runIf(git)('reading history from a phone (E175)', () => {
  it('pages through the current branch, newest first', async () => {
    for (const n of [1, 2, 3]) {
      writeFileSync(join(repo.dir, 'a.txt'), `version ${n}\n`);
      repo.commitAll(`change ${n}`);
    }

    const first = (await call('git.history', { limit: 2 })) as ManageGitHistory;
    expect(first.branch).toBe('main');
    expect(first.commits.map((c) => c.subject)).toEqual(['change 3', 'change 2']);
    expect(first.more).toBe(true);
    expect(first.activity.length).toBeGreaterThan(0);

    const second = (await call('git.history', { skip: 2, limit: 2 })) as ManageGitHistory;
    expect(second.commits.map((c) => c.subject)).toEqual(['change 1', 'first commit']);
    expect(second.more).toBe(false);
    expect(second.activity).toEqual([]);
  });

  it('opens a commit and reads one of its files as numbered lines', async () => {
    writeFileSync(join(repo.dir, 'a.txt'), 'one\nTWO\nthree\nfour\n');
    repo.git('add', '.');
    repo.git('commit', '-q', '-m', 'Shout two', '-m', 'It was too quiet.');
    const hash = repo.git('rev-parse', 'HEAD').trim();

    const detail = (await call('git.commitDetail', { hash })) as ManageGitCommitDetail;
    expect(detail).toMatchObject({
      subject: 'Shout two',
      body: 'It was too quiet.',
      truncated: false,
    });
    expect(detail.files).toEqual([
      { path: 'a.txt', status: 'M', additions: 1, deletions: 1, binary: false },
    ]);

    const diff = (await call('git.commitDiff', { hash, path: 'a.txt' })) as ManageGitDiff;
    expect(diff.lines.filter((l) => l.kind !== 'ctx')).toEqual([
      { kind: 'hunk', text: '@@ -1,4 +1,4 @@' },
      { kind: 'del', text: 'two', oldLine: 2 },
      { kind: 'add', text: 'TWO', newLine: 2 },
    ]);
    expect(diff.originalId).toBeUndefined();
  });

  it('reads the first commit, which has nothing before it', async () => {
    const hash = repo.git('rev-list', '--max-parents=0', 'HEAD').trim();
    const diff = (await call('git.commitDiff', { hash, path: 'a.txt' })) as ManageGitDiff;
    expect(diff.lines.filter((l) => l.kind === 'add').map((l) => l.newLine)).toEqual([1, 2, 3, 4]);
  });

  it('lists a stash with its commit, which opens like any other', async () => {
    writeFileSync(join(repo.dir, 'a.txt'), 'stashed\n');
    repo.git('stash', 'push', '-q', '-m', 'wip');

    const [stash] = (await call('git.stashes', {})) as ManageGitStash[];
    expect(stash?.ref).toBe('stash@{0}');
    expect(stash?.hash).toMatch(/^[0-9a-f]{40}$/);
    expect(stash?.untrackedHash).toBeUndefined();

    const detail = (await call('git.commitDetail', { hash: stash?.hash })) as ManageGitCommitDetail;
    expect(detail.files.map((f) => f.path)).toEqual(['a.txt']);
  });
});

describe.runIf(git)('branches and worktrees from a phone (E176)', () => {
  it('lists each branch with what it tracks, the default one, and where it is checked out', async () => {
    const bare = tempDir('runova-bare-');
    repo.git('init', '--bare', '--initial-branch=main', bare);
    repo.git('remote', 'add', 'origin', bare);
    repo.git('push', '-u', 'origin', 'main');
    repo.git('remote', 'set-head', 'origin', 'main');
    repo.git('branch', 'feat/cart');
    writeFileSync(join(repo.dir, 'a.txt'), 'changed\n');
    repo.commitAll('ahead by one');

    const made = (await call('git.worktreeCreate', { branch: 'feat/cart', mode: 'existing' })) as {
      ok: boolean;
      worktree: ManageGitWorktree;
    };
    expect(made.ok).toBe(true);

    const branches = (await call('git.branches', {})) as ManageGitBranch[];

    expect(branches.find((b) => b.name === 'main')).toEqual({
      name: 'main',
      current: true,
      local: true,
      remote: true,
      default: true,
      upstream: 'origin/main',
      ahead: 1,
      behind: 0,
      gone: false,
    });
    expect(branches.find((b) => b.name === 'feat/cart')).toEqual({
      name: 'feat/cart',
      current: false,
      local: true,
      remote: false,
      default: false,
      worktree: made.worktree.folder,
    });
    expect(JSON.stringify(branches)).not.toContain(repo.dir.replace(/\\/g, '\\\\'));
  });

  it('renames a branch', async () => {
    repo.git('branch', 'feat/old');

    const result = await call('git.renameBranch', { name: 'feat/old', to: 'feat/new' });

    expect(result).toMatchObject({ ok: true });
    expect(repo.git('branch', '--list', 'feat/*').trim()).toBe('feat/new');
  });

  it('makes a worktree, warns what removing it loses, then removes it with its branch', async () => {
    const made = (await call('git.worktreeCreate', { branch: 'feat/tidy', mode: 'new' })) as {
      ok: boolean;
      worktree: ManageGitWorktree;
    };
    expect(made).toMatchObject({ ok: true, worktree: { branch: 'feat/tidy', base: 'main' } });

    const listed = (await call('git.worktrees', {})) as ManageGitWorktree[];
    expect(listed.map((w) => w.branch)).toEqual(['feat/tidy']);
    expect(listed[0]).toMatchObject({ changes: 0, ahead: 0, merged: true, missing: false });

    const check = (await call('git.worktreeRemovePreflight', {
      id: made.worktree.id,
    })) as ManageGitWorktreeRemoval;
    expect(check).toMatchObject({ branch: 'feat/tidy', base: 'main', changes: 0, merged: true });

    const removed = await call('git.worktreeRemove', { id: made.worktree.id, deleteBranch: true });
    expect(removed).toMatchObject({ ok: true });
    expect(await call('git.worktrees', {})).toEqual([]);
    expect(repo.git('branch', '--list', 'feat/tidy').trim()).toBe('');
  });
});
