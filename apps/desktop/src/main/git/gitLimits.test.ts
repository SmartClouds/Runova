import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { hasGit, initGitRepo, tempDir } from '../../test/main/fixtures';
import {
  GIT_NETWORK_TIMEOUT_MS,
  GIT_READ_TIMEOUT_MS,
  GIT_TREE_TIMEOUT_MS,
  gitTimedOutMessage,
  gitTimeoutFor,
  withoutAppleDoubleNoise,
} from './gitLimits';
import { git, runGitOp } from './plumbing';
import { runGit } from './versionReview';

// The same limits sixty times shorter: reads get half a second, writes to the tree ten.
vi.mock('./gitLimits', async (importOriginal) => {
  const real = await importOriginal<typeof import('./gitLimits')>();
  return { ...real, gitTimeoutFor: vi.fn((args: string[]) => real.gitTimeoutFor(args) / 60) };
});

const real = await vi.importActual<typeof import('./gitLimits')>('./gitLimits');

describe('gitTimeoutFor', () => {
  it.each([
    [['pull']],
    [['pull', '--ff-only']],
    [['checkout', 'main']],
    [['merge', '--no-edit', '--', 'x']],
    [['stash', 'pop', 'stash@{0}']],
    [['--literal-pathspecs', 'add', '--', 'a']],
    [['-c', 'commit.gpgsign=false', 'commit', '-m', 'x']],
    [['-C', '/pull/status', 'reset', '--hard']],
  ])('gives a command that writes files the long limit: %j', (args) => {
    expect(real.gitTimeoutFor(args)).toBe(GIT_TREE_TIMEOUT_MS);
  });

  it('keeps fetches and reads short', () => {
    expect(real.gitTimeoutFor(['fetch', '--all'])).toBe(GIT_NETWORK_TIMEOUT_MS);
    expect(real.gitTimeoutFor(['status', '--porcelain'])).toBe(GIT_READ_TIMEOUT_MS);
    expect(real.gitTimeoutFor(['-c', 'alias.pull=x', 'log', 'pull'])).toBe(GIT_READ_TIMEOUT_MS);
    expect(real.gitTimeoutFor([])).toBe(GIT_READ_TIMEOUT_MS);
  });
});

describe('withoutAppleDoubleNoise', () => {
  it('drops only the complaints about macOS companion files', () => {
    const stderr = [
      'error: non-monotonic index .git/objects/pack/._pack-3a80.idx',
      'error: non-monotonic index /Volumes/My Disk/r/.git/objects/pack/._pack-36c1.idx',
      'error: non-monotonic index .git/objects/pack/pack-7f11.idx',
      'fatal: Not possible to fast-forward, aborting.',
    ].join('\n');
    expect(withoutAppleDoubleNoise(stderr)).toBe(
      'error: non-monotonic index .git/objects/pack/pack-7f11.idx\n' +
        'fatal: Not possible to fast-forward, aborting.',
    );
  });
});

describe.skipIf(!hasGit())('a slow disk', () => {
  /** A clone that is one commit behind, on a "disk" that needs a second to write the new file. */
  function behindByOneSlowFile(): { dir: string; head: () => string } {
    const source = initGitRepo({ 'a.txt': 'one\n' });
    const dir = join(tempDir('runova-slow-'), 'copy');
    // Git for Windows turns autocrlf on for the whole machine, which would check out "two\r\n".
    source.git('clone', '-c', 'core.autocrlf=false', source.dir, dir);
    source.git('-C', dir, 'config', 'filter.slow.smudge', 'sleep 1; cat');
    writeFileSync(join(dir, '.git', 'info', 'attributes'), 'a.txt filter=slow\n');
    writeFileSync(join(source.dir, 'a.txt'), 'two\n');
    source.git('commit', '-am', 'two');
    return { dir, head: () => source.git('-C', dir, 'log', '-1', '--format=%s').trim() };
  }

  it.each([
    ['git', (dir: string) => git(dir, ['pull', '--ff-only'])],
    ['runGit', (dir: string) => runGit(dir, ['pull', '--ff-only']).then(String)],
  ])(
    'lets a pull outlast the limit for reads and leaves a clean tree (%s)',
    async (_name, pull) => {
      const { dir, head } = behindByOneSlowFile();
      const started = Date.now();
      expect(await runGitOp(() => pull(dir))).toMatchObject({ ok: true });
      expect(Date.now() - started).toBeGreaterThan(GIT_READ_TIMEOUT_MS / 60);
      expect(readFileSync(join(dir, 'a.txt'), 'utf-8')).toBe('two\n');
      expect(head()).toBe('two');
      expect(vi.mocked(gitTimeoutFor)).toHaveBeenCalledWith(['pull', '--ff-only']);
      expect((await git(dir, ['status', '--porcelain'], 20_000)).trim()).toBe('');
    },
  );

  it('says in words that git ran out of time', async () => {
    const { dir } = behindByOneSlowFile();
    expect(await runGitOp(() => git(dir, ['pull', '--ff-only'], 300))).toEqual({
      ok: false,
      message: gitTimedOutMessage(['pull'], 300),
    });
  });

  it('shows the real reason, not the companion files macOS leaves among the packs', async () => {
    const repo = initGitRepo({ 'a.txt': 'one\n' });
    repo.git('repack', '-ad');
    const packs = join(repo.dir, '.git', 'objects', 'pack');
    const pack = readdirSync(packs).find((name) => name.endsWith('.pack')) as string;
    copyFileSync(join(packs, pack), join(packs, `._${pack}`));
    // What macOS writes: an AppleDouble header, then mostly zeros.
    const junk = Buffer.alloc(4096);
    junk.set([0x00, 0x05, 0x16, 0x07, 0x00, 0x02]);
    junk.write('Mac OS X', 8);
    writeFileSync(join(packs, `._${pack.replace(/pack$/, 'idx')}`), junk);
    const result = await runGitOp(() => git(repo.dir, ['checkout', 'no-such-branch'], 20_000));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/^error: pathspec 'no-such-branch'/);
  });
});
