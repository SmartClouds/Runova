import { createServer, type IncomingMessage, type Server } from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { afterEach, type Mock, vi } from 'vitest';
import type { SecretEnvelope } from '../../shared/apiTypes';
import { MailConnections, type MailConnectionsDeps } from './connections';
import { addressLane, tunnelLane } from './http';
import { MailState } from './state';

export const problem = (slug: string, status: number, detail = 'In its own words.') => ({
  status,
  body: { type: `https://runovahq.com/problems/${slug}`, detail },
});

export interface Seen {
  method: string;
  path: string;
  token: string | undefined;
  json: unknown;
}

/** Runs after the test, last one first. */
export const cleanups: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

export type Answers = Partial<
  Record<string, (seen: Seen) => { status: number; body?: unknown; text?: string }>
>;

const OPEN = new Set(['GET /api/v1/health', 'POST /api/v1/setup']);

/** A mail server on this computer, with sign-ins whose tokens work once, as the real one's do. */
export async function mailServer(answers: Answers = {}, options: { twoFactor?: boolean } = {}) {
  const seen: Seen[] = [];
  let count = 0;
  let refresh = '';
  let access = '';
  const issue = () => {
    count += 1;
    refresh = `refresh-${count}`;
    access = `access-${count}`;
    return {
      status: 200,
      body: { accessToken: access, refreshToken: refresh, expiresAt: Date.now() + 900_000 },
    };
  };
  const own: Answers = {
    'POST /api/v1/auth/tokens': ({ json }) => {
      const { password, code, email } = json as Record<string, string>;
      if (password !== 'right' || email !== 'sam@example.com')
        return problem('bad-credentials', 401, 'The email address or the password is wrong.');
      return code === undefined && options.twoFactor
        ? problem('two-factor-required', 401)
        : issue();
    },
    'POST /api/v1/auth/refresh': ({ json }) =>
      (json as { refreshToken: string }).refreshToken === refresh
        ? issue()
        : problem('unauthorized', 401),
  };
  const server: Server = createServer(async (request: IncomingMessage, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    const now: Seen = {
      method: request.method ?? '',
      path: request.url ?? '',
      token: request.headers.authorization?.replace('Bearer ', ''),
      json: text ? JSON.parse(text) : undefined,
    };
    seen.push(now);
    const route = `${now.method} ${now.path.split('?')[0]}`;
    const answer = answers[route] ?? own[route];
    const made =
      !answer || (!own[route] && !OPEN.has(route) && now.token !== access)
        ? problem(answer ? 'unauthorized' : 'not-found', answer ? 401 : 404)
        : answer(now);
    response.writeHead(made.status, {
      'content-type': 'text' in made ? 'text/html' : 'application/json',
    });
    response.end(
      'text' in made ? made.text : made.body === undefined ? '' : JSON.stringify(made.body),
    );
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  cleanups.push(() => new Promise((done) => server.close(done)));
  return {
    seen,
    port: (server.address() as AddressInfo).port,
    endAccess: () => {
      access = 'gone';
    },
    endSignIn: () => {
      access = 'gone';
      refresh = 'gone';
    },
  };
}

export const seal = async (text: string): Promise<SecretEnvelope> => ({
  mode: 'safeStorage',
  ciphertext: Buffer.from(text).toString('base64'),
});

export function connections(
  more: Partial<MailConnectionsDeps> & { port: number; down?: () => boolean },
) {
  let file: unknown = null;
  const state = new MailState({
    read: async () => structuredClone(file),
    write: async (value) => {
      file = structuredClone(value);
    },
  });
  const ways: string[] = [];
  const changed: Mock<() => void> = vi.fn();
  const mail = new MailConnections({
    state,
    seal,
    unseal: async ({ ciphertext }) => Buffer.from(ciphertext, 'base64').toString('utf8'),
    overAddress: () => async (call) => {
      ways.push(`address ${call.method} ${call.path}`);
      if (more.down?.()) throw Object.assign(new Error('fetch failed'), { code: 'ECONNREFUSED' });
      return addressLane(fetch, `http://127.0.0.1:${more.port}`)(call);
    },
    overSsh: (serverId, port) => async (call) => {
      ways.push(`ssh ${serverId}:${port} ${call.method} ${call.path}`);
      return tunnelLane(async () => connect(more.port, '127.0.0.1'), port)(call);
    },
    deviceName: () => 'This computer',
    changed,
    ...more,
  });
  return { mail, state, ways, changed, file: () => JSON.stringify(file) };
}
