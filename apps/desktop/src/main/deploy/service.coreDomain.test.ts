import { Duplex } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SecretEnvelope } from '../../shared/apiTypes';
import { coreErrorCode } from '../../shared/coreErrors';
import type {
  ChallengeResponse,
  HealthResponse,
  SignedInResponse,
} from '../../shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { FAKE_CORE_TLS_PIN, FakeCore } from '../../shared/deploy/testing/fakeCore';
import type { DeployCoreRecord } from '../../shared/deployTypes';
import { HostKeyChangedError } from '../ssh/connectConfig';
import { VaultLockedError } from '../ssh/vaultErrors';
import { createDeviceKey } from './auth/deviceKey';
import { CoreRequestTooLargeError } from './connection/coreHttp';
import type { LiveHubSession } from './connection/liveHub';
import type { CoreTransport, CoreTransportKind } from './connection/transport';
import { CLOUDFLARE_MAX_REQUEST_BYTES, CoreDomainUnreachableError } from './coreDomain/transport';
import { DirectTlsUnreachableError, PinMismatchError } from './directTls/transport';
import { DeployService, type DeployServiceDeps } from './service';
import { DeployState } from './state';

/**
 * The fallback order with the core domain on (E44): the domain through nginx first, then direct
 * TLS when that is on too, then the SSH tunnel as before. Each way in that does not answer is
 * left alone for a while on its own, and the pin rules of direct TLS still hold behind the domain.
 */

const RECORD: DeployCoreRecord = {
  version: '1.53.0',
  release: '/opt/runova-core/releases/1.53.0',
  transport: 'streamlocal',
  installedAt: 1,
  os: 'Ubuntu 24.04.1 LTS',
  architecture: 'x86_64',
};
const SAVED = [
  {
    id: 'srv-1',
    nickname: 'Production',
    host: 'prod.example',
    port: 22,
    username: 'deployer',
    authMethod: 'password' as const,
  },
];
const HEALTH: HealthResponse = {
  status: 'ok',
  version: '1.53.0',
  apiVersion: 1,
  startedAtUnixMs: 1,
};

let service: DeployService | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
});

afterEach(() => {
  service?.links.closeAll();
  service = null;
  vi.useRealTimers();
});

type Outcome = unknown | ((transport: CoreTransport) => unknown);

interface Setup {
  /** Whether this computer has direct TLS on for the server. */
  direct?: boolean;
  /** Whether this computer connects through the core domain first. */
  domain?: boolean;
  /** The domain is saved but not in use: a check stopped it, or the person turned it off. */
  stopped?: 'by-check' | 'by-person';
  /** How the domain is reached; straight to the server unless said. */
  domainMode?: 'direct' | 'cloudflare';
  /** Fails the next lasting opens, in order. */
  refusals?: Outcome[];
  /** What a health check over each transport kind throws, if anything. */
  health?: Partial<Record<CoreTransportKind, unknown>>;
  /** This computer's pass through an email code gate on the domain (E96). */
  accessPass?: DeployServiceDeps['accessPass'];
  tlsConnect?: DeployServiceDeps['tlsConnect'];
}

async function setup(options: Setup = {}) {
  const core = new FakeCore(() => Date.now());
  const pool = {
    acquire: vi.fn(async () => ({ connection: {} as never, release: () => undefined })),
    reset: vi.fn(),
  };
  let content: unknown = null;
  const state = new DeployState({
    read: async () => content,
    write: async (value) => {
      content = value;
    },
  });
  const sealed = (text: string): SecretEnvelope => ({
    mode: 'safeStorage',
    ciphertext: Buffer.from(text).toString('base64'),
  });
  await state.set('srv-1', RECORD);
  await state.setDevice('srv-1', {
    deviceId: 'device-1',
    userName: 'maria',
    privateKey: sealed(createDeviceKey().privateKeyPem),
    sessionId: 'session-1',
  });
  if (options.domain !== false) {
    await state.setCoreDomain('srv-1', {
      enabled: options.stopped === undefined,
      domain: 'core.example.com',
      ...(options.domainMode ? { mode: options.domainMode } : {}),
      ...(options.stopped === 'by-person' ? { turnedOff: true } : {}),
    });
  }
  if (options.direct !== false) {
    await state.setDirectTls('srv-1', {
      enabled: true,
      port: 7443,
      pin: FAKE_CORE_TLS_PIN,
      pinnedAt: 1,
    });
  }
  let issued = 0;
  const rest = {
    post: async <T>(path: string): Promise<T> => {
      if (path === '/api/v1/auth/challenge') {
        return {
          challengeId: 'c1',
          nonce: 'n1',
          expiresAtUnixMs: 0,
        } satisfies ChallengeResponse as T;
      }
      issued += 1;
      return {
        sessionId: 'session-1',
        accessToken: `token-${issued}`,
        accessTokenExpiresAtUnixMs: Date.now() + 15 * 60_000,
        user: { id: 'u1', userName: 'maria', roles: ['owner'], twoFactorEnabled: false },
      } satisfies SignedInResponse as T;
    },
  };
  const refusals = [...(options.refusals ?? [])];
  const opened: CoreTransportKind[] = [];
  const restOver: CoreTransportKind[] = [];
  const shortOver: CoreTransportKind[] = [];
  const liveHub = async (
    transport: CoreTransport,
    _token: string,
    expiresAt: number | null,
  ): Promise<LiveHubSession> => {
    opened.push(transport.kind);
    const next = refusals.shift();
    const refusal = typeof next === 'function' ? next(transport) : next;
    if (refusal) throw refusal;
    const connection = core.connect();
    let markClosed: () => void = () => undefined;
    const closed = new Promise<void>((resolve) => {
      markClosed = resolve;
    });
    connection.onClose(() => markClosed());
    return { hub: connection, closed, stop: () => connection.stop(), expiresAt };
  };
  const deps: DeployServiceDeps = {
    servers: async () => SAVED,
    pool,
    state,
    releases: { release: async () => Promise.reject(new Error('not in this test')) },
    availableVersion: async () => '1.53.0',
    devCorePort: null,
    progress: () => undefined,
    seal: async (text) => sealed(text),
    unseal: async (envelope) => Buffer.from(envelope.ciphertext, 'base64').toString(),
    healthOf: async (transport) => {
      const failure = options.health?.[transport.kind];
      if (failure) throw failure;
      return HEALTH;
    },
    rest: (transport) => {
      restOver.push(transport.kind);
      return rest;
    },
    hub: async (transport) => {
      shortOver.push(transport.kind);
      const connection = core.connect();
      return { hub: connection, stop: () => connection.stop() };
    },
    liveHub,
    ...(options.accessPass ? { accessPass: options.accessPass } : {}),
    ...(options.tlsConnect ? { tlsConnect: options.tlsConnect } : {}),
  };
  service = new DeployService(deps);
  return { service, core, pool, state, opened, restOver, shortOver };
}

const domainDown = () =>
  new CoreDomainUnreachableError('Could not reach core.example.com: ECONNREFUSED');
const directDown = () =>
  new DirectTlsUnreachableError('Could not reach the direct TLS port: ECONNREFUSED');
const mismatch = () => new PinMismatchError(FAKE_CORE_TLS_PIN, 'other', 'prod.example:7443');

describe('DeployService with the core domain', () => {
  it('opens the link through the domain first, without an SSH connection, and says so', async () => {
    const { service, opened, pool } = await setup();

    await service.links.call('srv-1', (hub) => hub.ping());

    expect(opened).toEqual(['core-domain']);
    expect(pool.acquire).not.toHaveBeenCalled();
    expect(service.connection('srv-1')).toMatchObject({
      state: 'online',
      transport: 'core-domain',
    });
  });

  it('sends the domain as Host so nginx picks the core site', async () => {
    const hosts: (string | undefined)[] = [];
    const { service } = await setup({
      refusals: [
        (transport: CoreTransport) => {
          hosts.push(transport.host?.());
          return null;
        },
      ],
    });

    await service.links.call('srv-1', (hub) => hub.ping());

    expect(hosts).toEqual(['core.example.com']);
  });

  it('tries direct TLS when the domain does not answer, then SSH, each left alone on its own', async () => {
    const { service, opened, core } = await setup({ refusals: [domainDown(), directDown()] });

    await service.links.call('srv-1', (hub) => hub.ping());
    expect(opened).toEqual(['core-domain', 'direct-tls', 'streamlocal']);

    core.dropAll();
    await vi.advanceTimersByTimeAsync(5_000);
    await service.links.call('srv-1', (hub) => hub.ping());
    expect(opened.slice(3)).toEqual(['streamlocal']);

    core.dropAll();
    await vi.advanceTimersByTimeAsync(61_000);
    await service.links.call('srv-1', (hub) => hub.ping());
    expect(opened.at(-1)).toBe('core-domain');
  });

  it('goes to SSH when only the domain is on and it does not answer', async () => {
    const { service, opened } = await setup({ direct: false, refusals: [domainDown()] });

    await service.links.call('srv-1', (hub) => hub.ping());

    expect(opened).toEqual(['core-domain', 'streamlocal']);
  });

  it('skips the domain while this computer has it off', async () => {
    const { service, opened } = await setup({ domain: false });

    await service.links.call('srv-1', (hub) => hub.ping());

    expect(opened).toEqual(['direct-tls']);
  });

  it('reaches a domain through Cloudflare with the transport that signs each request', async () => {
    const seen: { host: string | undefined; limit: number | undefined }[] = [];
    const { service } = await setup({
      domainMode: 'cloudflare',
      refusals: [
        (transport: CoreTransport) => {
          seen.push({ host: transport.host?.(), limit: transport.maxRequestBytes });
          return null;
        },
      ],
    });

    await service.links.call('srv-1', (hub) => hub.ping());

    expect(seen).toEqual([{ host: 'core.example.com', limit: CLOUDFLARE_MAX_REQUEST_BYTES }]);
    expect(service.connection('srv-1')).toMatchObject({ transport: 'core-domain' });
  });

  it("sends this computer's pass through an email code gate on the domain (E96)", async () => {
    const written: string[] = [];
    const socket = new Duplex({
      read() {
        // Nothing comes back in this test.
      },
      write(chunk, _encoding, done) {
        written.push(String(chunk));
        done();
      },
    });
    const accessPass = vi.fn(async (domain: string) =>
      domain === 'core.example.com' ? { clientId: 'id.access', clientSecret: 'secret' } : null,
    );
    const { service } = await setup({
      domainMode: 'cloudflare',
      accessPass,
      tlsConnect: () => {
        queueMicrotask(() => socket.emit('secureConnect'));
        return socket as never;
      },
    });

    const transport = await service.coreDomainTransport('srv-1', 'core.example.com', 'cloudflare');
    const stream = await transport!.openStream();
    stream.write('GET /api/v1/health HTTP/1.1\r\nHost: core.example.com\r\n\r\n');

    expect(accessPass).toHaveBeenCalledWith('core.example.com');
    expect(written.join('')).toContain('CF-Access-Client-Id: id.access\r\n');
    expect(written.join('')).toContain('CF-Access-Client-Secret: secret\r\n');
    socket.destroy();
  });

  it("sends an upload over Cloudflare's limit through direct TLS, or SSH without it", async () => {
    const tooLarge = async (kinds: CoreTransportKind[], direct: boolean) => {
      const { service } = await setup({ domainMode: 'cloudflare', direct });
      return service.withCoreHttp('srv-1', async (client) => {
        kinds.push(client.transport.kind);
        if (client.transport.maxRequestBytes !== undefined) {
          throw new CoreRequestTooLargeError('Over the limit.', client.transport.maxRequestBytes);
        }
        return 'sent';
      });
    };
    const withDirect: CoreTransportKind[] = [];
    const sshOnly: CoreTransportKind[] = [];

    expect(await tooLarge(withDirect, true)).toBe('sent');
    expect(await tooLarge(sshOnly, false)).toBe('sent');
    expect(withDirect).toEqual(['core-domain', 'direct-tls']);
    expect(sshOnly).toEqual(['core-domain', 'streamlocal']);
  });

  it('still stops on a pin mismatch behind a domain that did not answer', async () => {
    const { service, opened, pool } = await setup({ refusals: [domainDown(), mismatch()] });

    const error = await service.links
      .call('srv-1', (hub) => hub.ping())
      .catch((caught: unknown) => caught);

    expect(coreErrorCode(error)).toBe('tlsPinMismatch');
    expect(opened).toEqual(['core-domain', 'direct-tls']);
    expect(pool.acquire).not.toHaveBeenCalled();
  });

  it('checks health through the domain, and through the next way in when it does not answer', async () => {
    const up = await setup();
    expect((await up.service.health('srv-1')).transport).toBe('core-domain');
    expect(up.pool.acquire).not.toHaveBeenCalled();
    up.service.links.closeAll();

    const down = await setup({ health: { 'core-domain': domainDown() } });
    expect((await down.service.health('srv-1')).transport).toBe('direct-tls');
    down.service.links.closeAll();

    const both = await setup({
      health: { 'core-domain': domainDown(), 'direct-tls': directDown() },
    });
    expect((await both.service.health('srv-1')).transport).toBe('streamlocal');
  });

  it('sends short calls through the domain once its health answers', async () => {
    const { service } = await setup();

    const seen = await service.withCoreHttp('srv-1', async (client) => client.transport.kind);

    expect(seen).toBe('core-domain');
  });

  it('sends an upload over the domain the link is on, even when a health check there just failed', async () => {
    // A server whose SSH port is closed to this computer: a Cloudflare domain and no direct TLS.
    const { service, pool, restOver } = await setup({
      domainMode: 'cloudflare',
      direct: false,
      health: { 'core-domain': domainDown() },
    });
    await service.links.call('srv-1', (hub) => hub.ping());
    expect(service.connection('srv-1')).toMatchObject({
      state: 'online',
      transport: 'core-domain',
    });
    // Past the 30 seconds the link's start counts as a health answer, so the upload has to ask.
    await vi.advanceTimersByTimeAsync(31_000);
    expect(service.connection('srv-1').state).toBe('online');
    restOver.length = 0;
    pool.acquire.mockClear();

    const seen = await service.withCoreHttp('srv-1', async (client) => client.transport.kind);

    expect(seen).toBe('core-domain');
    expect(restOver).not.toContain('streamlocal');
    expect(pool.acquire).not.toHaveBeenCalled();
  });

  it('keeps uploads on the linked domain after the 30 second health poll marked it down', async () => {
    const { service, pool } = await setup({
      domainMode: 'cloudflare',
      direct: false,
      health: { 'core-domain': domainDown() },
    });
    await service.links.call('srv-1', (hub) => hub.ping());
    // The health poll misses the domain once and asks SSH, which this computer cannot reach.
    pool.acquire.mockRejectedValueOnce(new Error('Connection to prod.example:22 timed out.'));
    await expect(service.health('srv-1')).rejects.toThrow(/timed out/);
    pool.acquire.mockClear();

    const seen = await service.withCoreHttp('srv-1', async (client) => client.transport.kind);

    expect(seen).toBe('core-domain');
    expect(pool.acquire).not.toHaveBeenCalled();
  });

  it('still sends an upload over SSH when the link is not on the domain and the domain does not answer', async () => {
    const { service } = await setup({ direct: false, health: { 'core-domain': domainDown() } });

    const seen = await service.withCoreHttp('srv-1', async (client) => client.transport.kind);

    expect(seen).toBe('streamlocal');
  });

  it('reads the direct TLS pin over SSH even while the link rides the domain', async () => {
    const { service, shortOver } = await setup();
    await service.links.call('srv-1', (hub) => hub.ping());

    await service.withSshHub('srv-1', (hub) => hub.getDirectTls());

    expect(shortOver).toEqual(['streamlocal']);
  });

  it('sends a firewall change over the SSH connection it read, not the link on the domain', async () => {
    const { service, pool, shortOver } = await setup({ domainMode: 'cloudflare', direct: false });
    const pooled = {
      exec: vi.fn(async () => ({
        stdout: '203.0.113.50 51515 203.0.113.10 22\n',
        stderr: '',
        code: 0,
      })),
    };
    const release = vi.fn();
    pool.acquire.mockResolvedValue({ connection: pooled as never, release });
    await service.links.call('srv-1', (hub) => hub.ping());
    expect(service.connection('srv-1').transport).toBe('core-domain');

    const seen = await service.onLinkConnection('srv-1', async (ssh, call) => {
      await call((hub) => hub.ping());
      expect(release).not.toHaveBeenCalled();
      return ssh;
    });

    expect(seen).toBe('203.0.113.50 51515 203.0.113.10 22');
    expect(shortOver).toEqual(['streamlocal']);
    expect(pool.acquire).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('sends a firewall change over the domain when no SSH connection gets in', async () => {
    const { service, pool, shortOver } = await setup({ domainMode: 'cloudflare', direct: false });
    await service.links.call('srv-1', (hub) => hub.ping());
    pool.acquire.mockRejectedValue(new Error('Connection to prod.example:22 timed out.'));

    const seen = await service.onLinkConnection('srv-1', async (ssh, call) => {
      await call((hub) => hub.ping());
      return ssh;
    });

    // No SSH connection to name, so the core's guard asks for its phrase and a step-up.
    expect(seen).toBeUndefined();
    expect(service.connection('srv-1').transport).toBe('core-domain');
    expect(shortOver).toEqual([]);
  });

  it('says why SSH failed when no other way in answers, and never gets past a locked vault', async () => {
    const none = await setup({ domain: false, direct: false });
    none.pool.acquire.mockRejectedValue(new Error('Connection to prod.example:22 timed out.'));
    const work = vi.fn();
    await expect(none.service.onLinkConnection('srv-1', work)).rejects.toThrow(/timed out/);

    const locked = await setup({ domainMode: 'cloudflare', direct: false });
    await locked.service.links.call('srv-1', (hub) => hub.ping());
    locked.pool.acquire.mockRejectedValue(new VaultLockedError());
    await expect(locked.service.onLinkConnection('srv-1', work)).rejects.toBeInstanceOf(
      VaultLockedError,
    );
    expect(work).not.toHaveBeenCalled();
  });

  it('sends a firewall change on the link when the link rides SSH', async () => {
    const { service, pool, shortOver } = await setup({ domain: false, direct: false });
    pool.acquire.mockResolvedValue({
      connection: { exec: async () => ({ stdout: '\n', stderr: '', code: 0 }) } as never,
      release: () => undefined,
    });
    await service.links.call('srv-1', (hub) => hub.ping());
    expect(service.connection('srv-1').transport).toBe('streamlocal');

    await service.onLinkConnection('srv-1', (_ssh, call) => call((hub) => hub.ping()));

    expect(shortOver).toEqual([]);
  });

  describe('with the domain stopped by a check and SSH not getting in', () => {
    const closed = () =>
      new Error('The connection to prod.example:22 was closed by the other end while connecting.');
    const stopped = async (options: Setup = {}) => {
      const made = await setup({
        domainMode: 'cloudflare',
        direct: false,
        stopped: 'by-check',
        ...options,
      });
      made.pool.acquire.mockRejectedValue(closed());
      return made;
    };

    it('opens the link through the domain, and uses the domain first from then on', async () => {
      const { service, state, opened } = await stopped();

      await service.links.call('srv-1', (hub) => hub.ping());

      expect(opened).toEqual(['core-domain']);
      expect(service.connection('srv-1')).toMatchObject({
        state: 'online',
        transport: 'core-domain',
      });
      expect(await state.coreDomain('srv-1')).toEqual({
        enabled: true,
        domain: 'core.example.com',
        mode: 'cloudflare',
      });
    });

    it('checks health and sends short calls through the domain', async () => {
      const health = await stopped();
      expect((await health.service.health('srv-1')).transport).toBe('core-domain');
      health.service.links.closeAll();

      const call = await stopped();
      expect(await call.service.withCoreHttp('srv-1', async (http) => http.transport.kind)).toBe(
        'core-domain',
      );
    });

    it('says why SSH failed when the domain does not answer either, and leaves it off', async () => {
      const { service, state } = await stopped({ health: { 'core-domain': domainDown() } });

      await expect(service.health('srv-1')).rejects.toThrow(/closed by the other end/);

      expect((await state.coreDomain('srv-1'))?.enabled).toBe(false);
    });

    it('leaves a domain the person turned off alone', async () => {
      const { service, state, opened } = await stopped({ stopped: 'by-person' });

      await expect(service.health('srv-1')).rejects.toThrow(/closed by the other end/);

      expect(opened).toEqual([]);
      expect((await state.coreDomain('srv-1'))?.enabled).toBe(false);
    });

    it('never hides a changed host key or a locked vault behind the domain', async () => {
      const { service, pool, state } = await stopped();

      for (const error of [
        new HostKeyChangedError('prod.example', 22, { stored: 'a', presented: 'b' }),
        new VaultLockedError(),
      ]) {
        pool.acquire.mockRejectedValue(error);
        await expect(service.health('srv-1')).rejects.toBe(error);
      }
      expect((await state.coreDomain('srv-1'))?.enabled).toBe(false);
    });

    it('stays on SSH while SSH gets in', async () => {
      const { service, pool, state } = await stopped();
      pool.acquire.mockResolvedValue({ connection: {} as never, release: () => undefined });

      expect((await service.health('srv-1')).transport).toBe('streamlocal');
      expect((await state.coreDomain('srv-1'))?.enabled).toBe(false);
    });
  });

  it('starts the link over again after a change to the domain', async () => {
    const { service, opened, state } = await setup({ domain: false, direct: false });
    await service.links.call('srv-1', (hub) => hub.ping());
    expect(service.connection('srv-1').transport).toBe('streamlocal');

    await state.setCoreDomain('srv-1', { enabled: true, domain: 'core.example.com' });
    service.coreDomainChanged('srv-1');
    await service.links.call('srv-1', (hub) => hub.ping());

    expect(opened.at(-1)).toBe('core-domain');
  });

  it('makes a call over a new connection through the domain, never SSH, for work behind the tunnel (E95)', async () => {
    const { service, shortOver, pool } = await setup();

    await service.withCoreDomainHub('srv-1', (hub) => hub.ping());

    expect(shortOver).toEqual(['core-domain']);
    expect(pool.acquire).not.toHaveBeenCalled();
  });

  it('gives back only what the core said when a call through the domain is refused', async () => {
    const { service } = await setup();

    await expect(
      service.withCoreDomainHub('srv-1', () =>
        Promise.reject(
          new Error(
            "An unexpected error occurred invoking 'ApplyTunnelSsh' on the server. HubException: The phrase does not match.",
          ),
        ),
      ),
    ).rejects.toThrow(/^The phrase does not match\.$/);
  });

  it('says to turn the core domain on when this computer does not reach the server through it', async () => {
    const { service, shortOver } = await setup({ domain: false });

    await expect(service.withCoreDomainHub('srv-1', (hub) => hub.ping())).rejects.toThrow(
      'This computer does not reach the server through its core domain. Turn the core domain on under Security, Connection first.',
    );
    expect(shortOver).toEqual([]);
  });
});
