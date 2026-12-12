import { redactHealthText } from '@runova/core';
import { BodyTooLargeError, networkFailure, readCapped } from '../network/requestFailure';

/**
 * GitLab's REST (v4) and GraphQL APIs over HTTP (E137), nothing more: it sends the token, reads
 * the answer back, walks pages and turns every way a call can fail into a sentence for the user.
 * What the answers mean is up to the modules in `forge/gitlab/`.
 *
 * The token goes in one header to the one server it was given. A redirect is refused rather than
 * followed, so the token never reaches another address, and every message that leaves here has it
 * masked. Text a person typed only ever travels in a JSON body or an encoded path.
 *
 * The transport is injected, as in errorTracking/sentryClient.ts: the app passes Electron's
 * net.fetch, which honours the system proxy and certificate store, and the tests pass Node's.
 */

export type GitlabTransport = (url: string, init: RequestInit) => Promise<Response>;

export interface GitlabClientOptions {
  /** The server's web address. A path in it is kept. */
  baseUrl: string;
  token: string;
  transport: GitlabTransport;
  timeoutMs?: number;
  maxBytes?: number;
  sleep?: (ms: number) => Promise<void>;
}

export type GitlabErrorKind =
  | 'unauthorized'
  | 'scope'
  | 'forbidden'
  | 'notFound'
  | 'rateLimited'
  | 'server'
  | 'http'
  | 'invalid'
  | 'tooLarge'
  | 'redirect'
  | 'timeout'
  | 'network';

/** A call that did not work, with a message that is safe to show. */
export class GitlabApiError extends Error {
  readonly kind: GitlabErrorKind;
  /** The HTTP status, or null when there was no answer. */
  readonly status: number | null;

  constructor(kind: GitlabErrorKind, message: string, status: number | null = null) {
    super(message);
    this.name = 'GitlabApiError';
    this.kind = kind;
    this.status = status;
  }
}

export type GitlabParams = Record<
  string,
  string | number | boolean | readonly string[] | null | undefined
>;

export interface GitlabClient {
  readonly baseUrl: string;
  get<T>(path: string, params?: GitlabParams): Promise<T>;
  /** Walks the pages of a list, up to `limit` items. */
  list<T>(path: string, params?: GitlabParams, limit?: number): Promise<T[]>;
  /** How many items a list has, or null when GitLab leaves the total out. */
  count(path: string, params?: GitlabParams): Promise<number | null>;
  text(path: string, params?: GitlabParams): Promise<string>;
  /** A write. Never repeated, whatever happens. An empty answer gives null. */
  send<T>(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T | null>;
  graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T>;
}

const TIMEOUT_MS = 30_000;
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_CONCURRENT = 6;
const PER_PAGE = 100;
const MAX_ITEMS = 1000;
/** Waits between tries of a read. A write is never sent twice. */
const RETRY_DELAYS_MS = [400, 1200];
const RETRYABLE: ReadonlySet<GitlabErrorKind> = new Set(['server', 'timeout', 'network']);

const REDIRECTED =
  'The server answered with a redirect. Runova does not follow redirects, so the token is never sent to another address. Check the server address.';

/**
 * Builds an API path with every value encoded, so a group path stays one segment and nothing
 * typed can add another. A lone dot or two is refused, since a URL reads those as a step up even
 * though there is nothing in them to encode.
 */
export function apiPath(parts: TemplateStringsArray, ...values: (string | number)[]): string {
  return parts.reduce((path, part, index) => {
    if (index === 0) return part;
    const value = String(values[index - 1]);
    if (!value || /^\.{1,2}$/.test(value)) throw new Error('That is not a usable path.');
    return `${path}${encodeURIComponent(value)}${part}`;
  }, '');
}

function queryOf(params: GitlabParams | undefined): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(params ?? {})) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) for (const one of value) search.append(name, one);
    else search.set(name, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : '';
}

/** GitLab's reason: a string, a list, or a list per field, under `message` or `error`. */
function reasonOf(body: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const { message, error, error_description: description } = parsed as Record<string, unknown>;
  for (const value of [description, message, error]) {
    const text = flatten(value);
    if (text) return text.slice(0, 500);
  }
  return null;
}

function flatten(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map(flatten).filter(Boolean).join(', ');
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value)
      .map(([field, reason]) => {
        const text = flatten(reason);
        return text && (field === 'base' ? text : `${field} ${text}`);
      })
      .filter(Boolean)
      .join('. ');
  }
  return '';
}

function statusError(status: number, headers: Headers, body: string): GitlabApiError {
  const reason = reasonOf(body);
  if (status === 401) {
    const why = /expired/i.test(reason ?? '')
      ? 'The GitLab token has expired. Replace it with a new one.'
      : /revoked/i.test(reason ?? '')
        ? 'The GitLab token was revoked. Replace it with a new one.'
        : 'GitLab rejected the token. It may be mistyped, expired or revoked.';
    return new GitlabApiError('unauthorized', why, status);
  }
  if (status === 403) {
    if (/insufficient_scope/.test(body)) {
      return new GitlabApiError(
        'scope',
        'The GitLab token lacks a scope this needs. Create one with the api scope.',
        status,
      );
    }
    const detail = reason && !/^403\b/.test(reason) ? `: ${reason}` : '.';
    return new GitlabApiError(
      'forbidden',
      `Your GitLab account is not allowed to do this${detail}`,
      status,
    );
  }
  if (status === 404) {
    return new GitlabApiError(
      'notFound',
      'GitLab could not find that. It may have been deleted, or your account can not see it.',
      status,
    );
  }
  if (status === 429) {
    const seconds = Number(headers.get('retry-after'));
    const wait = Number.isFinite(seconds) && seconds > 0 ? `${Math.ceil(seconds)}s` : 'a minute';
    return new GitlabApiError(
      'rateLimited',
      `GitLab is rate limiting requests, try again in ${wait}.`,
      status,
    );
  }
  if (status >= 500) {
    return new GitlabApiError(
      'server',
      `GitLab had a problem answering (HTTP ${status}). Try again in a moment.`,
      status,
    );
  }
  return new GitlabApiError(
    'http',
    reason ?? `GitLab refused the request (HTTP ${status}).`,
    status,
  );
}

interface Call {
  method?: string;
  body?: unknown;
  accept?: string;
}

export function createGitlabClient(options: GitlabClientOptions): GitlabClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_BYTES;
  const sleep = options.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
  const host = (() => {
    try {
      return new URL(baseUrl).host;
    } catch {
      return baseUrl;
    }
  })();

  let active = 0;
  const waiting: (() => void)[] = [];
  async function slot(): Promise<() => void> {
    if (active < MAX_CONCURRENT) active += 1;
    // The slot is handed over by whoever finishes, so the count stays as it is.
    else await new Promise<void>((resolve) => waiting.push(resolve));
    return () => {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    };
  }

  const fail = (kind: GitlabErrorKind, message: string, status: number | null = null) =>
    new GitlabApiError(kind, redactHealthText(message, [options.token]), status);

  async function once(url: string, call: Call): Promise<{ text: string; headers: Headers }> {
    const headers: Record<string, string> = {
      'PRIVATE-TOKEN': options.token,
      Accept: call.accept ?? 'application/json',
      'User-Agent': 'Runova',
    };
    if (call.body !== undefined) headers['Content-Type'] = 'application/json';
    const release = await slot();
    let response: Response;
    let text: string;
    try {
      response = await options.transport(url, {
        method: call.method ?? 'GET',
        headers,
        body: call.body === undefined ? undefined : JSON.stringify(call.body),
        redirect: 'manual',
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (
        response.type === 'opaqueredirect' ||
        response.status === 0 ||
        (response.status >= 300 && response.status < 400)
      ) {
        await response.body?.cancel().catch(() => undefined);
        throw fail('redirect', REDIRECTED, response.status || null);
      }
      text = await readCapped(response, maxBytes);
    } catch (error) {
      if (error instanceof GitlabApiError) throw error;
      if (error instanceof BodyTooLargeError) {
        throw fail('tooLarge', 'GitLab sent more than Runova will read at once.');
      }
      const failure = networkFailure(error, { service: 'GitLab', host, timeoutMs });
      throw fail(failure.kind, failure.kind === 'redirect' ? REDIRECTED : failure.message);
    } finally {
      release();
    }
    if (!response.ok) {
      const error = statusError(response.status, response.headers, text);
      throw fail(error.kind, error.message, error.status);
    }
    return { text, headers: response.headers };
  }

  async function read(url: string, call: Call = {}): Promise<{ text: string; headers: Headers }> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await once(url, call);
      } catch (error) {
        const delay = RETRY_DELAYS_MS[attempt];
        const again = error instanceof GitlabApiError && RETRYABLE.has(error.kind);
        if (delay === undefined || !again) throw error;
        await sleep(delay);
      }
    }
  }

  function parse<T>(text: string): T {
    try {
      return JSON.parse(text) as T;
    } catch {
      throw fail(
        'invalid',
        'The server sent something that is not a GitLab API answer. Check the server address.',
      );
    }
  }

  const rest = (path: string, params?: GitlabParams) =>
    `${baseUrl}/api/v4/${path}${queryOf(params)}`;

  return {
    baseUrl,

    async get(path, params) {
      return parse((await read(rest(path, params))).text);
    },

    async list<T>(path: string, params: GitlabParams = {}, limit = MAX_ITEMS): Promise<T[]> {
      const items: T[] = [];
      const perPage = Number(params.per_page ?? Math.min(PER_PAGE, limit));
      let page = '1';
      while (page && items.length < limit) {
        const answer = await read(rest(path, { ...params, per_page: perPage, page }));
        const batch = parse<T[]>(answer.text);
        if (!Array.isArray(batch)) break;
        items.push(...batch);
        const next = answer.headers.get('x-next-page') ?? '';
        page = batch.length > 0 && next !== page ? next : '';
      }
      return items.slice(0, limit);
    },

    async count(path, params) {
      const { headers } = await read(rest(path, { ...params, per_page: 1 }));
      const total = headers.get('x-total');
      return total !== null && /^\d+$/.test(total) ? Number(total) : null;
    },

    async text(path, params) {
      return (await read(rest(path, params), { accept: '*/*' })).text;
    },

    async send<T>(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) {
      const { text } = await once(rest(path), { method, body });
      return text.trim() ? parse<T>(text) : null;
    },

    async graphql<T>(query: string, variables: Record<string, unknown> = {}) {
      // A mutation is a write, so only queries are tried again.
      const go = /^\s*mutation\b/.test(query) ? once : read;
      const { text } = await go(`${baseUrl}/api/graphql`, {
        method: 'POST',
        body: { query, variables },
      });
      const payload = parse<{ data?: T | null; errors?: { message?: string }[] }>(text);
      if (payload.errors?.length) {
        throw fail(
          'http',
          payload.errors.map((error) => error.message ?? 'Unknown error').join('; '),
        );
      }
      if (!payload.data) throw fail('invalid', 'GitLab answered without any data.');
      return payload.data;
    },
  };
}
