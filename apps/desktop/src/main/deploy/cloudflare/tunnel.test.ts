import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SshRoute, StoredTunnelSsh } from '../../../shared/apiTypes';
import { cloudflareErrorCode, cloudflareErrorPermission } from '../../../shared/cloudflareErrors';
import type { SiteSettings } from '../../../shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import {
  FAKE_TUNNEL_PORT,
  tunnelIdOf,
} from '../../../shared/deploy/testing/fakeCloudflareTunnelCore';
import { FAKE_CORE_PASSWORD, FakeCore } from '../../../shared/deploy/testing/fakeCore';
import {
  FAKE_GUARD_PHRASE,
  FAKE_UNKNOWN_PHRASE,
} from '../../../shared/deploy/testing/fakeFirewall';
import { CoreLinks } from '../live/coreLinks';
import { fakeLiveHubs } from '../testing/fakeLiveHub';
import { overCoreDomain } from '../testing/overCoreDomain';
import { ALL_GRANTS, type FakeToken } from './testing/fakeCloudflare';
import { connectedService, TOKEN } from './testing/harness';
import { CF_ACCOUNT_ID, dnsRecord, OTHER_ZONE_ID, ZONE_ID } from './testing/recorded';
import { CloudflareTunnelOps, planTunnelRecords, tunnelTarget } from './tunnel';

/**
 * E95 from the main process: the tunnel made at Cloudflare with the account token (which never
 * reaches the core, only the tunnel's own token does), its names routed as proxied CNAMEs,
 * Cloudflare Access in front of SSH with a sealed service token, SSH limited over the way in
 * that remains, and everything put back when the tunnel goes.
 */

let links: CoreLinks | null = null;

afterEach(() => {
  links?.closeAll();
  links = null;
});

function site(id: string, domains: string[]): SiteSettings {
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

const PUBLIC_SSH = '203.0.113.50 50123 192.0.2.10 22';

async function setup(
  options: {
    grants?: FakeToken['grants'];
    probe?: (route: SshRoute) => Promise<string>;
    /** The lasting link rides the core domain, as it does once that is on through Cloudflare. */
    linkOverCoreDomain?: boolean;
  } = {},
) {
  const core = new FakeCore(() => Date.now());
  core.nginx.status = { ...core.nginx.status, managed: true };
  core.nginx.saveSite(site('blog', ['blog.example.com', 'www.example.com', 'shop.example.net']));
  const hubs = fakeLiveHubs(core);
  const ssh = new CoreLinks({ open: () => hubs.open() });
  links = ssh;
  const harness = await connectedService({
    token: {
      grants: options.grants ?? { ...ALL_GRANTS, tunnel: 'edit', access: 'edit', mesh: 'edit' },
    },
    zones: [
      {
        id: ZONE_ID,
        name: 'example.com',
        records: [
          {
            ...dnsRecord,
            id: 'a'.repeat(32),
            type: 'A',
            name: 'blog.example.com',
            content: '203.0.113.10',
            proxied: true,
          },
          {
            ...dnsRecord,
            id: 'b'.repeat(32),
            type: 'AAAA',
            name: 'blog.example.com',
            content: '2001:db8::10',
            proxied: true,
          },
          {
            ...dnsRecord,
            id: 'c'.repeat(32),
            type: 'A',
            name: 'www.example.com',
            content: '203.0.113.10',
            proxied: false,
          },
        ],
      },
      { id: OTHER_ZONE_ID, name: 'example.org' },
    ],
  });
  let kept: StoredTunnelSsh = {};
  let route: SshRoute | undefined;
  const reset = vi.fn();
  const sshConnection: { value: string | undefined } = { value: PUBLIC_SSH };
  /** No SSH connection gets in, as with SSH closed to everyone. */
  const sshDown = { value: false };
  const lasting: Pick<CoreLinks, 'call'> = options.linkOverCoreDomain
    ? { call: (serverId, work) => ssh.call(serverId, (hub) => work(overCoreDomain(hub))) }
    : ssh;
  const ops = new CloudflareTunnelOps({
    cloudflare: harness.service,
    links: lasting,
    roles: () => core.roles,
    // The call rides the SSH connection the value was read on, never the lasting link.
    onLinkConnection: (serverId, work) =>
      sshDown.value
        ? Promise.reject(new Error('connect ETIMEDOUT 203.0.113.10:22'))
        : work(sshConnection.value, (call) => ssh.call(serverId, call)),
    serverName: async () => 'prod',
    addresses: async () => ({ ipv4: ['203.0.113.10'], ipv6: [] }),
    tunnelSsh: {
      read: async () => kept,
      update: async (_serverId, change, next) => {
        kept = change(kept) ?? {};
        if (next !== undefined) route = next ?? undefined;
      },
      seal: async (plaintext) => ({ mode: 'safeStorage', ciphertext: `sealed:${plaintext}` }),
    },
    probeSsh: async (_serverId, which) => (options.probe ? options.probe(which) : PUBLIC_SSH),
    resetSsh: reset,
    withCoreDomainHub: async (serverId, work) => {
      core.overCoreDomain = true;
      try {
        return await links!.call(serverId, work);
      } finally {
        core.overCoreDomain = false;
      }
    },
  });
  return {
    core,
    ops,
    lasting,
    reset,
    sshConnection,
    sshDown,
    kept: () => kept,
    route: () => route,
    ...harness,
  };
}

function records(fake: Awaited<ReturnType<typeof setup>>['fake'], name: string) {
  return (fake.zones.get(ZONE_ID)?.records ?? []).filter((record) => record.name === name);
}

async function confirm(core: FakeCore, changeSetId: string) {
  const fresh = core.connect();
  await fresh.confirmFirewallChanges(changeSetId);
}

describe('planTunnelRecords', () => {
  it('replaces address records with one proxied CNAME and changes nothing the second time', () => {
    const target = tunnelTarget('6ff42ae2-765d-4adf-8112-31c55c1551ef');
    const before = [
      {
        ...dnsRecord,
        id: '1',
        type: 'A',
        name: 'a.example.com',
        content: '203.0.113.1',
        proxied: true,
      },
      {
        ...dnsRecord,
        id: '2',
        type: 'CNAME',
        name: 'b.example.com',
        content: 'elsewhere.example.net',
        proxied: false,
      },
    ] as never;

    const plan = planTunnelRecords(['a.example.com', 'b.example.com'], target, before);
    const again = planTunnelRecords(['a.example.com'], target, [
      {
        ...dnsRecord,
        id: '3',
        type: 'CNAME',
        name: 'a.example.com',
        content: target,
        proxied: true,
      },
    ] as never);

    expect(plan.deletes.map((record) => record.id)).toEqual(['1']);
    expect(plan.patches.map((record) => record.id)).toEqual(['2']);
    expect(plan.posts).toEqual(['a.example.com']);
    expect(again).toEqual({ deletes: [], patches: [], posts: [] });
  });
});

describe('CloudflareTunnelOps', () => {
  it('plans in the account that holds the server, naming what it cannot route', async () => {
    const { ops } = await setup();

    const plan = await ops.plan('srv-1');

    expect(plan.accounts[0]?.cloudflareAccountId).toBe(CF_ACCOUNT_ID);
    expect(plan.accounts[0]?.domains.sort()).toEqual(['blog.example.com', 'www.example.com']);
    expect(plan.domains.find((domain) => domain.domain === 'shop.example.net')?.zoneId).toBeNull();
    expect(plan.suggestedSshHostname).toBe('ssh-prod.example.com');
    expect(plan.blocker).toBeNull();
    expect(plan.ports.changes).toHaveLength(2);
    expect(plan.status.state).toBe('off');
  });

  it('routes names redirected to a site through the tunnel as well', async () => {
    const { ops, core } = await setup();
    core.nginx.saveSite({ ...site('apex', ['example.com']), redirectDomains: ['old.example.com'] });

    const plan = await ops.plan('srv-1');

    expect(plan.accounts[0]?.domains).toEqual(expect.arrayContaining(['old.example.com']));
  });

  it('makes the tunnel at Cloudflare and hands the core only the tunnel token', async () => {
    const { ops, core, fake } = await setup();

    const job = await ops.setUp({
      serverId: 'srv-1',
      cloudflareAccountId: CF_ACCOUNT_ID,
      sshHostname: 'ssh-prod.example.com',
    });
    const [tunnel] = [...fake.tunnels.values()];

    expect(job.state).toBe('succeeded');
    expect(tunnel?.name).toBe('runova-prod');
    expect(tunnel?.configSrc).toBe('cloudflare');
    expect(core.tunnel.token && tunnelIdOf(core.tunnel.token)).toBe(tunnel?.id);
    expect(core.tunnel.token).not.toContain(TOKEN);
    expect((await ops.status('srv-1')).state).toBe('portsOpen');
  });

  it('makes nothing at Cloudflare while nginx is not set up for Runova', async () => {
    const { ops, core, fake } = await setup();
    core.nginx.status = { ...core.nginx.status, managed: false };

    const plan = await ops.plan('srv-1');
    const failure = await ops
      .setUp({ serverId: 'srv-1', cloudflareAccountId: CF_ACCOUNT_ID, sshHostname: null })
      .catch((error: unknown) => error as Error);

    expect(plan.blocker).toMatch(/not set up for Runova/);
    expect((failure as Error).message).toMatch(/not set up for Runova/);
    expect(fake.tunnels.size).toBe(0);
  });

  it('takes the server its own tunnel again rather than making a second one', async () => {
    const { ops, fake } = await setup();
    const input = { serverId: 'srv-1', cloudflareAccountId: CF_ACCOUNT_ID, sshHostname: null };

    await ops.setUp(input);
    await ops.setUp(input);

    expect(fake.tunnels.size).toBe(1);
  });

  it('routes every name in the account to the tunnel and puts Access in front of SSH', async () => {
    const { ops, fake, kept } = await setup();
    await ops.setUp({
      serverId: 'srv-1',
      cloudflareAccountId: CF_ACCOUNT_ID,
      sshHostname: 'ssh-prod.example.com',
    });
    const tunnel = [...fake.tunnels.values()][0];
    const target = tunnelTarget(tunnel?.id ?? '');

    const result = await ops.route('srv-1');
    const writes = fake.writes().length;
    const again = await ops.route('srv-1');

    expect(result.routed.sort()).toEqual([
      'blog.example.com',
      'ssh-prod.example.com',
      'www.example.com',
    ]);
    expect(result.skipped).toEqual(['shop.example.net']);
    expect(tunnel?.config).toEqual({
      ingress: [
        { hostname: 'ssh-prod.example.com', service: 'ssh://localhost:22' },
        { service: `http://127.0.0.2:${FAKE_TUNNEL_PORT}` },
      ],
    });
    for (const name of ['blog.example.com', 'www.example.com', 'ssh-prod.example.com']) {
      expect(
        records(fake, name).map((record) => [record.type, record.content, record.proxied]),
      ).toEqual([['CNAME', target, true]]);
    }
    const app = [...fake.accessApps.values()][0];
    expect(app?.domain).toBe('ssh-prod.example.com');
    const serviceToken = [...fake.serviceTokens.values()][0];
    const policies = (app?.policies ?? []) as Array<{ include: unknown }>;
    expect(policies[0]?.include).toEqual([{ service_token: { token_id: serviceToken?.id } }]);
    expect(kept()).toMatchObject({
      hostname: 'ssh-prod.example.com',
      clientId: serviceToken?.client_id,
      clientSecret: { ciphertext: `sealed:${serviceToken?.client_secret}` },
      accessAppId: app?.id,
    });
    expect(again.routed).toHaveLength(3);
    expect(fake.writes().filter((write) => write.path.includes('dns_records'))).toHaveLength(
      fake
        .writes()
        .slice(0, writes)
        .filter((write) => write.path.includes('dns_records')).length,
    );
    expect(fake.accessApps.size).toBe(1);
  });

  const claimed = (domain: string) => ({ domain, replace: false });
  const SETUP = { serverId: 'srv-1', cloudflareAccountId: CF_ACCOUNT_ID, sshHostname: null };

  it('writes a new name into DNS before the core hears of the tunnel', async () => {
    const { ops, core, fake } = await setup();
    let atStart: unknown[] = [];
    const start = core.tunnel.start.bind(core.tunnel);
    vi.spyOn(core.tunnel, 'start').mockImplementation((request) => {
      atStart = records(fake, 'core.example.com').map((record) => [
        record.type,
        record.content,
        record.proxied,
      ]);
      return start(request);
    });

    await ops.setUp(SETUP, claimed('core.example.com'));

    const tunnel = [...fake.tunnels.values()][0];
    expect(atStart).toEqual([['CNAME', tunnelTarget(tunnel?.id ?? ''), true]]);
  });

  it('never takes a name that has a record for something else, and leaves no tunnel behind', async () => {
    const { ops, core, fake } = await setup();

    await expect(ops.setUp(SETUP, claimed('blog.example.com'))).rejects.toThrow(
      /blog\.example\.com already has a DNS record/,
    );

    expect(records(fake, 'blog.example.com').map((record) => record.type)).toEqual(['A', 'AAAA']);
    expect([...fake.tunnels.values()].every((tunnel) => tunnel.deleted)).toBe(true);
    expect(core.tunnel.enabled).toBe(false);
  });

  it('takes the record and the tunnel back when the core refuses to start', async () => {
    const { ops, core, fake } = await setup();
    vi.spyOn(core.tunnel, 'start').mockImplementation(() => {
      throw new Error('nginx is not running here.');
    });

    await expect(ops.setUp(SETUP, claimed('core.example.com'))).rejects.toThrow(/not running/);

    expect(records(fake, 'core.example.com')).toEqual([]);
    expect([...fake.tunnels.values()].every((tunnel) => tunnel.deleted)).toBe(true);
  });

  it('routes only the names it is asked to, and leaves the sites as they are', async () => {
    const { ops, fake } = await setup();
    await ops.setUp({ ...SETUP, sshHostname: 'ssh-prod.example.com' });

    const result = await ops.route('srv-1', ['ssh-prod.example.com']);

    expect(result).toEqual({ routed: ['ssh-prod.example.com'], skipped: [] });
    expect(records(fake, 'www.example.com').map((record) => record.type)).toEqual(['A']);
  });

  it('takes its own names out of DNS while the sites point back at the server', async () => {
    const { ops, core, fake } = await setup();
    await ops.setUp({ ...SETUP, sshHostname: 'ssh-prod.example.com' }, claimed('core.example.com'));
    await ops.route('srv-1');
    await confirm(core, (await ops.closePorts('srv-1')).changeSet?.id ?? '');
    const off = await ops.turnOff({ serverId: 'srv-1', reopenWeb: true });
    await confirm(core, off.changeSet?.id ?? '');

    await ops.cleanUp('srv-1', true, { remove: ['core.example.com', 'ssh-prod.example.com'] });

    expect(records(fake, 'core.example.com')).toEqual([]);
    expect(records(fake, 'ssh-prod.example.com')).toEqual([]);
    expect(records(fake, 'blog.example.com').map((record) => record.content)).toEqual([
      '203.0.113.10',
    ]);
  });

  it('points a name back without the proxy when it was reached straight before', async () => {
    const { ops, fake } = await setup();
    await ops.setUp(SETUP, claimed('core.example.com'));
    await ops.turnOff({ serverId: 'srv-1', reopenWeb: true });

    await ops.cleanUp('srv-1', true, { dnsOnly: ['core.example.com'] });

    expect(
      records(fake, 'core.example.com').map((record) => [record.content, record.proxied]),
    ).toEqual([['203.0.113.10', false]]);
  });

  it('names the Cloudflare Tunnel permission when the token lacks it', async () => {
    const { ops } = await setup({ grants: { ...ALL_GRANTS } });

    const failure = await ops
      .setUp({ serverId: 'srv-1', cloudflareAccountId: CF_ACCOUNT_ID, sshHostname: null })
      .catch((error: unknown) => error as Error);

    expect(cloudflareErrorCode(failure)).toBe('missing-permission');
    expect(cloudflareErrorPermission(failure)).toBe('tunnel');
  });

  it('closes the web ports as a change set that waits for its confirmation', async () => {
    const { ops, core } = await setup();
    await ops.setUp({ serverId: 'srv-1', cloudflareAccountId: CF_ACCOUNT_ID, sshHostname: null });

    const closed = await ops.closePorts('srv-1');
    await confirm(core, closed.changeSet?.id ?? '');

    expect(closed.status.state).toBe('pending');
    expect((await ops.status('srv-1')).state).toBe('connected');
    expect(core.firewall.rules.some((rule) => rule.port === 80 || rule.port === 443)).toBe(false);
  });

  it('changes the firewall over SSH while the lasting link rides the core domain', async () => {
    const probe = vi.fn(async () => '127.0.0.1 40112 127.0.0.1 22');
    const { ops, core, lasting, sshConnection } = await setup({ probe, linkOverCoreDomain: true });
    await ops.setUp({
      serverId: 'srv-1',
      cloudflareAccountId: CF_ACCOUNT_ID,
      sshHostname: 'ssh-prod.example.com',
    });
    await ops.route('srv-1');
    // What the dialog hit: the same call on the lasting link is refused by the guard.
    await expect(
      lasting.call('srv-1', (hub) => hub.closeCloudflareTunnelPorts({ sshConnection: PUBLIC_SSH })),
    ).rejects.toThrow(/could not tell which SSH connection/);

    const plan = await ops.plan('srv-1');
    const closed = await ops.closePorts('srv-1');
    await confirm(core, closed.changeSet?.id ?? '');
    const webOpen = core.firewall.rules.some((rule) => rule.port === 80 || rule.port === 443);
    sshConnection.value = '127.0.0.1 40113 127.0.0.1 22';
    const sshPreview = await ops.previewSsh({ serverId: 'srv-1', mode: 'cloudflare' });
    const applied = await ops.applySsh({ serverId: 'srv-1', mode: 'cloudflare' });
    await confirm(core, applied.changeSet?.id ?? '');
    const offPreview = await ops.previewOff({ serverId: 'srv-1', reopenWeb: true });
    const off = await ops.turnOff({ serverId: 'srv-1', reopenWeb: true });

    expect(plan.ports.firewall?.guard.blocked).toBe(false);
    expect(closed.changeSet?.state).toBe('awaitingConfirmation');
    expect(webOpen).toBe(false);
    // Judged by the guard on SSH (the link on the domain would have refused it outright).
    expect(sshPreview.firewall).toBeDefined();
    expect(applied.changeSet?.state).toBe('awaitingConfirmation');
    expect(offPreview.firewall?.guard.blocked).toBe(false);
    expect(off.changeSet?.state).toBe('awaitingConfirmation');
  });

  it('switches SSH to the tunnel only after a test connection got in through it', async () => {
    const probe = vi.fn(async () => '127.0.0.1 40112 127.0.0.1 22');
    const { ops, core, reset, route, sshConnection } = await setup({ probe });
    await ops.setUp({
      serverId: 'srv-1',
      cloudflareAccountId: CF_ACCOUNT_ID,
      sshHostname: 'ssh-prod.example.com',
    });
    await ops.route('srv-1');
    await confirm(core, (await ops.closePorts('srv-1')).changeSet?.id ?? '');
    sshConnection.value = '127.0.0.1 40113 127.0.0.1 22';

    const applied = await ops.applySsh({ serverId: 'srv-1', mode: 'cloudflare' });

    expect(probe).toHaveBeenCalledWith('cloudflare');
    expect(route()).toBe('cloudflare');
    expect(reset).toHaveBeenCalledWith('srv-1');
    expect(applied.changeSet?.state).toBe('awaitingConfirmation');
  });

  it('keeps SSH as it is when the test connection did not come through the tunnel', async () => {
    const { ops, core, route } = await setup({ probe: async () => PUBLIC_SSH });
    await ops.setUp({
      serverId: 'srv-1',
      cloudflareAccountId: CF_ACCOUNT_ID,
      sshHostname: 'ssh-prod.example.com',
    });
    await confirm(core, (await ops.closePorts('srv-1')).changeSet?.id ?? '');

    await expect(ops.applySsh({ serverId: 'srv-1', mode: 'cloudflare' })).rejects.toThrow(
      /rather than through the tunnel/,
    );
    expect(route()).toBeUndefined();
    expect(core.firewall.pending).toBeUndefined();
  });

  it('closes SSH only through the core domain', async () => {
    const { ops, core } = await setup();
    await ops.setUp({ serverId: 'srv-1', cloudflareAccountId: CF_ACCOUNT_ID, sshHostname: null });
    await confirm(core, (await ops.closePorts('srv-1')).changeSet?.id ?? '');

    const preview = await ops.previewSsh({ serverId: 'srv-1', mode: 'closed' });

    expect(preview.firewall?.guard.blocked).toBe(true);
  });

  it('closes SSH over the core domain after a step-up and with the guard’s phrase', async () => {
    const { ops, core } = await setup();
    await ops.setUp({ serverId: 'srv-1', cloudflareAccountId: CF_ACCOUNT_ID, sshHostname: null });
    await confirm(core, (await ops.closePorts('srv-1')).changeSet?.id ?? '');

    const applied = await ops.applySsh({
      serverId: 'srv-1',
      mode: 'closed',
      password: FAKE_CORE_PASSWORD,
      overrideConfirmation: FAKE_GUARD_PHRASE,
    });

    expect(applied.changeSet?.state).toBe('awaitingConfirmation');
    expect(core.stepUpUntil).toBeGreaterThan(Date.now());
  });

  /** Closes SSH to everyone and keeps it; from then on no SSH connection gets in. */
  async function closeSsh(ops: CloudflareTunnelOps, core: FakeCore, sshDown: { value: boolean }) {
    await ops.setUp({ serverId: 'srv-1', cloudflareAccountId: CF_ACCOUNT_ID, sshHostname: null });
    await confirm(core, (await ops.closePorts('srv-1')).changeSet?.id ?? '');
    const closed = await ops.applySsh({
      serverId: 'srv-1',
      mode: 'closed',
      password: FAKE_CORE_PASSWORD,
      overrideConfirmation: FAKE_GUARD_PHRASE,
    });
    await confirm(core, closed.changeSet?.id ?? '');
    expect((await ops.status('srv-1')).sshMode).toBe('closed');
    core.stepUpUntil = 0;
    sshDown.value = true;
  }

  it('opens SSH again from Closed over the core domain, with the phrase and a step-up', async () => {
    const { ops, core, sshDown } = await setup();
    await closeSsh(ops, core, sshDown);

    const preview = await ops.previewSsh({ serverId: 'srv-1', mode: 'open' });
    await expect(ops.applySsh({ serverId: 'srv-1', mode: 'open' })).rejects.toThrow(
      /could not tell which SSH connection.*apply without the ssh check/,
    );
    const opened = await ops.applySsh({
      serverId: 'srv-1',
      mode: 'open',
      overrideConfirmation: FAKE_UNKNOWN_PHRASE,
      password: FAKE_CORE_PASSWORD,
    });

    expect(preview.firewall?.guard).toMatchObject({
      blocked: true,
      confirmationPhrase: FAKE_UNKNOWN_PHRASE,
    });
    expect(opened.changeSet?.state).toBe('awaitingConfirmation');
    expect(core.firewall.rules.some((rule) => rule.port === 22 && !rule.source)).toBe(true);
  });

  it('turns the tunnel off from Closed over the core domain, with the phrase and a step-up', async () => {
    const { ops, core, sshDown } = await setup();
    await closeSsh(ops, core, sshDown);

    const preview = await ops.previewOff({ serverId: 'srv-1', reopenWeb: true });
    const off = await ops.turnOff({
      serverId: 'srv-1',
      reopenWeb: true,
      overrideConfirmation: FAKE_UNKNOWN_PHRASE,
      password: FAKE_CORE_PASSWORD,
    });

    expect(preview.firewall?.guard.blocked).toBe(true);
    expect(off.changeSet?.state).toBe('awaitingConfirmation');
    expect(core.firewall.rules.some((rule) => rule.port === 80)).toBe(true);
  });

  it('still tries SSH for a change that is not made from Closed', async () => {
    const { ops, core, sshDown } = await setup();
    await ops.setUp({ serverId: 'srv-1', cloudflareAccountId: CF_ACCOUNT_ID, sshHostname: null });
    sshDown.value = true;

    await expect(ops.closePorts('srv-1')).rejects.toThrow(/ETIMEDOUT/);
    expect(core.firewall.pending).toBeUndefined();
  });

  it('asks for the guard’s phrase before closing SSH, and passes a refused code on', async () => {
    const { ops, core } = await setup();
    await ops.setUp({ serverId: 'srv-1', cloudflareAccountId: CF_ACCOUNT_ID, sshHostname: null });
    await confirm(core, (await ops.closePorts('srv-1')).changeSet?.id ?? '');

    await expect(ops.applySsh({ serverId: 'srv-1', mode: 'closed' })).rejects.toThrow(
      /cut this computer off from SSH/,
    );
    await expect(
      ops.applySsh({
        serverId: 'srv-1',
        mode: 'closed',
        totpCode: '000000',
        overrideConfirmation: FAKE_GUARD_PHRASE,
      }),
    ).rejects.toThrow(/not right/);
    expect(core.firewall.pending).toBeUndefined();
  });

  it('adds the server to Mesh in the tunnel account and tests SSH over its Mesh address', async () => {
    const { ops, fake, kept } = await setup({
      probe: async () => '100.96.0.40 50000 100.96.0.12 22',
    });
    await ops.setUp({ serverId: 'srv-1', cloudflareAccountId: CF_ACCOUNT_ID, sshHostname: null });

    const job = await ops.joinMesh('srv-1');
    const probe = await ops.probeSsh('srv-1', 'mesh');

    expect(job.state).toBe('succeeded');
    expect(fake.meshNodes.size).toBe(1);
    expect(kept()).toMatchObject({
      meshNodeId: [...fake.meshNodes.keys()][0],
      meshAddress: '100.96.0.12',
    });
    expect(probe).toMatchObject({ ok: true, client: '100.96.0.40' });
  });

  it('shows what turning the tunnel off would open, with or without the SSH connection to check', async () => {
    const { ops, core, sshConnection } = await setup();
    await ops.setUp({ serverId: 'srv-1', cloudflareAccountId: CF_ACCOUNT_ID, sshHostname: null });
    await confirm(core, (await ops.closePorts('srv-1')).changeSet?.id ?? '');
    expect((await ops.status('srv-1')).state).toBe('connected');

    const reopening = await ops.previewOff({ serverId: 'srv-1', reopenWeb: true });
    sshConnection.value = undefined;
    const keepingWebClosed = await ops.previewOff({ serverId: 'srv-1', reopenWeb: false });

    const ports = (preview: typeof reopening) =>
      preview.changes.flatMap((change) =>
        change.kind === 'addRule' && change.rule ? [change.rule.port] : [],
      );
    expect(ports(reopening)).toEqual(expect.arrayContaining([80, 443]));
    expect(ports(keepingWebClosed)).not.toContain(80);
    expect(core.firewall.pending).toBeUndefined();
  });

  it('puts the names back, removes the tunnel and Access, and sends SSH straight again once off', async () => {
    const probe = vi.fn(async () => '127.0.0.1 40112 127.0.0.1 22');
    const { ops, core, fake, route, kept } = await setup({ probe });
    await ops.setUp({
      serverId: 'srv-1',
      cloudflareAccountId: CF_ACCOUNT_ID,
      sshHostname: 'ssh-prod.example.com',
    });
    await ops.route('srv-1');
    await confirm(core, (await ops.closePorts('srv-1')).changeSet?.id ?? '');
    const tunnelId = [...fake.tunnels.keys()][0];

    await expect(ops.cleanUp('srv-1', true)).rejects.toThrow(/off first/);
    const off = await ops.turnOff({ serverId: 'srv-1', reopenWeb: true });
    await confirm(core, off.changeSet?.id ?? '');
    const cleaned = await ops.cleanUp('srv-1', true);

    expect(cleaned.routed.sort()).toEqual([
      'blog.example.com',
      'ssh-prod.example.com',
      'www.example.com',
    ]);
    expect(
      records(fake, 'blog.example.com').map((record) => [
        record.type,
        record.content,
        record.proxied,
      ]),
    ).toEqual([['A', '203.0.113.10', true]]);
    expect(fake.tunnels.get(tunnelId ?? '')?.deleted).toBe(true);
    expect(fake.accessApps.size).toBe(0);
    expect(fake.serviceTokens.size).toBe(0);
    expect(route()).toBeUndefined();
    expect(kept()).toEqual({});
  });
});
