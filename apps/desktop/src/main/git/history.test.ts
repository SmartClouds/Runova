import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasGit, initGitRepo } from '../../test/main/fixtures';
import { readBranchHistory } from './plumbing';
import { readCommitDetail } from './workspaceGit';

/**
 * Paging through a branch's history and reading one commit in full, as the phone's History tab
 * does, against a real repository.
 */

const git = hasGit();

function repoWithCommits(count: number) {
  const repo = initGitRepo({ 'app.ts': 'const n = 0;\n' });
  for (let i = 1; i <= count; i += 1) {
    writeFileSync(join(repo.dir, 'app.ts'), `const n = ${i};\n`);
    repo.commitAll(`change ${i}`);
  }
  return repo;
}

describe.runIf(git)('readBranchHistory paging', () => {
  it('reads the newest commits first, a page at a time', async () => {
    const repo = repoWithCommits(5);

    const first = await readBranchHistory(repo.dir, 'main', { limit: 2 });
    expect(first.commits.map((c) => c.subject)).toEqual(['change 5', 'change 4']);

    const second = await readBranchHistory(repo.dir, 'main', { skip: 2, limit: 2 });
    expect(second.commits.map((c) => c.subject)).toEqual(['change 3', 'change 2']);

    const last = await readBranchHistory(repo.dir, 'main', { skip: 4, limit: 2 });
    expect(last.commits.map((c) => c.subject)).toEqual(['change 1', 'first commit']);
  });

  it("keeps the desktop's own reading when no page is asked for", async () => {
    const repo = repoWithCommits(2);
    const history = await readBranchHistory(repo.dir, 'main');
    expect(history.commits).toHaveLength(3);
    expect(history.activity).toHaveLength(84);
    expect(history.activity.at(-1)?.count).toBe(3);
  });
});

describe.runIf(git)('readCommitDetail', () => {
  it('reads a commit with its whole message, parents, tags and files', async () => {
    const repo = initGitRepo({ 'app.ts': 'const a = 1;\n', 'old.ts': 'gone\n' });
    writeFileSync(join(repo.dir, 'app.ts'), 'const a = 2;\nconst b = 3;\n');
    writeFileSync(join(repo.dir, 'new.ts'), 'fresh\n');
    repo.git('rm', '-q', 'old.ts');
    repo.git('add', '.');
    repo.git('commit', '-q', '-m', 'Fix the total', '-m', 'Gift cards now count.\n\nCloses #12.');
    repo.git('tag', 'v1.2.0');
    const hash = repo.git('rev-parse', 'HEAD').trim();
    const parent = repo.git('rev-parse', 'HEAD^').trim();

    const detail = await readCommitDetail(repo.dir, hash);

    expect(detail).toMatchObject({
      hash,
      shortHash: hash.slice(0, detail.shortHash.length),
      author: 'Runova Test',
      email: 'test@runova.invalid',
      subject: 'Fix the total',
      body: 'Gift cards now count.\n\nCloses #12.',
      parents: [parent],
      tags: ['v1.2.0'],
    });
    expect(Number.isNaN(Date.parse(detail.date))).toBe(false);
    expect(detail.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'app.ts', status: 'M', additions: 2, deletions: 1 }),
        expect.objectContaining({ path: 'new.ts', status: 'A', additions: 1, deletions: 0 }),
        expect.objectContaining({ path: 'old.ts', status: 'D', additions: 0, deletions: 1 }),
      ]),
    );
  });

  it('gives an empty body when the message is one line', async () => {
    const repo = initGitRepo();
    const detail = await readCommitDetail(repo.dir, repo.git('rev-parse', 'HEAD').trim());
    expect(detail.subject).toBe('first commit');
    expect(detail.body).toBe('');
    expect(detail.parents).toEqual([]);
  });

  it('refuses something that is not a commit id', async () => {
    const repo = initGitRepo();
    await expect(readCommitDetail(repo.dir, '--output=/tmp/x')).rejects.toThrow('not a commit id');
  });
});
