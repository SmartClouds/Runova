import type { CloudflareDnsRecord, CloudflareTunnelDomain } from '../../../shared/cloudflareTypes';
import type {
  ExposureInventory,
  FirewallChange,
  FirewallProtocol,
  FirewallStatus,
} from '../../../shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import type { SecureAccessRisk } from '../../../shared/secureAccessTypes';

/** What secure access (E186) works out before it touches anything. All of it is pure. */

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const WEB_PORTS = [80, 443];

/** Why a word cannot be the first part of the name, or null when it can. */
export function labelProblem(label: string): string | null {
  if (label === '') return 'Type a name.';
  if (label.includes('.')) {
    return "Use one word without dots. Cloudflare's free certificate covers no more than that.";
  }
  return LABEL.test(label)
    ? null
    : 'Use letters, digits and dashes, up to 63, starting and ending with a letter or digit.';
}

/** `base`, or `base-2` and so on when the zone has a record for it already. */
export function freeLabel(base: string, zoneName: string, records: CloudflareDnsRecord[]): string {
  const taken = new Set(records.map((record) => record.name));
  if (!taken.has(`${base}.${zoneName}`)) return base;
  let count = 2;
  while (taken.has(`${base}-${count}.${zoneName}`)) count += 1;
  return `${base}-${count}`;
}

/** The sites that would stop answering once only the tunnel in this account reaches the server. */
export function sitesAtRisk(
  domains: CloudflareTunnelDomain[],
  records: ReadonlyMap<string, CloudflareDnsRecord[]>,
  cloudflareAccountId: string,
): SecureAccessRisk[] {
  const risks: SecureAccessRisk[] = [];
  for (const { domain, role, zoneId, zoneName, cloudflareAccountId: account } of domains) {
    if (role !== 'site') continue;
    if (!zoneId || !zoneName || account !== cloudflareAccountId) {
      risks.push({ kind: 'not-on-cloudflare', name: domain });
      continue;
    }
    const inZone = records.get(zoneId) ?? [];
    const target = (record: CloudflareDnsRecord) => record.content.toLowerCase().replace(/\.$/, '');
    if (inZone.some((record) => record.type === 'MX' && target(record) === domain)) {
      risks.push({ kind: 'mail', name: domain });
    } else if (
      domain !== zoneName &&
      domain.slice(0, -(zoneName.length + 1)).includes('.') &&
      // One that Cloudflare serves already has a certificate that covers it.
      !inZone.some((record) => record.name === domain && record.proxied)
    ) {
      risks.push({ kind: 'deep-name', name: domain });
    }
  }
  return risks;
}

/** What other than nginx answers strangers on the web ports. */
export function otherWebServers(exposure: ExposureInventory): { port: number; name: string }[] {
  const found = new Map<string, { port: number; name: string }>();
  const add = (port: number, name: string) => found.set(`${port} ${name}`, { port, name });
  for (const port of WEB_PORTS) {
    const container = exposure.containers.find(
      (candidate) =>
        candidate.scope === 'public' &&
        candidate.hostPort <= port &&
        (candidate.hostPortTo ?? candidate.hostPort) >= port,
    );
    if (container) {
      add(port, container.containerName);
      continue;
    }
    for (const socket of exposure.sockets) {
      if (socket.port !== port || socket.protocol !== 'tcp' || socket.scope !== 'public') continue;
      if (socket.process && !/^nginx/.test(socket.process)) add(port, socket.process);
    }
  }
  return [...found.values()];
}

/**
 * What turns a firewall that lets everyone in into one that does not, without closing a port
 * that answers now: a rule for SSH and for each of those ports comes before the switch. Nothing
 * when it already turns strangers away.
 */
export function firewallOnChanges(
  status: FirewallStatus,
  exposure: ExposureInventory,
): FirewallChange[] {
  if (status.active && status.defaultIncoming !== 'allow') return [];
  const ruled = (protocol: FirewallProtocol, port: number, portTo: number) =>
    status.rules.some(
      (rule) =>
        rule.action === 'allow' &&
        !rule.outgoing &&
        !rule.source &&
        (rule.protocol === 'any' || rule.protocol === protocol) &&
        rule.port !== undefined &&
        rule.port <= port &&
        (rule.portTo ?? rule.port) >= portTo,
    );
  const seen = new Set<string>();
  const rules: FirewallChange[] = [];
  const allow = (protocol: FirewallProtocol, port: number, portTo = port) => {
    const key = `${protocol} ${port}-${portTo}`;
    if (seen.has(key) || ruled(protocol, port, portTo)) return;
    seen.add(key);
    rules.push({
      kind: 'addRule',
      rule: { action: 'allow', protocol, port, ...(portTo === port ? {} : { portTo }) },
    });
  };
  const answers = (entry: { scope: string; firewall: string }) =>
    entry.scope === 'public' && (entry.firewall === 'off' || entry.firewall === 'open');
  for (const port of status.ssh.ports) allow('tcp', port);
  for (const socket of exposure.sockets) if (answers(socket)) allow(socket.protocol, socket.port);
  for (const port of exposure.containers) {
    if (answers(port)) allow(port.protocol, port.hostPort, port.hostPortTo);
  }
  return [
    ...rules,
    ...(status.defaultIncoming === 'allow'
      ? [{ kind: 'setDefaultIncoming', policy: 'deny' } satisfies FirewallChange]
      : []),
    ...(status.active ? [] : [{ kind: 'enable' } satisfies FirewallChange]),
  ];
}
