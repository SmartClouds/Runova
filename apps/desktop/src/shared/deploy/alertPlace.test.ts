import { describe, expect, it } from 'vitest';
import { type AlertPlace, alertPlace, siteOfAlert } from './alertPlace';
import type { AlertKind } from './protocol/generated/Runova.ServerCore.Contracts';

/**
 * Where an alert is about, so the Overview's Alerts card and the inbox can open it: a website's
 * traffic, a Security tab, a site's files, the firewall... Each kind has one place, and every id
 * that goes into the address is encoded.
 */

const SERVER = 'srv-1';
const ROOT = '/deploy?server=srv-1';

/** One alert of each kind, with the resource the core gives it, and where it should lead. */
const CASES: Record<AlertKind, { resource: string; place: AlertPlace | null }> = {
  diskPressure: {
    resource: '/',
    place: { section: 'cleanup', label: 'Cleanup', route: `${ROOT}&view=cleanup` },
  },
  jobFailed: {
    resource: 'packagesUpgrade',
    place: { section: 'logs', label: 'Logs: Problems', route: `${ROOT}&view=logs` },
  },
  rebootRequired: { resource: 'system', place: null },
  firewallRolledBack: {
    resource: 'firewall',
    place: { section: 'firewall', label: 'Firewall', route: `${ROOT}&view=firewall` },
  },
  firewallRollbackFailed: {
    resource: 'firewall',
    place: { section: 'firewall', label: 'Firewall', route: `${ROOT}&view=firewall` },
  },
  certificateRenewalFailed: {
    resource: 'shop',
    place: {
      section: 'websites',
      label: 'Websites: shop SSL',
      route: `${ROOT}&view=websites&site=shop&tab=ssl`,
    },
  },
  originLockRefreshFailed: {
    resource: 'cloudflare',
    place: { section: 'firewall', label: 'Firewall', route: `${ROOT}&view=firewall` },
  },
  backupFailed: {
    resource: 'backup-plan:1',
    place: { section: 'backups', label: 'Backups', route: `${ROOT}&view=backups` },
  },
  containerCrashLoop: {
    resource: 'shop-api-1',
    place: {
      section: 'containers',
      label: 'Containers: shop-api-1',
      route: `${ROOT}&view=containers`,
    },
  },
  cloudflareTunnelDown: {
    resource: 'cloudflare-tunnel',
    place: { section: 'firewall', label: 'Firewall', route: `${ROOT}&view=firewall` },
  },
  tunnelBreakGlassOpened: {
    resource: 'cloudflare-tunnel',
    place: { section: 'firewall', label: 'Firewall', route: `${ROOT}&view=firewall` },
  },
  webScan: {
    resource: 'site:blog',
    place: {
      section: 'traffic',
      label: 'Traffic: blog',
      route: `${ROOT}&view=traffic&traffic=blog&panel=security`,
    },
  },
  webBruteForce: {
    resource: 'site:blog',
    place: {
      section: 'traffic',
      label: 'Traffic: blog',
      route: `${ROOT}&view=traffic&traffic=blog&panel=security`,
    },
  },
  webFlood: {
    resource: 'site:blog',
    place: {
      section: 'traffic',
      label: 'Traffic: blog',
      route: `${ROOT}&view=traffic&traffic=blog&panel=security`,
    },
  },
  webInjection: {
    resource: 'site:blog',
    place: {
      section: 'traffic',
      label: 'Traffic: blog',
      route: `${ROOT}&view=traffic&traffic=blog&panel=security`,
    },
  },
  webShell: {
    resource: 'site:blog',
    place: {
      section: 'traffic',
      label: 'Traffic: blog',
      route: `${ROOT}&view=traffic&traffic=blog&panel=security`,
    },
  },
  webShellAnswered: {
    resource: 'site:kungfutoa-ca',
    place: {
      section: 'traffic',
      label: 'Traffic: kungfutoa-ca',
      route: `${ROOT}&view=traffic&traffic=kungfutoa-ca&panel=security&attack=shell`,
    },
  },
  sshBruteForce: {
    resource: 'ssh',
    place: { section: 'security', label: 'Security: SSH', route: `${ROOT}&view=security&tab=ssh` },
  },
  filesChanged: {
    resource: 'site:shop',
    place: {
      section: 'websites',
      label: 'Websites: shop files',
      route: `${ROOT}&view=websites&site=shop&tab=files`,
    },
  },
  sshSignIn: {
    resource: 'ssh-sign-in:7',
    place: { section: 'security', label: 'Security: SSH', route: `${ROOT}&view=security&tab=ssh` },
  },
  webTrap: {
    resource: 'site:blog',
    place: {
      section: 'traffic',
      label: 'Traffic: blog',
      route: `${ROOT}&view=traffic&traffic=blog&panel=security&attack=trap`,
    },
  },
  malwareFound: {
    resource: 'site:shop',
    place: {
      section: 'websites',
      label: 'Websites: shop malware',
      route: `${ROOT}&view=websites&site=shop&tab=malware`,
    },
  },
  serverChanged: {
    resource: 'server-changes',
    place: {
      section: 'security',
      label: 'Security: Changes',
      route: `${ROOT}&view=security&tab=changes`,
    },
  },
  suspiciousProcess: {
    resource: 'process:shop-web-1',
    place: {
      section: 'security',
      label: 'Security: Processes in shop-web-1',
      route: `${ROOT}&view=security&tab=processes&scope=process%3Ashop-web-1`,
    },
  },
  blocklistFetchFailed: {
    resource: 'blocklist:firehol-level1',
    place: {
      section: 'security',
      label: 'Security: Blocklists',
      route: `${ROOT}&view=security&tab=blocklists`,
    },
  },
  webFirewall: {
    resource: 'site:blog',
    place: {
      section: 'traffic',
      label: 'Traffic: blog',
      route: `${ROOT}&view=traffic&traffic=blog&panel=security&attack=firewall`,
    },
  },
};

describe('alertPlace', () => {
  it.each(Object.entries(CASES))('leads a %s alert to its place', (kind, { resource, place }) => {
    expect(alertPlace(SERVER, { kind: kind as AlertKind, resource })).toEqual(place);
  });

  it('names a suspicious process on the host itself without a container', () => {
    expect(alertPlace(SERVER, { kind: 'suspiciousProcess', resource: 'process:host' })).toEqual({
      section: 'security',
      label: 'Security: Processes',
      route: `${ROOT}&view=security&tab=processes&scope=process%3Ahost`,
    });
  });

  it('encodes the server and every id, so a name cannot add to the address', () => {
    const hostile = 'a&view=files#x y=?';
    const place = alertPlace('srv 1&x=y', { kind: 'webScan', resource: `site:${hostile}` });
    expect(place?.route).toBe(
      '/deploy?server=srv%201%26x%3Dy&view=traffic&traffic=a%26view%3Dfiles%23x%20y%3D%3F&panel=security',
    );
    const params = new URLSearchParams(place?.route.split('?')[1]);
    expect(params.get('server')).toBe('srv 1&x=y');
    expect(params.get('traffic')).toBe(hostile);
    expect(params.getAll('view')).toEqual(['traffic']);
    // The label shows the name as it is; React escapes it on screen.
    expect(place?.label).toBe(`Traffic: ${hostile}`);

    const files = alertPlace(SERVER, { kind: 'filesChanged', resource: `site:${hostile}` });
    expect(new URLSearchParams(files?.route.split('?')[1]).get('site')).toBe(hostile);
    const cert = alertPlace(SERVER, { kind: 'certificateRenewalFailed', resource: hostile });
    expect(new URLSearchParams(cert?.route.split('?')[1]).get('site')).toBe(hostile);
  });

  it('uses the whole resource as the site when it has no site: prefix', () => {
    expect(alertPlace(SERVER, { kind: 'webScan', resource: 'blog' })?.route).toBe(
      `${ROOT}&view=traffic&traffic=blog&panel=security`,
    );
    expect(siteOfAlert({ resource: 'site:blog' })).toBe('blog');
    expect(siteOfAlert({ resource: 'blog' })).toBe('blog');
  });

  it('has no place for a kind it does not know', () => {
    expect(alertPlace(SERVER, { kind: 'somethingNew' as AlertKind, resource: 'x' })).toBeNull();
  });
});
