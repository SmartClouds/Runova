import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hasGit, initGitRepo, tempDir } from '../../test/main/fixtures';
import { createBareRepo, gitHttpBackend } from '../../test/main/gitHttpBackend';
import { cloneIntoFolder } from './cloneRepo';
import { gitlabGitCredentials } from './gitlabCredentials';
import { setNetworkCredentials } from './networkCredentials';
import { git } from './plumbing';

/**
 * Pushing to and cloning from a server that wants the token (E137), with a real git on both ends
 * and nothing mocked: the sign-in has to get through, and must not stay behind in the repository.
 */

const TOKEN = 'glpat-real.git.token.must.not.stay';

describe.skipIf(!hasGit())('git over HTTPS with a saved token', () => {
  let server: Server;
  let baseUrl: string;
  let token: string | null;

  beforeEach(async () => {
    const root = tempDir('runova-git-host-');
    createBareRepo(root, 'team/sub/app');
    const handle = gitHttpBackend({ root, token: TOKEN });
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => handle(request, response, Buffer.concat(chunks)));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    token = TOKEN;
    setNetworkCredentials(
      gitlabGitCredentials({
        servers: async () => [{ baseUrl, sshHost: null }],
        tokenFor: async () => token,
      }),
    );
  });

  afterEach(async () => {
    setNetworkCredentials(null);
    await new Promise((resolve) => server.close(resolve));
  });

  it('pushes a project and clones it again, leaving no token behind', async () => {
    const repo = initGitRepo({ 'README.md': '# hello\n' });
    await git(repo.dir, ['branch', '-M', 'main']);
    await git(repo.dir, ['remote', 'add', 'origin', `${baseUrl}/team/sub/app.git`]);
    await git(repo.dir, ['push', '-u', 'origin', 'main'], 60_000);

    const folder = join(tempDir(), 'copy');
    const outcome = await cloneIntoFolder(folder, `${baseUrl}/team/sub/app`);
    expect(outcome).toMatchObject({ ok: true, mode: 'cloned' });
    expect(readFileSync(join(folder, 'README.md'), 'utf-8')).toContain('hello');

    writeFileSync(join(folder, 'more.txt'), 'more');
    await git(folder, ['add', '-A']);
    await git(folder, [
      '-c',
      'user.name=T',
      '-c',
      'user.email=t@example.com',
      'commit',
      '-m',
      'more',
    ]);
    await git(folder, ['push'], 60_000);
    await git(repo.dir, ['pull'], 60_000);
    expect(readFileSync(join(repo.dir, 'more.txt'), 'utf-8')).toBe('more');

    for (const dir of [repo.dir, folder]) {
      const config = readFileSync(join(dir, '.git', 'config'), 'utf-8');
      expect(config).not.toContain(TOKEN);
      expect(config).not.toMatch(/credential/i);
    }
  }, 120_000);

  it('says to connect the server when there is no token to give', async () => {
    token = null;
    const folder = join(tempDir(), 'copy');
    const outcome = await cloneIntoFolder(folder, `${baseUrl}/team/sub/app`);
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toMatch(/127\.0\.0\.1.*connect the server/i);
  }, 60_000);
});
