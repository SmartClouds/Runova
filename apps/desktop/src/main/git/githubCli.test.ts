import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `gh api graphql` sends the GraphQL document as the field `query` (and an optional
 * `operationName`) and every other field as a variable. A variable with one of those names makes gh
 * refuse the call with "unexpected override existing field under \"query\"", which is what the
 * Reviews tab showed when its search variable was called `query`.
 */

const spawned = vi.hoisted(() => ({ calls: [] as string[][] }));

vi.mock('node:child_process', () => ({
  execFile: (
    _command: string,
    args: string[],
    _options: unknown,
    callback: (error: Error | null, result: { stdout: string; stderr: string }) => void,
  ) => {
    spawned.calls.push(args);
    callback(null, { stdout: JSON.stringify({ data: { ok: true } }), stderr: '' });
  },
}));

vi.mock('../devSetup/probe', () => ({
  findExecutable: async () => 'C:\\gh\\gh.exe',
  isExecutableFile: () => true,
}));

const { ghGraphql } = await import('./githubCli');

describe('ghGraphql', () => {
  beforeEach(() => {
    spawned.calls = [];
  });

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
describe('GraphQL documents in the main process', () => {
  const mainDir = join(__dirname, '..');

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(path);
      return entry.name.endsWith('.ts') && !entry.name.includes('.test.') ? [path] : [];
    });
  }

  it('finds the GitHub queries it is meant to check', () => {
    const declaring = sourceFiles(mainDir).filter((path) =>
      /\b(query|mutation)\s*\(\s*\$/.test(readFileSync(path, 'utf8')),
    );
    expect(declaring.map((path) => relative(mainDir, path).replaceAll('\\', '/'))).toEqual(
      expect.arrayContaining(['git/githubHub.ts', 'git/pullRequests.ts']),
    );
  });

  it('never declares a variable gh keeps for itself', () => {
    const clashes = sourceFiles(mainDir).flatMap((path) => {
      const source = readFileSync(path, 'utf8');
      const declarations = source.matchAll(/\b(?:query|mutation)\s*\w*\s*\(([^)]*)\)/g);
      return [...declarations].flatMap(([, params]) =>
        [...params.matchAll(/\$(\w+)\s*:/g)]
          .map(([, name]) => name)
          .filter((name) => name === 'query' || name === 'operationName')
          .map((name) => `${relative(mainDir, path)}: $${name}`),
      );
    });
    expect(clashes).toEqual([]);
  });
});
