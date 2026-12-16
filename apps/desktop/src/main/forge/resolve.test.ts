import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasGit, initGitRepo, tempDir } from '../../test/main/fixtures';
import { createGitlabRecogniser } from '../gitlab/recognise';
import { forgetForge, setForgeRecogniser, setForgeServers, whereIs } from './resolve';

/** Which host a project folder belongs to (E137), read from its remote and nothing else. */

const servers = [{ baseUrl: 'https://code.example:8443', sshHost: null }];
const listed = vi.fn(async () => servers);
/** git.acme.dev runs GitLab under a name that does not say so; forge.acme.dev runs something else. */
const probe = vi.fn(async (url: string, _init: RequestInit) =>
  url.startsWith('https://git.acme.dev/')
    ? new Response('{"message":"401 Unauthorized"}', { status: 401 })
    : new Response('Not found', { status: 404 }),
);

beforeEach(() => {
  listed.mockClear();
  probe.mockClear();
  setForgeServers(listed);
  const recogniser = createGitlabRecogniser({ transport: probe });
  setForgeRecogniser(() => recogniser);
});

afterEach(() => vi.useRealTimers());

describe.skipIf(!hasGit())('whereIs', () => {
  function repoAt(url: string | null): string {
    const repo = initGitRepo();
    if (url) repo.git('remote', 'add', 'origin', url);
    return repo.dir;
  }

  it('finds GitHub, a connected GitLab, gitlab.com and an unknown host', async () => {
    expect(await whereIs(repoAt('git@github.com:me/app.git'))).toMatchObject({
      kind: 'github',
      repo: { owner: 'me', repo: 'app' },
    });
    expect(await whereIs(repoAt('https://code.example:8443/team/app.git'))).toMatchObject({
      kind: 'gitlab',
      connected: true,
    });
    expect(await whereIs(repoAt('git@gitlab.com:team/app.git'))).toMatchObject({
      kind: 'gitlab',
      connected: false,
    });
    expect(await whereIs(repoAt('https://forge.acme.dev/team/app.git'))).toEqual({
      kind: 'unknown',
      baseUrl: 'https://forge.acme.dev',
      path: 'team/app',
    });
  });

  it('asks an unknown host whether it is a GitLab, and takes it for one that is not connected', async () => {
    expect(await whereIs(repoAt('git@git.acme.dev:team/app.git'))).toEqual({
      kind: 'gitlab',
      connected: false,
      repo: { kind: 'gitlab', baseUrl: 'https://git.acme.dev', path: 'team/app' },
    });
    // Asked once, then known for the next project there.
    expect(await whereIs(repoAt('https://git.acme.dev/team/other.git'))).toMatchObject({
      kind: 'gitlab',
      connected: false,
    });
    expect(probe.mock.calls.filter(([url]) => url.includes('git.acme.dev'))).toHaveLength(1);
    // Connecting it later makes it a connected one.
    setForgeServers(async () => [{ baseUrl: 'https://git.acme.dev', sshHost: null }]);
    expect(await whereIs(repoAt('https://git.acme.dev/team/third.git'))).toMatchObject({
      kind: 'gitlab',
      connected: true,
    });
  });

  it('has nothing for a folder without a remote or without a repository', async () => {
    expect(await whereIs(repoAt(null))).toEqual({ kind: 'none' });
    expect(await whereIs(tempDir())).toEqual({ kind: 'none' });
  });

  it('notices a server that was connected a moment ago', async () => {
    const dir = repoAt('https://forge.acme.dev/team/app.git');
    expect((await whereIs(dir)).kind).toBe('unknown');
    setForgeServers(async () => [{ baseUrl: 'https://forge.acme.dev', sshHost: null }]);
    expect(await whereIs(dir)).toMatchObject({ kind: 'gitlab', connected: true });
  });

  it('reads the remote once until it is told to forget', async () => {
    const repo = initGitRepo();
    expect((await whereIs(repo.dir)).kind).toBe('none');
    repo.git('remote', 'add', 'origin', 'https://gitlab.com/team/app.git');
    expect((await whereIs(repo.dir)).kind).toBe('none');
    forgetForge(repo.dir);
    expect((await whereIs(repo.dir)).kind).toBe('gitlab');
  });

  it('soon notices a remote that was added in a terminal', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (const url of ['https://gitlab.com/team/app.git', 'https://github.com/me/app.git']) {
      const repo = initGitRepo();
      expect((await whereIs(repo.dir)).kind).toBe('none');
      repo.git('remote', 'add', 'origin', url);
      vi.setSystemTime(Date.now() + 31_000);
      expect((await whereIs(repo.dir)).kind).not.toBe('none');
    }
  });
});
