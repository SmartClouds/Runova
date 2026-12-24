import { describe, expect, it, vi } from 'vitest';
import { cloudflareErrorCode, cloudflareErrorPermission } from '../../../shared/cloudflareErrors';
import { coreErrorCode } from '../../../shared/coreErrors';
import { FAKE_CORE_PASSWORD } from '../../../shared/deploy/testing/fakeCore';
import { ALL_GRANTS } from '../cloudflare/testing/fakeCloudflare';
import { ZONE_ID } from '../cloudflare/testing/recorded';
import { tunnelTarget } from '../cloudflare/tunnel';
import { DOMAIN, SERVER, START, secureAccessRig, steps } from './testing/rig';

/**
 * Secure access (E186) end to end against the fake core, its firewall and the fake Cloudflare.
 * The rule every test here serves: whatever fails, there is still a way in.
 */

const TUNNEL_ONLY = { ...ALL_GRANTS, tunnel: 'edit' } as const;

describe('turning secure access on', () => {
  it('goes from a plain server to no open port, with one name and one button', async () => {
    const { access, core, fake, on, openPorts, records, route, overDomain, logIn } =
      await secureAccessRig();

    const run = await on();

    expect(run).toMatchObject({ state: 'done', kind: 'on', domain: DOMAIN });
    expect(steps(run)).toEqual([
      'check:done',
      'nginx:done',
      'tunnel:done',
      'domain:done',
      'proof:done',
      'ports:done',
      'ssh:done',
    ]);
    expect(openPorts()).toEqual([]);
    expect(core.firewall.pending).toBeUndefined();
    expect(core.tunnel.status()).toMatchObject({
      state: 'connected',
      sshMode: 'cloudflare',
      breakGlassEnabled: true,
      breakGlassDelayMinutes: 15,
    });
    const target = tunnelTarget([...fake.tunnels.values()][0]?.id ?? '');
    for (const name of [DOMAIN, 'blog.example.com', 'ssh-prod.example.com']) {
      expect(records(name).map((record) => [record.type, record.content])).toEqual([
        ['CNAME', target],
      ]);
    }
    expect(route.value).toBe('cloudflare');
    expect(logIn()).toMatch(/^127\./);
    await expect(overDomain((hub) => hub.getCoreDomain())).resolves.toMatchObject({
      domain: DOMAIN,
    });
    expect((await access.plan(SERVER)).now).toMatchObject({
      domain: DOMAIN,
      connected: true,
      portsClosed: true,
      ssh: 'cloudflare',
      reopensSsh: true,
    });
  });

  it('closes SSH to everyone when the token cannot put it behind Cloudflare', async () => {
    const { access, core, on, openPorts, overDomain, logIn } = await secureAccessRig({
      grants: TUNNEL_ONLY,
    });
    expect((await access.plan(SERVER)).sshWay).toBe('closed');

    const run = await on({ ssh: 'closed' });

    expect(run?.state).toBe('done');
    expect(core.tunnel.status().sshMode).toBe('closed');
    expect(openPorts()).toEqual([]);
    expect(() => logIn()).toThrow();
    await expect(overDomain((hub) => hub.ping())).resolves.toBeDefined();
  });

  it('leaves SSH as it is when asked to', async () => {
    const { core, on, openPorts, records } = await secureAccessRig();

    const run = await on({ ssh: 'open' });

    expect(steps(run).slice(-2)).toEqual(['ports:done', 'ssh:skipped']);
    expect(openPorts()).toEqual([22]);
    expect(core.tunnel.status()).toMatchObject({ sshMode: 'open', breakGlassEnabled: false });
    expect(records('ssh-prod.example.com')).toEqual([]);
  });

  it('sets nginx up first on a server that has none', async () => {
    const { core, on } = await secureAccessRig();
    core.nginx.status = { ...core.nginx.status, installed: false, running: false, managed: false };

    const run = await on();

    expect(run?.state).toBe('done');
    expect(core.nginx.status.managed).toBe(true);
  });

  it('tells of each step as it happens, and never the password', async () => {
    const { on, seen } = await secureAccessRig();

    await on();

    expect(seen[0]?.steps[0]?.state).toBe('running');
    expect(seen.at(-1)?.state).toBe('done');
    expect(JSON.stringify(seen)).not.toContain(FAKE_CORE_PASSWORD);
  });

  it('is one run per server, however often it is started', async () => {
    const { access, fake } = await secureAccessRig();

    const [first, second] = await Promise.all([access.start(START), access.start(START)]);
    await access.finished(SERVER);

    expect(second.startedAt).toBe(first.startedAt);
    expect(fake.tunnels.size).toBe(1);
  });

  it('asks for the password before it does anything', async () => {
    const { access, fake } = await secureAccessRig();

    const failure = await access
      .start({ ...START, password: undefined })
      .catch((error: unknown) => error);

    expect(coreErrorCode(failure)).toBe('stepUpRequired');
    expect(fake.writes()).toEqual([]);
    expect(access.status(SERVER)).toBeNull();
  });

  it('is the Owner’s to turn on', async () => {
    const { access, core } = await secureAccessRig();
    core.roles = ['admin'];

    const failure = await access.start(START).catch((error: unknown) => error);

    expect(coreErrorCode(failure)).toBe('forbidden');
  });
});

describe('when something goes wrong on the way', () => {
  type Rig = Awaited<ReturnType<typeof secureAccessRig>>;
  const before = [22, 80, 443];

  const failures: Array<[string, string, (rig: Rig) => void]> = [
    [
      'nginx cannot be installed',
      'nginx',
      ({ core }) => {
        core.nginx.status = { ...core.nginx.status, managed: false };
        vi.spyOn(core.nginx, 'complete').mockImplementation((id) =>
          core.finishJob(id, 'failed', 1),
        );
      },
    ],
    [
      'the tunnel does not start',
      'tunnel',
      ({ core }) => {
        vi.spyOn(core.tunnel, 'start').mockImplementation(() => {
          throw new Error('cloudflared could not be downloaded.');
        });
      },
    ],
    [
      'nginx turns the domain down',
      'domain',
      ({ link }) => {
        vi.spyOn(link, 'enableCoreDomain').mockRejectedValue(new Error('nginx -t failed.'));
      },
    ],
    [
      'the domain never answers from here',
      'proof',
      ({ broken }) => {
        broken.domain = true;
      },
    ],
    [
      'the web ports cannot be closed',
      'ports',
      ({ core }) => {
        vi.spyOn(core.tunnel, 'closePorts').mockImplementation(() => {
          throw new Error('ufw is busy.');
        });
      },
    ],
    [
      'no new login gets in once the web ports are closed',
      'ports',
      ({ broken }) => {
        broken.freshSsh = true;
      },
    ],
  ];

  it.each(failures)('leaves every port open when %s', async (_what, step, breakIt) => {
    const rig = await secureAccessRig();
    breakIt(rig);

    const run = await rig.on();

    expect(run?.state).toBe('failed');
    expect(run?.error).toEqual(expect.any(String));
    expect(run?.steps.find((candidate) => candidate.state === 'failed')?.id).toBe(step);
    expect(rig.openPorts()).toEqual(before);
    expect(rig.core.firewall.pending).toBeUndefined();
    expect(rig.logIn()).toMatch(/^203\./);
  });

  it('puts SSH back when nobody gets in through the tunnel after it moved', async () => {
    const rig = await secureAccessRig();
    const apply = rig.core.tunnel.applySsh.bind(rig.core.tunnel);
    vi.spyOn(rig.core.tunnel, 'applySsh').mockImplementation((request, caller) => {
      const result = apply(request, caller);
      rig.broken.freshSsh = true;
      return result;
    });

    const run = await rig.on();

    expect(steps(run).slice(-2)).toEqual(['ports:done', 'ssh:failed']);
    expect(rig.openPorts()).toEqual([22]);
    expect(rig.route.value).toBeNull();
    expect(rig.logIn()).toMatch(/^203\./);
  });

  it('puts SSH back when the domain stops answering right after SSH closed', async () => {
    const rig = await secureAccessRig({ grants: TUNNEL_ONLY });
    const apply = rig.core.tunnel.applySsh.bind(rig.core.tunnel);
    vi.spyOn(rig.core.tunnel, 'applySsh').mockImplementation((request, caller) => {
      const result = apply(request, caller);
      rig.broken.domain = true;
      return result;
    });

    const run = await rig.on({ ssh: 'closed' });

    expect(run?.state).toBe('failed');
    expect(rig.openPorts()).toEqual([22]);
    expect(rig.core.tunnel.status().sshMode).toBe('open');
  });

  it('goes on from where it stopped, with the same tunnel', async () => {
    const rig = await secureAccessRig();
    rig.broken.domain = true;
    expect((await rig.on())?.state).toBe('failed');
    rig.broken.domain = false;

    const run = await rig.on();

    expect(run?.state).toBe('done');
    expect(rig.fake.tunnels.size).toBe(1);
    expect(rig.openPorts()).toEqual([]);
  });

  it('undoes what it made, down to the records', async () => {
    const rig = await secureAccessRig();
    rig.broken.domain = true;
    await rig.on();

    const run = await rig.off();

    expect(run).toMatchObject({ kind: 'off', state: 'done' });
    expect(rig.records(DOMAIN)).toEqual([]);
    expect(rig.records('ssh-prod.example.com')).toEqual([]);
    expect(rig.records('blog.example.com').map((record) => record.type)).toEqual(['A']);
    expect([...rig.fake.tunnels.values()].every((tunnel) => tunnel.deleted)).toBe(true);
    expect(rig.core.coreDomain.enabled).toBe(false);
    expect(rig.core.tunnel.enabled).toBe(false);
    expect(rig.openPorts()).toEqual(before);
  });

  it('stops before it starts when this computer has no SSH login to fall back on', async () => {
    const rig = await secureAccessRig();
    rig.broken.directSsh = true;

    const run = await rig.on();

    expect(steps(run)[0]).toBe('check:failed');
    expect(rig.fake.writes()).toEqual([]);
  });

  it('waits for a firewall change that is still open', async () => {
    const rig = await secureAccessRig();
    await rig.firewall.apply({
      serverId: SERVER,
      changes: [{ kind: 'addRule', rule: { action: 'allow', protocol: 'tcp', port: 8080 } }],
    });

    const run = await rig.on();

    expect(steps(run)[0]).toBe('check:failed');
    expect(run?.error).toMatch(/waiting/);
  });
});

describe('the name', () => {
  it('is never taken from something that uses it', async () => {
    const rig = await secureAccessRig();

    expect(
      await rig.access.checkName({ serverId: SERVER, zoneId: ZONE_ID, label: 'blog' }),
    ).toMatchObject({ state: 'taken' });
    const run = await rig.on({ label: 'blog' });

    expect(steps(run)[0]).toBe('check:failed');
    expect(run?.error).toMatch(/blog\.example\.com already has a DNS record/);
    expect(rig.records('blog.example.com').map((record) => record.type)).toEqual(['A']);
    expect(rig.fake.writes()).toEqual([]);
  });

  it('is said to be free, wrong or the server’s own', async () => {
    const rig = await secureAccessRig();
    const check = (label: string) =>
      rig.access.checkName({ serverId: SERVER, zoneId: ZONE_ID, label });

    expect((await check('runova-prod')).state).toBe('free');
    expect((await check('a.b')).state).toBe('invalid');
    await rig.on();
    expect((await check('runova-prod')).state).toBe('own');
  });

  it('takes over a domain that led straight to the server, limits and all, and gives it back', async () => {
    const rig = await secureAccessRig();
    rig.fake.zones.get(ZONE_ID)?.records.push({
      ...(rig.records('blog.example.com')[0] ?? {}),
      id: '2'.repeat(32),
      name: 'core.example.com',
      proxied: false,
    });
    rig.core.coreDomain = {
      ...rig.core.coreDomain,
      enabled: true,
      domain: 'core.example.com',
      mode: 'direct',
      sources: ['203.0.113.0/24'],
    };
    rig.broken.domain = true;

    await rig.on({ label: 'core' });
    expect(rig.core.coreDomain).toMatchObject({ mode: 'cloudflare', sources: ['203.0.113.0/24'] });
    await rig.off();

    expect(rig.core.coreDomain).toMatchObject({
      enabled: true,
      domain: 'core.example.com',
      mode: 'direct',
      sources: ['203.0.113.0/24'],
    });
    expect(
      rig
        .records('core.example.com')
        .map((record) => [record.type, record.content, record.proxied]),
    ).toEqual([['A', '203.0.113.10', false]]);
  });
});

describe('websites and ports', () => {
  it('leaves the ports open for a site Cloudflare does not hold, and says which', async () => {
    const rig = await secureAccessRig({ sites: ['blog.example.com', 'shop.example.net'] });
    expect((await rig.access.plan(SERVER)).risks).toEqual([
      { kind: 'not-on-cloudflare', name: 'shop.example.net' },
    ]);

    const run = await rig.on();

    expect(run?.state).toBe('done');
    expect(steps(run).slice(-2)).toEqual(['ports:skipped', 'ssh:skipped']);
    expect(run?.steps.find((step) => step.id === 'ports')?.note).toContain('shop.example.net');
    expect(rig.openPorts()).toEqual([22, 80, 443]);
    expect(rig.records('blog.example.com').map((record) => record.type)).toEqual(['A']);
    expect((await rig.access.plan(SERVER)).state).toBe('partial');
  });

  it('closes them once the person says so', async () => {
    const rig = await secureAccessRig({ sites: ['blog.example.com', 'shop.example.net'] });
    await rig.on();

    const run = await rig.on({ acceptRisks: true });

    expect(run?.state).toBe('done');
    expect(rig.openPorts()).toEqual([]);
    expect((await rig.access.plan(SERVER)).state).toBe('on');
  });

  it('turns a firewall that is off on without closing a port that answers', async () => {
    const rig = await secureAccessRig();
    const [ssh] = rig.exposure.value.sockets;
    if (!ssh) throw new Error('no socket');
    rig.exposure.value = {
      ...rig.exposure.value,
      sockets: [
        { ...ssh, firewall: 'off' },
        { ...ssh, port: 443, process: 'nginx', firewall: 'off' },
        { ...ssh, port: 25565, process: 'java', firewall: 'off' },
      ],
    };
    rig.core.firewall.active = false;
    rig.core.firewall.defaultIncoming = 'allow';
    rig.core.firewall.rules = [];

    const run = await rig.on();

    expect(run?.state).toBe('done');
    expect(rig.core.firewall).toMatchObject({ active: true, defaultIncoming: 'deny' });
    expect(rig.openPorts()).toEqual([25565]);
  });

  it('turns it off again when no new login gets in', async () => {
    const rig = await secureAccessRig();
    rig.core.firewall.active = false;
    rig.broken.freshSsh = true;

    const run = await rig.on();

    expect(run?.state).toBe('failed');
    expect(rig.core.firewall.active).toBe(false);
  });

  it('keeps to the domain on a server without a firewall it can use', async () => {
    const rig = await secureAccessRig();
    const status = rig.core.firewall.status.bind(rig.core.firewall);
    rig.core.firewall.status = () => ({ ...status(), backend: 'none', installed: false });

    const run = await rig.on();

    expect(run?.state).toBe('done');
    expect(steps(run).slice(-2)).toEqual(['ports:skipped', 'ssh:skipped']);
  });

  it('leaves SSH open on a core that would not open it again by itself', async () => {
    const rig = await secureAccessRig();
    rig.core.tunnel.watchesCoreDomain = false;
    expect((await rig.access.plan(SERVER)).canCloseSsh).toBe(false);

    const run = await rig.on();

    expect(steps(run).slice(-2)).toEqual(['ports:done', 'ssh:skipped']);
    expect(rig.openPorts()).toEqual([22]);
  });
});

describe('turning secure access off', () => {
  it.each([
    ['behind the tunnel', 'cloudflare', undefined],
    ['closed', 'closed', TUNNEL_ONLY],
  ] as const)('opens the server again with SSH %s', async (_what, ssh, grants) => {
    const rig = await secureAccessRig(grants ? { grants } : {});
    await rig.on({ ssh });

    const run = await rig.off();

    expect(steps(run)).toEqual(['check:done', 'reopen:done', 'domainOff:done', 'cleanUp:done']);
    expect(rig.openPorts()).toEqual([22, 80, 443]);
    expect(rig.route.value).toBeNull();
    expect(rig.logIn()).toMatch(/^203\./);
    expect(rig.records(DOMAIN)).toEqual([]);
    expect(rig.records('blog.example.com').map((record) => record.content)).toEqual([
      '203.0.113.10',
    ]);
    expect((await rig.access.plan(SERVER)).state).toBe('off');
  });

  it('changes nothing when SSH at the server’s own address does not let this computer in', async () => {
    const rig = await secureAccessRig();
    await rig.on();
    rig.broken.directSsh = true;

    const run = await rig.off();

    expect(steps(run).slice(0, 2)).toEqual(['check:done', 'reopen:failed']);
    expect(rig.core.tunnel.status()).toMatchObject({ enabled: true, sshMode: 'cloudflare' });
    expect(rig.route.value).toBe('cloudflare');
    expect(rig.logIn()).toMatch(/^127\./);
    expect(rig.records(DOMAIN)).toHaveLength(1);
  });

  it('will not strand the websites on a tunnel this computer cannot clean up', async () => {
    const rig = await secureAccessRig();
    await rig.on();
    rig.core.tunnel.accountTag = 'f'.repeat(32);

    const run = await rig.off();

    expect(steps(run)[0]).toBe('check:failed');
    expect(run?.error).toMatch(/Cloudflare account/);
    expect(rig.core.tunnel.enabled).toBe(true);
  });
});

describe('the plan', () => {
  it('has a free name ready in the account’s zones', async () => {
    const { access } = await secureAccessRig();

    expect(await access.plan(SERVER)).toMatchObject({
      state: 'off',
      cloudflare: 'ready',
      zones: [{ id: ZONE_ID, name: 'example.com' }, { name: 'example.org' }],
      suggestedLabel: 'runova-prod',
      sshWay: 'cloudflare',
      risks: [],
      canCloseSsh: true,
      problem: null,
      now: null,
      run: null,
    });
  });

  it('names the permission the token still needs', async () => {
    const { access } = await secureAccessRig({ grants: ALL_GRANTS });

    const { problem } = await access.plan(SERVER);

    expect(cloudflareErrorCode(new Error(problem ?? ''))).toBe('missing-permission');
    expect(cloudflareErrorPermission(new Error(problem ?? ''))).toBe('tunnel');
  });

  it('says that another web server holds the port nginx needs', async () => {
    const rig = await secureAccessRig();
    const [ssh] = rig.exposure.value.sockets;
    if (!ssh) throw new Error('no socket');
    rig.exposure.value = {
      ...rig.exposure.value,
      sockets: [ssh, { ...ssh, port: 80, process: 'apache2' }],
    };
    expect((await rig.access.plan(SERVER)).risks).toEqual([
      { kind: 'other-server', name: 'apache2 on port 80' },
    ]);
    rig.core.nginx.status = { ...rig.core.nginx.status, managed: false };

    expect((await rig.access.plan(SERVER)).problem).toMatch(/apache2/);
  });

  it('checks the domain again when asked', async () => {
    const rig = await secureAccessRig();
    await rig.on();
    rig.broken.domain = true;

    expect((await rig.access.check(SERVER)).now?.check).toMatchObject({ ok: false });
  });
});
