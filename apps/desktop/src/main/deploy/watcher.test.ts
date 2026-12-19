import type { AppNotification } from '@runova/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeCore } from '../../shared/deploy/testing/fakeCore';
import { CoreLinks } from './live/coreLinks';
import { DeployState } from './state';
import { fakeLiveHubs } from './testing/fakeLiveHub';
import { appNotificationInbox, DeployAlertWatcher, phoneItemId } from './watcher';

/**
 * Alerts from every enrolled server become inbox entries and, while the app is in the
 * background, OS toasts: once each, a restart included. An alert that only moves on (one more
 * percent of disk) stays quiet; one that gets worse speaks up again; one that is resolved or
 * acknowledged takes its entry off the unread count.
 */

let links: CoreLinks | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
});

afterEach(() => {
  links?.closeAll();
  links = null;
  vi.useRealTimers();
});

async function settle(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

function memoryState() {
  let content: unknown = null;
  return new DeployState({
    read: async () => content,
    write: async (value) => {
      content = JSON.parse(JSON.stringify(value));
    },
  });
}

function setup(options: { state?: DeployState; core?: FakeCore; focused?: boolean } = {}) {
  const core = options.core ?? new FakeCore(() => Date.now());
  const hubs = fakeLiveHubs(core);
  links?.closeAll();
  links = new CoreLinks({ open: () => hubs.open() });
  const state = options.state ?? memoryState();
  const inbox: AppNotification[] = [];
  const toasts: Array<{ title: string; body: string; route: string }> = [];
  let servers = [{ id: 'srv-1', name: 'Production' }];
  const watcher = new DeployAlertWatcher({
    links,
    state,
    servers: async () => servers,
    inbox: appNotificationInbox({
      update: async (change) => {
        const next = change(inbox.map((item) => ({ ...item })));
        if (next) inbox.splice(0, inbox.length, ...next);
      },
      changed: () => undefined,
    }),
    toast: (toast) => toasts.push(toast),
    focused: () => options.focused ?? false,
  });
  return {
    core,
    hubs,
    state,
    inbox,
    toasts,
    watcher,
    setServers: (next: typeof servers) => {
      servers = next;
    },
  };
}

describe('DeployAlertWatcher', () => {
  it('announces an open alert it has not seen, in the inbox and as a toast', async () => {
    const { core, inbox, toasts, watcher } = setup();
    core.raise('diskPressure', '/', 'warning', '/ is 91% full: 7 GB of 80 GB left.');

    await watcher.sync();
    await settle();

    expect(inbox).toEqual([
      expect.objectContaining({
        id: 'deploy-alert:srv-1:1:1',
        kind: 'deploy-warning',
        title: 'A disk is filling up on Production',
        body: '/ is 91% full: 7 GB of 80 GB left.',
        projectName: 'Production',
        route: '/deploy?server=srv-1&view=cleanup',
        read: false,
      }),
    ]);
    expect(toasts).toEqual([
      {
        title: 'A disk is filling up on Production',
        body: '/ is 91% full: 7 GB of 80 GB left.',
        route: '/deploy?server=srv-1&view=cleanup',
      },
    ]);
  });

  it('puts a failed certificate renewal in the inbox (E11 AC3)', async () => {
    const { core, inbox, toasts, watcher } = setup();
    core.raise(
      'certificateRenewalFailed',
      'shop.example.com',
      'critical',
      'Renewing the certificate for shop.example.com failed 3 times: port 80 did not answer.',
    );

    await watcher.sync();
    await settle();

    expect(inbox).toEqual([
      expect.objectContaining({
        title: 'A certificate did not renew on Production',
        body: 'Renewing the certificate for shop.example.com failed 3 times: port 80 did not answer.',
        route: '/deploy?server=srv-1&view=websites&site=shop.example.com&tab=ssl',
        read: false,
      }),
    ]);
    expect(toasts).toHaveLength(1);
  });

  it('names failed backups and crash loops in the inbox, and opens Backups and Containers (E30)', async () => {
    const { core, inbox, watcher } = setup();
    core.raise(
      'backupFailed',
      'backup-plan:1',
      'critical',
      'Nightly: the archive could not be built.',
    );
    core.raise('containerCrashLoop', 'shop-api-1', 'critical', 'shop-api-1 keeps restarting.');

    await watcher.sync();
    await settle();

    expect(inbox.map((entry) => [entry.title, entry.route]).sort()).toEqual([
      ['A backup failed on Production', '/deploy?server=srv-1&view=backups'],
      ['A container keeps restarting on Production', '/deploy?server=srv-1&view=containers'],
    ]);
  });

  it('names the firewall and Cloudflare alerts in the inbox, and opens the Firewall', async () => {
    const { core, inbox, watcher } = setup();
    core.raise('firewallRolledBack', 'change-7', 'warning', 'Nobody kept change 7.');
    core.raise('firewallRollbackFailed', 'change-8', 'critical', 'Change 8 could not be undone.');
    core.raise('originLockRefreshFailed', 'cloudflare', 'warning', 'The ranges did not load.');

    await watcher.sync();
    await settle();

    expect(inbox.map((entry) => entry.title).sort()).toEqual([
      'A firewall change could not be rolled back on Production',
      'A firewall change was rolled back on Production',
      'The Cloudflare lock could not be refreshed on Production',
    ]);
    expect(new Set(inbox.map((entry) => entry.route))).toEqual(
      new Set(['/deploy?server=srv-1&view=firewall']),
    );
  });

  it('names attacks on a website and opens its Security view in Traffic (E110)', async () => {
    const { core, inbox, toasts, watcher } = setup();
    core.raise('webScan', 'site:blog', 'warning', '198.51.100.23 (NL) probed 412 paths.');
    core.raise('webBruteForce', 'site:shop', 'critical', '203.0.113.45 tried 238 logins.');
    core.raise('webFlood', 'site:shop', 'warning', 'A flood.');
    core.raise('webInjection', 'site:blog', 'warning', 'Injection probes.');

    await watcher.sync();
    await settle();

    expect(inbox.map((entry) => entry.title).sort()).toEqual([
      'Flood of requests on shop (Production)',
      'Injection probes on blog (Production)',
      'Password guessing on shop (Production)',
      'Scan on blog (Production)',
    ]);
    const scan = inbox.find((entry) => entry.title.startsWith('Scan'));
    expect(scan?.route).toBe('/deploy?server=srv-1&view=traffic&traffic=blog&panel=security');
    expect(toasts.find((toast) => toast.title.startsWith('Scan'))?.route).toBe(scan?.route);
  });

  it('names web shell attempts and answers, and an answer opens the shell attack itself (T030)', async () => {
    const { core, inbox, watcher } = setup();
    core.raise(
      'webShell',
      'site:blog',
      'warning',
      '198.51.100.23 (NL) looked for web shells 6 times.',
    );
    core.raise('webShellAnswered', 'site:blog', 'critical', 'A web shell path answered on blog.');

    await watcher.sync();
    await settle();

    expect(inbox.map((entry) => entry.title).sort()).toEqual([
      'Web shell answered on blog (Production)',
      'Web shell attempts on blog (Production)',
    ]);
    expect(inbox.find((entry) => entry.title.startsWith('Web shell attempts'))?.route).toBe(
      '/deploy?server=srv-1&view=traffic&traffic=blog&panel=security',
    );
    expect(inbox.find((entry) => entry.title.startsWith('Web shell answered'))?.route).toBe(
      '/deploy?server=srv-1&view=traffic&traffic=blog&panel=security&attack=shell',
    );
    expect(phoneItemId('srv-1', { kind: 'webShellAnswered', resource: 'site:blog' })).toBe(
      'srv-1:blog',
    );
  });

  it('names a trap path hit and opens the trap attacks of that site (T035)', async () => {
    const { core, inbox, watcher } = setup();
    core.raise(
      'webTrap',
      'site:blog',
      'warning',
      '198.51.100.7 (DE) asked blog for a trap path once: /secret-admin/login.',
    );

    await watcher.sync();
    await settle();

    expect(inbox.map((entry) => [entry.title, entry.route])).toEqual([
      [
        'Trap path hit on blog (Production)',
        '/deploy?server=srv-1&view=traffic&traffic=blog&panel=security&attack=trap',
      ],
    ]);
    expect(phoneItemId('srv-1', { kind: 'webTrap', resource: 'site:blog' })).toBe('srv-1:blog');
  });

  it('names SSH password guessing and opens the SSH sign-ins tab (T031)', async () => {
    const { core, inbox, watcher } = setup();
    core.raise('sshBruteForce', 'ssh', 'warning', '12 wrong SSH passwords from 1 address.');

    await watcher.sync();
    await settle();

    const entry = inbox.find((item) => item.title.includes('SSH'));
    expect(entry?.title).toBe('Someone is guessing SSH passwords on Production');
    expect(entry?.route).toBe('/deploy?server=srv-1&view=security&tab=ssh');
    expect(phoneItemId('srv-1', { kind: 'sshBruteForce', resource: 'ssh' })).toBe('srv-1');
  });

  it('names an SSH sign-in, louder from a new place, and opens the SSH sign-ins tab (T033)', async () => {
    const { core, inbox, watcher } = setup();
    core.raise(
      'sshSignIn',
      'ssh-sign-in:7',
      'warning',
      'deploy signed in from 192.0.2.77 (Brazil) with a key.',
    );
    core.raise(
      'sshSignIn',
      'ssh-sign-in:8',
      'info',
      'deploy signed in from 198.51.100.24 (Netherlands) with a key.',
    );

    await watcher.sync();
    await settle();

    const titles = inbox
      .filter((item) => item.title.includes('SSH sign-in'))
      .map((item) => item.title);
    expect(titles.sort()).toEqual([
      'SSH sign-in from a new place on Production',
      'SSH sign-in on Production',
    ]);
    expect(inbox.find((item) => item.title.includes('new place'))?.route).toBe(
      '/deploy?server=srv-1&view=security&tab=ssh',
    );
    expect(phoneItemId('srv-1', { kind: 'sshSignIn', resource: 'ssh-sign-in:7' })).toBe('srv-1');
  });

  it("names changed files on a website and opens that site's Files tab (T032)", async () => {
    const { core, inbox, watcher } = setup();
    core.raise('filesChanged', 'site:shop', 'critical', 'A new script appeared on shop.');

    await watcher.sync();
    await settle();

    const entry = inbox.find((item) => item.title.startsWith('Files changed'));
    expect(entry?.title).toBe('Files changed on shop (Production)');
    expect(entry?.route).toBe('/deploy?server=srv-1&view=websites&site=shop&tab=files');
    expect(phoneItemId('srv-1', { kind: 'filesChanged', resource: 'site:shop' })).toBe('srv-1');
  });

  it("names malware found on a website and opens that site's Malware tab (T036)", async () => {
    const { core, inbox, watcher } = setup();
    core.raise('malwareFound', 'site:shop', 'critical', 'The malware scan of shop found a shell.');

    await watcher.sync();
    await settle();

    const entry = inbox.find((item) => item.title.startsWith('Malware found'));
    expect(entry?.title).toBe('Malware found on shop (Production)');
    expect(entry?.route).toBe('/deploy?server=srv-1&view=websites&site=shop&tab=malware');
  });

  it("names a change on the server and opens Security's Changes tab (T037)", async () => {
    const { core, inbox, watcher } = setup();
    core.serverChanges.plantKey('SHA256:AbCdEfGhIjKlMnOpQrStUvWxYz0123456789+/AbCdE');

    await watcher.sync();
    await settle();

    const entry = inbox.find((item) => item.title.startsWith('Something changed'));
    expect(entry?.title).toBe('Something changed on Production');
    expect(entry?.route).toBe('/deploy?server=srv-1&view=security&tab=changes');
  });

  it("names a suspicious process and opens Security's Processes tab on its container (T038)", async () => {
    const { core, inbox, watcher } = setup();
    core.processWatch.plantWebShell('shop-web-1');

    await watcher.sync();
    await settle();

    const entry = inbox.find((item) => item.title.startsWith('Suspicious process'));
    expect(entry?.title).toBe('Suspicious process in shop-web-1 (Production)');
    expect(entry?.route).toBe(
      '/deploy?server=srv-1&view=security&tab=processes&scope=process%3Ashop-web-1',
    );
  });

  it("names a blocklist that could not be updated and opens Security's Blocklists tab (T039)", async () => {
    const { core, inbox, watcher } = setup();
    core.raise(
      'blocklistFetchFailed',
      'blocklist:firehol-level1',
      'warning',
      'FireHOL level 1 could not be updated: The list server answered HTTP 503.',
    );

    await watcher.sync();
    await settle();

    const entry = inbox.find((item) => item.title.includes('blocklist'));
    expect(entry?.title).toBe('A blocklist could not be updated on Production');
    expect(entry?.route).toBe('/deploy?server=srv-1&view=security&tab=blocklists');
  });

  it("tells the phone which site an attack is on, so it opens that site's attacks (E111)", () => {
    const alert = (kind: string, resource: string) => ({ kind, resource }) as never;
    const server = '6f1c2a4e-9b7d-4c3e-8a2f-0d5e7b9c1a3f';

    expect(phoneItemId(server, alert('webScan', 'site:blog'))).toBe(`${server}:blog`);
    expect(phoneItemId(server, alert('webFlood', 'site:shop-2'))).toBe(`${server}:shop-2`);
    expect(phoneItemId(server, alert('rebootRequired', 'system'))).toBe(server);
    // Past the 64 characters a push carries, the phone still gets the server.
    expect(phoneItemId(server, alert('webScan', `site:${'a'.repeat(40)}`))).toBe(server);
  });

  it('leaves the toast to the app while its window has focus', async () => {
    const { core, inbox, toasts, watcher } = setup({ focused: true });
    await watcher.sync();
    await settle();

    core.raise('rebootRequired', 'system', 'warning', 'A reboot is needed.');
    await settle();

    expect(inbox.map((item) => [item.title, item.route])).toEqual([
      ['Production needs a reboot', '/deploy?server=srv-1'],
    ]);
    expect(toasts).toEqual([]);
  });

  it('repeats nothing after a restart, and still hears what comes next', async () => {
    const first = setup();
    first.core.raise('jobFailed', 'packagesUpgrade', 'warning', 'Upgrade all packages failed.');
    await first.watcher.sync();
    await settle();
    first.watcher.stop();

    const again = setup({ state: first.state, core: first.core });
    await again.watcher.sync();
    await settle();
    again.core.raise('diskPressure', '/', 'critical', '/ is 97% full.');
    await settle();

    expect(first.inbox.map((item) => [item.title, item.route])).toEqual([
      ['A job failed on Production', '/deploy?server=srv-1&view=logs'],
    ]);
    expect(again.inbox.map((item) => item.title)).toEqual(['A disk is nearly full on Production']);
    expect(again.hubs.latest()?.requested).toEqual([
      { kind: 'alerts', args: [{ afterRevision: 1 }] },
    ]);
  });

  it('stays quiet while an alert only moves on, and speaks up when it gets worse', async () => {
    const { core, inbox, toasts, watcher } = setup();
    await watcher.sync();
    await settle();

    core.raise('diskPressure', '/', 'warning', '/ is 91% full.');
    core.raise('diskPressure', '/', 'warning', '/ is 92% full.');
    core.raise('diskPressure', '/', 'warning', '/ is 93% full.');
    await settle();
    core.raise('diskPressure', '/', 'critical', '/ is 96% full.');
    await settle();

    expect(inbox.map((item) => [item.id, item.kind])).toEqual([
      ['deploy-alert:srv-1:1:4', 'deploy-critical'],
      ['deploy-alert:srv-1:1:1', 'deploy-warning'],
    ]);
    expect(toasts).toHaveLength(2);
  });

  it('takes an alert off the unread count once it is resolved or acknowledged', async () => {
    const { core, inbox, watcher } = setup();
    await watcher.sync();
    await settle();
    core.raise('diskPressure', '/', 'warning', '/ is 91% full.');
    core.raise('rebootRequired', 'system', 'warning', 'A reboot is needed.');
    await settle();

    core.resolve(1);
    core.acknowledge(2);
    await settle();

    expect(inbox.map((item) => item.read)).toEqual([true, true]);
  });

  it('keeps an acknowledged or informational alert out of the toasts', async () => {
    const { core, inbox, toasts, watcher } = setup();
    const quietOne = core.raise('diskPressure', '/data', 'warning', '/data is 90% full.');
    core.acknowledge(quietOne.id);
    await watcher.sync();
    await settle();

    core.raise('rebootRequired', 'system', 'info', 'A reboot would finish an update.');
    await settle();

    expect(inbox.map((item) => [item.kind, item.read])).toEqual([['deploy-info', false]]);
    expect(toasts).toEqual([]);
  });

  it('stops watching a server that is no longer enrolled, and names an alert it does not know', async () => {
    const { core, hubs, inbox, setServers, watcher } = setup();
    await watcher.sync();
    await settle();
    core.raise('somethingNew' as never, 'x', 'warning', 'Something new happened.');
    await settle();
    expect(inbox[0].title).toBe('Alert on Production');
    expect(inbox[0].route).toBe('/deploy?server=srv-1');

    setServers([]);
    await watcher.sync();
    await settle();

    expect(hubs.latest()?.openStreams('alerts')).toBe(0);
  });
});

describe('appNotificationInbox', () => {
  function inbox(initial: AppNotification[] = []) {
    let items = initial;
    const changed = vi.fn();
    const port = appNotificationInbox({
      update: async (change) => {
        items = change(items) ?? items;
      },
      changed,
    });
    return { port, changed, items: () => items };
  }

  const entry = (id: string, read = false): AppNotification => ({
    id,
    kind: 'deploy-warning',
    title: id,
    body: '',
    projectId: null,
    projectName: 'Production',
    htmlUrl: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    read,
  });

  it('adds an entry once, newest first, and keeps the inbox to 200', async () => {
    const { port, changed, items } = inbox(
      Array.from({ length: 200 }, (_, n) => entry(`old-${n}`)),
    );

    await port.add(entry('new'));
    await port.add(entry('new'));

    expect(items()[0].id).toBe('new');
    expect(items()).toHaveLength(200);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('marks the entries of one alert read, and says so only when something changed', async () => {
    const { port, changed, items } = inbox([
      entry('deploy-alert:srv-1:1:4'),
      entry('deploy-alert:srv-1:1:1'),
      entry('deploy-alert:srv-1:12:5'),
    ]);

    await port.markRead('deploy-alert:srv-1:1:');
    await port.markRead('deploy-alert:srv-1:1:');

    expect(items().map((item) => item.read)).toEqual([true, true, false]);
    expect(changed).toHaveBeenCalledTimes(1);
  });
});
