import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasGit, initGitRepo, tempDir } from '../../test/main/fixtures';
import { readBranchTracking } from './plumbing';

/**
 * What each local branch tracks and how far apart the two are, as the phone's branch list shows
 * it, against a real repository with a real (bare) remote.
 */

const git = hasGit();

function repoWithRemote() {
  const repo = initGitRepo({ 'app.ts': 'const n = 0;\n' });
  const bare = tempDir('runova-bare-');
  repo.git('init', '--bare', '--initial-branch=main', bare);
  repo.git('remote', 'add', 'origin', bare);
  repo.git('push', '-u', 'origin', 'main');
  return repo;
}

function commit(repo: ReturnType<typeof initGitRepo>, n: number) {
  writeFileSync(join(repo.dir, 'app.ts'), `const n = ${n};\n`);
  repo.commitAll(`change ${n}`);
}

describe.runIf(git)('readBranchTracking', () => {
  it('says what each branch tracks and how far ahead and behind it is', async () => {
    const repo = repoWithRemote();
    repo.git('checkout', '-b', 'feat/cart');
    repo.git('push', '-u', 'origin', 'feat/cart');
    commit(repo, 1);
    commit(repo, 2);
    repo.git('checkout', 'main');
    commit(repo, 3);
    repo.git('push');
    repo.git('reset', '--hard', 'HEAD~1');

    const tracking = await readBranchTracking(repo.dir);

    expect(tracking.get('feat/cart')).toEqual({
      upstream: 'origin/feat/cart',
      ahead: 2,
      behind: 0,
      gone: false,
    });
    expect(tracking.get('main')).toEqual({
      upstream: 'origin/main',
      ahead: 0,
      behind: 1,
      gone: false,
    });
  });

  it('marks a branch whose upstream was deleted, and leaves out one that tracks nothing', async () => {
    const repo = repoWithRemote();
    repo.git('checkout', '-b', 'old');
    repo.git('push', '-u', 'origin', 'old');
    repo.git('push', 'origin', '--delete', 'old');
    repo.git('checkout', '-b', 'local-only');

    const tracking = await readBranchTracking(repo.dir);

    expect(tracking.get('old')).toEqual({
      upstream: 'origin/old',
      ahead: 0,
      behind: 0,
      gone: true,
    });
    expect(tracking.has('local-only')).toBe(false);
  });

  it('reads a branch whose name looks like a tag as its own branch', async () => {
    const repo = repoWithRemote();
    repo.git('tag', 'v1');
    repo.git('checkout', '-b', 'v1');
    repo.git('push', '-u', 'origin', 'refs/heads/v1:refs/heads/v1');

    const tracking = await readBranchTracking(repo.dir);

    expect(tracking.get('v1')?.upstream).toBe('origin/v1');
  });

  it('reads nothing outside a repository', async () => {
    expect((await readBranchTracking(tempDir())).size).toBe(0);
  });
});
