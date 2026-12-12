import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasGit, initGitRepo, tempDir } from '../../test/main/fixtures';
import { gitlabGitCredentials } from './gitlabCredentials';
import { gitSubcommand, setNetworkCredentials, withCredentials } from './networkCredentials';

/**
 * How git signs in to a connected GitLab server (E137). The token travels in the environment of
 * the one git process that needs it: never in its arguments, never in a config file, and only for
 * a command that talks to that server.
 */

const run = promisify(execFile);
const TOKEN = 'glpat-git.token.must.not.leak';
const SERVER = { baseUrl: 'https://git.corp.example', sshHost: null };

afterEach(() => setNetworkCredentials(null));

function provider(servers = [SERVER], token: string | null = TOKEN) {
  return gitlabGitCredentials({ servers: async () => servers, tokenFor: async () => token });
}

describe('gitSubcommand', () => {
  it('finds the command behind config options', () => {
    expect(gitSubcommand(['fetch', '--all'])).toBe('fetch');
    expect(gitSubcommand(['-c', 'a=b', '-c', 'c=d', 'clone', 'x'])).toBe('clone');
    expect(gitSubcommand([])).toBeNull();
  });
});

describe('withCredentials', () => {
  it('asks for credentials only for commands that use the network', async () => {
    const asked = vi.fn(async () => ({ config: ['-c', 'x=y'], env: { A: '1' } }));
    setNetworkCredentials(asked);
    for (const args of [['status'], ['commit', '-m', 'push'], ['log'], ['remote', '-v']]) {
      expect(await withCredentials('.', args)).toEqual({ args, env: {} });
    }
    expect(asked).not.toHaveBeenCalled();
    for (const command of ['clone', 'fetch', 'pull', 'push', 'ls-remote']) {
      expect(await withCredentials('.', [command])).toEqual({
        args: ['-c', 'x=y', command],
        env: { A: '1' },
      });
    }
  });

  it('runs git without them when the lookup fails, so plain git still gets its try', async () => {
    setNetworkCredentials(async () => {
      throw new Error('vault is locked');
    });
    expect(await withCredentials('.', ['fetch'])).toEqual({ args: ['fetch'], env: {} });
  });
});

describe('the GitLab credentials', () => {
  it('cover the server a clone names, with the token in the environment only', async () => {
    const answer = await provider()('.', ['clone', 'https://git.corp.example/team/app.git', '.']);
    expect(JSON.stringify(answer.config)).not.toContain(TOKEN);
    expect(Object.values(answer.env)).toEqual([TOKEN]);
    expect(answer.config.join(' ')).toContain('credential.https://git.corp.example.helper');
  });

  it('stay out of a clone from anywhere else, over ssh or from a look-alike', async () => {
    for (const url of [
      'https://github.com/me/app',
      'git@git.corp.example:team/app.git',
      'https://git.corp.example.evil.test/team/app.git',
      'https://git.corp.example:8443/team/app.git',
      'http://git.corp.example/team/app.git',
    ]) {
      expect(await provider()('.', ['clone', url, '.']), url).toEqual({ config: [], env: {} });
    }
  });

  it('are left out while the vault is locked', async () => {
    const url = 'https://git.corp.example/team/app.git';
    expect(await provider([SERVER], null)('.', ['clone', url])).toEqual({ config: [], env: {} });
  });

  describe.skipIf(!hasGit())('with a real git', () => {
    it('follow the remotes of the repository', async () => {
      const repo = initGitRepo();
      const ask = () => provider()(repo.dir, ['fetch', '--all']);
      expect(await ask()).toEqual({ config: [], env: {} });
      await run('git', ['-C', repo.dir, 'remote', 'add', 'origin', 'https://github.com/me/app']);
      expect(await ask()).toEqual({ config: [], env: {} });
      const url = 'https://git.corp.example/team/app.git';
      await run('git', ['-C', repo.dir, 'remote', 'add', 'work', url]);
      expect(Object.values((await ask()).env)).toEqual([TOKEN]);
    });

    it('answer for the server and stay quiet for another host', async () => {
      const dir = tempDir();
      const { config, env } = await provider()('.', [
        'clone',
        'https://git.corp.example/team/app.git',
      ]);
      const fill = (url: string) =>
        new Promise<string>((resolve) => {
          const child = execFile(
            'git',
            // An empty helper first, so this computer's own credential manager stays out of it.
            ['-C', dir, '-c', 'credential.helper=', ...config, 'credential', 'fill'],
            { env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'false' } },
            (error, stdout) => resolve(error ? '' : stdout),
          );
          child.stdin?.end(`url=${url}\n\n`);
        });
      const answer = await fill('https://git.corp.example/team/app.git');
      expect(answer).toContain('username=oauth2');
      expect(answer).toContain(`password=${TOKEN}`);
      expect(await fill('https://elsewhere.example/team/app.git')).not.toContain(TOKEN);
      expect(await fill('https://git.corp.example.evil.test/a/b.git')).not.toContain(TOKEN);
    });
  });
});
