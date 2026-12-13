import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { hasGit, initGitRepo, tempDir, writeTree } from '../../test/main/fixtures';
import { commitTitle, TeamWorkspace, type WorkspaceRecord } from './workspace';

const signal = new AbortController().signal;

function hooks() {
  return {
    setUp: vi.fn(async (_cwd: string, _signal: AbortSignal) => undefined),
    save: vi.fn(async (_record: WorkspaceRecord) => undefined),
  };
}

describe('commitTitle', () => {
  it('writes titles the way the project does', () => {
    const plain = ['Add login', 'Fix the menu'];
    const typed = ['feat: login', 'fix(menu): close it', 'Merge it'];
    expect(commitTitle('Add the parser', 'T001', plain)).toBe('Add the parser (T001)');
    expect(commitTitle('Add the parser', 'T001', [])).toBe('Add the parser (T001)');
    expect(commitTitle('Add the parser', 'T001', typed)).toBe('feat: add the parser (T001)');
    expect(commitTitle('Fix the\n menu', 'T002', typed)).toBe('fix: fix the menu (T002)');
    expect(commitTitle('API docs', 'T003', typed)).toBe('feat: API docs (T003)');
    expect(commitTitle('Rename it', 'T004', typed)).toBe('refactor: rename it (T004)');
  });
});

describe.runIf(hasGit())('TeamWorkspace', { timeout: 60_000 }, () => {
  it('gives each task a worktree and sets each one up once', async () => {
    const repo = initGitRepo({ 'a.txt': 'a\n' });
    const on = hooks();
    const workspace = await TeamWorkspace.open(
      { folder: repo.dir, runId: 'r1', useLanes: true, baseDir: tempDir('runova-ws-') },
      on,
    );
    expect(workspace.taskCwd('T001')).toBeNull();
    // Both at once: git can only do one of these at a time.
    const [one, two] = await Promise.all([
      workspace.readyTask('T001', false, signal),
      workspace.readyTask('T002', false, signal),
    ]);
    const main = await workspace.readyRun(signal);
    expect(new Set([one, two, main, repo.dir]).size).toBe(4);
    await workspace.readyTask('T001', false, signal);
    expect(on.setUp).toHaveBeenCalledTimes(3);

    writeTree(one, { 'new.txt': 'new\n' });
    await workspace.commit('T001', 'work');
    expect(await workspace.diff('T001')).toContain('new.txt');
    expect(existsSync(join(one, '.runova/orchestrator/change.diff'))).toBe(true);
    expect(await workspace.merge('T001', 'Add it')).toMatchObject({ ok: true });
    expect(existsSync(join(workspace.runCwd, 'new.txt'))).toBe(true);

    // What was saved is enough to go on after a restart.
    const record = JSON.parse(JSON.stringify(on.save.mock.lastCall?.[0])) as WorkspaceRecord;
    const again = new TeamWorkspace(record, on);
    expect(await again.readyTask('T001', false, signal)).toBe(one);
    expect(await again.land()).toMatchObject({ branch: 'main' });
    expect(await again.clean(true)).toEqual([]);
    expect(repo.git('log', '-1', '--format=%s').trim()).toBe('Add it (T001)');
  });

  it('keeps what the setup command leaves behind out of the work, and out of its way', async () => {
    const repo = initGitRepo({ 'a.txt': 'a\n', 'tracked.lock': 'v1\n' });
    repo.git('config', 'core.autocrlf', 'false');
    const on = hooks();
    // What `npm install` does in a project without a lock file, or with an older one.
    on.setUp.mockImplementation(async (cwd: string) => {
      writeTree(cwd, { 'package-lock.json': '{}\n', 'tracked.lock': 'v2\n' });
      return undefined;
    });
    const workspace = await TeamWorkspace.open(
      { folder: repo.dir, runId: 'r1', useLanes: true, baseDir: tempDir('runova-ws-') },
      on,
    );
    await workspace.readyRun(signal);
    const one = await workspace.readyTask('T001', false, signal);
    const two = await workspace.readyTask('T002', false, signal);
    writeTree(one, { 'one.txt': '1\n' });
    await workspace.commit('T001', 'work');
    expect(await workspace.diff('T001')).not.toContain('.lock');
    expect(await workspace.merge('T001', 'One')).toMatchObject({ ok: true });

    // This task needs a package, so to it the lock file is part of the work.
    writeTree(two, { 'two.txt': '2\n', 'package-lock.json': '{ "two": 1 }\n' });
    await workspace.commit('T002', 'work');
    expect(await workspace.diff('T002')).toContain('package-lock.json');
    expect(await workspace.merge('T002', 'Two')).toMatchObject({ ok: true });

    // And the next one starts where its own copy is in the way of the merged one.
    writeTree(one, { 'one.txt': '11\n' });
    await workspace.commit('T001', 'more');
    expect(await workspace.merge('T001', 'More')).toMatchObject({ ok: true });

    expect(await workspace.prepareLanding()).toMatchObject({ ok: true });
    await workspace.land();
    expect(await workspace.clean(true)).toEqual([]);
    const read = (file: string) => readFileSync(join(repo.dir, file), 'utf8');
    expect(read('package-lock.json')).toContain('two');
    expect(read('tracked.lock')).toBe('v1\n');
    expect(read('one.txt')).toBe('11\n');
    expect(repo.git('status', '--porcelain').trim()).toBe('');
  });

  it('does not count a worktree whose setup failed as ready', async () => {
    const repo = initGitRepo();
    const on = hooks();
    on.setUp.mockRejectedValueOnce(new Error('npm ci failed'));
    const workspace = await TeamWorkspace.open(
      { folder: repo.dir, runId: 'r1', useLanes: true, baseDir: tempDir('runova-ws-') },
      on,
    );
    await expect(workspace.readyTask('T001', false, signal)).rejects.toThrow('npm ci failed');
    await workspace.readyTask('T001', false, signal);
    expect(on.setUp).toHaveBeenCalledTimes(2);
  });

  it('works in the project folder without worktrees, and leaves committing to the user', async () => {
    const repo = initGitRepo({ 'a.txt': 'a\n' });
    const on = hooks();
    const workspace = await TeamWorkspace.open(
      { folder: repo.dir, runId: 'r1', useLanes: false, baseDir: null },
      on,
    );
    writeTree(repo.dir, { 'mine.txt': 'mine\n' });
    expect(await workspace.readyTask('T001', false, signal)).toBe(repo.dir);
    writeTree(repo.dir, { 'a.txt': 'A\n' });
    const before = repo.git('rev-parse', 'HEAD');
    await workspace.commit('T001', 'work');
    const diff = await workspace.diff('T001');
    expect(diff).toContain('+A');
    expect(diff).not.toContain('mine.txt');
    expect(await workspace.merge('T001', 'x')).toEqual({ ok: true, commit: null });
    expect(await workspace.clean(false)).toEqual([]);
    expect(repo.git('rev-parse', 'HEAD')).toBe(before);
    expect(on.setUp).not.toHaveBeenCalled();
    expect(readFileSync(join(repo.dir, 'mine.txt'), 'utf8')).toBe('mine\n');
  });

  it('says so when there is no git to show a change with', async () => {
    const folder = tempDir();
    const workspace = await TeamWorkspace.open(
      { folder, runId: 'r1', useLanes: false, baseDir: null },
      hooks(),
    );
    await workspace.readyTask('T001', false, signal);
    expect(await workspace.diff('T001')).toContain('no git history');
  });
});
