import type { AlertInfo } from './protocol/generated/Runova.ServerCore.Contracts';

/**
 * Where on a server's Deploy page an alert is about, so a click on it (in the Overview's Alerts
 * card, the inbox or an OS toast) opens that place: an attack opens the Security view of that
 * site's traffic, a web shell that answered (T030) that site's newest shell attack itself, a trap
 * path hit (T035) its newest trap attack, the firewall for requests (T041) its newest firewall
 * attack, changed files (T032) the site's Files tab, malware (T036) its Malware tab and a failed
 * renewal its SSL tab. SSH guessing and sign-ins (T031, T033) open Security's SSH tab, a change
 * attackers use to stay (T037) the Changes tab, a suspicious process (T038) the Processes tab on
 * its container or the host, a blocklist that could not be updated (T039) the Blocklists tab. A
 * full disk opens Cleanup, a crash loop Containers, a failed backup Backups, a failed job the
 * Logs' problems, and the firewall, origin lock and tunnel alerts the Firewall section (the
 * tunnel lives in its Cloudflare card). A reboot has no place of its own: the Overview has the
 * button.
 */

/** The server sections an alert can lead to; a subset of the renderer's `ServerSection`. */
export type AlertSection =
  | 'cleanup'
  | 'containers'
  | 'websites'
  | 'traffic'
  | 'firewall'
  | 'logs'
  | 'backups'
  | 'security';

export interface AlertPlace {
  section: AlertSection;
  /** Names the place in a few words, such as "Traffic: blog" or "Security: SSH". */
  label: string;
  /** The app address that opens it. */
  route: string;
}

type AlertWhere = Pick<AlertInfo, 'kind' | 'resource'>;

export const WEB_ATTACKS: ReadonlySet<AlertInfo['kind']> = new Set([
  'webScan',
  'webBruteForce',
  'webFlood',
  'webInjection',
  'webShell',
  'webShellAnswered',
  'webTrap',
  'webFirewall',
]);

/** The site an alert on a website is about: its resource is `site:<id>` (E110). */
export function siteOfAlert(alert: Pick<AlertInfo, 'resource'>): string {
  return alert.resource.startsWith('site:') ? alert.resource.slice('site:'.length) : alert.resource;
}

/** The container a suspicious process ran in: its resource is `process:<name>` (T038). */
export function processScopeOf(alert: Pick<AlertInfo, 'resource'>): string {
  return alert.resource.startsWith('process:')
    ? alert.resource.slice('process:'.length)
    : alert.resource;
}

/** The address of a server's page in Deploy, before any section. */
export function serverRoute(serverId: string): string {
  return `/deploy?server=${encodeURIComponent(serverId)}`;
}

export function alertPlace(serverId: string, alert: AlertWhere): AlertPlace | null {
  const server = serverRoute(serverId);
  const at = (section: AlertSection, label: string, query = ''): AlertPlace => ({
    section,
    label,
    route: `${server}&view=${section}${query}`,
  });
  const site = siteOfAlert(alert);
  const siteQuery = (tab: string) => `&site=${encodeURIComponent(site)}&tab=${tab}`;

  if (WEB_ATTACKS.has(alert.kind)) {
    const attack =
      alert.kind === 'webShellAnswered'
        ? '&attack=shell'
        : alert.kind === 'webFirewall'
          ? '&attack=firewall'
          : alert.kind === 'webTrap'
            ? '&attack=trap'
            : '';
    return at(
      'traffic',
      `Traffic: ${site}`,
      `&traffic=${encodeURIComponent(site)}&panel=security${attack}`,
    );
  }

  switch (alert.kind) {
    case 'sshBruteForce':
    case 'sshSignIn':
      return at('security', 'Security: SSH', '&tab=ssh');
    case 'serverChanged':
      return at('security', 'Security: Changes', '&tab=changes');
    case 'blocklistFetchFailed':
      return at('security', 'Security: Blocklists', '&tab=blocklists');
    case 'suspiciousProcess':
      return at(
        'security',
        alert.resource === 'process:host'
          ? 'Security: Processes'
          : `Security: Processes in ${processScopeOf(alert)}`,
        `&tab=processes&scope=${encodeURIComponent(alert.resource)}`,
      );
    case 'filesChanged':
      return at('websites', `Websites: ${site} files`, siteQuery('files'));
    case 'malwareFound':
      return at('websites', `Websites: ${site} malware`, siteQuery('malware'));
    case 'certificateRenewalFailed':
      // The core names the site by its id, without the `site:` prefix.
      return at('websites', `Websites: ${site} SSL`, siteQuery('ssl'));
    case 'diskPressure':
      return at('cleanup', 'Cleanup');
    case 'containerCrashLoop':
      return at('containers', `Containers: ${alert.resource}`);
    case 'backupFailed':
      return at('backups', 'Backups');
    case 'jobFailed':
      return at('logs', 'Logs: Problems');
    case 'firewallRolledBack':
    case 'firewallRollbackFailed':
    case 'originLockRefreshFailed':
    case 'cloudflareTunnelDown':
    case 'tunnelBreakGlassOpened':
      return at('firewall', 'Firewall');
    default:
      return null;
  }
}
