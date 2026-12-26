import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `gh api graphql` sends the GraphQL document as the field `query` (and an optional
 * `operationName`) and every other field as a variable. A variable with one of those names makes gh
 * refuse the call with "unexpected override existing field under \"query\"", which is what the
 * Reviews tab showed when its search variable was called `query`.
 */

const spawned = vi.hoisted(() => ({
  calls: [] as string[][],
  /** What each gh process prints or fails with, in order. The last one repeats. */
  replies: [] as (string | Error)[],
}));

vi.mock('node:child_process', () => ({
  execFile: (
    _command: string,
    args: string[],
    _options: unknown,
    callback: (error: Error | null, result: { stdout: string; stderr: string }) => void,
  ) => {
    spawned.calls.push(args);
    const { replies } = spawned;
    const reply =
      (replies.length > 1 ? replies.shift() : replies[0]) ?? JSON.stringify({ data: { ok: true } });
    if (reply instanceof Error) callback(reply, { stdout: '', stderr: '' });
    else callback(null, { stdout: reply, stderr: '' });
  },
}));

vi.mock('../devSetup/probe', () => ({
  findExecutable: async () => 'C:\\gh\\gh.exe',
  isExecutableFile: () => true,
}));

const { ghApi, ghGraphql, isGhCliAvailable } = await import('./githubCli');

beforeEach(() => {
  spawned.calls = [];
  spawned.replies = [];
});

describe('isGhCliAvailable', () => {
  it('is true when gh answers', async () => {
    spawned.replies = ['gh version 2.108.0\n'];
    await expect(isGhCliAvailable()).resolves.toBe(true);
  });

  it('is true when gh started but was too slow to answer, as on a busy machine', async () => {
    spawned.replies = [Object.assign(new Error('Command failed: gh --version'), { killed: true })];
    await expect(isGhCliAvailable()).resolves.toBe(true);
  });

  it('is false when gh is not there', async () => {
    spawned.replies = [Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' })];
    await expect(isGhCliAvailable()).resolves.toBe(false);
  });
});

describe('ghApi with an answer that did not arrive whole', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Settles the call while the pause before its retry passes. */
  async function outcome(call: Promise<unknown>): Promise<unknown> {
    const settled = call.catch((error: unknown) => error);
    await vi.runAllTimersAsync();
    return settled;
  }

  it.each([
    ['empty', ''],
    ['cut off', '{"workflow_runs":[{"id":1'],
  ])('reads again when the answer is %s', async (_kind, stdout) => {
    spawned.replies = [stdout, '{"workflow_runs":[]}'];
    expect(await outcome(ghApi('repos/acme/app/actions/runs'))).toEqual({ workflow_runs: [] });
    expect(spawned.calls).toHaveLength(2);
  });

  it('says what happened in plain words when the second answer is no better', async () => {
    spawned.replies = [''];
    expect(await outcome(ghApi('repos/acme/app/actions/runs'))).toEqual(
      new Error('GitHub sent back an empty or incomplete answer. Try again in a moment.'),
    );
    expect(spawned.calls).toHaveLength(2);
  });

  it('never sends a write twice, since the first one may have gone through', async () => {
    spawned.replies = [''];
    const error = await outcome(ghApi('repos/acme/app/issues', ['-f', 'title=Bug']));
    expect(String(error)).toMatch(/may have gone through/);
    expect(spawned.calls).toHaveLength(1);
  });

  it('reads a GraphQL query again, but never repeats a mutation', async () => {
    spawned.replies = ['', '{"data":{"ok":true}}'];
    expect(await outcome(ghGraphql('query { ok }'))).toEqual({ ok: true });
    expect(spawned.calls).toHaveLength(2);

    spawned.calls = [];
    spawned.replies = [''];
    const error = await outcome(ghGraphql('mutation($id: ID!) { close(id: $id) }', { id: 'x' }));
    expect(String(error)).toMatch(/may have gone through/);
    expect(spawned.calls).toHaveLength(1);
  });
});

describe('ghGraphql', () => {
  it('sends the document as query and each variable as its own field', async () => {
    await ghGraphql('query($search: String!, $number: Int!) { ok }', {
      search: 'is:pr review-requested:@me',
      number: 7,
    });

    expect(spawned.calls).toHaveLength(1);
    const args = spawned.calls[0];
    expect(args).toContain('graphql');
    expect(args).toContain('query=query($search: String!, $number: Int!) { ok }');
    expect(args).toContain('search=is:pr review-requested:@me');
    expect(args[args.indexOf('number=7') - 1]).toBe('-F');
  });

  it.each(['query', 'operationName'])(
    'refuses a variable named %s without starting gh',
    async (name) => {
      await expect(ghGraphql('query { ok }', { [name]: 'x' })).rejects.toThrow(name);
      expect(spawned.calls).toHaveLength(0);
    },
  );
});

/**
 * The tests of each GitHub feature mock `ghGraphql`, so they would pass with a document that
 * declares `$query` again. This reads every GraphQL document in the main process instead.
 */
describe('GraphQL documents in the main process', async () => {
  const mainDir = join(__dirname, '..');

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(path);
      return entry.name.endsWith('.ts') && !entry.name.includes('.test.') ? [path] : [];
    });
  }

  // Read once, side by side, as the suite is collected: some 900 files one after the other took
  // over 20 s on the CI Mac's busy hard disk, the time limit of the one test that read them.
  const sources = await Promise.all(
    sourceFiles(mainDir).map(async (path) => ({
      name: relative(mainDir, path).replaceAll('\\', '/'),
      text: await readFile(path, 'utf8'),
    })),
  );

  it('finds the GitHub queries it is meant to check', () => {
    const declaring = sources.filter(({ text }) => /\b(query|mutation)\s*\(\s*\$/.test(text));
    expect(declaring.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['git/githubHub.ts', 'git/pullRequests.ts']),
    );
  });

  it('never declares a variable gh keeps for itself', () => {
    const clashes = sources.flatMap(({ name: file, text }) => {
      const declarations = text.matchAll(/\b(?:query|mutation)\s*\w*\s*\(([^)]*)\)/g);
      return [...declarations].flatMap(([, params]) =>
        [...params.matchAll(/\$(\w+)\s*:/g)]
          .map(([, name]) => name)
          .filter((name) => name === 'query' || name === 'operationName')
          .map((name) => `${file}: $${name}`),
      );
    });
    expect(clashes).toEqual([]);
  });
});
