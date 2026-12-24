import type { SshRoute, StoredTunnelSsh } from '../../../../shared/apiTypes';
import type {
  ExposureInventory,
  SiteSettings,
} from '../../../../shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import type { ICoreHub } from '../../../../shared/deploy/protocol/generated/TypedSignalR.Client/Runova.ServerCore.Contracts';
import { FAKE_CORE_PASSWORD, FakeCore } from '../../../../shared/deploy/testing/fakeCore';
import type { SecureAccessRun, SecureAccessStartInput } from '../../../../shared/secureAccessTypes';
import { ALL_GRANTS, type FakeToken } from '../../cloudflare/testing/fakeCloudflare';
import { connectedService } from '../../cloudflare/testing/harness';
import {
  CF_ACCOUNT_ID,
  dnsRecord,
  OTHER_ZONE_ID,
  ZONE_ID,
} from '../../cloudflare/testing/recorded';
import { CloudflareTunnelOps, tunnelTarget } from '../../cloudflare/tunnel';
import type { CoreTransport } from '../../connection/transport';
import type { OnLinkConnection } from '../../coreCalls';
import { DeployCoreDomain } from '../../coreDomain/service';
import { DeployFirewall } from '../../firewall';
import { DeployState } from '../../state';
import { SecureAccess } from '../service';

/**
 * A whole server for the secure access run: the fake core and its firewall, the fake Cloudflare,
 * and the app's own services between them. Who gets in is worked out from what is really set, not
 * scripted: SSH while the firewall lets it in, the tunnel's SSH name and the domain while their
 * DNS records lead to a tunnel that is on. So a run that closes the wrong thing locks the test
 * out as it would the person.
 */

export const SERVER = 'srv-1';
export const DOMAIN = 'runova-prod.example.com';
const PUBLIC_SSH = '203.0.113.50 50123 192.0.2.10 22';
const TUNNEL_SSH = '127.0.0.1 41000 127.0.0.1 22';
const ALL = { ...ALL_GRANTS, tunnel: 'edit', access: 'edit' } as const;

export function siteSettings(id: string, domains: string[]): SiteSettings {
  return {
    id,
    domains,
    upstream: {
      kind: 'servicePort',
      service: 'web',
      port: 3000,
      verifyCertificate: true,
      sendUpstreamHost: false,
    },
    websocket: false,
    gzip: false,
    http2: true,
    redirectToHttps: true,
  };
}

function memoryState(): DeployState {
  let content: unknown = null;
  return new DeployState({
    read: async () => content,
    write: async (value) => {
      content = JSON.parse(JSON.stringify(value));
    },
  });
}

export const START: SecureAccessStartInput = {
  serverId: SERVER,
  zoneId: ZONE_ID,
  label: 'runova-prod',
  ssh: 'cloudflare',
  acceptRisks: false,
  password: FAKE_CORE_PASSWORD,
};

export async function secureAccessRig(
  options: { grants?: FakeToken['grants']; sites?: string[]; exposure?: ExposureInventory } = {},
) {
  const clock = { now: Date.now() };
  const core = new FakeCore(() => clock.now);
  core.nginx.status = { ...core.nginx.status, managed: true };
  core.nginx.saveSite(siteSettings('blog', options.sites ?? ['blog.example.com']));
  // Nothing but nginx and sshd answers strangers, unless a test says otherwise.
  const inventory = core.firewall.exposure();
  const exposure = {
    value: options.exposure ?? {
      ...inventory,
      sockets: inventory.sockets.filter((socket) => socket.port !== 3000),
      containers: [],
    },
  };
  core.firewall.exposure = () => exposure.value;

  const cloudflare = await connectedService({
    token: { grants: options.grants ?? ALL },
    zones: [
      {
        id: ZONE_ID,
        name: 'example.com',
        records: [
          {
            ...dnsRecord,
            id: '1'.repeat(32),
            type: 'A',
            name: 'blog.example.com',
            content: '203.0.113.10',
            proxied: true,
          },
        ],
      },
      { id: OTHER_ZONE_ID, name: 'example.org' },
    ],
  });
  const { fake } = cloudflare;
  const records = (name: string) =>
    (fake.zones.get(ZONE_ID)?.records ?? []).filter((record) => record.name === name);
  const onTunnel = (name: string | undefined) =>
    core.tunnel.enabled &&
    name !== undefined &&
    records(name).some(
      (record) =>
        record.type === 'CNAME' &&
        record.proxied === true &&
        record.content === tunnelTarget(core.tunnel.tunnelId ?? ''),
    );

  const state = memoryState();
  let kept: StoredTunnelSsh = {};
  const route: { value: SshRoute | null } = { value: null };
  /** What a test breaks on purpose. */
  const broken = { domain: false, directSsh: false, freshSsh: false };

  const directSsh = () => {
    const { active, defaultIncoming, rules } = core.firewall;
    const open =
      !active ||
      defaultIncoming === 'allow' ||
      rules.some((rule) => rule.action === 'allow' && rule.port === 22 && !rule.source);
    if (!open || broken.directSsh) throw new Error('connect ETIMEDOUT 203.0.113.10:22');
    return PUBLIC_SSH;
  };
  /** `$SSH_CONNECTION` as a login over the saved route prints it, or the reason there is none. */
  const logIn = (which: SshRoute | null = route.value): string => {
    if (which !== 'cloudflare') return directSsh();
    if (!kept.accessAppId || !onTunnel(kept.hostname)) throw new Error('The tunnel is down.');
    return TUNNEL_SSH;
  };
  const link = core.connect();
  const overDomain = async <T>(work: (hub: ICoreHub) => Promise<T>): Promise<T> => {
    const saved = await state.coreDomain(SERVER);
    if (!saved?.enabled || broken.domain || !onTunnel(saved.domain)) {
      throw new Error('The core domain does not answer.');
    }
    core.overCoreDomain = true;
    try {
      return await work(core.connect());
    } finally {
      core.overCoreDomain = false;
    }
  };
  const service = {
    withHub: async <T>(_id: string, work: (hub: ICoreHub) => Promise<T>) => work(link),
    onLinkConnection: (async (_id, work) =>
      work(logIn(), (call) => call(link))) as OnLinkConnection,
    withFreshHub: async <T>(
      _id: string,
      work: (hub: ICoreHub) => Promise<T>,
      step?: (step: 'signingIn') => void,
    ) => {
      logIn();
      if (broken.freshSsh) throw new Error('A new login did not get in.');
      step?.('signingIn');
      return work(core.connect());
    },
    withCoreDomainHub: <T>(_id: string, work: (hub: ICoreHub) => Promise<T>) => overDomain(work),
    coreDomainChanged: () => undefined,
    coreDomainTransport: async () => ({ kind: 'core-domain' }) as unknown as CoreTransport,
  };
  const links = { call: service.withHub };
  const roles = () => core.roles;
  const tunnel = new CloudflareTunnelOps({
    cloudflare: cloudflare.service,
    links,
    roles,
    onLinkConnection: service.onLinkConnection,
    serverName: async () => 'prod',
    addresses: async () => ({ ipv4: ['203.0.113.10'], ipv6: [] }),
    tunnelSsh: {
      read: async () => kept,
      update: async (_id, change, next) => {
        kept = change(kept) ?? {};
        if (next !== undefined) route.value = next;
      },
      seal: async (plaintext) => ({ mode: 'safeStorage', ciphertext: `sealed:${plaintext}` }),
    },
    probeSsh: async (_id, which) => logIn(which),
    resetSsh: () => undefined,
    withCoreDomainHub: service.withCoreDomainHub,
  });
  const coreDomain = new DeployCoreDomain({
    service,
    state,
    roles,
    check: async (_transport, domain) =>
      !broken.domain && onTunnel(domain)
        ? { ok: true, checkedAt: clock.now }
        : {
            ok: false,
            checkedAt: clock.now,
            problem: 'unreachable',
            message: `${domain} did not answer in time.`,
          },
    now: () => clock.now,
  });
  const firewall = new DeployFirewall({
    links,
    service,
    roles,
    progress: () => undefined,
    now: () => clock.now,
  });
  const seen: SecureAccessRun[] = [];
  const access = new SecureAccess({
    tunnel,
    coreDomain,
    firewall,
    cloudflare: cloudflare.service,
    links,
    roles,
    onLinkConnection: service.onLinkConnection,
    withCoreDomainHub: service.withCoreDomainHub,
    serverName: async () => 'prod',
    isDevHost: () => false,
    changed: (run) => seen.push(structuredClone(run)),
    now: () => clock.now,
    // Time only moves here, and the core's jobs end while it does.
    wait: async (ms) => {
      clock.now += ms;
      for (const job of core.jobs.values()) {
        if (job.info.state === 'running') core.nginx.complete(job.info.id);
      }
    },
  });

  const on = async (input: Partial<SecureAccessStartInput> = {}) => {
    await access.start({ ...START, ...input });
    return access.finished(SERVER);
  };
  const off = async () => {
    await access.turnOff({ serverId: SERVER, password: FAKE_CORE_PASSWORD });
    return access.finished(SERVER);
  };
  return {
    access,
    broken,
    clock,
    core,
    exposure,
    fake,
    firewall,
    kept: () => kept,
    link,
    logIn,
    off,
    on,
    /** The ports strangers are let in on. */
    openPorts: () =>
      core.firewall.rules
        .filter((rule) => rule.action === 'allow' && !rule.source)
        .map((rule) => rule.port)
        .sort((a, b) => (a ?? 0) - (b ?? 0)),
    overDomain,
    records,
    route,
    seen,
    state,
    tunnel,
    cloudflareAccountId: CF_ACCOUNT_ID,
  };
}

/** The steps as `id:state`, in order. */
export function steps(run: SecureAccessRun | null): string[] {
  return (run?.steps ?? []).map((step) => `${step.id}:${step.state}`);
}
