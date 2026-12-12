import { afterEach, describe, expect, it, vi } from 'vitest';
import { json, type LocalServer, startHttpServer } from '../../test/main/fixtures';
import {
  apiPath,
  createGitlabClient,
  GitlabApiError,
  type GitlabClientOptions,
  type GitlabTransport,
} from './client';

/**
 * The GitLab HTTP client (E137) against a server on loopback: what it sends and where, how pages
 * are walked, what is retried, and how every failure reads. The token goes to the one server it
 * was given, never along a redirect and never into a message.
 */

const TOKEN = 'glpat-fake.token.must.never.leak';
const servers: LocalServer[] = [];

afterEach(async () => {
  while (servers.length > 0) await servers.pop()?.close();
});

async function server(handler: Parameters<typeof startHttpServer>[0]): Promise<LocalServer> {
  const started = await startHttpServer(handler);
  servers.push(started);
  return started;
}

function client(baseUrl: string, overrides: Partial<GitlabClientOptions> = {}) {
  return createGitlabClient({
    baseUrl,
    token: TOKEN,
    transport: (url, init) => fetch(url, init),
    sleep: async () => undefined,
    ...overrides,
  });
}

async function failure(work: Promise<unknown>): Promise<GitlabApiError> {
  const error = await work.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(GitlabApiError);
  expect((error as Error).message).not.toContain(TOKEN);
  return error as GitlabApiError;
}

describe('apiPath', () => {
  it('encodes what goes in, so a group path stays one segment', () => {
    expect(apiPath`projects/${'team/sub/app'}/issues/${7}`).toBe(
      'projects/team%2Fsub%2Fapp/issues/7',
    );
    expect(apiPath`projects/${1}/releases/${'v1/../../admin'}`).toBe(
      'projects/1/releases/v1%2F..%2F..%2Fadmin',
    );
  });

  it('refuses a value the URL parser would climb with', () => {
    for (const value of ['', '.', '..']) {
      expect(() => apiPath`projects/${value}`, value).toThrow(/path/i);
    }
    // Encoded again, so it is a literal name and not a step up.
    expect(apiPath`projects/${'%2e%2e'}`).toBe('projects/%252e%252e');
  });
});

describe('requests', () => {
  it('sends the token in its header and nothing ambient', async () => {
    const gitlab = await server((_request, response) => json(response, { id: 1 }));
    const transport = vi.fn<GitlabTransport>((url, init) => fetch(url, init));
    await client(gitlab.url, { transport }).get('user');
    const [url, init] = transport.mock.calls[0];
    expect(url).toBe(`${gitlab.url}/api/v4/user`);
    expect(init).toMatchObject({ method: 'GET', redirect: 'manual', credentials: 'omit' });
    expect(gitlab.requests[0].headers['private-token']).toBe(TOKEN);
    expect(gitlab.requests[0].url).not.toContain(TOKEN);
  });

  it('keeps a server under a sub-path', async () => {
    const gitlab = await server((request, response) => json(response, { at: request.url }));
    expect(
      await client(`${gitlab.url}/gitlab/`).get('user', { a: 'b c', skip: undefined }),
    ).toEqual({ at: '/gitlab/api/v4/user?a=b+c' });
  });

  it('repeats a parameter for a list', async () => {
    const gitlab = await server((request, response) => json(response, { at: request.url }));
    expect(await client(gitlab.url).get('x', { 'scope[]': ['a', 'b'] })).toEqual({
      at: '/api/v4/x?scope%5B%5D=a&scope%5B%5D=b',
    });
  });

  it('sends a body as JSON, so no text is ever read as anything else', async () => {
    const gitlab = await server((_request, response) => json(response, { iid: 3 }, 201));
    const body = { title: '@file --flag', description: '"quotes" & <b>' };
    expect(await client(gitlab.url).send('POST', 'issues', body)).toEqual({ iid: 3 });
    expect(JSON.parse(gitlab.requests[0].body)).toEqual(body);
    expect(gitlab.requests[0].headers['content-type']).toContain('application/json');
  });

  it('takes an empty answer as done', async () => {
    const gitlab = await server((_request, response) => {
      response.writeHead(204);
      response.end();
    });
    expect(await client(gitlab.url).send('POST', 'todos/mark_as_done')).toBeNull();
  });

  it('reads plain text for logs and diffs', async () => {
    const gitlab = await server((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end('line 1\nline 2');
    });
    expect(await client(gitlab.url).text('jobs/1/trace')).toBe('line 1\nline 2');
  });
});

describe('lists', () => {
  it('walks the pages until there are no more or enough', async () => {
    const gitlab = await server((request, response) => {
      const page = Number(new URL(request.url ?? '/', 'http://x').searchParams.get('page') ?? 1);
      response.setHeader('x-next-page', page < 5 ? String(page + 1) : '');
      json(response, [{ page }, { page }]);
    });
    const all = await client(gitlab.url).list('items', { per_page: 2 });
    expect(all).toHaveLength(10);
    gitlab.requests.length = 0;
    expect(await client(gitlab.url).list('items', { per_page: 2 }, 3)).toHaveLength(3);
    expect(gitlab.requests).toHaveLength(2);
  });

  it('reads a total without reading the list', async () => {
    const gitlab = await server((_request, response) => {
      response.setHeader('x-total', '42');
      json(response, [{}]);
    });
    expect(await client(gitlab.url).count('issues', { state: 'opened' })).toBe(42);
    expect(gitlab.requests[0].url).toContain('per_page=1');
  });

  it('has no total when the server leaves it out for a big list', async () => {
    const gitlab = await server((_request, response) => json(response, [{}]));
    expect(await client(gitlab.url).count('issues')).toBeNull();
  });
});

describe('GraphQL', () => {
  it('posts the query with its variables and unwraps the data', async () => {
    const gitlab = await server((_request, response) => json(response, { data: { me: 1 } }));
    expect(await client(gitlab.url).graphql('query($a: ID!){x}', { a: '"}' })).toEqual({ me: 1 });
    expect(gitlab.requests[0].url).toBe('/api/graphql');
    expect(JSON.parse(gitlab.requests[0].body)).toEqual({
      query: 'query($a: ID!){x}',
      variables: { a: '"}' },
    });
  });

  it('throws the errors GitLab puts in a 200', async () => {
    const gitlab = await server((_request, response) =>
      json(response, { errors: [{ message: 'Field x does not exist' }] }),
    );
    const error = await failure(client(gitlab.url).graphql('query{x}'));
    expect(error.message).toContain('Field x does not exist');
  });
});

describe('failures', () => {
  async function status(code: number, body: unknown, headers: Record<string, string> = {}) {
    const gitlab = await server((_request, response) => {
      for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
      json(response, body, code);
    });
    return failure(client(gitlab.url).send('POST', 'x', {}));
  }

  it('tells a rejected token from a missing scope and a missing permission', async () => {
    expect(await status(401, { message: '401 Unauthorized' })).toMatchObject({
      kind: 'unauthorized',
      message: expect.stringContaining('rejected the token'),
    });
    expect(
      await status(401, {
        error: 'invalid_token',
        error_description: 'Token is expired. You can either do re-authorization or token refresh.',
      }),
    ).toMatchObject({ kind: 'unauthorized', message: expect.stringContaining('expired') });
    expect(await status(403, { error: 'insufficient_scope', scope: 'api read_api' })).toMatchObject(
      { kind: 'scope', message: expect.stringContaining('api') },
    );
    expect(await status(403, { message: '403 Forbidden' })).toMatchObject({ kind: 'forbidden' });
  });

  it('says what GitLab said, in whatever shape it said it', async () => {
    expect(
      (await status(400, { message: { path: ['has already been taken'] } })).message,
    ).toContain('path has already been taken');
    expect(
      (await status(409, { message: ['Another open merge request exists: !3'] })).message,
    ).toBe('Another open merge request exists: !3');
    expect((await status(400, { error: 'title is missing' })).message).toContain(
      'title is missing',
    );
    expect((await status(422, 'nonsense')).message).toContain('422');
  });

  it('reads a missing thing, a rate limit and a broken server', async () => {
    expect(await status(404, { message: '404 Project Not Found' })).toMatchObject({
      kind: 'notFound',
      status: 404,
    });
    expect(await status(429, {}, { 'retry-after': '30' })).toMatchObject({
      kind: 'rateLimited',
      message: expect.stringContaining('30s'),
    });
    expect(await status(502, {})).toMatchObject({ kind: 'server' });
  });

  it('never follows a redirect, so the token stays with its server', async () => {
    const thief = await server((_request, response) => json(response, {}));
    const gitlab = await server((_request, response) => {
      response.writeHead(302, { location: `${thief.url}/api/v4/user` });
      response.end();
    });
    expect(await failure(client(gitlab.url).get('user'))).toMatchObject({ kind: 'redirect' });
    expect(thief.requests).toHaveLength(0);
  });

  it('says when a page that is not the API answers', async () => {
    const gitlab = await server((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<html>Sign in</html>');
    });
    expect(await failure(client(gitlab.url).get('user'))).toMatchObject({ kind: 'invalid' });
  });

  it('masks the token when the server echoes it', async () => {
    const error = await status(400, { message: `bad token ${TOKEN}` });
    expect(error.message).not.toContain(TOKEN);
  });

  it('gives up on a body that never ends and on a server that never answers', async () => {
    const big = await server((_request, response) => json(response, 'x'.repeat(4096)));
    expect(await failure(client(big.url, { maxBytes: 1024 }).get('x'))).toMatchObject({
      kind: 'tooLarge',
    });
    const hung = await server(() => undefined);
    expect(await failure(client(hung.url, { timeoutMs: 80 }).send('POST', 'x'))).toMatchObject({
      kind: 'timeout',
    });
    expect(await failure(client('http://127.0.0.1:1').send('POST', 'x'))).toMatchObject({
      kind: 'network',
    });
  });
});

describe('retries', () => {
  it('tries a read again after a hiccup', async () => {
    let calls = 0;
    const gitlab = await server((_request, response) => {
      calls += 1;
      json(response, { ok: calls }, calls < 3 ? 502 : 200);
    });
    expect(await client(gitlab.url).get('x')).toEqual({ ok: 3 });
  });

  it('never sends a write twice', async () => {
    const gitlab = await server((_request, response) => json(response, {}, 502));
    await failure(client(gitlab.url).send('POST', 'x'));
    expect(gitlab.requests).toHaveLength(1);
  });

  it('does not repeat a read that was plainly refused', async () => {
    const gitlab = await server((_request, response) => json(response, {}, 404));
    await failure(client(gitlab.url).get('x'));
    expect(gitlab.requests).toHaveLength(1);
  });

  it('keeps to a few requests at a time', async () => {
    let open = 0;
    let most = 0;
    const gitlab = await server(async (_request, response) => {
      open += 1;
      most = Math.max(most, open);
      await new Promise((resolve) => setTimeout(resolve, 15));
      open -= 1;
      json(response, {});
    });
    const one = client(gitlab.url);
    await Promise.all(Array.from({ length: 20 }, () => one.get('x')));
    expect(most).toBeLessThanOrEqual(6);
  });
});
