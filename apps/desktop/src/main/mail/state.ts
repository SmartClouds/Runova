import type { SecretEnvelope } from '../../shared/apiTypes';
import type { SealedSecretStore } from '../ssh/vault';

/**
 * The mail servers this computer is connected to (E161), in `mail.json` beside the other stores. The
 * sign-in of each is sealed with the Servers vault, and moves with a passkey change. Anything in the
 * file that cannot be read is dropped rather than trusted.
 */

export interface StoredMailServer {
  id: string;
  /** `https://mail.example.com`, or null while it has no address of its own. */
  url: string | null;
  /** The saved server it runs on, with the port it listens on there. */
  serverId: string | null;
  port: number;
  /** What it is called while it has no address. */
  label: string;
  email: string;
  /** The refresh token, sealed. Null once the sign-in is over. */
  refresh: SecretEnvelope | null;
  /** Which Cloudflare token Runova made for it, so that one can be deleted again. Not the token. */
  cloudflare: { accountId: string; tokenId: string } | null;
}

export interface MailStatePort {
  /** The parsed file, or null when there is none or it is not JSON. */
  read: () => Promise<unknown>;
  write: (value: { version: 1; servers: StoredMailServer[] }) => Promise<void>;
}

const ID = /^[0-9a-f-]{36}$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isEnvelope = (value: unknown): value is SecretEnvelope =>
  isObject(value) &&
  typeof value.ciphertext === 'string' &&
  (value.mode === 'safeStorage' ||
    (value.mode === 'passphrase' &&
      typeof value.iv === 'string' &&
      typeof value.authTag === 'string'));

/** The address in the one form it is kept in, or null when it is none. Only https leaves this computer. */
export function mailAddress(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 300) return null;
  const text = value.trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(
      /^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/]+:\d+/.test(text) ? text : `https://${text}`,
    );
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null;
  return url.origin;
}

const isServer = (value: unknown): value is StoredMailServer =>
  isObject(value) &&
  typeof value.id === 'string' &&
  ID.test(value.id) &&
  (value.url === null || (typeof value.url === 'string' && mailAddress(value.url) === value.url)) &&
  (value.serverId === null || typeof value.serverId === 'string') &&
  (value.url !== null || value.serverId !== null) &&
  typeof value.port === 'number' &&
  Number.isInteger(value.port) &&
  value.port > 0 &&
  value.port < 65_536 &&
  typeof value.label === 'string' &&
  typeof value.email === 'string' &&
  (value.refresh === null || isEnvelope(value.refresh)) &&
  (value.cloudflare === null ||
    (isObject(value.cloudflare) &&
      typeof value.cloudflare.accountId === 'string' &&
      typeof value.cloudflare.tokenId === 'string'));

export class MailState {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly port: MailStatePort) {}

  /** Moves every sign-in when the Servers passkey changes (see vault.ts). */
  readonly sealed: SealedSecretStore = {
    prepare: async (move) => {
      const moved = new Map<string, SecretEnvelope>();
      for (const { id, refresh } of await this.list()) {
        if (refresh) moved.set(id, await move(refresh));
      }
      return () =>
        this.change((servers) =>
          servers.map((server) => ({ ...server, refresh: moved.get(server.id) ?? server.refresh })),
        );
    },
  };

  async list(): Promise<StoredMailServer[]> {
    const file = await this.port.read();
    if (!isObject(file) || file.version !== 1 || !Array.isArray(file.servers)) return [];
    return file.servers.filter(isServer);
  }

  async find(id: string): Promise<StoredMailServer> {
    const server = (await this.list()).find((one) => one.id === id);
    if (!server) throw new Error('This mail server is not connected here any more.');
    return server;
  }

  /** Adds it, or replaces the one with its id. */
  save(server: StoredMailServer): Promise<void> {
    return this.change((servers) => [...servers.filter(({ id }) => id !== server.id), server]);
  }

  /** Changes one that is there, and does nothing when it is gone. */
  patch(id: string, patch: Partial<Omit<StoredMailServer, 'id'>>): Promise<void> {
    return this.change((servers) =>
      servers.map((server) => (server.id === id ? { ...server, ...patch } : server)),
    );
  }

  remove(id: string): Promise<void> {
    return this.change((servers) => servers.filter((server) => server.id !== id));
  }

  /** One change after the other, so two at once do not lose each other. */
  private change(edit: (servers: StoredMailServer[]) => StoredMailServer[]): Promise<void> {
    const next = this.queue.then(async () =>
      this.port.write({ version: 1, servers: edit(await this.list()) }),
    );
    this.queue = next.catch(() => undefined);
    return next;
  }
}
