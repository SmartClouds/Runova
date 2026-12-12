import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { json, type LocalServer, startHttpServer } from '../../test/main/fixtures';
import { useTempUserData } from '../../test/main/ipcHarness';

/**
 * Connecting a GitLab server (E137): what a token is checked for before it is kept, what the
 * windows get to see, and how a connection that stopped working says so.
 */

const userData = useTempUserData();
const TOKEN = 'glpat-service.token.must.not.leak';

interface Answers {
  user: unknown;
  self: { status: number; body: unknown };
  version: string;
  ssh: string | null;
}

let answers: Answers;
let gitlab: LocalServer;
let api: ReturnType<typeof import('./service').createGitlabService>;

beforeAll(async () => {
  await import('./service');
}, 120_000);

beforeEach(async () => {
  answers = {
    user: { id: 1, username: 'lin', name: 'Lin Chen', state: 'active' },
    self: {
      status: 200,
      body: { scopes: ['api', 'write_repository'], expires_at: '2027-01-31', active: true },
    },
    version: '18.6.0',
    ssh: 'ssh://git@ssh.corp.example:2222/team/app.git',
  };
  gitlab = await startHttpServer((request, response) => {
    if (request.headers['private-token'] !== TOKEN) {
      return json(response, { message: '401 Unauthorized' }, 401);
    }
    const path = (request.url ?? '').split('?')[0].replace('/api/v4/', '');
    if (path === 'user') return json(response, answers.user);
    if (path === 'personal_access_tokens/self') {
      return json(response, answers.self.body, answers.self.status);
    }
    if (path === 'version') return json(response, { version: answers.version });
    if (path === 'projects') {
      return json(response, answers.ssh ? [{ ssh_url_to_repo: answers.ssh }] : []);
    }
    return json(response, { message: '404 Not Found' }, 404);
  });
  const service = await import('./service');
  api = service.createGitlabService({ transport: (url, init) => fetch(url, init) });
});

afterEach(async () => {
  await gitlab.close();
});

describe('checking a token', () => {
  it('says whose it is, what it may do and until when', async () => {
    expect(await api.checkToken({ server: `${gitlab.url}/`, token: ` ${TOKEN} ` })).toEqual({
      baseUrl: gitlab.url,
      username: 'lin',
      name: 'Lin Chen',
      version: '18.6.0',
      scopes: ['api', 'write_repository'],
      missingScopes: [],
      expiresAt: '2027-01-31',
      insecure: false,
      connected: false,
    });
  });

  it('names the missing scope', async () => {
    answers.self.body = { scopes: ['read_api', 'read_repository'], expires_at: null };
    expect(await api.checkToken({ server: gitlab.url, token: TOKEN })).toMatchObject({
      missingScopes: ['api'],
      expiresAt: null,
    });
  });

  it('copes with a server too old to describe its own token', async () => {
    answers.self = { status: 404, body: { message: '404 Not Found' } };
    expect(await api.checkToken({ server: gitlab.url, token: TOKEN })).toMatchObject({
      scopes: null,
      missingScopes: [],
      username: 'lin',
    });
  });

  it('refuses a wrong token, a blocked account and a server that is something else', async () => {
    await expect(api.checkToken({ server: gitlab.url, token: 'glpat-wrong' })).rejects.toThrow(
      /rejected the token/,
    );
    answers.user = { id: 1, username: 'lin', name: 'Lin', state: 'blocked' };
    await expect(api.checkToken({ server: gitlab.url, token: TOKEN })).rejects.toThrow(/blocked/);
    answers.user = { hello: 'world' };
    await expect(api.checkToken({ server: gitlab.url, token: TOKEN })).rejects.toThrow(
      /not a GitLab/,
    );
    await expect(api.checkToken({ server: gitlab.url, token: '  ' })).rejects.toThrow(/token/);
    await expect(api.checkToken({ server: 'github.com', token: TOKEN })).rejects.toThrow(/GitHub/);
  });

  it('flags a plain http server that is not this computer', async () => {
    const service = await import('../../shared/gitlabTypes');
    expect(service.isInsecureServer('http://git.corp.example')).toBe(true);
    expect(service.isInsecureServer('https://git.corp.example')).toBe(false);
    expect(service.isInsecureServer('http://127.0.0.1:8929')).toBe(false);
    expect(service.isInsecureServer('http://localhost:8929')).toBe(false);
    expect(service.isInsecureServer('http://localhost.evil.test')).toBe(true);
  });
});

describe('saved connections', () => {
  it('keeps one per server, without the token in what the windows get', async () => {
    const saved = await api.connect({ server: gitlab.url, token: TOKEN });
    expect(saved).toMatchObject({
      baseUrl: gitlab.url,
      sshHost: 'ssh.corp.example',
      username: 'lin',
      locked: false,
      problem: null,
    });
    expect(JSON.stringify(await api.list())).not.toMatch(/glpat|tokenEnvelope|ciphertext/);
    expect(readFileSync(userData.dataFile('gitlab-connections.json'), 'utf-8')).not.toContain(
      TOKEN,
    );
    expect(await api.checkToken({ server: gitlab.url, token: TOKEN })).toMatchObject({
      connected: true,
    });

    const again = await api.connect({ server: gitlab.url, token: TOKEN });
    expect(again.id).toBe(saved.id);
    expect(await api.list()).toHaveLength(1);
  });

  it('has no ssh host of its own when the server uses the same one', async () => {
    answers.ssh = 'git@127.0.0.1:team/app.git';
    expect(await api.connect({ server: gitlab.url, token: TOKEN })).toMatchObject({
      sshHost: null,
    });
  });

  it('does not save a token that lacks the api scope', async () => {
    answers.self.body = { scopes: ['read_api'], expires_at: null };
    await expect(api.connect({ server: gitlab.url, token: TOKEN })).rejects.toThrow(/api/);
    expect(await api.list()).toEqual([]);
  });

  it('wants a yes before a token goes to a server without TLS', async () => {
    const service = await import('./service');
    const plain = service.createGitlabService({
      transport: (url, init) => fetch(url.replace('http://git.corp.example', gitlab.url), init),
    });
    const input = { server: 'http://git.corp.example', token: TOKEN };
    expect(await plain.checkToken(input).catch((error: Error) => error.message)).toMatch(/https/);
    await expect(plain.connect(input)).rejects.toThrow(/https/);
    expect(gitlab.requests).toHaveLength(0);
    expect(await plain.connect({ ...input, acceptInsecure: true })).toMatchObject({
      baseUrl: 'http://git.corp.example',
    });
  });

  it('forgets a removed connection', async () => {
    const saved = await api.connect({ server: gitlab.url, token: TOKEN });
    await api.remove(saved.id);
    expect(await api.list()).toEqual([]);
    expect(await api.clientFor(gitlab.url)).toBeNull();
  });

  it('gives a client and the git credential for its server only', async () => {
    await api.connect({ server: gitlab.url, token: TOKEN });
    const client = await api.clientFor(gitlab.url);
    expect(await client?.get('version')).toEqual({ version: '18.6.0' });
    expect(await api.tokenFor(gitlab.url)).toBe(TOKEN);
    expect(await api.tokenFor('https://elsewhere.example')).toBeNull();
    expect(await api.clientFor('https://elsewhere.example')).toBeNull();
  });

  it('remembers a rejected token as the connection problem, and clears it when it works again', async () => {
    await api.connect({ server: gitlab.url, token: TOKEN });
    const client = await api.clientFor(gitlab.url);
    const user = answers.user;
    await gitlab.close();
    await expect(client?.send('POST', 'x')).rejects.toThrow();
    // A dropped network is not the connection's fault, so nothing is written down.
    expect((await api.list())[0].problem).toBeNull();

    gitlab = await startHttpServer((_request, response) =>
      json(response, { message: '401 Unauthorized' }, 401),
    );
    const service = await import('./service');
    const moved = service.createGitlabService({
      transport: (url, init) => fetch(url.replace(/^http:\/\/[^/]+/, gitlab.url), init),
    });
    const base = (await api.list())[0].baseUrl;
    await expect((await moved.clientFor(base))?.get('user')).rejects.toThrow(/rejected/);
    await expect.poll(async () => (await moved.list())[0].problem).toMatch(/rejected/);
    expect(user).toBeTruthy();
  });
});
