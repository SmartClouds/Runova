import type { ManageScope } from '@runova/protocol';
import { b64u, derivePasswordSecret, fromB64u, identityFromSeed } from '@runova/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { AnywhereIncoming, AnywhereState } from '../../../shared/anywhere';
import type { ManagePhone } from '../manage/session';
import type { AgentConfigFile } from './agentInstaller';
import type { AnywhereApi, RegisteredDevice } from './api';
import type { AnywhereHub, AnywhereHubHandlers, HubConnectResult } from './hub';
import { type LinkTransport, SecureLink } from './link';
import type { LinkOpener, OpenedLink } from './links';
import {
  type AnywhereManagerPort,
  createAnywhereService,
  DialError,
  type ManagePort,
  type SavedPasswords,
  type SendPort,
  type SendSender,
} from './service';
import { type AnywhereStoreIo, createAnywhereStore } from './settings';

// The real password secret is a 32 MiB scrypt, about 100 ms here and many seconds on a loaded
// runner, and these tests make it several times each. They test what the service does with the
// secret, not the derivation, which @runova/protocol tests at its real cost against fixed
// vectors. So here the secret comes from the same inputs, the password and the host key, cheaply.
vi.mock('@runova/protocol', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@runova/protocol')>();
  const { createHash } = await import('node:crypto');
  return {
    ...actual,
    derivePasswordSecret: async (password: string, hostIdentityKey: string) =>
      new Uint8Array(
        createHash('sha256')
          .update(`${password.normalize('NFKC')}|${hostIdentityKey}`)
          .digest(),
      ),
  };
});

// --- A pretend website: devices, teams, presence and the hub's routing ---------------

interface ServerDevice {
  id: number;
  userId: number;
  remoteId: string;
  name: string;
  platform: 'windows' | 'macos' | 'linux';
  identityKey: string;
  allowOwnDevices: boolean;
  unattendedEnabled: boolean;
  teamIds: number[];
}

class FakeServer {
  readonly devices: ServerDevice[] = [];
  readonly teams = new Map<number, { name: string; members: number[] }>();
  readonly online = new Map<number, AnywhereHubHandlers>();
  readonly users = new Map<number, { displayName: string; email: string }>();
  readonly sessions = new Map<
    string,
    { host: AnywhereHubHandlers; controller: AnywhereHubHandlers; accepted: boolean }
  >();
  readonly ends: string[] = [];
  /** What each online app said it can do, in memory as the real hub keeps it. */
  readonly featuresOf = new Map<number, string[]>();
  readonly connected: { sessionId: string; transport: string }[] = [];
  readonly requests: { remoteId: string; mode: string }[] = [];
  readonly agents = new Map<number, string>();
  /** Computers whose app is away, so requests reach the background agent. */
  readonly agentAnswers = new Set<number>();
  /** Phones of each account (E114), listed apart from the computers. */
  readonly phones: { id: number; remoteId: string; name: string; userId: number }[] = [];
  /** An older website, from before phones took files, lists none at all. */
  listsPhones = true;
  /** An older website names no teammates, only their computers. */
  namesPeople = true;
  /** How many times each account read the directory. */
  readonly directoryReads = new Map<number, number>();
  private nextId = 1;
  private nextSession = 1;

  user(userId: number, displayName: string): void {
    this.users.set(userId, { displayName, email: `${displayName.toLowerCase()}@example.com` });
  }

  team(id: number, name: string, members: number[]): void {
    this.teams.set(id, { name, members });
  }

  private countRead<T>(userId: number, directory: T): T {
    this.directoryReads.set(userId, (this.directoryReads.get(userId) ?? 0) + 1);
    return directory;
  }

  /** The other accounts that see a computer, through a team it is shown to. */
  private audience(device: ServerDevice): Set<number> {
    return new Set(
      [...this.users.keys()].filter(
        (other) => other !== device.userId && this.shared(device, other).length > 0,
      ),
    );
  }

  /**
   * As the real website does: whoever gained the computer hears where it stands, whoever lost it
   * hears only that it is offline.
   */
  private audienceChanged(device: ServerDevice, before: Set<number>): void {
    const after = this.audience(device);
    const online = this.online.has(device.id);
    for (const [deviceId, handlers] of this.online) {
      const owner = this.devices.find((d) => d.id === deviceId)?.userId;
      if (owner === undefined) continue;
      const gained = after.has(owner) && !before.has(owner);
      const lost = before.has(owner) && !after.has(owner);
      if (!gained && !lost) continue;
      handlers.presence({
        deviceId: device.id,
        remoteId: device.remoteId,
        online: gained && online,
        features: gained && online ? (this.featuresOf.get(device.id) ?? []) : [],
      });
    }
  }

  private shared(device: ServerDevice, userId: number): string[] {
    return device.teamIds
      .map((id) => this.teams.get(id))
      .filter(
        (t): t is { name: string; members: number[] } =>
          !!t && t.members.includes(userId) && t.members.includes(device.userId),
      )
      .map((t) => t.name);
  }

  api(userId: number): AnywhereApi {
    const toDto = (d: ServerDevice): RegisteredDevice => ({
      id: d.id,
      remoteId: d.remoteId,
      name: d.name,
      platform: d.platform,
      allowOwnDevices: d.allowOwnDevices,
      unattendedEnabled: d.unattendedEnabled,
      teamIds: d.teamIds,
    });
    const entry = (d: ServerDevice) => ({
      id: d.id,
      remoteId: d.remoteId,
      name: d.name,
      platform: d.platform,
      kind: 'app' as const,
      identityKey: d.identityKey,
      unattendedEnabled: d.unattendedEnabled,
      online: this.online.has(d.id),
      lastSeenAt: '2026-11-08T09:00:00Z',
      features: this.online.has(d.id) ? (this.featuresOf.get(d.id) ?? []) : [],
      owner: {
        userId: d.userId,
        displayName: this.users.get(d.userId)?.displayName ?? '',
        email: '',
      },
      teams: [],
    });
    return {
      register: async (input) => {
        let device = this.devices.find((d) => d.userId === userId && d.name === input.name);
        if (!device) {
          device = {
            id: this.nextId,
            userId,
            remoteId: String(100_000_000 + this.nextId++ * 111),
            name: input.name,
            platform: input.platform,
            identityKey: input.identityKey,
            allowOwnDevices: false,
            unattendedEnabled: false,
            teamIds: [],
          };
          this.devices.push(device);
        }
        device.identityKey = input.identityKey;
        return toDto(device);
      },
      update: async (id, patch) => {
        const device = this.devices.find((d) => d.id === id && d.userId === userId);
        if (!device) throw new Error('404');
        const before = this.audience(device);
        Object.assign(
          device,
          Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
        );
        if (patch.teamIds) this.audienceChanged(device, before);
        return toDto(device);
      },
      remove: async () => undefined,
      reachable: async () =>
        this.countRead(userId, {
          mine: this.devices.filter((d) => d.userId === userId).map(entry),
          teammates: this.devices
            .filter((d) => d.userId !== userId && this.shared(d, userId).length > 0)
            .map(entry),
          ...(this.namesPeople
            ? {
                people: [...this.users.keys()]
                  .filter((other) => other !== userId)
                  .map((other) => ({
                    userId: other,
                    displayName: this.users.get(other)?.displayName ?? '',
                    teams: [...this.teams.entries()]
                      .filter(([, t]) => t.members.includes(userId) && t.members.includes(other))
                      .map(([id, t]) => ({ id, name: t.name })),
                  }))
                  .filter((person) => person.teams.length > 0),
              }
            : {}),
          ...(this.listsPhones
            ? {
                phones: this.phones
                  .filter((p) => p.userId === userId)
                  .map((p) => ({
                    id: p.id,
                    remoteId: p.remoteId,
                    name: p.name,
                    platform: 'android' as const,
                    kind: 'phone' as const,
                    identityKey: `key-${p.remoteId}`,
                    unattendedEnabled: false,
                    online: this.online.has(p.id),
                    lastSeenAt: '2026-11-18T09:00:00Z',
                    features: this.online.has(p.id) ? ['receive-files'] : [],
                    owner: {
                      userId,
                      displayName: this.users.get(userId)?.displayName ?? '',
                      email: '',
                    },
                    teams: [],
                  })),
              }
            : {}),
        }),
      teams: async () =>
        [...this.teams.entries()]
          .filter(([, t]) => t.members.includes(userId))
          .map(([id, t]) => ({ id, name: t.name })),
      sessions: async () => [],
      deleteSession: async () => undefined,
      enableAgent: async (id, identityKey) => {
        const device = this.devices.find((d) => d.id === id && d.userId === userId);
        if (!device) throw new Error('404');
        this.agents.set(id, identityKey);
        return { identityKey, agentSecret: `ras1.secret-for-${id}` };
      },
      disableAgent: async (id) => {
        this.agents.delete(id);
      },
    };
  }

  hub(userId: number): AnywhereHub & { handlers: AnywhereHubHandlers | null } {
    let handlers: AnywhereHubHandlers | null = null;
    const server = this;
    return {
      get handlers() {
        return handlers;
      },
      start: async (h) => {
        handlers = h;
      },
      stop: async () => {
        for (const [id, h] of server.online) {
          if (h !== handlers) continue;
          server.online.delete(id);
          server.featuresOf.delete(id);
        }
      },
      goOnline: async (deviceId, features) => {
        if (!handlers) return;
        server.online.set(deviceId, handlers);
        server.featuresOf.set(deviceId, features ?? []);
      },
      requestConnect: async ({
        remoteId,
        mode,
        controllerDeviceId,
        intent,
      }): Promise<HubConnectResult> => {
        server.requests.push({ remoteId, mode });
        const none: HubConnectResult = {
          status: 'unavailable',
          sessionId: null,
          relation: null,
          host: null,
        };
        const target = server.devices.find((d) => d.remoteId === remoteId);
        if (!target || !handlers) return none;
        const teams = target.userId === userId ? [] : server.shared(target, userId);
        const relation = target.userId === userId ? 'own' : teams.length > 0 ? 'teammate' : 'other';
        const allowed = mode === 'ask' ? relation !== 'other' : target.unattendedEnabled;
        if (!allowed) return none;
        const fromDevice = server.devices.find(
          (d) => d.id === controllerDeviceId && d.userId === userId,
        );
        if (intent === 'send' && (mode !== 'ask' || !fromDevice)) return none;
        const host = server.online.get(target.id);
        if (!host) return { status: 'offline', sessionId: null, relation: null, host: null };
        if (
          intent === 'send' &&
          !(server.featuresOf.get(target.id) ?? []).includes('receive-files')
        ) {
          return none;
        }
        const sessionId = `s${server.nextSession++}`;
        server.sessions.set(sessionId, { host, controller: handlers, accepted: false });
        const from = server.devices.find((d) => d.id === controllerDeviceId && d.userId === userId);
        const user = server.users.get(userId);
        host.incoming({
          sessionId,
          mode,
          relation,
          intent,
          controller: {
            userId,
            displayName: user?.displayName ?? '',
            email: user?.email ?? '',
            deviceName: from?.name ?? null,
            platform: from?.platform ?? null,
            remoteId: from?.remoteId ?? null,
            identityKey: from?.identityKey ?? null,
          },
          teams,
        });
        return {
          status: 'ringing',
          sessionId,
          relation,
          host: {
            remoteId,
            name: relation === 'other' ? '' : target.name,
            platform: target.platform,
            kind: server.agentAnswers.has(target.id) ? 'agent' : 'app',
            identityKey: server.agentAnswers.has(target.id)
              ? (server.agents.get(target.id) ?? '')
              : target.identityKey,
          },
        };
      },
      respond: async (sessionId, accept) => {
        const session = server.sessions.get(sessionId);
        if (!session || session.host !== handlers) throw new Error('no such request');
        if (accept) session.accepted = true;
        else server.sessions.delete(sessionId);
        session.controller.resolved({
          sessionId,
          accepted: accept,
          reason: accept ? null : 'declined',
        });
      },
      signal: async (sessionId, payload) => {
        const session = server.sessions.get(sessionId);
        if (!session?.accepted) throw new Error('no such session');
        (session.host === handlers ? session.controller : session.host).signal(sessionId, payload);
      },
      connected: async (sessionId, transport) => {
        server.connected.push({ sessionId, transport });
      },
      relayTicket: async (sessionId) => ({ path: `/relay/remote/${sessionId}`, ticket: 't' }),
      end: async (sessionId) => {
        server.ends.push(sessionId);
        const session = server.sessions.get(sessionId);
        if (!session) return;
        server.sessions.delete(sessionId);
        (session.host === handlers ? session.controller : session.host).ended({
          sessionId,
          reason: 'ended',
        });
      },
    };
  }
}

// --- Links: both computers' open() calls for a session meet in memory ----------------

class FakeLinks {
  private readonly waiting = new Map<string, (link: OpenedLink) => void>();
  readonly opened: { sessionId: string; role: string; relayOnly: boolean }[] = [];
  readonly cancelled: string[] = [];

  opener(): LinkOpener {
    return {
      open: ({ sessionId, role, relayOnly }) =>
        new Promise<OpenedLink>((resolve) => {
          this.opened.push({ sessionId, role, relayOnly });
          const other = this.waiting.get(sessionId);
          if (!other) {
            this.waiting.set(sessionId, resolve);
            return;
          }
          this.waiting.delete(sessionId);
          const [a, b] = transportPair();
          other({ transport: a, kind: 'direct', localFingerprint: '', remoteFingerprint: '' });
          resolve({ transport: b, kind: 'direct', localFingerprint: '', remoteFingerprint: '' });
        }),
      deliverSignal: () => undefined,
      cancel: (sessionId) => {
        this.cancelled.push(sessionId);
        this.waiting.delete(sessionId);
      },
    };
  }
}

function transportPair(): [LinkTransport, LinkTransport] {
  const make = () => {
    const frames: ((f: Uint8Array) => void)[] = [];
    const closes: ((r: string) => void)[] = [];
    let peer: { frames: typeof frames; closes: typeof closes; closed: boolean } | null = null;
    const self = { frames, closes, closed: false };
    const transport: LinkTransport = {
      send: (frame) =>
        setTimeout(() => peer && !peer.closed && peer.frames.forEach((l) => l(frame)), 0),
      bufferedAmount: () => 0,
      close: (reason) => {
        if (self.closed) return;
        self.closed = true;
        for (const l of closes) l(reason);
        setTimeout(() => {
          if (peer && !peer.closed) {
            peer.closed = true;
            for (const l of peer.closes) l(reason);
          }
        }, 0);
      },
      onFrame: (l) => frames.push(l),
      onClose: (l) => closes.push(l),
    };
    return { transport, self, connect: (p: typeof self) => (peer = p) };
  };
  const a = make();
  const b = make();
  a.connect(b.self);
  b.connect(a.self);
  return [a.transport, b.transport];
}

// --- One computer ------------------------------------------------------------------

function memoryIo(): AnywhereStoreIo {
  let file: unknown = null;
  return {
    read: async () => file,
    write: async (value) => {
      file = JSON.parse(JSON.stringify(value));
    },
    canSeal: () => true,
    seal: (plain) => `sealed:${plain}`,
    open: (sealed) => sealed.slice('sealed:'.length),
  };
}

function memoryPasswords(): SavedPasswords & {
  entries: Map<string, { hostKey: string; secret: Uint8Array }>;
} {
  const entries = new Map<string, { hostKey: string; secret: Uint8Array }>();
  return {
    entries,
    get: async (remoteId, hostKey) => {
      const e = entries.get(remoteId);
      return e && e.hostKey === hostKey ? e.secret : null;
    },
    has: async (remoteId) => entries.has(remoteId),
    set: async (remoteId, hostKey, secret) => {
      entries.set(remoteId, { hostKey, secret });
    },
    forget: async (remoteId) => {
      entries.delete(remoteId);
    },
  };
}

function fakeManager() {
  const port = {
    hostPeers: [] as {
      link: unknown;
      info: Parameters<AnywhereManagerPort['attachHostPeer']>[1];
    }[],
    clients: [] as { link: unknown; info: Parameters<AnywhereManagerPort['attachClient']>[1] }[],
    windows: 0,
    ended: [] as string[],
    paused: false,
    attachHostPeer: vi.fn(
      (link: unknown, info: Parameters<AnywhereManagerPort['attachHostPeer']>[1]) => {
        port.hostPeers.push({ link, info });
        return `peer-${port.hostPeers.length}`;
      },
    ),
    attachClient: vi.fn(
      (link: unknown, info: Parameters<AnywhereManagerPort['attachClient']>[1]) => {
        port.clients.push({ link, info });
      },
    ),
    openSessionWindow: vi.fn(() => {
      port.windows++;
    }),
    endHostPeer: vi.fn((peerId: string) => {
      port.ended.push(peerId);
    }),
    setInputPaused: vi.fn((paused: boolean) => {
      port.paused = paused;
    }),
  };
  return port;
}

function fakeInstaller(options: { fail?: boolean } = {}) {
  const installer = {
    configs: [] as AgentConfigFile[],
    isInstalled: false,
    unavailable: () => null,
    installed: async () => installer.isInstalled,
    install: async (config: AgentConfigFile) => {
      if (options.fail)
        throw new Error('Windows did not get permission to set up the background service.');
      installer.configs.push(config);
      installer.isInstalled = true;
    },
    uninstall: async () => {
      installer.isInstalled = false;
    },
  };
  return installer;
}

function fakeManage() {
  const port = {
    sessions: [] as { link: { close(): void }; phone: ManagePhone }[],
    attach: vi.fn((link: { close(): void }, phone: ManagePhone) => {
      port.sessions.push({ link, phone });
    }),
  };
  return port;
}

function computer(
  server: FakeServer,
  links: FakeLinks,
  userId: number,
  name: string,
  options: {
    ringMs?: number;
    installer?: ReturnType<typeof fakeInstaller>;
    registerGate?: Promise<void>;
    checkAccount?: () => void;
    send?: SendPort;
    now?: () => number;
  } = {},
) {
  const manager = fakeManager();
  const manage = fakeManage();
  const installer = options.installer ?? fakeInstaller();
  const passwords = memoryPasswords();
  const incoming: AnywhereIncoming[] = [];
  const notices: string[] = [];
  let state: AnywhereState | null = null;
  const hub = server.hub(userId);
  const api = server.api(userId);
  const store = createAnywhereStore(memoryIo());
  const service = createAnywhereService({
    api: options.registerGate
      ? {
          ...api,
          register: async (input) => {
            await options.registerGate;
            return api.register(input);
          },
        }
      : api,
    hub,
    store,
    links: links.opener(),
    manager: manager as unknown as AnywhereManagerPort,
    manage: manage as unknown as ManagePort,
    passwords,
    account: async () => ({
      deviceId: `device-${userId}`,
      displayName: server.users.get(userId)?.displayName ?? '',
      email: '',
    }),
    device: { name, platform: 'windows' },
    announce: (s) => {
      state = s;
    },
    showIncoming: (request) => incoming.push(request),
    hostedChanged: () => undefined,
    notify: (title, body) => notices.push(`${title}: ${body}`),
    ringMs: options.ringMs ?? 60_000,
    siteUrl: 'https://runovahq.test',
    agent: installer,
    ...(options.checkAccount ? { checkAccount: options.checkAccount } : {}),
    ...(options.send ? { send: options.send } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  return {
    service,
    store,
    installer,
    manager,
    manage,
    passwords,
    incoming,
    notices,
    hub,
    state: () => {
      if (!state) throw new Error('nothing announced yet');
      return state;
    },
  };
}

async function until(check: () => boolean, label = 'condition'): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out waiting for ${label}`);
}

/** Sam (1) owns the host and is in Ops with Kim (2); Lee (3) is a stranger. */
async function world(options: { ringMs?: number; send?: boolean } = {}) {
  const server = new FakeServer();
  server.user(1, 'Sam');
  server.user(2, 'Kim');
  server.user(3, 'Lee');
  server.team(10, 'Ops', [1, 2]);
  const links = new FakeLinks();
  const ports = { sam: fakeSendPort(), kim: fakeSendPort(), lee: fakeSendPort() };
  const withSend = (port: SendPort) => ({
    ringMs: options.ringMs,
    ...(options.send ? { send: port } : {}),
  });
  const sam = computer(server, links, 1, "Sam's desk", withSend(ports.sam));
  const kim = computer(server, links, 2, "Kim's laptop", withSend(ports.kim));
  const lee = computer(server, links, 3, "Lee's PC", withSend(ports.lee));
  await sam.service.start();
  await kim.service.start();
  await lee.service.start();
  const samId = sam.state().device?.remoteId ?? '';
  return { server, links, sam, kim, lee, samId, ports };
}

/** What a computer's send service is handed: the secured links of people sending it files. */
function fakeSendPort() {
  const port = {
    incoming: [] as { link: { readyState: number; close(): void }; from: SendSender }[],
    attachIncoming: vi.fn((link: { readyState: number; close(): void }, from: SendSender) => {
      port.incoming.push({ link, from });
    }),
  };
  return port;
}

describe('Runova Anywhere service: starting', () => {
  it('registers this computer, goes online, and tells the server nothing is allowed yet', async () => {
    const { server, sam, samId } = await world();

    expect(sam.state().status).toBe('online');
    expect(samId).toMatch(/^\d{9}$/);
    expect(server.online.has(sam.state().device?.id ?? -1)).toBe(true);
    const device = server.devices.find((d) => d.remoteId === samId);
    expect(device).toMatchObject({ allowOwnDevices: false, unattendedEnabled: false, teamIds: [] });
  });

  it('stays signed out without an account', async () => {
    const server = new FakeServer();
    const links = new FakeLinks();
    const announced: AnywhereState[] = [];
    const service = createAnywhereService({
      api: server.api(1),
      hub: server.hub(1),
      store: createAnywhereStore(memoryIo()),
      links: links.opener(),
      manager: fakeManager() as unknown as AnywhereManagerPort,
      passwords: memoryPasswords(),
      account: async () => null,
      device: { name: 'PC', platform: 'linux' },
      announce: (s) => announced.push(s),
      showIncoming: () => undefined,
      hostedChanged: () => undefined,
      notify: () => undefined,
    });

    await service.start();

    expect(service.state().status).toBe('signed-out');
    expect(server.devices).toEqual([]);
  });
});

describe('Runova Anywhere service: a teammate asks', () => {
  async function shownToOps() {
    const w = await world();
    await w.sam.service.updateSettings({ teamIds: [10] });
    await w.kim.service.refresh();
    return w;
  }

  it('shows the request to the person, and connects both sides once they accept', async () => {
    const { server, sam, kim, samId } = await shownToOps();

    await kim.service.connect({ remoteId: samId, intent: 'control' });
    await until(() => sam.incoming.length === 1, 'the request window');
    expect(kim.state().outgoing).toMatchObject({ phase: 'waiting', hostName: "Sam's desk" });
    expect(sam.incoming[0]).toMatchObject({
      relation: 'teammate',
      teams: ['Ops'],
      controller: { displayName: 'Kim' },
    });

    await sam.service.respondIncoming(sam.incoming[0].sessionId, {
      accept: true,
      permissions: { control: false, clipboard: true, files: false },
      alwaysAllow: false,
    });
    await until(() => kim.state().outgoing?.phase === 'connected', 'connected');
    await until(() => sam.state().hosted.length === 1, 'hosted');

    expect(kim.manager.attachClient).toHaveBeenCalledWith(expect.anything(), {
      deviceName: "Sam's desk",
      intent: 'control',
    });
    expect(kim.manager.windows).toBe(1);
    expect(sam.manager.hostPeers[0].info).toMatchObject({
      intent: 'control',
      permissions: { control: false, clipboard: true, files: false },
    });
    expect(sam.state().hosted[0]).toMatchObject({ controllerName: 'Kim', transport: 'direct' });
    expect(kim.state().outgoing?.safetyCode).toBe(sam.state().hosted[0].safetyCode);
    expect(server.connected).toEqual([
      { sessionId: sam.incoming[0].sessionId, transport: 'direct' },
    ]);
    expect(sam.notices.some((n) => n.includes('Kim'))).toBe(true);
  });

  it('tells the controller when the person declines', async () => {
    const { sam, kim, samId } = await shownToOps();

    await kim.service.connect({ remoteId: samId, intent: 'control' });
    await until(() => sam.incoming.length === 1);
    await sam.service.respondIncoming(sam.incoming[0].sessionId, {
      accept: false,
      permissions: { control: true, clipboard: true, files: false },
      alwaysAllow: false,
    });
    await until(() => kim.state().outgoing?.phase === 'failed');

    expect(kim.state().outgoing?.error).toMatch(/declined/);
    expect(sam.state().incoming).toEqual([]);
  });

  it('declines on its own when no one answers in time', async () => {
    const w = await world({ ringMs: 50 });
    await w.sam.service.updateSettings({ teamIds: [10] });
    await w.kim.service.refresh();

    await w.kim.service.connect({ remoteId: w.samId, intent: 'control' });
    await until(() => w.kim.state().outgoing?.phase === 'failed', 'declined after the timeout');

    expect(w.sam.state().incoming).toEqual([]);
  });

  it('lets in a teammate who is always allowed without asking', async () => {
    const { sam, kim, samId } = await shownToOps();
    await kim.service.connect({ remoteId: samId, intent: 'control' });
    await until(() => sam.incoming.length === 1);
    await sam.service.respondIncoming(sam.incoming[0].sessionId, {
      accept: true,
      permissions: { control: true, clipboard: true, files: false },
      alwaysAllow: true,
    });
    await until(() => kim.state().outgoing?.phase === 'connected');
    expect(sam.state().settings.alwaysAllow).toEqual([{ userId: 2, displayName: 'Kim' }]);

    await kim.service.connect({ remoteId: samId, intent: 'files' });
    await until(() => sam.manager.hostPeers.length === 2, 'the second session');

    expect(sam.incoming).toHaveLength(1);
    expect(sam.manager.hostPeers[1].info.intent).toBe('files');
  });

  it('can end a hosted session from this computer', async () => {
    const { sam, kim, samId } = await shownToOps();
    await kim.service.connect({ remoteId: samId, intent: 'control' });
    await until(() => sam.incoming.length === 1);
    await sam.service.respondIncoming(sam.incoming[0].sessionId, {
      accept: true,
      permissions: { control: true, clipboard: true, files: false },
      alwaysAllow: false,
    });
    await until(() => sam.state().hosted.length === 1);

    sam.service.endHosted(sam.state().hosted[0].sessionId);
    await until(() => kim.state().outgoing === null, 'the controller sees it end');

    expect(sam.state().hosted).toEqual([]);
    expect(sam.manager.ended).toEqual(['peer-1']);
  });

  it('pauses input for every hosted session', async () => {
    const { sam } = await shownToOps();

    sam.service.pauseInput(true);

    expect(sam.manager.paused).toBe(true);
    expect(sam.state().inputPaused).toBe(true);
  });
});

describe('Runova Anywhere service: a password', () => {
  it('refuses a weak password and keeps a good one as a secret, not the password', async () => {
    const { server, sam, samId } = await world();

    await expect(sam.service.setPassword('short')).rejects.toThrow(/10 characters/);
    await sam.service.setPassword('purple monkey dishwasher');

    expect(sam.state().settings.passwordSet).toBe(true);
    expect(server.devices.find((d) => d.remoteId === samId)?.unattendedEnabled).toBe(true);
  });

  it('asks a stranger for the password before ringing anyone', async () => {
    const { server, lee, samId } = await world();

    await lee.service.connect({ remoteId: samId, intent: 'control' });

    expect(lee.state().outgoing).toMatchObject({ phase: 'needs-password', wrongPassword: false });
    expect(server.requests).toEqual([]);
  });

  it('connects a stranger with the right password, without asking anyone, and saves it when asked', async () => {
    const { sam, lee, samId } = await world();
    await sam.service.setPassword('purple monkey dishwasher');

    await lee.service.connect({
      remoteId: samId,
      intent: 'control',
      password: 'purple monkey dishwasher',
      savePassword: true,
    });
    await until(() => lee.state().outgoing?.phase === 'connected', 'connected');

    expect(sam.incoming).toEqual([]);
    expect(lee.state().outgoing?.hostName).toBe('');
    expect(lee.passwords.entries.has(samId)).toBe(true);
    expect([...lee.passwords.entries.values()][0].secret).toHaveLength(32);
    expect(lee.state().recent[0]).toMatchObject({ remoteId: samId, savedPassword: true });
  });

  it('uses a saved password next time without asking for it', async () => {
    const { sam, lee, samId } = await world();
    await sam.service.setPassword('purple monkey dishwasher');
    await lee.service.connect({
      remoteId: samId,
      intent: 'control',
      password: 'purple monkey dishwasher',
      savePassword: true,
    });
    await until(() => lee.state().outgoing?.phase === 'connected');
    // The host takes one password try at a time; this one ends once it lets Lee in.
    await until(() => sam.manager.hostPeers.length === 1, 'the host let Lee in');
    lee.service.disconnect();

    await lee.service.connect({ remoteId: samId, intent: 'control' });
    await until(() => lee.manager.clients.length === 2, 'connected again');
  });

  it('says the password was wrong, and the host counts it', async () => {
    const { sam, lee, samId } = await world();
    await sam.service.setPassword('purple monkey dishwasher');

    await lee.service.connect({
      remoteId: samId,
      intent: 'control',
      password: 'purple monkey dishwasher!',
    });
    await until(() => lee.state().outgoing?.phase === 'needs-password', 'asked again');

    expect(lee.state().outgoing?.wrongPassword).toBe(true);
    await until(() => sam.service.passwordFailures() === 1, 'the host counted it');
    expect(sam.manager.hostPeers).toEqual([]);
  });

  it('forgets a saved password that stopped working', async () => {
    const { sam, lee, samId } = await world();
    await sam.service.setPassword('purple monkey dishwasher');
    await lee.service.connect({
      remoteId: samId,
      intent: 'control',
      password: 'purple monkey dishwasher',
      savePassword: true,
    });
    await until(() => lee.state().outgoing?.phase === 'connected');
    await until(() => sam.manager.hostPeers.length === 1, 'the host let Lee in');
    lee.service.disconnect();
    await sam.service.setPassword('a completely new phrase');

    await lee.service.connect({ remoteId: samId, intent: 'control' });
    await until(() => lee.state().outgoing?.phase === 'needs-password');

    expect(lee.passwords.entries.has(samId)).toBe(false);
  });

  /**
   * A controller that learns from the host's reply whether its guess was right, then hangs up
   * instead of saying so. Sam's clock is the test's, so the waits between tries can be skipped.
   */
  async function guessing() {
    let clock = 1_000_000;
    const server = new FakeServer();
    server.user(1, 'Sam');
    server.user(3, 'Lee');
    const links = new FakeLinks();
    const sam = computer(server, links, 1, "Sam's desk", { now: () => clock });
    const lee = computer(server, links, 3, "Lee's PC");
    await sam.service.start();
    await lee.service.start();
    await sam.service.setPassword('purple monkey dishwasher');
    const samId = sam.state().device?.remoteId ?? '';
    const leeDevice = lee.state().device?.id ?? -1;
    const identity = await lee.store.identity();

    const ring = async () => {
      const result = await lee.hub.requestConnect({
        remoteId: samId,
        mode: 'password',
        controllerDeviceId: leeDevice,
        intent: 'control',
      });
      if (!result.sessionId || !result.host) throw new Error('the hub did not ring');
      return { sessionId: result.sessionId, hostKey: result.host.identityKey };
    };
    const openController = (sessionId: string) =>
      links
        .opener()
        .open({ sessionId, role: 'controller', relayOnly: false, signal: () => undefined });
    const guessAndHangUp = async (guess: string) => {
      const { sessionId, hostKey } = await ring();
      const opened = await openController(sessionId);
      const transport: LinkTransport = {
        ...opened.transport,
        // The first frame back is the host's reply: enough to check the guess, so hang up there.
        onFrame: () => opened.transport.onFrame(() => opened.transport.close('hung up')),
      };
      await new SecureLink(transport)
        .runAsController({
          sessionId,
          mode: 'password',
          identity,
          expectedHostKey: fromB64u(hostKey),
          passwordSecret: await derivePasswordSecret(guess, hostKey),
          localFingerprint: '',
          remoteFingerprint: '',
        })
        .catch(() => undefined);
      return sessionId;
    };
    return {
      server,
      links,
      sam,
      ring,
      openController,
      guessAndHangUp,
      wait: (ms: number) => {
        clock += ms;
      },
    };
  }

  it('counts a guess when the controller hangs up after the reply, and locks after 10', async () => {
    const { server, links, sam, ring, guessAndHangUp, wait } = await guessing();

    for (let i = 1; i <= 10; i++) {
      const sessionId = await guessAndHangUp(`wrong guess number ${i}`);
      await until(() => server.ends.includes(sessionId), `guess ${i} over at the host`);
      expect(sam.service.passwordFailures()).toBe(i);
      wait(61_000);
    }

    expect(sam.state().passwordLockedUntil).not.toBeNull();
    expect(sam.notices.some((n) => n.startsWith('Password access is locked'))).toBe(true);
    const { sessionId } = await ring();
    await until(() => !server.sessions.has(sessionId), 'the 11th request answered');
    expect(links.opened.some((o) => o.sessionId === sessionId && o.role === 'host')).toBe(false);
    expect(sam.manager.hostPeers).toEqual([]);
  });

  it('takes one password try at a time', async () => {
    const { server, links, sam, ring, openController } = await guessing();
    const first = await ring();
    const opened = await openController(first.sessionId);

    const second = await ring();
    await until(() => !server.sessions.has(second.sessionId), 'the second request answered');
    expect(links.opened.some((o) => o.sessionId === second.sessionId && o.role === 'host')).toBe(
      false,
    );

    opened.transport.close('gone');
    await until(() => sam.service.passwordFailures() === 1, 'the first try counted');
  });
});

describe('Runova Anywhere service: other outcomes', () => {
  it('says when the other computer is offline', async () => {
    const { sam, kim, samId } = await world();
    await sam.service.updateSettings({ teamIds: [10] });
    await kim.service.refresh();
    await sam.service.stop();

    await kim.service.connect({ remoteId: samId, intent: 'control' });

    expect(kim.state().outgoing).toMatchObject({
      phase: 'failed',
      error: expect.stringMatching(/offline/),
    });
  });

  it('refuses an ID that is not nine digits', async () => {
    const { kim } = await world();

    await kim.service.connect({ remoteId: '12345', intent: 'control' });

    expect(kim.state().outgoing).toMatchObject({
      phase: 'failed',
      error: expect.stringMatching(/9-digit/),
    });
  });

  it('stops when the host key changed since last time, until the person trusts the new one', async () => {
    const { server, sam, kim, samId } = await world();
    await sam.service.updateSettings({ teamIds: [10] });
    await kim.service.refresh();
    await kim.service.connect({ remoteId: samId, intent: 'control' });
    await until(() => sam.incoming.length === 1);
    await sam.service.respondIncoming(sam.incoming[0].sessionId, {
      accept: true,
      permissions: { control: true, clipboard: true, files: false },
      alwaysAllow: true,
    });
    await until(() => kim.state().outgoing?.phase === 'connected');
    kim.service.disconnect();
    const device = server.devices.find((d) => d.remoteId === samId);
    if (device) device.identityKey = 'A'.repeat(43);

    await kim.service.connect({ remoteId: samId, intent: 'control' });

    expect(kim.state().outgoing?.phase).toBe('key-changed');
    expect(kim.manager.clients).toHaveLength(1);
  });

  it('marks a teammate computer online and offline as the hub says', async () => {
    const { sam, kim } = await world();
    await sam.service.updateSettings({ teamIds: [10] });
    await kim.service.refresh();
    const entry = kim.state().directory.teammates[0];

    kim.hub.handlers?.presence({ deviceId: entry.id, remoteId: entry.remoteId, online: false });

    expect(kim.state().directory.teammates[0].online).toBe(false);
  });

  it('keeps my phones in the directory and moves them as the hub says', async () => {
    const { server, sam } = await world();
    server.phones.push({ id: 900, remoteId: '100000900', name: 'Runova app', userId: 1 });
    await sam.service.refresh();
    expect(sam.state().directory.phones).toEqual([
      expect.objectContaining({ name: 'Runova app', kind: 'phone', online: false }),
    ]);

    sam.hub.handlers?.presence({
      deviceId: 900,
      remoteId: '100000900',
      online: true,
      features: ['receive-files'],
    });

    expect(sam.state().directory.phones[0]).toMatchObject({
      online: true,
      features: ['receive-files'],
    });
  });

  it('reads a directory from a website that lists no phones as having none', async () => {
    const { server, sam } = await world();
    server.listsPhones = false;

    await sam.service.refresh();

    expect(sam.state().directory.phones).toEqual([]);
  });

  it('pushes the access settings to the server', async () => {
    const { server, sam, samId } = await world();

    await sam.service.updateSettings({ allowOwnDevices: true, teamIds: [10] });

    expect(server.devices.find((d) => d.remoteId === samId)).toMatchObject({
      allowOwnDevices: true,
      teamIds: [10],
    });
    expect(sam.state().settings).toMatchObject({ allowOwnDevices: true, teamIds: [10] });
  });
});

describe('Runova Anywhere service: finding teammates', () => {
  it('lists a teammate computer as soon as it is shown to a shared team, with no restart', async () => {
    const { sam, kim } = await world();
    expect(kim.state().directory.teammates).toEqual([]);

    await sam.service.updateSettings({ teamIds: [10] });

    await until(() => kim.state().directory.teammates.length === 1, "Sam's desk on Kim's list");
    expect(kim.state().directory.teammates[0]).toMatchObject({
      name: "Sam's desk",
      online: true,
      owner: { displayName: 'Sam' },
    });
  });

  it('takes a teammate computer off the list once it is no longer shown to the team', async () => {
    const { sam, kim } = await world();
    await sam.service.updateSettings({ teamIds: [10] });
    await until(() => kim.state().directory.teammates.length === 1, "Sam's desk on Kim's list");

    await sam.service.updateSettings({ teamIds: [] });

    await until(
      () => kim.state().directory.teammates.length === 0,
      "Sam's desk gone from Kim's list",
    );
  });

  it('names the people I share a team with, even before they show a computer', async () => {
    const { sam, lee } = await world();

    expect(sam.state().directory.people).toEqual([
      { userId: 2, displayName: 'Kim', teams: [{ id: 10, name: 'Ops' }] },
    ]);
    expect(lee.state().directory.people).toEqual([]);
  });

  it('names nobody when the website is too old to say who is in my teams', async () => {
    const { server, sam } = await world();
    server.namesPeople = false;

    await sam.service.refresh();

    expect(sam.state().directory.people).toEqual([]);
  });

  it('reads the directory again after the hub reconnects, since it missed what changed meanwhile', async () => {
    const { server, kim } = await world();
    const before = server.directoryReads.get(2) ?? 0;

    kim.hub.handlers?.reconnected();

    await until(() => (server.directoryReads.get(2) ?? 0) > before, 'a fresh directory');
  });

  it('is offline, and tries again, when the hub came back but did not hear this computer is on', async () => {
    const { server, sam } = await world();
    const id = sam.state().device?.id ?? -1;
    server.online.delete(id);
    vi.spyOn(sam.hub, 'goOnline').mockRejectedValueOnce(new Error('the connection dropped'));
    vi.useFakeTimers();
    try {
      sam.hub.handlers?.reconnected();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sam.state().status).toBe('offline');
      expect(server.online.has(id)).toBe(false);

      await vi.advanceTimersByTimeAsync(60_000);
      expect(server.online.has(id)).toBe(true);
      expect(sam.state().status).toBe('online');
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads the directory once for many asks that come together, then once more for the latest', async () => {
    const { server, kim } = await world();
    const before = server.directoryReads.get(2) ?? 0;

    await Promise.all([
      kim.service.refresh(),
      kim.service.refresh(),
      kim.service.refresh(),
      kim.service.refresh(),
    ]);

    expect((server.directoryReads.get(2) ?? 0) - before).toBeLessThanOrEqual(2);
  });

  it('does not reread the directory when one of my own known computers comes or goes', async () => {
    const { server, sam } = await world();
    const desk = sam.state().directory.mine[0];
    const before = server.directoryReads.get(1) ?? 0;

    sam.hub.handlers?.presence({ deviceId: desk.id, remoteId: desk.remoteId, online: false });
    await new Promise((r) => setTimeout(r, 600));

    expect(server.directoryReads.get(1) ?? 0).toBe(before);
  });
});

describe('Runova Anywhere service: the background agent', () => {
  it('registers its own key, gets its secret and installs with the owner settings', async () => {
    const { server, sam, samId } = await world();
    await sam.service.updateSettings({ allowOwnDevices: true });

    await sam.service.enableAgent();

    const config = sam.installer.configs[0];
    const device = server.devices.find((d) => d.remoteId === samId);
    expect(config).toMatchObject({
      siteUrl: 'https://runovahq.test',
      remoteId: samId,
      deviceId: device?.id,
      deviceName: "Sam's desk",
      agentSecret: `ras1.secret-for-${device?.id}`,
      passwordSecret: null,
      allowOwnDevices: true,
      alwaysAllow: [],
    });
    expect(fromB64u(config.identitySeed)).toHaveLength(32);
    expect(b64u(identityFromSeed(fromB64u(config.identitySeed)).publicKey)).toBe(
      server.agents.get(device?.id ?? -1),
    );
    expect(server.agents.get(device?.id ?? -1)).not.toBe(device?.identityKey);
    expect(sam.state().settings.agent).toMatchObject({ installed: true, unavailableReason: null });
  });

  it('needs the password again to give the agent its own password secret, and checks it', async () => {
    const { server, sam, samId } = await world();
    await sam.service.setPassword('purple monkey dishwasher');

    await expect(sam.service.enableAgent()).rejects.toThrow(/password/);
    await expect(sam.service.enableAgent('not it at all')).rejects.toThrow(/does not match/);
    await sam.service.enableAgent('purple monkey dishwasher');

    const agentKey =
      server.agents.get(server.devices.find((d) => d.remoteId === samId)?.id ?? -1) ?? '';
    const expected = await derivePasswordSecret('purple monkey dishwasher', agentKey);
    expect(sam.installer.configs[0].passwordSecret).toBe(b64u(expected));
  });

  it('takes the agent off the website again when installing fails', async () => {
    const server = new FakeServer();
    server.user(1, 'Sam');
    const links = new FakeLinks();
    const sam = computer(server, links, 1, "Sam's desk", {
      installer: fakeInstaller({ fail: true }),
    });
    await sam.service.start();

    await expect(sam.service.enableAgent()).rejects.toThrow(/permission/);

    expect(server.agents.size).toBe(0);
    expect(sam.state().settings.agent.installed).toBe(false);
  });

  it('uninstalls and takes the agent off the website', async () => {
    const { server, sam } = await world();
    await sam.service.enableAgent();

    await sam.service.disableAgent();

    expect(sam.installer.isInstalled).toBe(false);
    expect(server.agents.size).toBe(0);
    expect(sam.state().settings.agent.installed).toBe(false);
  });

  it('sets the agent up again when the password changes, so it keeps working', async () => {
    const { sam } = await world();
    await sam.service.setPassword('purple monkey dishwasher');
    await sam.service.enableAgent('purple monkey dishwasher');

    await sam.service.setPassword('an entirely new phrase');

    expect(sam.installer.configs).toHaveLength(2);
    expect(sam.installer.configs[1].passwordSecret).not.toBe(
      sam.installer.configs[0].passwordSecret,
    );
  });
});

describe('Runova Anywhere service: pinned keys', () => {
  /** Kim has connected to Sam's desk once, so its app key is pinned; then its agent answers. */
  async function agentAnswers() {
    const w = await world({ send: true });
    await w.sam.service.updateSettings({ teamIds: [10] });
    await w.kim.service.refresh();
    await w.kim.service.connect({ remoteId: w.samId, intent: 'control' });
    await until(() => w.sam.incoming.length === 1);
    await w.sam.service.respondIncoming(w.sam.incoming[0].sessionId, {
      accept: true,
      permissions: { control: true, clipboard: true, files: false },
      alwaysAllow: true,
    });
    await until(() => w.kim.state().outgoing?.phase === 'connected');
    w.kim.service.disconnect();
    const device = w.server.devices.find((d) => d.remoteId === w.samId);
    w.server.agents.set(device?.id ?? -1, 'B'.repeat(43));
    w.server.agentAnswers.add(device?.id ?? -1);
    return { ...w, appKey: device?.identityKey ?? '' };
  }

  it('stops at a changed key when the hub says the agent answers with a key not pinned for that ID', async () => {
    const { kim, samId, appKey } = await agentAnswers();

    await kim.service.connect({ remoteId: samId, intent: 'control' });

    expect(kim.state().outgoing?.phase).toBe('key-changed');
    expect(kim.manager.clients).toHaveLength(1);
    expect(await kim.store.pin(`${samId}#agent`)).toBeNull();
    expect(await kim.store.pin(samId)).toBe(appKey);
  });

  it('pins the agent key apart from the app key once the person trusts it', async () => {
    const { server, kim, samId, appKey } = await agentAnswers();
    await kim.service.connect({ remoteId: samId, intent: 'control' });

    await kim.service.trustNewKey();

    expect(await kim.store.pin(`${samId}#agent`)).toBe('B'.repeat(43));
    expect(await kim.store.pin(samId)).toBe(appKey);
    kim.service.disconnect();
    await kim.service.connect({ remoteId: samId, intent: 'control' });
    expect(kim.state().outgoing?.phase).not.toBe('key-changed');
    kim.service.disconnect();
    server.agentAnswers.clear();
    await kim.service.connect({ remoteId: samId, intent: 'control' });
    expect(kim.state().outgoing?.phase).not.toBe('key-changed');
  });

  it('will not send files to a key the hub says is the agent before it is trusted', async () => {
    const { kim, samId, ports } = await agentAnswers();

    await expect(kim.service.dial(samId, 'send')).rejects.toMatchObject({
      reason: 'key-changed',
    });
    expect(ports.sam.incoming).toHaveLength(0);
    expect(await kim.store.pin(`${samId}#agent`)).toBeNull();
  });
});

describe('Runova Anywhere service: letting in without asking', () => {
  /** Sam's laptop, in Sam's own account, next to Sam's desk, which lets his computers in. */
  async function twoOfSams() {
    const w = await world();
    await w.sam.service.updateSettings({ allowOwnDevices: true });
    const laptop = computer(w.server, w.links, 1, "Sam's laptop");
    await laptop.service.start();
    return { ...w, laptop };
  }

  it('asks once about my own computer, then lets that key straight in', async () => {
    const { sam, laptop, samId } = await twoOfSams();

    await laptop.service.connect({ remoteId: samId, intent: 'control' });
    await until(() => sam.incoming.length === 1, 'asked the first time');
    await sam.service.respondIncoming(sam.incoming[0].sessionId, {
      accept: true,
      permissions: { control: true, clipboard: true, files: false },
      alwaysAllow: false,
    });
    await until(() => sam.manager.hostPeers.length === 1);
    laptop.service.disconnect();

    await laptop.service.connect({ remoteId: samId, intent: 'control' });
    await until(() => sam.manager.hostPeers.length === 2, 'let in the second time');
    expect(sam.incoming).toHaveLength(1);
  });

  it('asks about a key the hub names for my account that nobody here accepted', async () => {
    const { server, sam, laptop, samId } = await twoOfSams();
    await laptop.service.connect({ remoteId: samId, intent: 'control' });
    await until(() => sam.incoming.length === 1);
    await sam.service.respondIncoming(sam.incoming[0].sessionId, {
      accept: true,
      permissions: { control: true, clipboard: true, files: false },
      alwaysAllow: false,
    });
    await until(() => sam.manager.hostPeers.length === 1);
    laptop.service.disconnect();
    const announced = server.devices.find((d) => d.name === "Sam's laptop");
    if (announced) announced.identityKey = 'C'.repeat(43);

    await laptop.service.connect({ remoteId: samId, intent: 'control' });

    await until(() => sam.incoming.length === 2, 'asked about the new key');
    expect(sam.manager.hostPeers).toHaveLength(1);
  });

  it('asks about an always-allowed teammate whose key nobody here accepted', async () => {
    const { server, sam, kim, samId } = await world();
    await sam.service.updateSettings({ teamIds: [10] });
    await kim.service.refresh();
    await kim.service.connect({ remoteId: samId, intent: 'control' });
    await until(() => sam.incoming.length === 1);
    await sam.service.respondIncoming(sam.incoming[0].sessionId, {
      accept: true,
      permissions: { control: true, clipboard: true, files: false },
      alwaysAllow: true,
    });
    await until(() => sam.manager.hostPeers.length === 1);
    kim.service.disconnect();
    const announced = server.devices.find((d) => d.name === "Kim's laptop");
    if (announced) announced.identityKey = 'C'.repeat(43);

    await kim.service.connect({ remoteId: samId, intent: 'control' });

    await until(() => sam.incoming.length === 2, 'asked about the new key');
    expect(sam.manager.hostPeers).toHaveLength(1);
  });
});

describe('Runova Anywhere service: signing out', () => {
  async function ringing() {
    const w = await world();
    await w.sam.service.updateSettings({ teamIds: [10] });
    await w.kim.service.refresh();
    await w.kim.service.connect({ remoteId: w.samId, intent: 'control' });
    await until(() => w.sam.incoming.length === 1, 'the request window');
    return w;
  }

  async function connected() {
    const w = await ringing();
    await w.sam.service.respondIncoming(w.sam.incoming[0].sessionId, {
      accept: true,
      permissions: { control: true, clipboard: true, files: false },
      alwaysAllow: false,
    });
    await until(() => w.sam.state().hosted.length === 1, 'hosted');
    await until(() => w.kim.state().outgoing?.phase === 'connected', 'connected');
    return w;
  }

  it('drops the session when the computer being controlled signs out', async () => {
    const { sam, kim } = await connected();

    await sam.service.stop();

    expect(sam.state().hosted).toEqual([]);
    expect(sam.manager.ended).toEqual(['peer-1']);
    await until(() => kim.state().outgoing === null, 'the controller sees it end');
  });

  it('drops the session when the computer in control signs out', async () => {
    const { sam, kim } = await connected();

    await kim.service.stop();

    expect(kim.state().outgoing).toBeNull();
    await until(() => sam.state().hosted.length === 0, 'the host sees it end');
  });

  it('closes a request still waiting for an answer', async () => {
    const { sam } = await ringing();

    await sam.service.stop();

    expect(sam.state().incoming).toEqual([]);
  });

  it('keeps nothing of the account in what the screens can read', async () => {
    const { kim } = await connected();
    expect(kim.state().directory.teammates).not.toEqual([]);

    await kim.service.stop();

    expect(kim.state()).toMatchObject({
      status: 'signed-out',
      account: null,
      device: null,
      recent: [],
      directory: { mine: [], teammates: [] },
    });
  });

  it('stays signed out when the sign-out arrives while it is still starting', async () => {
    const server = new FakeServer();
    server.user(1, 'Sam');
    let open = () => undefined as void;
    const registerGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const sam = computer(server, new FakeLinks(), 1, "Sam's desk", { registerGate });
    const starting = sam.service.start();
    await new Promise((resolve) => setTimeout(resolve, 20));

    await sam.service.stop();
    open();
    await starting;

    expect(sam.state()).toMatchObject({ status: 'signed-out', account: null, device: null });
    expect(server.online.size).toBe(0);
  });

  it('asks whether it is still signed in when the hub drops', async () => {
    const server = new FakeServer();
    server.user(1, 'Sam');
    let checks = 0;
    const sam = computer(server, new FakeLinks(), 1, "Sam's desk", {
      checkAccount: () => {
        checks += 1;
      },
    });
    await sam.service.start();

    sam.hub.handlers?.disconnected();

    expect(checks).toBe(1);
  });
});

describe('Runova Anywhere service: a phone asks to manage this computer', () => {
  async function withPhone() {
    const w = await world();
    const phone = computer(w.server, w.links, 1, 'Runova app');
    await phone.service.start();
    await w.sam.service.refresh();
    return { ...w, phone };
  }

  const approve = (scopes: ManageScope[]) => ({
    accept: true,
    permissions: { control: false, clipboard: false, files: false },
    alwaysAllow: false,
    scopes,
  });

  it('asks the person the first time, even when own devices may connect freely', async () => {
    const { sam, phone, samId } = await withPhone();
    await sam.service.updateSettings({ allowOwnDevices: true });

    await phone.service.connect({ remoteId: samId, intent: 'manage' });
    await until(() => sam.incoming.length === 1, 'the request window');

    expect(sam.incoming[0]).toMatchObject({ intent: 'manage', relation: 'own' });
    expect(sam.manage.attach).not.toHaveBeenCalled();
  });

  it('opens a session with the scopes the person chose, and core always', async () => {
    const { sam, phone, samId } = await withPhone();

    await phone.service.connect({ remoteId: samId, intent: 'manage' });
    await until(() => sam.incoming.length === 1);
    await sam.service.respondIncoming(sam.incoming[0].sessionId, approve(['git']));
    await until(() => sam.manage.sessions.length === 1, 'a management session');

    expect(sam.manage.sessions[0].phone).toMatchObject({
      name: 'Runova app',
      scopes: ['core', 'git'],
    });
    expect(sam.manager.attachHostPeer).not.toHaveBeenCalled();
  });

  it('lets an approved phone straight back in', async () => {
    const { sam, phone, samId } = await withPhone();
    await phone.service.connect({ remoteId: samId, intent: 'manage' });
    await until(() => sam.incoming.length === 1);
    await sam.service.respondIncoming(sam.incoming[0].sessionId, approve([]));
    await until(() => sam.manage.sessions.length === 1);
    phone.service.disconnect();
    await until(() => sam.state().trustedPhones[0]?.connected === false, 'hung up');

    await phone.service.connect({ remoteId: samId, intent: 'manage' });
    await until(() => sam.manage.sessions.length === 2, 'the second session');

    expect(sam.incoming).toHaveLength(1);
  });

  it('asks again after the phone is forgotten, and ends the session it had', async () => {
    const { sam, phone, samId } = await withPhone();
    await phone.service.connect({ remoteId: samId, intent: 'manage' });
    await until(() => sam.incoming.length === 1);
    await sam.service.respondIncoming(sam.incoming[0].sessionId, approve([]));
    await until(() => sam.manage.sessions.length === 1);
    const key = sam.state().trustedPhones[0].key;

    await sam.service.forgetPhone(key);
    await until(() => sam.state().trustedPhones.length === 0, 'forgotten');
    await until(() => phone.state().outgoing === null, 'the phone sees the end');

    await phone.service.connect({ remoteId: samId, intent: 'manage' });
    await until(() => sam.incoming.length === 2, 'asked again');
  });

  it('shows a code to compare with the phone before anyone approves it', async () => {
    const { sam, phone, samId } = await withPhone();

    await phone.service.connect({ remoteId: samId, intent: 'manage' });
    await until(() => sam.incoming.length === 1);

    expect(sam.incoming[0].controller.fingerprint).toMatch(/^[0-9A-F]{4} [0-9A-F]{4}$/);
  });

  it('ends a phone session when the computer signs out', async () => {
    const { sam, phone, samId } = await withPhone();
    await phone.service.connect({ remoteId: samId, intent: 'manage' });
    await until(() => sam.incoming.length === 1);
    await sam.service.respondIncoming(sam.incoming[0].sessionId, approve([]));
    await until(() => sam.manage.sessions.length === 1);

    await sam.service.stop();

    await until(() => phone.state().outgoing === null, 'the phone sees the end');
  });

  it('ends a phone session when connections are switched off', async () => {
    const { sam, phone, samId } = await withPhone();
    await phone.service.connect({ remoteId: samId, intent: 'manage' });
    await until(() => sam.incoming.length === 1);
    await sam.service.respondIncoming(sam.incoming[0].sessionId, approve([]));
    await until(() => sam.manage.sessions.length === 1);

    await sam.service.updateSettings({ acceptConnections: false });

    await until(() => phone.state().outgoing === null, 'the phone sees the end');
  });

  it('applies changed scopes by ending the session, so the phone reconnects with them', async () => {
    const { sam, phone, samId } = await withPhone();
    await phone.service.connect({ remoteId: samId, intent: 'manage' });
    await until(() => sam.incoming.length === 1);
    await sam.service.respondIncoming(sam.incoming[0].sessionId, approve(['vault']));
    await until(() => sam.manage.sessions.length === 1);
    const key = sam.state().trustedPhones[0].key;

    await sam.service.setPhoneScopes(key, ['git']);
    await until(() => phone.state().outgoing === null, 'the old session ended');
    await phone.service.connect({ remoteId: samId, intent: 'manage' });
    await until(() => sam.manage.sessions.length === 2);

    expect(sam.manage.sessions[1].phone.scopes).toEqual(['core', 'git']);
  });

  it('declines a teammate, whatever the server said', async () => {
    const { server, sam, kim, samId } = await withPhone();
    await sam.service.updateSettings({ teamIds: [10] });
    await kim.service.refresh();

    await kim.service.connect({ remoteId: samId, intent: 'manage' });
    await until(() => kim.state().outgoing?.phase === 'failed', 'declined');

    expect(sam.incoming).toHaveLength(0);
    expect(server.connected).toHaveLength(0);
  });

  it('declines every phone when connections are switched off', async () => {
    const { sam, phone, samId } = await withPhone();
    await sam.service.updateSettings({ acceptConnections: false });

    await phone.service.connect({ remoteId: samId, intent: 'manage' });
    await until(() => phone.state().outgoing?.phase === 'failed', 'declined');

    expect(sam.incoming).toHaveLength(0);
  });

  it('treats a new key on the same phone as a new phone', async () => {
    const { server, sam, phone, samId } = await withPhone();
    await phone.service.connect({ remoteId: samId, intent: 'manage' });
    await until(() => sam.incoming.length === 1);
    await sam.service.respondIncoming(sam.incoming[0].sessionId, approve([]));
    await until(() => sam.manage.sessions.length === 1);
    phone.service.disconnect();
    await until(() => sam.state().trustedPhones[0]?.connected === false);
    const record = server.devices.find((d) => d.name === 'Runova app');
    if (!record) throw new Error('no phone record');
    record.identityKey = b64u(identityFromSeed(new Uint8Array(32).fill(5)).publicKey);

    await phone.service.connect({ remoteId: samId, intent: 'manage' });
    await until(() => sam.incoming.length === 2, 'asked about the new key');

    expect(sam.manage.sessions).toHaveLength(1);
  });
});

// --- Sending files (E112) ----------------------------------------------------------

/** Sam shows his desk to Ops, so Kim may send files to it. */
async function sendingWorld() {
  const w = await world({ send: true });
  await w.sam.service.updateSettings({ teamIds: [10] });
  await w.kim.service.refresh();
  return w;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('Runova Anywhere service: sending files', () => {
  it('tells the hub, and only the hub, that this computer takes files', async () => {
    const { server } = await world({ send: true });

    expect([...server.featuresOf.values()]).toEqual([
      ['receive-files'],
      ['receive-files'],
      ['receive-files'],
    ]);
    expect(server.devices.every((d) => !('features' in d))).toBe(true);
  });

  it('says nothing about files without a send service', async () => {
    const { server } = await world();

    expect([...server.featuresOf.values()]).toEqual([[], [], []]);
  });

  it('never reports a send to the website as a session', async () => {
    const w = await sendingWorld();

    const dialed = await w.kim.service.dial(w.samId, 'send');
    await until(() => w.ports.sam.incoming.length === 1, 'the hosted send');

    expect(w.server.connected.map((c) => c.sessionId)).not.toContain(dialed.sessionId);
  });

  it('learns when a teammate computer comes online ready for files', async () => {
    const w = await sendingWorld();
    const samsDesk = w.kim.state().directory.teammates[0];

    w.kim.hub.handlers?.presence({
      deviceId: samsDesk.id,
      remoteId: samsDesk.remoteId,
      online: true,
      features: [],
    });

    expect(w.kim.state().directory.teammates[0].features).toEqual([]);
  });

  it('opens a send next to a live control session, and hands the other side its link', async () => {
    const w = await sendingWorld();
    void w.kim.service.connect({ remoteId: w.samId, intent: 'control' });
    await until(() => w.sam.incoming.length === 1, 'the control request');
    await w.sam.service.respondIncoming(w.sam.incoming[0].sessionId, {
      accept: true,
      permissions: { control: true, clipboard: true, files: false },
      alwaysAllow: false,
    });
    await until(() => w.kim.state().outgoing?.phase === 'connected', 'the control session');

    const dialed = await w.kim.service.dial(w.samId, 'send');

    expect(dialed.link.readyState).toBe(1);
    expect(dialed.host).toMatchObject({ remoteId: w.samId, name: "Sam's desk", kind: 'app' });
    await until(() => w.ports.sam.incoming.length === 1, 'the hosted send');
    expect(w.ports.sam.incoming[0].from).toMatchObject({
      displayName: 'Kim',
      deviceName: "Kim's laptop",
      relation: 'teammate',
      teams: ['Ops'],
    });
    expect(w.kim.state().outgoing?.phase).toBe('connected');
    // Nobody is asked at the hub for a send: the list of files comes over the link first.
    expect(w.sam.incoming).toHaveLength(1);
  });

  it('carries two sends at once', async () => {
    const w = await sendingWorld();

    const [first, second] = await Promise.all([
      w.kim.service.dial(w.samId, 'send'),
      w.kim.service.dial(w.samId, 'send'),
    ]);

    expect(first.sessionId).not.toBe(second.sessionId);
    await until(() => w.ports.sam.incoming.length === 2, 'both hosted sends');
  });

  it('is turned away by a computer that takes files only from its own devices', async () => {
    const w = await sendingWorld();
    await w.sam.service.updateSettings({ receiveFrom: 'own' });

    await expect(w.kim.service.dial(w.samId, 'send')).rejects.toMatchObject({
      reason: 'declined',
    });
    expect(w.ports.sam.incoming).toHaveLength(0);
  });

  it('turns away a send from my own computer while connections are switched off', async () => {
    const w = await world({ send: true });
    await w.sam.service.updateSettings({ acceptConnections: false, autoAcceptOwn: true });
    const laptop = computer(w.server, w.links, 1, "Sam's laptop", { send: fakeSendPort() });
    await laptop.service.start();

    await expect(laptop.service.dial(w.samId, 'send')).rejects.toMatchObject({
      reason: 'declined',
    });
    expect(w.ports.sam.incoming).toHaveLength(0);
  });

  it('takes no more than four sends at a time', async () => {
    const w = await sendingWorld();
    for (let i = 0; i < 4; i++) await w.kim.service.dial(w.samId, 'send');
    await until(() => w.ports.sam.incoming.length === 4, 'four hosted sends');

    const fifth = w.kim.service.dial(w.samId, 'send');

    await expect(fifth).rejects.toBeInstanceOf(DialError);
    await expect(fifth).rejects.toMatchObject({ reason: 'declined' });
  });

  it('says when the other computer is offline', async () => {
    const w = await sendingWorld();
    await w.sam.service.stop();

    await expect(w.kim.service.dial(w.samId, 'send')).rejects.toMatchObject({ reason: 'offline' });
  });

  it('stops before sending anything when the other computer has a new key', async () => {
    const w = await sendingWorld();
    await w.kim.store.setPin(w.samId, 'a-key-from-before');

    await expect(w.kim.service.dial(w.samId, 'send')).rejects.toMatchObject({
      reason: 'key-changed',
    });
    expect(w.ports.sam.incoming).toHaveLength(0);
  });

  it('ends the hub session once a send link closes, so sessions never pile up', async () => {
    const w = await sendingWorld();
    const dialed = await w.kim.service.dial(w.samId, 'send');
    await until(() => w.ports.sam.incoming.length === 1, 'the hosted send');

    dialed.link.close();

    await until(() => w.server.ends.includes(dialed.sessionId), 'the session ending');
    expect(w.server.sessions.has(dialed.sessionId)).toBe(false);
  });

  it('keeps a live send link when the hub forgets its session', async () => {
    const w = await sendingWorld();
    const dialed = await w.kim.service.dial(w.samId, 'send');
    await until(() => w.ports.sam.incoming.length === 1, 'the hosted send');
    const hosted = w.ports.sam.incoming[0].link;

    // The other side's hub connection blinked, and the hub ended every session it had.
    w.sam.hub.handlers?.ended({ sessionId: dialed.sessionId, reason: 'left' });
    w.kim.hub.handlers?.ended({ sessionId: dialed.sessionId, reason: 'left' });
    await tick();

    expect(dialed.link.readyState).toBe(1);
    expect(hosted.readyState).toBe(1);
    expect(w.links.cancelled).not.toContain(dialed.sessionId);
  });

  it('goes through the relay only when this computer always uses it', async () => {
    const w = await sendingWorld();
    await w.kim.service.updateSettings({ alwaysRelay: true });

    const dialed = await w.kim.service.dial(w.samId, 'send');

    expect(
      w.links.opened.find((o) => o.sessionId === dialed.sessionId && o.role === 'controller'),
    ).toMatchObject({ relayOnly: true });
  });

  it('closes its send links when it signs out', async () => {
    const w = await sendingWorld();
    await w.kim.service.dial(w.samId, 'send');
    await until(() => w.ports.sam.incoming.length === 1, 'the hosted send');
    const hosted = w.ports.sam.incoming[0].link;

    await w.kim.service.stop();

    await until(() => hosted.readyState !== 1, 'the hosted link closing');
  });

  it('never shows a send as someone connected to this computer', async () => {
    const w = await sendingWorld();

    await w.kim.service.dial(w.samId, 'send');
    await until(() => w.ports.sam.incoming.length === 1, 'the hosted send');

    expect(w.sam.state().hosted).toEqual([]);
    expect(w.sam.manager.hostPeers).toEqual([]);
    expect(w.sam.notices).toEqual([]);
  });
});
