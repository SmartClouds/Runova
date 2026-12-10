import type { AppNotification } from '@runova/core';
import type {
  AlertInfo,
  AlertSeverity,
} from '../../shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { forwardNotification } from '../notifications/forward';
import type { CoreLinks } from './live/coreLinks';
import { AlertsFeed } from './live/feeds';
import type { DeployState } from './state';

/**
 * Turns every enrolled server's alerts into inbox entries (the `deploy-*` kinds) and, while the
 * app is in the background, OS toasts (E05 T9). Each server gets an alerts stream of its own on
 * its lasting connection, starting after the last revision handled, which is saved before
 * anything is announced: a restart repeats nothing, and a crash costs an announcement rather
 * than repeating them all. An alert that only moves on (one more percent of disk) stays quiet,
 * one that gets worse is announced again, and one resolved or acknowledged (here or on another
 * computer) has its entries marked read.
 */

const MAX_NOTIFICATIONS = 200;

export interface NotificationInbox {
  add: (notification: AppNotification) => Promise<void>;
  /** Marks read every entry whose id starts with `prefix`. */
  markRead: (prefix: string) => Promise<void>;
}

export interface AlertWatcherDeps {
  links: Pick<CoreLinks, 'attachAlerts'>;
  state: Pick<DeployState, 'alertMark' | 'setAlertMark'>;
  /** The servers to watch: a core installed and this computer enrolled on it. */
  servers: () => Promise<Array<{ id: string; name: string }>>;
  inbox: NotificationInbox;
  toast: (toast: { title: string; body: string; route: string }) => void;
  /** Whether the app's window has focus; its in-app message covers the alert then. */
  focused: () => boolean;
  now?: () => number;
}

interface Watched {
  name: string;
  detach: () => void;
}

function rank(severity: AlertSeverity): number {
  return severity === 'critical' ? 2 : severity === 'warning' ? 1 : 0;
}

const WEB_ATTACKS: ReadonlySet<AlertInfo['kind']> = new Set([
  'webScan',
  'webBruteForce',
  'webFlood',
  'webInjection',
  'webShell',
  'webShellAnswered',
  'webTrap',
  'webFirewall',
]);

/** The site an attack alert is about: its resource is `site:<id>` (E110). */
function siteOf(alert: Pick<AlertInfo, 'resource'>): string {
  return alert.resource.startsWith('site:') ? alert.resource.slice('site:'.length) : alert.resource;
}

/** The container a suspicious process ran in: its resource is `process:<name>` (T038). */
function processScope(alert: Pick<AlertInfo, 'resource'>): string {
  return alert.resource.startsWith('process:')
    ? alert.resource.slice('process:'.length)
    : alert.resource;
}

/**
 * Where a click on the entry goes: an attack opens the Security view of that site's traffic, a
 * web shell that answered (T030) opens that site's newest shell attack itself, a trap path hit
 * (T035) that site's newest trap attack, the firewall for requests (T041) its newest firewall
 * attack, changed files (T032) open the site's Files tab, malware found by a scan (T036) its
 * Malware tab, SSH guessing and sign-ins (T031, T033) the SSH tab,
 * a change attackers use to stay on the server (T037) the Changes tab, a suspicious process
 * (T038) the Processes tab, on the newest evidence for its container or the host, and a blocklist
 * that could not be updated (T039) the Blocklists tab.
 */
function routeOf(serverId: string, alert: AlertInfo): string {
  const server = `/deploy?server=${encodeURIComponent(serverId)}`;
  if (alert.kind === 'sshBruteForce' || alert.kind === 'sshSignIn') {
    return `${server}&view=security&tab=ssh`;
  }
  if (alert.kind === 'serverChanged') return `${server}&view=security&tab=changes`;
  if (alert.kind === 'blocklistFetchFailed') return `${server}&view=security&tab=blocklists`;
  if (alert.kind === 'suspiciousProcess') {
    return `${server}&view=security&tab=processes&scope=${encodeURIComponent(alert.resource)}`;
  }
  if (alert.kind === 'filesChanged') {
    return `${server}&view=websites&site=${encodeURIComponent(siteOf(alert))}&tab=files`;
  }
  if (alert.kind === 'malwareFound') {
    return `${server}&view=websites&site=${encodeURIComponent(siteOf(alert))}&tab=malware`;
  }
  if (!WEB_ATTACKS.has(alert.kind)) return server;
  const security = `${server}&view=traffic&traffic=${encodeURIComponent(siteOf(alert))}&panel=security`;
  if (alert.kind === 'webShellAnswered') return `${security}&attack=shell`;
  if (alert.kind === 'webFirewall') return `${security}&attack=firewall`;
  return alert.kind === 'webTrap' ? `${security}&attack=trap` : security;
}

/** The most a push carries as the id of what it is about. */
const MAX_ITEM_ID = 64;

/**
 * What a phone hears this alert is about (E111): the server, and for an attack on a website also
 * the site, as `<server>:<site>`, so tapping it opens that site's attacks. A pair too long for a
 * push falls back to the server alone.
 */
export function phoneItemId(serverId: string, alert: Pick<AlertInfo, 'kind' | 'resource'>): string {
  if (!WEB_ATTACKS.has(alert.kind)) return serverId;
  const item = `${serverId}:${siteOf(alert)}`;
  return item.length <= MAX_ITEM_ID ? item : serverId;
}

function titleOf(alert: AlertInfo, server: string): string {
  switch (alert.kind) {
    case 'diskPressure':
      return alert.severity === 'critical'
        ? `A disk is nearly full on ${server}`
        : `A disk is filling up on ${server}`;
    case 'jobFailed':
      return `A job failed on ${server}`;
    case 'rebootRequired':
      return `${server} needs a reboot`;
    case 'certificateRenewalFailed':
      return `A certificate did not renew on ${server}`;
    case 'firewallRolledBack':
      return `A firewall change was rolled back on ${server}`;
    case 'firewallRollbackFailed':
      return `A firewall change could not be rolled back on ${server}`;
    case 'originLockRefreshFailed':
      return `The Cloudflare lock could not be refreshed on ${server}`;
    case 'backupFailed':
      return `A backup failed on ${server}`;
    case 'containerCrashLoop':
      return `A container keeps restarting on ${server}`;
    case 'cloudflareTunnelDown':
      return `The Cloudflare Tunnel is down on ${server}`;
    case 'tunnelBreakGlassOpened':
      return `SSH was opened on ${server} because the tunnel is down`;
    case 'webScan':
      return `Scan on ${siteOf(alert)} (${server})`;
    case 'webBruteForce':
      return `Password guessing on ${siteOf(alert)} (${server})`;
    case 'webFlood':
      return `Flood of requests on ${siteOf(alert)} (${server})`;
    case 'webInjection':
      return `Injection probes on ${siteOf(alert)} (${server})`;
    case 'webShell':
      return `Web shell attempts on ${siteOf(alert)} (${server})`;
    case 'webShellAnswered':
      return `Web shell answered on ${siteOf(alert)} (${server})`;
    case 'webTrap':
      return `Trap path hit on ${siteOf(alert)} (${server})`;
    case 'webFirewall':
      return `The firewall for requests caught requests on ${siteOf(alert)} (${server})`;
    case 'sshBruteForce':
      return `Someone is guessing SSH passwords on ${server}`;
    case 'filesChanged':
      return `Files changed on ${siteOf(alert)} (${server})`;
    case 'malwareFound':
      return `Malware found on ${siteOf(alert)} (${server})`;
    case 'serverChanged':
      return `Something changed on ${server}`;
    case 'suspiciousProcess':
      return alert.resource === 'process:host'
        ? `Suspicious process on ${server}`
        : `Suspicious process in ${processScope(alert)} (${server})`;
    case 'blocklistFetchFailed':
      return `A blocklist could not be updated on ${server}`;
    case 'sshSignIn':
      return alert.severity === 'info'
        ? `SSH sign-in on ${server}`
        : `SSH sign-in from a new place on ${server}`;
    default:
      return `Alert on ${server}`;
  }
}

/** Where an alert's inbox entries start, whatever revision announced them. */
function entryPrefix(serverId: string, alertId: number): string {
  return `deploy-alert:${serverId}:${alertId}:`;
}

export class DeployAlertWatcher {
  private readonly watched = new Map<string, Watched>();
  private syncing: Promise<void> = Promise.resolve();
  private chain: Promise<void> = Promise.resolve();
  private stopped = false;
  private readonly now: () => number;

  constructor(private readonly deps: AlertWatcherDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** Watches the servers there are now: new ones start, ones that went away stop. */
  sync(): Promise<void> {
    this.stopped = false;
    const next = this.syncing.then(() => this.syncOnce());
    this.syncing = next.catch(() => undefined);
    return next;
  }

  stop(): void {
    this.stopped = true;
    for (const watched of this.watched.values()) watched.detach();
    this.watched.clear();
  }

  private async syncOnce(): Promise<void> {
    const wanted = new Map((await this.deps.servers()).map((server) => [server.id, server.name]));
    for (const [serverId, watched] of [...this.watched]) {
      const name = wanted.get(serverId);
      if (name === undefined) {
        watched.detach();
        this.watched.delete(serverId);
      } else {
        watched.name = name;
      }
    }
    for (const [serverId, name] of wanted) {
      if (this.watched.has(serverId)) continue;
      const mark = await this.deps.state.alertMark(serverId);
      if (this.stopped) return;
      const feed = new AlertsFeed(mark ? { afterRevision: mark.revision } : {});
      feed.listen((alert) => this.enqueue(serverId, alert));
      this.watched.set(serverId, { name, detach: this.deps.links.attachAlerts(serverId, feed) });
    }
  }

  private enqueue(serverId: string, alert: AlertInfo): void {
    // One at a time, so marks and the inbox are read and written in order.
    this.chain = this.chain.then(() => this.handle(serverId, alert)).catch(() => undefined);
  }

  private async handle(serverId: string, alert: AlertInfo): Promise<void> {
    const mark = (await this.deps.state.alertMark(serverId)) ?? { revision: 0, open: {} };
    if (alert.revision <= mark.revision) return;
    const key = String(alert.id);
    const known = mark.open[key];
    const open = { ...mark.open };
    let announce = false;
    let settled = false;
    if (alert.resolvedAtUnixMs) {
      delete open[key];
      settled = true;
    } else {
      open[key] = alert.severity;
      if (alert.acknowledgedAtUnixMs) settled = true;
      else announce = known === undefined || rank(alert.severity) > rank(known);
    }
    await this.deps.state.setAlertMark(serverId, { revision: alert.revision, open });
    if (settled && known !== undefined) {
      await this.deps.inbox.markRead(entryPrefix(serverId, alert.id));
    }
    if (announce) await this.announce(serverId, alert);
  }

  private async announce(serverId: string, alert: AlertInfo): Promise<void> {
    const name = this.watched.get(serverId)?.name ?? serverId;
    const title = titleOf(alert, name);
    const route = routeOf(serverId, alert);
    await this.deps.inbox.add({
      id: `${entryPrefix(serverId, alert.id)}${alert.revision}`,
      kind: `deploy-${alert.severity}`,
      title,
      body: alert.message,
      projectId: null,
      projectName: name,
      htmlUrl: null,
      route,
      createdAt: new Date(this.now()).toISOString(),
      read: false,
    });
    forwardNotification({
      category: 'deploys',
      status: alert.severity,
      subject: name,
      itemId: phoneItemId(serverId, alert),
    });
    if (alert.severity !== 'info' && !this.deps.focused()) {
      this.deps.toast({ title, body: alert.message, route });
    }
  }
}

/** The app's notification inbox as the watcher uses it, over the store that keeps it. */
export function appNotificationInbox(port: {
  /**
   * Reads, changes and writes the inbox in one turn, so a message another watcher adds at the
   * same moment stays. A change that returns null writes nothing.
   */
  update: (change: (items: AppNotification[]) => AppNotification[] | null) => Promise<unknown>;
  /** Tells the windows the inbox changed. */
  changed: () => void;
}): NotificationInbox {
  return {
    add: async (notification) => {
      let added = false;
      await port.update((items) => {
        if (items.some((item) => item.id === notification.id)) return null;
        added = true;
        return [notification, ...items].slice(0, MAX_NOTIFICATIONS);
      });
      if (added) port.changed();
    },
    markRead: async (prefix) => {
      let changed = false;
      await port.update((items) => {
        const next = items.map((item) => {
          if (item.read || !item.id.startsWith(prefix)) return item;
          changed = true;
          return { ...item, read: true };
        });
        return changed ? next : null;
      });
      if (changed) port.changed();
    },
  };
}
