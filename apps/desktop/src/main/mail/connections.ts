import { randomUUID } from 'node:crypto';
import { open, rename, rm } from 'node:fs/promises';
import { RUNOVA_MAIL_PORT } from '@runova/core';
import type { SecretEnvelope } from '../../shared/apiTypes';
import type {
  MailBridgeAnswer,
  MailServerView,
  MailSignInInput,
  MailSignInResult,
} from '../../shared/mail/bridge';
import { MAIL_METHODS } from '../../shared/mail/bridge';
import { type MailCall, type MailLane, neverConnected } from './http';
import { type MailState, mailAddress, type StoredMailServer } from './state';

/**
 * The mail servers this computer is signed in to (E161). The page asks here for what its screens
 * need, and gets an answer without ever seeing a token. A server is reached at its own address, and
 * through SSH while it has none or it does not answer.
 */

const API = '/api/v1';
const TIMEOUT_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 30 * 60_000;
/** A token that is about to end is renewed before it is used. */
const MARGIN_MS = 30_000;
/** How long SSH is used before the address is tried again. */
const DETOUR_MS = 60_000;
const MAX_ANSWER_BYTES = 8 * 1024 * 1024;

/** What Cloudflare answers itself, when the server behind it cannot be reached. */
const CLOUDFLARE_STATUS = new Set([502, 503, 504, 521, 522, 523, 524, 530]);

const SAFE_PATH = /^(\/[A-Za-z0-9._~@-]+)+$/;
/** Where tokens and passwords are handed out or in. Only this file goes there. */
const OWN_ROUTES = /^\/api\/v1\/(auth\/(tokens|refresh|sign-in|sign-out)|setup)(\/|$)/;

interface Tokens {
  accessToken: string;
  expiresAt: number;
  refreshToken: string;
}

export interface MailConnectionsDeps {
  state: MailState;
  seal: (text: string) => Promise<SecretEnvelope>;
  unseal: (envelope: SecretEnvelope) => Promise<string>;
  /** A lane over an address, and one through SSH to a saved server. */
  overAddress: (url: string) => MailLane;
  overSsh: (serverId: string, port: number) => MailLane;
  deviceName: () => string;
  /** Where the person wants a file, or null when they changed their mind. */
  askWhere?: (name: string) => Promise<string | null>;
  changed?: () => void;
  /** The server forgot its Cloudflare token, so the one that was made for it is of no use now. */
  cloudflareLeft?: (server: StoredMailServer) => Promise<void>;
  now?: () => number;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Only the mail API, and nothing in the path that could lead elsewhere. */
export function mailApiPath(path: unknown): string {
  const problem = new Error('That is not an address of the mail server.');
  if (typeof path !== 'string' || path.length > 4000 || !path.startsWith(`${API}/`)) throw problem;
  const url = new URL(path, 'https://mail.invalid');
  const [route = ''] = path.split('?');
  if (
    url.origin !== 'https://mail.invalid' ||
    url.hash !== '' ||
    url.pathname !== route ||
    !SAFE_PATH.test(route) ||
    OWN_ROUTES.test(route)
  )
    throw problem;
  return path;
}

/** The body as JSON, or as text when it is none. Larger than any screen needs is refused. */
export async function readAnswer(response: Response): Promise<MailBridgeAnswer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > MAX_ANSWER_BYTES) throw new Error('The answer of the mail server is too large.');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  let body: unknown = text || undefined;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    // A page of something in between, which the client has words for.
  }
  return { status: response.status, body };
}

const signedOut = (): MailBridgeAnswer => ({
  status: 401,
  body: { type: 'https://runovahq.com/problems/unauthorized', detail: 'Sign in again.' },
});

export const problemSlug = (body: unknown): string =>
  isObject(body) ? String(body.type ?? '').replace(/^.*\/problems\//, '') : '';

export const problemWords = (body: unknown, fallback: string): string =>
  isObject(body) && typeof body.detail === 'string' && body.detail ? body.detail : fallback;

export const viewOf = (server: StoredMailServer): MailServerView => ({
  id: server.id,
  name: server.url ? new URL(server.url).host : server.label,
  url: server.url,
  serverId: server.serverId,
  email: server.email,
  signedIn: server.refresh !== null,
});

export class MailConnections {
  private readonly access = new Map<string, { token: string; expiresAt: number }>();
  private readonly refreshing = new Map<string, Promise<string | null>>();
  /** Until when each server is reached through SSH, because its address did not answer. */
  private readonly detours = new Map<string, number>();

  constructor(private readonly deps: MailConnectionsDeps) {}

  private now = (): number => this.deps.now?.() ?? Date.now();

  async list(): Promise<MailServerView[]> {
    return (await this.deps.state.list()).map(viewOf);
  }

  /** What a screen of the panel asks for. It only throws when nothing answers or the file cannot be saved. */
  async request(input: unknown): Promise<MailBridgeAnswer> {
    const { server: id, method, path, json, saveAs } = isObject(input) ? input : {};
    if (typeof id !== 'string') throw new Error('That is not a mail server.');
    if (!(MAIL_METHODS as readonly unknown[]).includes(method))
      throw new Error('The mail server does not do that.');
    const call = { method: String(method), path: mailApiPath(path), json };
    const server = await this.deps.state.find(id);
    if (typeof saveAs === 'string') {
      if (method !== 'GET') throw new Error('Only a file can be saved.');
      return this.save(server, call.path, saveAs);
    }
    const response = await this.send(server, call);
    if (!response) return signedOut();
    const answer = await readAnswer(response);
    if (response.ok) await this.learn(server, call, answer.body);
    return answer;
  }

  /** What an answer says about the way to the server, whoever asked. */
  async learn(
    server: StoredMailServer,
    call: { method: string; path: string },
    body: unknown,
  ): Promise<void> {
    if (call.method === 'DELETE' && call.path === `${API}/admin/cloudflare/token`) {
      if (!server.cloudflare) return;
      await this.deps.state.patch(server.id, { cloudflare: null });
      // Nobody has it any more, so it does no harm when Cloudflare does not answer.
      await this.deps.cloudflareLeft?.(server).catch(() => undefined);
      return;
    }
    const tells = call.path === `${API}/admin/cloudflare` || call.path === `${API}/admin/address`;
    if (!tells || !isObject(body)) return;
    const url = isObject(body.address) ? mailAddress(body.address.url) : null;
    if (url === server.url || (!url && !server.serverId)) return;
    await this.deps.state.patch(server.id, { url });
    this.deps.changed?.();
  }

  /** One signed-in request of this process itself. Null when the person has to sign in again. */
  async send(
    server: StoredMailServer,
    call: { method: string; path: string; json?: unknown; timeoutMs?: number },
  ): Promise<Response | null> {
    const known = this.access.get(server.id);
    const fresh = known && known.expiresAt - MARGIN_MS > this.now();
    const token = fresh ? known.token : await this.refresh(server.id);
    if (!token) return null;
    const response = await this.reach(server, { ...call, token });
    if (response.status !== 401) return response;
    // A wrong password in a question of the panel is a 401 too, and the sign-in is not over then.
    const { status, body } = await readAnswer(response);
    if (problemSlug(body) !== 'unauthorized') return Response.json(body ?? null, { status });
    // Another request may have renewed the token while this one was out. Renewing again would
    // spend the new refresh token for nothing, so the token it got is tried first.
    const now = this.access.get(server.id);
    const next = now && now.token !== token ? now.token : await this.refresh(server.id);
    if (!next) return null;
    return this.reach(server, { ...call, token: next });
  }

  /** Signs in, to a server that is new here or to one whose sign-in is over. */
  async signIn(input: MailSignInInput): Promise<MailSignInResult> {
    const known = input.server ? await this.deps.state.find(input.server) : null;
    const url = known ? known.url : mailAddress(input.url);
    if (!known && !url)
      return { ok: false, field: 'url', message: 'Type an address like mail.example.com.' };
    const before = known ?? (await this.deps.state.list()).find((one) => one.url === url);
    const server: StoredMailServer = {
      id: before?.id ?? randomUUID(),
      url,
      serverId: before?.serverId ?? null,
      port: before?.port ?? RUNOVA_MAIL_PORT,
      label: before?.label ?? (url ? new URL(url).host : ''),
      email: input.email.trim(),
      refresh: null,
      cloudflare: before?.cloudflare ?? null,
    };
    let answer: MailBridgeAnswer;
    try {
      answer = await this.takeTokens(server, input);
    } catch (error) {
      return {
        ok: false,
        field: 'url',
        message: neverConnected(error)
          ? 'Nothing answers at this address.'
          : 'The mail server does not answer. Try again in a moment.',
      };
    }
    if (answer.status === 200)
      return { ok: true, server: viewOf(await this.deps.state.find(server.id)) };
    const slug = problemSlug(answer.body);
    const message = problemWords(
      answer.body,
      'That is not a Runova Mail server, or it cannot be reached right now.',
    );
    if (slug === 'two-factor-required') return { ok: false, needsCode: true, message };
    if (!slug) return { ok: false, field: 'url', message };
    return { ok: false, field: input.code || input.recoveryCode ? 'code' : 'password', message };
  }

  /** Asks for a sign-in of this computer and keeps it. Answers with what the server said. */
  async takeTokens(
    server: StoredMailServer,
    who: { password: string; code?: string; recoveryCode?: string },
  ): Promise<MailBridgeAnswer> {
    const response = await this.reach(server, {
      method: 'POST',
      path: `${API}/auth/tokens`,
      json: {
        email: server.email,
        password: who.password,
        ...(who.code && { code: who.code }),
        ...(who.recoveryCode && { recoveryCode: who.recoveryCode }),
        client: 'desktop',
        deviceName: this.deps.deviceName(),
      },
    });
    const answer = await readAnswer(response);
    if (answer.status !== 200 || !isTokens(answer.body)) {
      // Anything else that says 200 is a page of something that is no mail server.
      return answer.status === 200 ? { status: 502, body: null } : answer;
    }
    const { accessToken, expiresAt, refreshToken } = answer.body;
    await this.deps.state.save({ ...server, refresh: await this.deps.seal(refreshToken) });
    this.access.set(server.id, { token: accessToken, expiresAt });
    this.deps.changed?.();
    return { status: 200, body: null };
  }

  /** Ends the sign-in there, when the server can be told, and forgets the server here. */
  async remove(id: string): Promise<void> {
    const server = await this.deps.state.find(id);
    if (server.refresh) {
      try {
        const answer = await this.send(server, {
          method: 'POST',
          path: `${API}/auth/sign-out`,
          timeoutMs: 8_000,
        });
        await answer?.body?.cancel();
      } catch {
        // It ends there by itself when nobody uses it.
      }
    }
    this.access.delete(id);
    this.detours.delete(id);
    await this.deps.state.remove(id);
    this.deps.changed?.();
  }

  /**
   * One request over the address, or through SSH. A request that may have arrived is never repeated
   * over the other way, so nothing happens twice.
   */
  async reach(
    server: StoredMailServer,
    call: { method: string; path: string; json?: unknown; token?: string; timeoutMs?: number },
  ): Promise<Response> {
    const sent: MailCall = {
      method: call.method,
      path: call.path,
      headers: {
        accept: 'application/json',
        ...(call.json !== undefined && { 'content-type': 'application/json' }),
        ...(call.token && { authorization: `Bearer ${call.token}` }),
      },
      ...(call.json !== undefined && { body: JSON.stringify(call.json) }),
      timeoutMs: call.timeoutMs ?? TIMEOUT_MS,
    };
    const ssh = server.serverId ? this.deps.overSsh(server.serverId, server.port) : null;
    if (!server.url) {
      if (!ssh) throw new Error('The mail server has no address.');
      return ssh(sent);
    }
    if (ssh && (this.detours.get(server.id) ?? 0) > this.now()) return ssh(sent);
    let failure: unknown;
    try {
      const response = await this.deps.overAddress(server.url)(sent);
      const fromBetween =
        CLOUDFLARE_STATUS.has(response.status) &&
        !(response.headers.get('content-type') ?? '').includes('json');
      if (!fromBetween || !ssh) return response;
      // The server is there when it says so itself. Only a tunnel that is down may be gone around.
      if (response.status !== 530 && call.method !== 'GET') return response;
      await response.body?.cancel();
    } catch (error) {
      if (!ssh || !(call.method === 'GET' || neverConnected(error))) throw error;
      failure = error;
    }
    let answer: Response;
    try {
      answer = await ssh(sent);
    } catch (error) {
      // The address is the way everybody knows, so its problem is the one to tell.
      throw failure ?? error;
    }
    this.detours.set(server.id, this.now() + DETOUR_MS);
    return answer;
  }

  /** A new access token. One at a time for each server, as the old refresh token works only once. */
  private refresh(id: string): Promise<string | null> {
    const running = this.refreshing.get(id);
    if (running) return running;
    const next = this.renew(id).finally(() => this.refreshing.delete(id));
    this.refreshing.set(id, next);
    return next;
  }

  private async renew(id: string): Promise<string | null> {
    this.access.delete(id);
    const server = await this.deps.state.find(id);
    if (!server.refresh) return null;
    const refreshToken = await this.deps.unseal(server.refresh);
    const response = await this.reach(server, {
      method: 'POST',
      path: `${API}/auth/refresh`,
      json: { refreshToken },
    });
    const { status, body } = await readAnswer(response);
    if (status === 200 && isTokens(body)) {
      await this.deps.state.patch(id, { refresh: await this.deps.seal(body.refreshToken) });
      this.access.set(id, { token: body.accessToken, expiresAt: body.expiresAt });
      return body.accessToken;
    }
    if (status === 401 && problemSlug(body)) {
      await this.deps.state.patch(id, { refresh: null });
      this.deps.changed?.();
      return null;
    }
    throw new Error(problemWords(body, 'The mail server cannot be reached right now.'));
  }

  private async save(
    server: StoredMailServer,
    path: string,
    name: string,
  ): Promise<MailBridgeAnswer> {
    const clean = name.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '') || 'file';
    const response = await this.send(server, {
      method: 'GET',
      path,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
    });
    if (!response) return signedOut();
    if (!response.ok) return readAnswer(response);
    const where = await this.deps.askWhere?.(clean);
    if (!where) {
      await response.body?.cancel();
      return { status: 204, body: undefined };
    }
    // Beside it first, so a connection that breaks leaves no half file under the real name.
    const part = `${where}.${process.pid}.part`;
    try {
      const file = await open(part, 'w', 0o600);
      try {
        for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>)
          await file.write(chunk);
      } finally {
        await file.close();
      }
      await rename(part, where);
    } catch (error) {
      await rm(part, { force: true }).catch(() => undefined);
      throw error;
    }
    return { status: 204, body: undefined };
  }
}

const isTokens = (value: unknown): value is Tokens =>
  isObject(value) &&
  typeof value.accessToken === 'string' &&
  typeof value.refreshToken === 'string' &&
  typeof value.expiresAt === 'number';
