import { existsSync, readFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { hasGit, initGitRepo, tempDir, writeTree } from '../../test/main/fixtures';
import * as plumbing from '../git/plumbing';
import {
  BranchMoved,
  cleanRun,
  commitLane,
  folderDiff,
  hideTeamFolder,
  LandRefused,
  type LaneRecord,
  landRun,
  laneDiff,
  lanesBlocker,
  mergeLane,
  openLane,
  openRun,
  prepareLanding,
  snapshotFolder,
  UnresolvedConflict,
} from './lanes';

// The real git, through a spy, so a test can do something right before one of its commands.
vi.mock('../git/plumbing', async (original) => {
  const real = await original<typeof plumbing>();
  return { ...real, git: vi.fn(real.git) };
});

// A copy gets a time of its own on a Mac and on Linux. Windows keeps the time of the original.
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  const copyFile: typeof real.copyFile = async (from, to, mode) => {
    await real.copyFile(from, to, mode);
    const now = new Date();
    await real.utimes(to, now, now);
  };
  return { ...real, copyFile };
});

const files = { 'README.md': '# test\n', 'a.txt': 'one\ntwo\nthree\n', 'b.txt': 'b\n' };

const text = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

async function setup(tree: Record<string, string> = files) {
  const repo = initGitRepo(tree);
  // The fixture's own git reads no system config, where Windows turns this on.
  repo.git('config', 'core.autocrlf', 'false');
  const baseDir = tempDir('runova-lanes-');
  const record = await openRun({ folder: repo.dir, runId: 'run12345', baseDir });
  return {
    repo,
    record,
    head: () => repo.git('rev-parse', 'HEAD').trim(),
    status: () => repo.git('status', '--porcelain').trim(),
    read: (path: string) => text(join(repo.dir, path)),
  };
}

/** An agent's change, committed and merged the way the driver does it. */
async function finish(record: LaneRecord, taskId: string, change: Record<string, string>) {
  const lane = await openLane(record, taskId);
  writeTree(lane.cwd, change);
  await commitLane(lane, `${taskId} work`);
  return mergeLane(record, taskId, `${taskId}: done`);
}

describe.runIf(hasGit())('lanes', { timeout: 60_000 }, () => {
  it('says why a folder can not have them', async () => {
    expect(await lanesBlocker(tempDir())).toContain('not a git repository');
    const repo = initGitRepo();
    expect(await lanesBlocker(repo.dir)).toBeNull();
    repo.git('checkout', '--orphan', 'fresh');
    expect(await lanesBlocker(repo.dir)).toContain('no commits');
  });

  it('says so when git has no name to commit the work under', async () => {
    const repo = initGitRepo();
    // Without this git makes a name up from the computer's own on some machines.
    repo.git('config', 'user.useConfigOnly', 'true');
    for (const key of ['user.name', 'user.email']) repo.git('config', key, '');
    expect(await lanesBlocker(repo.dir)).toContain('your name and email');
  });

  it('keeps two lanes apart and puts each task in as one commit', async () => {
    const { repo, record, head, status } = await setup();
    const before = head();
    const one = await openLane(record, 'T001');
    const two = await openLane(record, 'T002');
    writeTree(one.cwd, { 'a.txt': 'ONE\ntwo\nthree\n' });
    await commitLane(one, 'tests');
    writeTree(one.cwd, { 'new.txt': 'new\n' });
    await commitLane(one, 'work');
    writeTree(two.cwd, { 'b.txt': 'B\n' });
    await commitLane(two, 'work');
    expect(existsSync(join(two.cwd, 'new.txt'))).toBe(false);

    expect(await mergeLane(record, 'T001', 'Add the new file')).toMatchObject({ ok: true });
    expect(await mergeLane(record, 'T002', 'Shout b')).toMatchObject({ ok: true });
    const log = repo.git('log', '--format=%s', `${before}..${record.integration.branch}`).trim();
    expect(log.split('\n')).toEqual(['Shout b', 'Add the new file']);
    expect(head()).toBe(before);
    expect(status()).toBe('');
  });

  it('opens a lane once, and starts a later one from what was merged', async () => {
    const { record } = await setup();
    const lane = await openLane(record, 'T001');
    expect(await openLane(record, 'T001')).toEqual(lane);
    await finish(record, 'T001', { 'first.txt': '1\n' });
    const second = await openLane(record, 'T002');
    expect(existsSync(join(second.cwd, 'first.txt'))).toBe(true);
  });

  it('leaves a conflict in the lane of the agent, and nowhere else', async () => {
    const { record, head, status, read } = await setup();
    const before = head();
    const two = await openLane(record, 'T002');
    await finish(record, 'T001', { 'a.txt': 'from one\ntwo\nthree\n' });
    writeTree(two.cwd, { 'a.txt': 'from two\ntwo\nthree\n' });
    await commitLane(two, 'work');
    expect(await mergeLane(record, 'T002', 'Two')).toEqual({ ok: false, conflicts: ['a.txt'] });
    expect(text(join(two.cwd, 'a.txt'))).toContain('<<<<<<<');
    expect(head()).toBe(before);
    expect(status()).toBe('');

    // Saying it is finished with the markers still there does not pass.
    await expect(commitLane(two, 'resolved')).rejects.toThrow(UnresolvedConflict);
    writeTree(two.cwd, { 'a.txt': 'from one and two\ntwo\nthree\n' });
    await commitLane(two, 'resolved');
    expect(await mergeLane(record, 'T002', 'Two')).toMatchObject({ ok: true });
    await landRun(record);
    expect(read('a.txt')).toBe('from one and two\ntwo\nthree\n');
  });

  it('shows the change of a task alone, without what others merged', async () => {
    const { record } = await setup();
    const two = await openLane(record, 'T002');
    await finish(record, 'T001', { 'a.txt': 'ONE\ntwo\nthree\n' });
    writeTree(two.cwd, { 'b.txt': 'B\n' });
    await commitLane(two, 'work');
    const diff = await laneDiff(record, two);
    expect(diff).toContain('+B');
    expect(diff).not.toContain('a.txt');
  });

  it('has nothing to commit or merge when nothing changed', async () => {
    const { record } = await setup();
    const lane = await openLane(record, 'T001');
    expect(await commitLane(lane, 'nothing')).toBe(false);
    expect(await mergeLane(record, 'T001', 'Nothing')).toEqual({ ok: true, commit: null });
  });

  it('keeps the notes of the team out of git, once', async () => {
    const { repo, record } = await setup();
    const lane = await openLane(record, 'T001');
    writeTree(lane.cwd, { '.runova/orchestrator/report.md': 'x' });
    expect(await commitLane(lane, 'report only')).toBe(false);
    await hideTeamFolder(repo.dir);
    const exclude = text(join(repo.dir, '.git', 'info', 'exclude'));
    expect(exclude.match(/\.runova\/orchestrator\//g)).toHaveLength(1);
  });

  it('works for a project that is a folder inside its repository', async () => {
    const repo = initGitRepo({ 'README.md': 'x\n', 'apps/web/index.js': 'one\n' });
    const folder = join(repo.dir, 'apps', 'web');
    const record = await openRun({ folder, runId: 'sub', baseDir: tempDir('runova-lanes-') });
    const lane = await openLane(record, 'T001');
    writeTree(lane.cwd, { 'index.js': 'two\n', '.runova/orchestrator/report.md': 'x' });
    await commitLane(lane, 'work');
    await mergeLane(record, 'T001', 'Two');
    await landRun(record);
    expect(text(join(folder, 'index.js'))).toBe('two\n');
    expect(repo.git('show', '--name-only', '--format=', 'HEAD').trim()).toBe('apps/web/index.js');
  });

  describe('landing', () => {
    it('puts the work on the branch of the user and cleans everything up', async () => {
      const { repo, record, read, status, head } = await setup();
      await finish(record, 'T001', { 'a.txt': 'ONE\ntwo\nthree\n' });
      expect(await prepareLanding(record)).toEqual({ ok: true, moved: false });
      expect(await landRun(record)).toEqual({ branch: 'main', commit: head() });
      expect(read('a.txt')).toBe('ONE\ntwo\nthree\n');
      expect(status()).toBe('');

      expect(await cleanRun(record, { keepUnfinished: true })).toEqual([]);
      expect(repo.git('branch', '--format=%(refname:short)').trim()).toBe('main');
      expect(existsSync(record.integration.root)).toBe(false);
    });

    it('does not count commits of the task files as news for the tests', async () => {
      const { repo, record, read } = await setup();
      await finish(record, 'T001', { 'a.txt': 'ONE\ntwo\nthree\n' });
      writeTree(repo.dir, { 'docs/tasks/T001-a.md': 'done\n' });
      repo.git('add', '-A');
      repo.git('commit', '-m', 'plan');
      expect(await prepareLanding(record, 'docs/tasks')).toEqual({ ok: true, moved: false });
      writeTree(repo.dir, { 'docs/tasksOther.md': 'x\n' });
      repo.git('add', '-A');
      repo.git('commit', '-m', 'mine');
      expect(await prepareLanding(record, 'docs/tasks')).toEqual({ ok: true, moved: true });
      await landRun(record);
      expect(read('a.txt')).toContain('ONE');
      expect(read('docs/tasks/T001-a.md')).toBe('done\n');
    });

    it('tells a commit that came in while landing from a real refusal, and lands after it', async () => {
      const { repo, record, read } = await setup();
      await finish(record, 'T001', { 'a.txt': 'ONE\ntwo\nthree\n' });
      const commit = (text: string) => {
        writeTree(repo.dir, { 'docs/tasks/T001-a.md': text });
        repo.git('add', '-A');
        repo.git('commit', '-m', 'plan');
      };

      await prepareLanding(record, 'docs/tasks');
      commit('before the check');
      await expect(landRun(record)).rejects.toBeInstanceOf(BranchMoved);

      // And in the moment between the check and the fast-forward.
      await prepareLanding(record, 'docs/tasks');
      const spy = vi.mocked(plumbing.git);
      const real = spy.getMockImplementation() as typeof plumbing.git;
      spy.mockImplementation((cwd, args, ...rest) => {
        if (cwd === repo.dir && args.includes('--ff-only')) {
          spy.mockImplementation(real);
          commit('after the check');
        }
        return real(cwd, args, ...rest);
      });
      await expect(landRun(record)).rejects.toBeInstanceOf(BranchMoved);
      expect(read('a.txt')).toContain('one');

      await prepareLanding(record, 'docs/tasks');
      await landRun(record);
      expect(read('a.txt')).toContain('ONE');
      expect(read('docs/tasks/T001-a.md')).toBe('after the check');
    });

    it('leaves uncommitted work in other files as it is', async () => {
      const { repo, record, read, status } = await setup();
      await finish(record, 'T001', { 'a.txt': 'ONE\ntwo\nthree\n' });
      writeTree(repo.dir, { 'b.txt': 'mine\n', 'notes.txt': 'mine too\n' });
      await landRun(record);
      expect(read('a.txt')).toContain('ONE');
      expect(read('b.txt')).toBe('mine\n');
      expect(status().split('\n').sort()).toEqual(['?? notes.txt', 'M b.txt']);
    });

    it.each([
      ['an edit in the same file', 'a.txt'],
      ['an untracked file of the same name', 'fresh.txt'],
    ])('refuses when there is %s', async (_, file) => {
      const { repo, record, head, read } = await setup();
      const before = head();
      await finish(record, 'T001', { 'a.txt': 'ONE\ntwo\nthree\n', 'fresh.txt': 'theirs\n' });
      writeTree(repo.dir, { [file]: 'mine\n' });
      const refused = await landRun(record).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(LandRefused);
      expect((refused as Error).message).toContain(file);
      expect(read(file)).toBe('mine\n');
      expect(head()).toBe(before);
    });

    it('refuses when something is staged, or another branch is checked out', async () => {
      const { repo, record } = await setup();
      await finish(record, 'T001', { 'a.txt': 'ONE\ntwo\nthree\n' });
      writeTree(repo.dir, { 'b.txt': 'mine\n' });
      repo.git('add', 'b.txt');
      await expect(landRun(record)).rejects.toThrow('staged');
      repo.git('reset', '--hard');
      repo.git('checkout', '-b', 'elsewhere');
      await expect(landRun(record)).rejects.toThrow("'main'");
    });

    it('takes in what the user committed meanwhile', async () => {
      const { repo, record, read } = await setup();
      await finish(record, 'T001', { 'a.txt': 'ONE\ntwo\nthree\n' });
      writeTree(repo.dir, { 'b.txt': 'mine\n' });
      repo.commitAll('mine');
      expect(await prepareLanding(record)).toEqual({ ok: true, moved: true });
      await landRun(record);
      expect(read('a.txt')).toContain('ONE');
      expect(read('b.txt')).toBe('mine\n');
    });

    it('hands a clash with what the user committed to a lane, and lands after that', async () => {
      const { repo, record, read, status } = await setup();
      await finish(record, 'T001', { 'a.txt': 'ONE\ntwo\nthree\n' });
      await finish(record, 'T002', { 'b.txt': 'B\n' });
      writeTree(repo.dir, { 'a.txt': 'mine\ntwo\nthree\n' });
      repo.commitAll('mine');
      expect(await prepareLanding(record)).toEqual({ ok: false, conflicts: ['a.txt'] });
      expect(read('a.txt')).toContain('mine');
      expect(status()).toBe('');

      const lane = await openLane(record, 'T001', { takeInBase: true });
      expect(text(join(lane.cwd, 'a.txt'))).toContain('<<<<<<<');
      expect(existsSync(join(lane.cwd, 'b.txt'))).toBe(true);
      // Opening it again for the next session does not disturb the merge.
      await openLane(record, 'T001', { takeInBase: true });
      writeTree(lane.cwd, { 'a.txt': 'mine and ONE\ntwo\nthree\n' });
      await commitLane(lane, 'resolved');
      expect(await mergeLane(record, 'T001', 'Bring in main')).toMatchObject({ ok: true });
      expect(await prepareLanding(record)).toEqual({ ok: true, moved: false });
      await landRun(record);
      expect(read('a.txt')).toBe('mine and ONE\ntwo\nthree\n');
      expect(read('b.txt')).toBe('B\n');
    });
  });

  describe('cleaning up', () => {
    it('keeps a lane that holds work nobody merged, until told otherwise', async () => {
      const { repo, record } = await setup();
      const lane = await openLane(record, 'T001');
      writeTree(lane.cwd, { 'half.txt': 'half\n' });
      await openLane(record, 'T002');
      expect(await cleanRun(record, { keepUnfinished: true })).toEqual(['T001']);
      expect(existsSync(join(lane.cwd, 'half.txt'))).toBe(true);
      expect(await cleanRun(record, { keepUnfinished: false })).toEqual([]);
      expect(existsSync(lane.root)).toBe(false);
      expect(repo.git('branch', '--format=%(refname:short)').trim()).toBe('main');
    });

    it('keeps merged work that was never landed', async () => {
      const { record } = await setup();
      await finish(record, 'T001', { 'a.txt': 'ONE\n' });
      expect(await cleanRun(record, { keepUnfinished: true })).toEqual(['run']);
      expect(existsSync(record.integration.root)).toBe(true);
    });
  });

  it('shows what changed in a shared folder since a task began, staging nothing', async () => {
    const { repo } = await setup();
    writeTree(repo.dir, { 'b.txt': 'before the task\n' });
    const since = await snapshotFolder(repo.dir);
    writeTree(repo.dir, { 'a.txt': 'ONE\ntwo\nthree\n', 'new.txt': 'new\n' });
    const diff = await folderDiff(repo.dir, since ?? '');
    expect(diff).toContain('+ONE');
    expect(diff).toContain('new.txt');
    expect(diff).not.toContain('before the task');
    expect(repo.git('diff', '--cached', '--name-only').trim()).toBe('');
    expect(await snapshotFolder(tempDir())).toBeNull();
  });

  it('sees an edit of the same size in the second the index was written', async () => {
    const repo = initGitRepo({ 'a.txt': 'a\n' });
    repo.git('config', 'core.autocrlf', 'false');
    // The change time can not be set from here, so git has to go by the other one.
    repo.git('config', 'core.trustctime', 'false');
    const file = join(repo.dir, 'a.txt');
    const second = Math.floor(Date.now() / 1000) - 60;
    utimesSync(file, second, second);
    repo.git('add', '.');
    utimesSync(join(repo.dir, '.git/index'), second, second);

    const since = await snapshotFolder(repo.dir);
    writeTree(repo.dir, { 'a.txt': 'A\n' });
    utimesSync(file, second, second);
    expect(await folderDiff(repo.dir, since ?? '')).toContain('+A');
  });
});
