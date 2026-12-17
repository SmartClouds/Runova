import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { type MailConnections, mailApiPath } from './connections';
import { addressLane, neverConnected, tunnelLane } from './http';
import type { StoredMailServer } from './state';
import { cleanups, connections, mailServer, problem } from './testing';

const signIn = async (mail: MailConnections) => {
  const result = await mail.signIn({
    server: null,
    url: 'mail.example.com',
    email: ' sam@example.com ',
    password: 'right',
  });
  if (!result.ok) throw new Error(result.message);
  return result.server;
};

const DOMAINS = 'GET /api/v1/admin/domains';

describe('signing in to a mail server', () => {
  it('keeps the sign-in sealed, and shows no token', async () => {
    const real = await mailServer({ [DOMAINS]: () => ({ status: 200, body: { domains: [] } }) });
    const { mail, file, changed } = connections(real);

    const server = await signIn(mail);

    expect(server).toEqual({
      id: expect.any(String),
      name: 'mail.example.com',
      url: 'https://mail.example.com',
      serverId: null,
      email: 'sam@example.com',
      signedIn: true,
    });
    expect(real.seen[0]?.json).toEqual({
      email: 'sam@example.com',
      password: 'right',
      client: 'desktop',
      deviceName: 'This computer',
    });
    expect(file()).not.toContain('refresh-1');
    expect(changed).toHaveBeenCalled();
    expect(
      await mail.request({ server: server.id, method: 'GET', path: '/api/v1/admin/domains' }),
    ).toEqual({ status: 200, body: { domains: [] } });
  });

  it('says what is wrong, next to what is wrong', async () => {
    const real = await mailServer({}, { twoFactor: true });
    const { mail } = connections(real);
    const ask = (more: object) =>
      mail.signIn({
        server: null,
        url: 'mail.example.com',
        email: 'sam@example.com',
        password: 'right',
        ...more,
      });

    expect(await ask({ url: 'http://x' })).toMatchObject({ ok: false, field: 'url' });
    expect(await ask({ password: 'wrong' })).toEqual({
      ok: false,
      field: 'password',
      message: 'The email address or the password is wrong.',
    });
    expect(await ask({})).toMatchObject({ ok: false, needsCode: true });
    expect(await ask({ password: 'wrong', code: '1' })).toMatchObject({ field: 'code' });
    expect(await ask({ code: '123456' })).toMatchObject({ ok: true });
    expect(await mail.list()).toHaveLength(1);
  });

  it('knows what is no mail server', async () => {
    const page = await mailServer({
      'POST /api/v1/auth/tokens': () => ({ status: 200, text: '<h1>Welcome</h1>' }),
    });
    expect(
      await connections(page).mail.signIn({
        server: null,
        url: 'a.com',
        email: 'a',
        password: 'b',
      }),
    ).toMatchObject({
      ok: false,
      field: 'url',
      message: expect.stringContaining('not a Runova Mail'),
    });

    const nothing = connections({ port: 1, down: () => true });
    expect(
      await nothing.mail.signIn({ server: null, url: 'a.com', email: 'a', password: 'b' }),
    ).toMatchObject({ ok: false, field: 'url', message: 'Nothing answers at this address.' });
  });

  it('signs in again to the same server without adding it twice', async () => {
    const real = await mailServer({ [DOMAINS]: () => ({ status: 200, body: 1 }) });
    const { mail, changed } = connections(real);
    const { id } = await signIn(mail);
    real.endSignIn();

    const ask = () => mail.request({ server: id, method: 'GET', path: '/api/v1/admin/domains' });
    expect(await ask()).toMatchObject({ status: 401 });
    expect((await mail.list())[0]?.signedIn).toBe(false);
    expect(changed).toHaveBeenCalledTimes(2);
    // Nobody asks the server again and again for a sign-in that is over.
    const before = real.seen.length;
    expect(await ask()).toMatchObject({ status: 401 });
    expect(real.seen).toHaveLength(before);

    expect(
      await mail.signIn({ server: id, url: '', email: 'sam@example.com', password: 'right' }),
    ).toMatchObject({ ok: true, server: { id } });
    expect(await ask()).toEqual({ status: 200, body: 1 });
    expect(await mail.list()).toHaveLength(1);
  });
});

describe('requests of the panel', () => {
  it('renews a token once for everything that waits for it', { repeats: 400 }, async () => {
    const real = await mailServer({ [DOMAINS]: () => ({ status: 200, body: 1 }) });
    const { mail } = connections(real);
    const { id } = await signIn(mail);
    real.endAccess();

    const ask = () => mail.request({ server: id, method: 'GET', path: '/api/v1/admin/domains' });
    expect(await Promise.all([ask(), ask(), ask()])).toEqual(
      Array(3).fill({ status: 200, body: 1 }),
    );
    expect(real.seen.filter(({ path }) => path.endsWith('/refresh'))).toHaveLength(1);
    // The next one uses the token that was kept.
    expect(await ask()).toEqual({ status: 200, body: 1 });
  });

  it('does not renew again for a refusal that comes back after the token was renewed', async () => {
    const real = await mailServer({ [DOMAINS]: () => ({ status: 200, body: 1 }) });
    let release: () => void = () => undefined;
    const held = new Promise<void>((done) => {
      release = done;
    });
    let sent: () => void = () => undefined;
    const lateSent = new Promise<void>((done) => {
      sent = done;
    });
    let holding = false;
    const { mail } = connections({
      ...real,
      overAddress: () => async (call) => {
        const hold = holding && call.path.endsWith('/domains');
        holding = false;
        if (hold) sent();
        const answer = await addressLane(fetch, `http://127.0.0.1:${real.port}`)(call);
        // This refusal of the old token is slow, and lands after the others renewed it.
        if (hold) await held;
        return answer;
      },
    });
    const { id } = await signIn(mail);
    real.endAccess();

    const ask = () => mail.request({ server: id, method: 'GET', path: '/api/v1/admin/domains' });
    holding = true;
    const late = ask();
    await lateSent;
    expect(await Promise.all([ask(), ask()])).toEqual(Array(2).fill({ status: 200, body: 1 }));
    release();
    expect(await late).toEqual({ status: 200, body: 1 });
    expect(real.seen.filter(({ path }) => path.endsWith('/refresh'))).toHaveLength(1);
  });

  it('hands a refusal on as it is, and keeps the sign-in after a wrong password', async () => {
    const real = await mailServer({
      'POST /api/v1/auth/step-up': () => problem('bad-credentials', 401, 'Wrong.'),
      'POST /api/v1/admin/domains': () => problem('in-use', 409),
    });
    const { mail } = connections(real);
    const { id } = await signIn(mail);
    const ask = (path: string) =>
      mail.request({ server: id, method: 'POST', path, json: { a: 1 } });

    expect(await ask('/api/v1/auth/step-up')).toEqual(problem('bad-credentials', 401, 'Wrong.'));
    expect(await ask('/api/v1/admin/domains')).toEqual(problem('in-use', 409));
    expect(real.seen.some(({ path }) => path.endsWith('/refresh'))).toBe(false);
    expect(real.seen.at(-1)?.json).toEqual({ a: 1 });
  });

  it.each([
    '/api/v1/auth/tokens',
    '/api/v1/auth/refresh',
    '/api/v1/auth/sign-out',
    '/api/v1/setup',
    '/api/v1/setup/restore',
    '/api/v1/../../etc',
    '/api/v1/%2e%2e/x',
    '/api/v1/a//b',
    '/api/v1\\..\\x',
    '/hooks/1',
    '/ingest',
    '//evil.example/api/v1/me',
    'https://evil.example/api/v1/me',
    '/api/v1/me#x',
    '/api/v1/',
    5,
    null,
  ])('never asks for %s', (path) => {
    expect(() => mailApiPath(path)).toThrow('not an address of the mail server');
  });

  it('takes an address with a search in it', () => {
    const path = '/api/v1/admin/people?search=a%26b%3Dc+%231&limit=50';
    expect(mailApiPath(path)).toBe(path);
    expect(mailApiPath('/api/v1/admin/backups/runova-mail-20261213.rmb')).toContain('.rmb');
  });

  it('refuses another method, another server and nonsense', async () => {
    const { mail } = connections({ port: 1 });
    const path = '/api/v1/me';
    await expect(mail.request(null)).rejects.toThrow('not a mail server');
    await expect(mail.request({ server: 'x', method: 'TRACE', path })).rejects.toThrow(
      'does not do',
    );
    await expect(mail.request({ server: 'x', method: 'GET', path })).rejects.toThrow(
      'not connected',
    );
    await expect(
      mail.request({ server: 'x', method: 'POST', path, saveAs: 'a' }),
    ).rejects.toThrow();
  });
});

describe('the way to a mail server', () => {
  async function onServer(down: () => boolean, answers = {}) {
    const real = await mailServer({ [DOMAINS]: () => ({ status: 200, body: 1 }), ...answers });
    let now = Date.now();
    const made = connections({ port: real.port, down, now: () => now });
    const server: StoredMailServer = {
      id: '11111111-1111-4111-8111-111111111111',
      url: 'https://mail.example.com',
      serverId: 'web-1',
      port: 8480,
      label: 'Web 1',
      email: 'sam@example.com',
      refresh: null,
      cloudflare: { accountId: 'home', tokenId: 'token-1' },
    };
    return {
      ...made,
      real,
      server,
      later: (ms: number) => {
        now += ms;
      },
    };
  }

  it('is SSH while there is no address', async () => {
    const { mail, server, ways } = await onServer(() => false);
    await mail.takeTokens({ ...server, url: null }, { password: 'right' });
    expect(ways).toEqual(['ssh web-1:8480 POST /api/v1/auth/tokens']);
    expect((await mail.list())[0]?.name).toBe('Web 1');
  });

  it('is SSH while the address does not answer, and the address again after a while', async () => {
    let down = true;
    const { mail, server, ways, later } = await onServer(() => down);
    await mail.takeTokens(server, { password: 'right' });
    const ask = () =>
      mail.request({ server: server.id, method: 'GET', path: '/api/v1/admin/domains' });
    expect(await ask()).toEqual({ status: 200, body: 1 });
    expect(ways.map((way) => way.split(' ')[0])).toEqual(['address', 'ssh', 'ssh']);

    down = false;
    later(61_000);
    await ask();
    expect(ways.at(-1)).toBe('address GET /api/v1/admin/domains');
  });

  it('follows the address the server gets, and gives its Cloudflare token back', async () => {
    let address: { url: string } | null = { url: 'https://post.example.com' };
    const left = vi.fn(async () => {
      throw new Error('Cloudflare is down.');
    });
    const real = await mailServer({
      'GET /api/v1/admin/cloudflare': () => ({ status: 200, body: { connected: true, address } }),
      'DELETE /api/v1/admin/cloudflare/token': () => ({ status: 204 }),
    });
    const { server } = await onServer(() => false);
    const { mail, changed } = connections({ port: real.port, cloudflareLeft: left });
    await mail.takeTokens(server, { password: 'right' });
    changed.mockClear();
    const ask = (method: string, path: string) =>
      mail.request({ server: server.id, method, path: `/api/v1/admin/cloudflare${path}` });

    await ask('GET', '');
    expect((await mail.list())[0]?.url).toBe('https://post.example.com');
    await ask('GET', '');
    expect(changed).toHaveBeenCalledTimes(1);
    address = { url: 'http://elsewhere.example' };
    await ask('GET', '');
    expect((await mail.list())[0]).toMatchObject({ url: null, name: 'Web 1' });

    expect(await ask('DELETE', '/token')).toMatchObject({ status: 204 });
    expect(await ask('DELETE', '/token')).toMatchObject({ status: 204 });
    expect(left).toHaveBeenCalledTimes(1);
    expect(left).toHaveBeenCalledWith(
      expect.objectContaining({ cloudflare: { accountId: 'home', tokenId: 'token-1' } }),
    );
  });

  it('does nothing twice when an answer got lost', async () => {
    const real = await mailServer();
    const lost = vi.fn(async () => {
      throw new Error('socket hang up');
    });
    const { mail, state } = connections({ port: real.port, overAddress: () => lost });
    const { server } = await onServer(() => false);
    await state.save(server);

    await expect(
      mail.reach(server, { method: 'POST', path: '/api/v1/admin/domains', json: {} }),
    ).rejects.toThrow('hang up');
    expect(lost).toHaveBeenCalledTimes(1);
    expect(real.seen).toHaveLength(0);
    // Reading twice does no harm.
    expect(
      (await mail.reach(server, { method: 'GET', path: '/api/v1/admin/domains' })).status,
    ).toBe(404);
  });

  it('goes around a page of Cloudflare, but not around the server', async () => {
    const real = await mailServer({ [DOMAINS]: () => ({ status: 200, body: 1 }) });
    const { server } = await onServer(() => false);
    const answer = (status: number, type: string) => async () =>
      new Response('x', { status, headers: { 'content-type': type } });
    const through = async (status: number, type: string, method = 'GET') => {
      const { mail, ways } = connections({
        port: real.port,
        overAddress: () => answer(status, type),
      });
      await mail.reach(server, { method, path: '/api/v1/admin/domains' });
      return ways.length === 1;
    };

    expect(await through(530, 'text/html')).toBe(true);
    expect(await through(530, 'text/html', 'POST')).toBe(true);
    expect(await through(502, 'text/html')).toBe(true);
    expect(await through(502, 'text/html', 'POST')).toBe(false);
    expect(await through(503, 'application/problem+json')).toBe(false);
  });

  it('tells the problem of the address when SSH does not help either', async () => {
    const { server } = await onServer(() => false);
    const { mail } = connections({
      port: 1,
      down: () => true,
      overSsh: () => async () => {
        throw new Error('No way in.');
      },
    });
    const failed = mail.reach(server, { method: 'GET', path: '/api/v1/me' });
    await expect(failed).rejects.toThrow('fetch failed');
  });

  it('sees through the causes of a failed connection', () => {
    const cause = Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' });
    expect(neverConnected(new TypeError('fetch failed', { cause }))).toBe(true);
    expect(neverConnected(new Error('net::ERR_NAME_NOT_RESOLVED'))).toBe(true);
    expect(neverConnected(new Error('socket hang up'))).toBe(false);
    expect(neverConnected('text')).toBe(false);
  });

  it('gives up on SSH when nothing comes', async () => {
    const silent = createServer(() => undefined);
    await new Promise<void>((ready) => silent.listen(0, '127.0.0.1', ready));
    cleanups.push(() => {
      silent.closeAllConnections();
      silent.close();
    });
    const { port } = silent.address() as AddressInfo;
    const lane = tunnelLane(async () => connect(port, '127.0.0.1'), port);
    const call = { method: 'GET', path: '/', headers: {}, timeoutMs: 60 };
    await expect(lane(call)).rejects.toThrow('did not answer in time');
    const refused = tunnelLane(() => Promise.reject(new Error('No tunnel.')), port);
    await expect(refused(call)).rejects.toThrow('No tunnel.');
  });
});

describe('files and leaving', () => {
  const FILE = '/api/v1/admin/backups/a.rmb';

  it('saves a file whole, or not at all', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'runova-mail-'));
    cleanups.push(() => rm(folder, { recursive: true, force: true }));
    const real = await mailServer({
      [`GET ${FILE}`]: () => ({ status: 200, text: 'backup' }),
      'GET /api/v1/admin/backups/key': () => problem('step-up-required', 403),
    });
    const asked: string[] = [];
    let where: string | null = join(folder, 'mine.rmb');
    const { mail } = connections({
      port: real.port,
      askWhere: async (name) => {
        asked.push(name);
        return where;
      },
    });
    const { id } = await signIn(mail);
    const save = (path: string, saveAs: string) =>
      mail.request({ server: id, method: 'GET', path, saveAs });

    expect(await save(FILE, '../..\\evil name.rmb')).toEqual({ status: 204, body: undefined });
    expect(asked).toEqual(['_.._evil_name.rmb']);
    expect(await readFile(join(folder, 'mine.rmb'), 'utf8')).toBe('backup');
    expect(await save('/api/v1/admin/backups/key', 'k')).toMatchObject({ status: 403 });
    expect(asked).toHaveLength(1);

    where = null;
    expect(await save(FILE, 'a')).toEqual({ status: 204, body: undefined });
    where = join(folder, 'no such folder', 'a.rmb');
    await expect(save(FILE, 'a')).rejects.toThrow();
    expect(await readdir(folder)).toEqual(['mine.rmb']);
  });

  it('signs out there and forgets it here, also when it is gone', async () => {
    const real = await mailServer({ 'POST /api/v1/auth/sign-out': () => ({ status: 204 }) });
    let down = false;
    const { mail } = connections({ port: real.port, down: () => down });

    await mail.remove((await signIn(mail)).id);
    expect(real.seen.at(-1)).toMatchObject({ path: '/api/v1/auth/sign-out', token: 'access-1' });
    expect(await mail.list()).toEqual([]);

    const { id } = await signIn(mail);
    down = true;
    await mail.remove(id);
    expect(await mail.list()).toEqual([]);
  });
});
