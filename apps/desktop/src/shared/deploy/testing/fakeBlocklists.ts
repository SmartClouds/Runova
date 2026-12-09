import { API_KEY, MAX_ADDRESS } from '../blocklistValidation';
import type {
  BlocklistAddressCheck,
  BlocklistMatch,
  BlocklistSourceInfo,
  BlocklistsInfo,
  BlocklistsResult,
} from '../protocol/generated/Runova.ServerCore.Contracts';

/**
 * Shared blocklists on the pretend server (T039). The three sources the core knows, all off. A
 * source turned on is "downloaded" at once from the networks a test planted with `plant` (FireHOL
 * and Spamhaus come with a few), and `failNext` makes the next update of one fail, which keeps its
 * last good list and raises a Warning alert, as the core does.
 */

export interface FakeBlocklistsDeps {
  now: () => number;
  userName: () => string;
  raise: (resource: string, message: string) => void;
  resolve: (resource: string) => void;
}

const DAY = 24 * 60 * 60 * 1000;

const SOURCES: Omit<
  BlocklistSourceInfo,
  'hasKey' | 'enabled' | 'state' | 'entries' | 'inUse' | 'leftOut'
>[] = [
  {
    id: 'spamhaus-drop',
    name: 'Spamhaus DROP',
    operator: 'The Spamhaus Project',
    description:
      'Networks hijacked or run by spammers and cybercriminals. Small, and almost never wrong.',
    homepage: 'https://www.spamhaus.org/blocklists/do-not-route-or-peer/',
    terms: 'https://www.spamhaus.org/drop/terms/',
    needsKey: false,
  },
  {
    id: 'firehol-level1',
    name: 'FireHOL level 1',
    operator: 'FireHOL',
    description:
      'Attackers, malware and botnet hosts gathered from several lists, chosen to block nothing legitimate.',
    homepage: 'https://iplists.firehol.org/?ipset=firehol_level1',
    terms: 'https://iplists.firehol.org/?ipset=firehol_level1',
    needsKey: false,
  },
  {
    id: 'abuseipdb',
    name: 'AbuseIPDB',
    operator: 'AbuseIPDB',
    description:
      'Addresses many people reported for abuse, at the highest confidence only. Needs your own API key.',
    homepage: 'https://www.abuseipdb.com/',
    terms: 'https://www.abuseipdb.com/legal',
    needsKey: true,
  },
];

interface SourceState {
  enabled: boolean;
  key: string | null;
  enabledBy?: string;
  networks: string[];
  updatedAt?: number;
  checkedAt?: number;
  error?: string;
  failingSince?: number;
}

function ipv4(text: string): number | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > 255) return null;
    value = value * 256 + Number(part);
  }
  return value;
}

/** The network holds the address: IPv4 by prefix, IPv6 only when written the same way. */
function holds(network: string, address: string): boolean {
  const [base, bits] = network.split('/');
  const start = ipv4(base ?? '');
  const value = ipv4(address);
  if (start === null || value === null) {
    return network.toLowerCase() === address.toLowerCase() || base === address.toLowerCase();
  }
  const prefix = bits === undefined ? 32 : Number(bits);
  const size = 2 ** (32 - prefix);
  return value >= start && value < start + size;
}

export class FakeBlocklists {
  private readonly state = new Map<string, SourceState>();
  private readonly failing = new Set<string>();
  /** What each source "downloads" when it is updated. */
  private readonly planted = new Map<string, string[]>([
    ['spamhaus-drop', ['45.148.10.0/24', '80.94.95.0/24', '2a06:4880::/32']],
    ['firehol-level1', ['45.148.10.0/24', '50.16.16.211', '91.92.240.0/22']],
    ['abuseipdb', ['185.220.101.4', '193.32.162.88']],
  ]);

  /** While false, nginx's current release has no include for lists.conf yet. */
  nginxReadsLists = true;

  constructor(private readonly deps: FakeBlocklistsDeps) {
    for (const source of SOURCES)
      this.state.set(source.id, { enabled: false, key: null, networks: [] });
  }

  plant(sourceId: string, networks: string[]): void {
    this.planted.set(sourceId, [...networks]);
  }

  /** The next update of this source fails with a 503. */
  failNext(sourceId: string): void {
    this.failing.add(sourceId);
  }

  /** What the core keeps of a key, so a test can see it arrived; never sent back to the app. */
  storedKey(sourceId: string): string | null {
    return this.state.get(sourceId)?.key ?? null;
  }

  info(): BlocklistsInfo {
    const sources = SOURCES.map((source) => this.sourceInfo(source));
    const all = new Set(sources.filter((s) => s.enabled).flatMap((s) => this.of(s.id).networks));
    return {
      sources,
      nginxReadsLists: this.nginxReadsLists,
      inUse: all.size,
      refreshEveryMs: DAY,
    };
  }

  enable(sourceId: string): BlocklistsResult {
    const source = this.find(sourceId);
    if (source.needsKey && !this.of(sourceId).key) {
      return this.result([`${source.name} needs an API key. Save one first.`]);
    }
    const state = this.of(sourceId);
    state.enabled = true;
    state.enabledBy = this.deps.userName();
    this.update(sourceId);
    return this.result([]);
  }

  disable(sourceId: string): BlocklistsResult {
    this.find(sourceId);
    this.state.set(sourceId, { enabled: false, key: this.of(sourceId).key, networks: [] });
    this.deps.resolve(`blocklist:${sourceId}`);
    return this.result([]);
  }

  saveKey(sourceId: string, key: string | undefined): BlocklistsResult {
    const source = this.find(sourceId);
    if (!source.needsKey) return this.result([`${source.name} takes no API key.`]);
    const trimmed = (key ?? '').trim();
    if (trimmed === '') {
      this.state.set(sourceId, { enabled: false, key: null, networks: [] });
      this.deps.resolve(`blocklist:${sourceId}`);
      return this.result([]);
    }
    if (!API_KEY.test(trimmed)) {
      return this.result(['That does not look like an API key.']);
    }
    this.of(sourceId).key = trimmed;
    return this.result([]);
  }

  refresh(): BlocklistsResult {
    for (const [id, state] of this.state) if (state.enabled) this.update(id);
    return this.result([]);
  }

  check(address: string): BlocklistAddressCheck {
    const text = address.trim();
    if (text === '' || text.length > MAX_ADDRESS || !/^[0-9a-fA-F:.]+$/.test(text)) {
      return { problems: ['That is not an IP address.'], matches: [] };
    }
    const matches: BlocklistMatch[] = [];
    for (const source of SOURCES) {
      const state = this.of(source.id);
      if (!state.enabled) continue;
      for (const network of state.networks) {
        if (holds(network, text)) {
          matches.push({ sourceId: source.id, sourceName: source.name, network, inUse: true });
        }
      }
    }
    return { problems: [], address: text, matches };
  }

  private update(sourceId: string): void {
    const state = this.of(sourceId);
    const now = this.deps.now();
    state.checkedAt = now;
    if (this.failing.delete(sourceId)) {
      state.error = 'The list server answered HTTP 503.';
      state.failingSince ??= now;
      const kept = state.networks.length > 0 ? ' The last good list stays in use.' : '';
      this.deps.raise(
        `blocklist:${sourceId}`,
        `${this.find(sourceId).name} could not be updated: ${state.error}${kept}`,
      );
      return;
    }
    state.networks = [...(this.planted.get(sourceId) ?? [])];
    state.updatedAt = now;
    delete state.error;
    delete state.failingSince;
    this.deps.resolve(`blocklist:${sourceId}`);
  }

  private sourceInfo(source: (typeof SOURCES)[number]): BlocklistSourceInfo {
    const state = this.of(source.id);
    const failing = state.error !== undefined;
    return {
      ...source,
      hasKey: state.key !== null,
      enabled: state.enabled,
      state: !state.enabled ? 'off' : failing ? 'failing' : state.updatedAt ? 'ok' : 'waiting',
      entries: state.networks.length,
      inUse: state.networks.length,
      leftOut: [],
      ...(state.updatedAt ? { updatedAtUnixMs: state.updatedAt } : {}),
      ...(state.checkedAt ? { checkedAtUnixMs: state.checkedAt } : {}),
      ...(state.error ? { error: state.error } : {}),
      ...(state.failingSince ? { failingSinceUnixMs: state.failingSince } : {}),
      ...(state.enabledBy && state.enabled ? { enabledBy: state.enabledBy } : {}),
    };
  }

  private result(problems: string[]): BlocklistsResult {
    return { problems, blocklists: this.info() };
  }

  private find(sourceId: string): (typeof SOURCES)[number] {
    const source = SOURCES.find((s) => s.id === sourceId);
    if (!source) throw new Error('There is no such blocklist.');
    return source;
  }

  private of(sourceId: string): SourceState {
    const state = this.state.get(sourceId);
    if (!state) throw new Error('There is no such blocklist.');
    return state;
  }
}
