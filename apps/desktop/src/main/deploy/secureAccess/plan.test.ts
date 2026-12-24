import { describe, expect, it } from 'vitest';
import type { CloudflareDnsRecord, CloudflareTunnelDomain } from '../../../shared/cloudflareTypes';
import type {
  ExposureInventory,
  FirewallStatus,
} from '../../../shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { FakeFirewall } from '../../../shared/deploy/testing/fakeFirewall';
import { firewallOnChanges, freeLabel, labelProblem, otherWebServers, sitesAtRisk } from './plan';

function record(fields: Partial<CloudflareDnsRecord>): CloudflareDnsRecord {
  return {
    id: 'r1',
    type: 'A',
    name: 'blog.example.com',
    content: '203.0.113.10',
    ttl: 1,
    proxied: true,
    proxiable: true,
    editable: true,
    ...fields,
  };
}

function site(domain: string, account: string | null = 'cf-1'): CloudflareTunnelDomain {
  return {
    domain,
    role: 'site',
    zoneId: account ? 'z1' : null,
    zoneName: account ? 'example.com' : null,
    cloudflareAccountId: account,
    routed: false,
  };
}

describe('labelProblem', () => {
  it.each(['runova', 'core-1', 'a', '9'])('takes %s', (label) => {
    expect(labelProblem(label)).toBeNull();
  });

  it.each(['', 'a.b', '-a', 'a-', 'a b', 'x'.repeat(64), '*', 'ünic'])('refuses "%s"', (label) => {
    expect(labelProblem(label)).toEqual(expect.any(String));
  });
});

describe('freeLabel', () => {
  it('counts on from a name that is taken', () => {
    const records = [
      record({ name: 'runova-prod.example.com' }),
      record({ name: 'runova-prod-2.example.com', type: 'TXT' }),
    ];

    expect(freeLabel('runova-prod', 'example.com', records)).toBe('runova-prod-3');
    expect(freeLabel('other', 'example.com', records)).toBe('other');
  });

  it('stays clear of a wildcard only when the name itself is taken', () => {
    expect(freeLabel('a', 'example.com', [record({ name: '*.example.com' })])).toBe('a');
  });
});

describe('sitesAtRisk', () => {
  it('names the sites a tunnel in this account cannot carry', () => {
    const records = new Map([
      [
        'z1',
        [
          record({ name: 'a.b.example.com', proxied: false }),
          record({ name: 'c.d.example.com', proxied: true }),
          record({ type: 'MX', name: 'example.com', content: 'mail.example.com', proxied: false }),
        ],
      ],
    ]);

    expect(
      sitesAtRisk(
        [
          site('blog.example.com'),
          site('example.com'),
          site('shop.example.net', null),
          site('app.example.org', 'cf-2'),
          site('a.b.example.com'),
          site('c.d.example.com'),
          site('mail.example.com'),
          { ...site('core.example.com', null), role: 'core' },
        ],
        records,
        'cf-1',
      ),
    ).toEqual([
      { kind: 'not-on-cloudflare', name: 'shop.example.net' },
      { kind: 'not-on-cloudflare', name: 'app.example.org' },
      { kind: 'deep-name', name: 'a.b.example.com' },
      { kind: 'mail', name: 'mail.example.com' },
    ]);
  });
});

describe('otherWebServers', () => {
  const inventory = new FakeFirewall(() => 0).exposure();
  const socket = inventory.sockets[0] as ExposureInventory['sockets'][number];

  it('names what else answers on the web ports, once', () => {
    const exposure: ExposureInventory = {
      ...inventory,
      sockets: [
        { ...socket, port: 80, process: 'nginx' },
        { ...socket, port: 443, process: 'caddy' },
        { ...socket, port: 443, address: '::', process: 'caddy' },
        { ...socket, port: 80, scope: 'local', process: 'node' },
        { ...socket, port: 8080, process: 'java' },
      ],
      containers: [],
    };

    expect(otherWebServers(exposure)).toEqual([{ port: 443, name: 'caddy' }]);
  });

  it('names a container instead of the proxy Docker runs for it', () => {
    const container = inventory.containers[0] as ExposureInventory['containers'][number];
    const exposure: ExposureInventory = {
      ...inventory,
      sockets: [{ ...socket, port: 443, process: 'docker-proxy' }],
      containers: [{ ...container, hostPort: 443, containerName: 'traefik' }],
    };

    expect(otherWebServers(exposure)).toEqual([{ port: 443, name: 'traefik' }]);
  });
});

describe('firewallOnChanges', () => {
  const firewall = new FakeFirewall(() => 0);
  const status: FirewallStatus = firewall.status();
  const inventory = firewall.exposure();
  const socket = inventory.sockets[0] as ExposureInventory['sockets'][number];
  const container = inventory.containers[0] as ExposureInventory['containers'][number];

  it('changes nothing on a firewall that already turns strangers away', () => {
    expect(firewallOnChanges(status, inventory)).toEqual([]);
  });

  it('keeps every port that answers now, SSH first, before it turns the firewall on', () => {
    const changes = firewallOnChanges(
      {
        ...status,
        active: false,
        defaultIncoming: 'allow',
        ssh: { ports: [2222] },
        rules: status.rules.filter((rule) => rule.port === 80),
      },
      {
        ...inventory,
        sockets: [
          { ...socket, port: 443, firewall: 'off' },
          { ...socket, port: 443, address: '::', firewall: 'off' },
          { ...socket, port: 80, firewall: 'off' },
          { ...socket, port: 51820, protocol: 'udp', firewall: 'off' },
          { ...socket, port: 5432, scope: 'local', firewall: 'off' },
        ],
        containers: [{ ...container, hostPort: 9000, hostPortTo: 9010, firewall: 'off' }],
      },
    );

    expect(changes).toEqual([
      { kind: 'addRule', rule: { action: 'allow', protocol: 'tcp', port: 2222 } },
      { kind: 'addRule', rule: { action: 'allow', protocol: 'tcp', port: 443 } },
      { kind: 'addRule', rule: { action: 'allow', protocol: 'udp', port: 51820 } },
      { kind: 'addRule', rule: { action: 'allow', protocol: 'tcp', port: 9000, portTo: 9010 } },
      { kind: 'setDefaultIncoming', policy: 'deny' },
      { kind: 'enable' },
    ]);
  });
});
