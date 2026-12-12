import { randomUUID } from 'node:crypto';
import { normalizeGitlabServer, parseRemoteAddress } from '@runova/core';
import { net } from 'electron';
import type { SecretEnvelope } from '../../shared/apiTypes';
import {
  type GitlabConnectionSummary,
  type GitlabTokenCheck,
  type GitlabTokenCheckInput,
  isInsecureServer,
} from '../../shared/gitlabTypes';
import { decryptSecret, encryptSecret, isLockedEnvelope } from '../ssh/vault';
import {
  createGitlabClient,
  GitlabApiError,
  type GitlabClient,
  type GitlabTransport,
} from './client';
import {
  mutateGitlabConnections,
  readGitlabConnections,
  type StoredGitlabConnection,
} from './store';

/**
 * The GitLab servers the user connected (E137): checking a token before it is kept, handing out
 * a client (and the git credential) for a server, and writing down when a token stopped working.
 * The token leaves this module in two ways only: in a request header to its own server, and to
 * the git process that talks to that server (see git/gitlabCredentials.ts).
 */

const REQUIRED_SCOPE = 'api';
/** How often a connection that keeps working gets its "last checked" moved. */
const CHECKED_STEP_MS = 60_000;

/** The token is there, but the Servers passkey has to be entered to read it. */
export class GitlabLockedError extends Error {
  constructor() {
    super('Unlock the Servers passkey to use this GitLab connection.');
    this.name = 'GitlabLockedError';
  }
}

interface GitlabUser {
  username?: string;
  name?: string | null;
  state?: string;
}

interface GitlabTokenSelf {
  scopes?: unknown;
  expires_at?: string | null;
}

export interface GitlabServiceDeps {
  transport: GitlabTransport;
  seal: (plaintext: string) => Promise<SecretEnvelope>;
  unseal: (envelope: SecretEnvelope) => Promise<string>;
  isLocked: (envelope: SecretEnvelope) => boolean;
  now: () => number;
}

export type GitlabService = ReturnType<typeof createGitlabService>;

function stringsOf(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((one) => typeof one === 'string') ? value : null;
}

export function createGitlabService(overrides: Partial<GitlabServiceDeps> = {}) {
  const deps: GitlabServiceDeps = {
    // Electron's own stack, so the system proxy and the certificates a company installed count.
    transport: (url, init) => net.fetch(url, init),
    seal: encryptSecret,
    unseal: decryptSecret,
    isLocked: isLockedEnvelope,
    now: Date.now,
    ...overrides,
  };
  /** One client per saved token, so its limit on parallel requests holds across callers. */
  const clients = new Map<string, { sealed: string; client: GitlabClient }>();

  function summary(connection: StoredGitlabConnection): GitlabConnectionSummary {
    const { tokenEnvelope, ...rest } = connection;
    return { ...rest, locked: deps.isLocked(tokenEnvelope) };
  }

  /** Null for anything the server won't say. Only a rejected token is worth stopping for. */
  async function optional<T>(work: Promise<T>): Promise<T | null> {
    try {
      return await work;
    } catch (error) {
      if (error instanceof GitlabApiError && error.kind === 'unauthorized') throw error;
      return null;
    }
  }

  async function inspect(input: GitlabTokenCheckInput) {
    const baseUrl = normalizeGitlabServer(input.server);
    const token = input.token.trim();
    if (!token) throw new Error('Paste the token first.');
    if (/\s/.test(token)) throw new Error('A token has no spaces in it. Copy it again.');
    const insecure = isInsecureServer(baseUrl);
    if (insecure && !input.acceptInsecure) {
      throw new Error(
        'This server is reached without TLS, so the token would cross the network in the open. Use an https:// address, or accept the risk first.',
      );
    }
    const client = createGitlabClient({ baseUrl, token, transport: deps.transport });
    const user = await client.get<GitlabUser>('user');
    if (typeof user?.username !== 'string' || !user.username) {
      throw new Error(`${new URL(baseUrl).host} is not a GitLab server Runova can use.`);
    }
    if (user.state && user.state !== 'active') {
      throw new Error(`The account @${user.username} is ${user.state} on this server.`);
    }
    const [self, version] = await Promise.all([
      optional(client.get<GitlabTokenSelf>('personal_access_tokens/self')),
      optional(client.get<{ version?: string }>('version')),
    ]);
    const scopes = stringsOf(self?.scopes);
    return {
      client,
      token,
      check: {
        baseUrl,
        username: user.username,
        name: user.name?.trim() || null,
        version: version?.version ?? null,
        scopes,
        missingScopes: scopes && !scopes.includes(REQUIRED_SCOPE) ? [REQUIRED_SCOPE] : [],
        expiresAt: self?.expires_at ?? null,
        insecure,
      },
    };
  }

  /** The host in the server's own SSH addresses, when it differs from the web one. */
  async function sshHostOf(client: GitlabClient): Promise<string | null> {
    const projects = await client
      .list<{ ssh_url_to_repo?: string }>('projects', { simple: true, per_page: 1 }, 1)
      .catch(() => []);
    const host = parseRemoteAddress(projects[0]?.ssh_url_to_repo ?? '')?.host;
    return host && host !== new URL(client.baseUrl).hostname ? host : null;
  }

  /** Keeps what the last call said about the connection itself, not about the one request. */
  async function record(id: string, problem: string | null): Promise<void> {
    await mutateGitlabConnections((connections) => {
      const saved = connections.find((one) => one.id === id);
      if (!saved) return;
      const now = deps.now();
      const stale = saved.checkedAt === null || now - saved.checkedAt >= CHECKED_STEP_MS;
      if (saved.problem === problem && (problem !== null || !stale)) return;
      saved.problem = problem;
      if (problem === null) saved.checkedAt = now;
    }).catch(() => undefined);
  }

  /** A client whose failures and recoveries show on the connection. */
  function watched(id: string, client: GitlabClient): GitlabClient {
    const through = async <T>(work: Promise<T>): Promise<T> => {
      try {
        const result = await work;
        void record(id, null);
        return result;
      } catch (error) {
        if (error instanceof GitlabApiError && error.kind === 'unauthorized') {
          await record(id, error.message);
        }
        throw error;
      }
    };
    return {
      baseUrl: client.baseUrl,
      get: (path, params) => through(client.get(path, params)),
      list: (path, params, limit) => through(client.list(path, params, limit)),
      count: (path, params) => through(client.count(path, params)),
      text: (path, params) => through(client.text(path, params)),
      send: (method, path, body) => through(client.send(method, path, body)),
      graphql: (query, variables) => through(client.graphql(query, variables)),
    };
  }

  async function connectionFor(baseUrl: string): Promise<StoredGitlabConnection | null> {
    const connections = await readGitlabConnections().catch(() => []);
    return connections.find((one) => one.baseUrl === baseUrl) ?? null;
  }

  /** The client for a connected server, or null when it is not connected. */
  async function clientFor(baseUrl: string): Promise<GitlabClient | null> {
    const connection = await connectionFor(baseUrl);
    if (!connection) return null;
    if (deps.isLocked(connection.tokenEnvelope)) throw new GitlabLockedError();
    const sealed = JSON.stringify(connection.tokenEnvelope);
    const known = clients.get(connection.id);
    if (known?.sealed === sealed) return known.client;
    const token = await deps.unseal(connection.tokenEnvelope);
    const client = watched(
      connection.id,
      createGitlabClient({ baseUrl, token, transport: deps.transport }),
    );
    clients.set(connection.id, { sealed, client });
    return client;
  }

  return {
    async checkToken(input: GitlabTokenCheckInput): Promise<GitlabTokenCheck> {
      const { check } = await inspect(input);
      return { ...check, connected: (await connectionFor(check.baseUrl)) !== null };
    },

    /** Saves a token that passed the check. A server that is connected already gets the new one. */
    async connect(input: GitlabTokenCheckInput): Promise<GitlabConnectionSummary> {
      const { client, token, check } = await inspect(input);
      if (check.missingScopes.length > 0) {
        throw new Error('The token lacks the api scope. Create one that has it.');
      }
      const sshHost = await sshHostOf(client);
      const tokenEnvelope = await deps.seal(token);
      const now = deps.now();
      const { baseUrl, username, name, version, scopes, expiresAt } = check;
      return mutateGitlabConnections((connections) => {
        const existing = connections.find((one) => one.baseUrl === check.baseUrl);
        const next: StoredGitlabConnection = {
          baseUrl,
          username,
          name,
          version,
          scopes,
          expiresAt,
          id: existing?.id ?? randomUUID(),
          // A token that sees no project says nothing about the host, so what was known stays.
          sshHost: sshHost ?? existing?.sshHost ?? null,
          createdAt: existing?.createdAt ?? now,
          checkedAt: now,
          problem: null,
          tokenEnvelope,
        };
        if (existing) Object.assign(existing, next);
        else connections.push(next);
        return summary(next);
      });
    },

    async list(): Promise<GitlabConnectionSummary[]> {
      return (await readGitlabConnections()).map(summary).sort((a, b) => a.createdAt - b.createdAt);
    },

    async remove(id: string): Promise<void> {
      clients.delete(id);
      await mutateGitlabConnections((connections) => {
        const index = connections.findIndex((one) => one.id === id);
        if (index >= 0) connections.splice(index, 1);
      });
    },

    clientFor,

    /** The client of a saved connection. Throws when it is gone or its token is locked. */
    async clientById(id: string): Promise<GitlabClient> {
      const connection = (await readGitlabConnections()).find((one) => one.id === id);
      const client = connection ? await clientFor(connection.baseUrl) : null;
      if (!client) throw new Error('That GitLab connection is gone. Connect the server again.');
      return client;
    },

    /** The token git signs in with, or null when there is none to give right now. */
    async tokenFor(baseUrl: string): Promise<string | null> {
      const connection = await connectionFor(baseUrl);
      if (!connection || deps.isLocked(connection.tokenEnvelope)) return null;
      return deps.unseal(connection.tokenEnvelope).catch(() => null);
    },
  };
}

let shared: GitlabService | null = null;

/** The one service the app uses. */
export function getGitlabService(): GitlabService {
  shared ??= createGitlabService();
  return shared;
}
