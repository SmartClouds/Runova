import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountApiError } from '../account/client';
import { boardPath, createBoards, fileNameFrom } from './service';

let folder = '';
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'runova-boards-'));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

function setup(answer: (path: string, init: RequestInit) => Response | Promise<Response>) {
  const seen: { path: string; init: RequestInit }[] = [];
  const boards = createBoards({
    send: async (path, init) => {
      seen.push({ path, init });
      return answer(path, init);
    },
    askWhere: async (name) => join(folder, name),
  });
  return { boards, seen };
}

describe('the gate', () => {
  it.each([
    '/boards',
    '/boards?state=closed',
    '/boards/12/changes?since=4',
    '/cards?q=label%3A%22a%20b%22&page=1',
    '/board-lists/3/cards',
    '/card-comments/3/reactions/heart',
    '/accounts/me/assignments',
    '/accounts/me/board-order',
    '/teams',
    '/teams/4/members',
  ])('lets %s through', (path) => {
    expect(boardPath(path)).toBe(path);
  });

  it.each([
    '/accounts/me',
    '/accounts/me/sessions',
    '/sessions/current',
    '/device-tokens',
    '/teams/4',
    '/teams/4/invitations',
    '/sync-scopes/1/records',
    '/shared-boards/abc',
    '/boards/../accounts/me',
    '/boards/%2e%2e/accounts/me',
    '/boards/..%2faccounts/me',
    '/boards//evil.test',
    '//evil.test/boards',
    'https://evil.test/boards',
    '/boards\\..\\accounts',
    '/boards/1#/../accounts',
    '/boards@evil.test',
    '/boards/1?a=b\r\nX-Evil: 1',
    '/boardsx/1',
    'boards',
    '',
    undefined,
    { toString: () => '/boards' },
  ])('stops %j', async (path) => {
    expect(() => boardPath(path)).toThrow();
    const { boards, seen } = setup(() => Response.json({}));
    const answer = await boards.request({ path });
    expect(answer).toMatchObject({ ok: false, problem: { status: 0, type: 'local' } });
    expect(seen).toEqual([]);
  });

  it('only reads what is not about boards', async () => {
    const { boards, seen } = setup(() => Response.json({}));
    expect(await boards.request({ path: '/teams', method: 'POST', body: {} })).toMatchObject({
      ok: false,
    });
    expect(await boards.request({ path: '/teams/4/members', method: 'DELETE' })).toMatchObject({
      ok: false,
    });
    expect(await boards.request({ path: '/boards/1', method: 'TRACE' })).toMatchObject({
      ok: false,
    });
    expect(seen).toEqual([]);
  });
});

describe('a request', () => {
  it('hands on the body, the version it was made against, and the answer with its own', async () => {
    const { boards, seen } = setup(() => Response.json({ id: 1 }, { headers: { etag: '"5"' } }));
    expect(
      await boards.request({
        path: '/cards/1',
        method: 'PATCH',
        body: { title: 'A' },
        ifMatch: '"4"',
      }),
    ).toEqual({ ok: true, value: { id: 1 }, etag: '"5"' });
    expect(seen[0]?.path).toBe('/cards/1');
    expect(seen[0]?.init).toMatchObject({ method: 'PATCH', body: '{"title":"A"}' });
    expect(new Headers(seen[0]?.init.headers).get('if-match')).toBe('"4"');
  });

  it('answers nothing as null', async () => {
    const { boards } = setup(() => new Response(null, { status: 204 }));
    expect(await boards.request({ path: '/cards/1', method: 'DELETE' })).toEqual({
      ok: true,
      value: null,
      etag: null,
    });
  });

  it('says what the server said, as the website reads it', async () => {
    const { boards } = setup(() =>
      Response.json(
        {
          type: 'https://runovahq.com/problems/version-conflict',
          title: 'It changed',
          detail: 'Somebody was faster.',
          errors: { title: ['Too long.', 3] },
          currentVersion: '9',
        },
        { status: 412 },
      ),
    );
    expect(await boards.request({ path: '/cards/1', method: 'PATCH', body: {} })).toEqual({
      ok: false,
      problem: {
        status: 412,
        type: 'version-conflict',
        title: 'It changed',
        detail: 'Somebody was faster.',
        errors: { title: ['Too long.'] },
        currentVersion: '9',
      },
    });
  });

  it('never throws: without a connection, signed out, or with an answer that is no JSON', async () => {
    const down = setup(() => Promise.reject(new TypeError('fetch failed')));
    expect(await down.boards.request({ path: '/boards' })).toMatchObject({
      ok: false,
      problem: { status: 0, type: 'network' },
    });
    const out = setup(() =>
      Promise.reject(
        new AccountApiError({ status: 401, type: 'unauthorized', detail: 'Sign in again.' }),
      ),
    );
    expect(await out.boards.request({ path: '/boards' })).toMatchObject({
      ok: false,
      problem: { status: 401, detail: 'Sign in again.' },
    });
    const odd = setup(() => new Response('<html>', { status: 200 }));
    expect(await odd.boards.request({ path: '/boards' })).toMatchObject({ ok: false });
    const proxy = setup(() => new Response('<html>', { status: 502, statusText: 'Bad Gateway' }));
    expect(await proxy.boards.request({ path: '/boards' })).toMatchObject({
      ok: false,
      problem: { status: 502, title: 'Bad Gateway' },
    });
  });
});

describe('a file', () => {
  const bytes = new TextEncoder().encode('hello').buffer as ArrayBuffer;

  it('goes up as a form, with its name', async () => {
    const { boards, seen } = setup(() => Response.json({ id: 7 }, { status: 201 }));
    const file = { path: '/cards/1/files', method: 'POST', name: 'a "b".txt', type: 'text/plain' };
    expect(await boards.upload({ ...file, bytes })).toMatchObject({ ok: true, value: { id: 7 } });
    const body = seen[0]?.init.body as FormData;
    const sent = body.get('file') as File;
    expect(sent.name).toBe('a "b".txt');
    expect(await sent.text()).toBe('hello');
  });

  it('only goes where files go, and not past the limit', async () => {
    const { boards, seen } = setup(() => Response.json({}));
    const file = { method: 'POST', name: 'a', type: '', bytes };
    expect(await boards.upload({ ...file, path: '/boards' })).toMatchObject({ ok: false });
    expect(await boards.upload({ ...file, path: '/cards/1' })).toMatchObject({ ok: false });
    expect(
      await boards.upload({
        ...file,
        path: '/cards/1/files',
        bytes: new ArrayBuffer(25 * 1024 * 1024 + 1),
      }),
    ).toMatchObject({ ok: false, problem: { detail: expect.stringContaining('25 MB') } });
    expect(await boards.upload({ ...file, path: '/cards/1/files', bytes: 'hello' })).toMatchObject({
      ok: false,
    });
    expect(seen).toEqual([]);
  });

  it('comes down to where the person says', async () => {
    const { boards, seen } = setup(() => new Response('a,b'));
    const answer = await boards.download({ path: '/boards/1/exports/csv', name: 'Launch.csv' });
    expect(answer).toEqual({
      ok: true,
      value: { path: join(folder, 'Launch.csv') },
      etag: null,
    });
    expect(await readFile(join(folder, 'Launch.csv'), 'utf-8')).toBe('a,b');
    expect(seen[0]?.path).toBe('/boards/1/exports/csv');
  });

  it('is not read when nobody picked a place, and leaves nothing behind when it fails', async () => {
    const askWhere = vi.fn(async () => null as string | null);
    const send = vi.fn(async () => new Response('x'));
    const boards = createBoards({ send, askWhere });
    expect(await boards.download({ path: '/card-attachments/3/downloads', name: 'a.pdf' })).toEqual(
      { ok: true, value: null, etag: null },
    );
    expect(send).not.toHaveBeenCalled();

    const broken = setup(() => Response.json({ detail: 'Gone.' }, { status: 404 }));
    expect(
      await broken.boards.download({ path: '/card-attachments/3/downloads', name: 'a.pdf' }),
    ).toMatchObject({ ok: false, problem: { status: 404, detail: 'Gone.' } });
    await expect(readFile(join(folder, 'a.pdf'))).rejects.toThrow();
    expect(await broken.boards.download({ path: '/boards/1', name: 'a.json' })).toMatchObject({
      ok: false,
      problem: { type: 'local' },
    });
  });

  it('gets a name that is only a name', () => {
    expect(fileNameFrom('../../evil.exe')).toBe('evil.exe');
    expect(fileNameFrom('C:\\Windows\\a.txt')).toBe('a.txt');
    expect(fileNameFrom('a:b*c?.csv')).toBe('a_b_c_.csv');
    expect(fileNameFrom('con.txt')).toBe('_con.txt');
    expect(fileNameFrom(' .. ')).toBe('file');
    expect(fileNameFrom(`${'x'.repeat(300)}.csv`)).toHaveLength(150);
    expect(fileNameFrom(`${'x'.repeat(300)}.csv`).endsWith('.csv')).toBe(true);
    expect(fileNameFrom(undefined)).toBe('file');
  });
});

describe('a picture', () => {
  const picture = (type = 'image/webp') =>
    new Response('pixels', { headers: { 'content-type': type } });

  it('is read with the account, by the app’s own scheme', async () => {
    const { boards, seen } = setup(() => picture());
    const answer = await boards.picture('board-file://api/card-attachments/12/previews');
    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-type')).toBe('image/webp');
    expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await answer.text()).toBe('pixels');
    await boards.picture('board-file://api/boards/3/backgrounds/current?v=8');
    expect(seen.map((each) => each.path)).toEqual([
      '/card-attachments/12/previews',
      '/boards/3/backgrounds/current?v=8',
    ]);
  });

  it.each([
    'board-file://api/boards/3',
    'board-file://api/accounts/me',
    'board-file://api/boards/3/backgrounds/../../../accounts/me',
    'board-file://api/card-attachments/12/downloads',
    'board-file://elsewhere/card-attachments/12/previews',
    'nonsense',
  ])('is nothing at %s', async (url) => {
    const { boards, seen } = setup(() => picture());
    expect((await boards.picture(url)).status).toBe(404);
    expect(seen).toEqual([]);
  });

  it('is only ever a picture', async () => {
    for (const type of ['text/html', 'image/svg+xml', '']) {
      const { boards } = setup(() => picture(type));
      expect((await boards.picture('board-file://api/card-attachments/1/previews')).status).toBe(
        404,
      );
    }
    const { boards } = setup(() => Promise.reject(new TypeError('fetch failed')));
    expect((await boards.picture('board-file://api/card-attachments/1/previews')).status).toBe(404);
  });
});
