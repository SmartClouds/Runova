import type {
  BlockSshAddressRequest,
  BlockSshAddressResult,
  FirewallBackendKind,
  SaveSshGuardSettingsRequest,
  SaveSshSignInSettingsRequest,
  SshAttemptAddressInfo,
  SshAttemptsInfo,
  SshBlockInfo,
  SshGuardSaveResult,
  SshGuardSettings,
  SshSignInInfo,
  SshSignInSaveResult,
  SshSignInSettings,
  SshSignInsInfo,
  SshSignInsQuery,
} from '../protocol/generated/Runova.ServerCore.Contracts';
import { checkSshAddress, checkSshGuardSettings } from '../sshGuardValidation';
import { checkSshSignInSettings } from '../sshSignInValidation';

/**
 * The SSH guard on the pretend server (T031): wrong passwords a test adds, blocks at a ufw that is
 * on, and the settings; and the sign-ins a test adds with their settings (T033). Values follow the real core: an IPv6 address counts and blocks as its /64,
 * the app's own address is never blocked, and settings are checked with the form's rules.
 */

const HOUR = 3_600_000;

interface Guess {
  address: string;
  user: string;
  at: number;
  country?: string;
}

/** What a test can say about a sign-in it adds; the rest takes a plain default. */
export type FakeSignIn = Partial<Omit<SshSignInInfo, 'id' | 'address' | 'user'>>;

export interface FakeSshGuardDeps {
  now: () => number;
  userName: () => string;
}

export class FakeSshGuard {
  settings: SshGuardSettings = {
    enabled: true,
    attempts: 10,
    windowMinutes: 10,
    autoBlock: false,
    blockMinutes: 60,
  };
  passwordsAccepted: boolean | undefined = true;
  firewall: FirewallBackendKind = 'ufw';
  firewallActive = true;
  readProblem: string | undefined;
  /** The address the app is connected from, which is never blocked. */
  appAddress = '203.0.113.50';
  readonly guesses: Guess[] = [];
  readonly blocked: SshBlockInfo[] = [];
  /** The addresses whose count was reset by a forgive (T034). */
  readonly forgiven: string[] = [];
  signInSettings: SshSignInSettings = { notify: 'newPlaces', trusted: [], keepDays: 90 };
  readonly signIns: SshSignInInfo[] = [];
  private nextBlockId = 1;
  private nextSignInId = 1;

  constructor(private readonly deps: FakeSshGuardDeps) {}

  /** Wrong passwords from one address, a second apart and ending now. */
  guess(address: string, user = 'root', count = 1, country?: string): void {
    const now = this.deps.now();
    for (let i = 0; i < count; i++) {
      this.guesses.push({
        address,
        user,
        at: now - (count - 1 - i) * 1000,
        ...(country ? { country } : {}),
      });
    }
  }

  attempts(): SshAttemptsInfo {
    const now = this.deps.now();
    const week = this.guesses.filter((g) => g.at > now - 7 * 24 * HOUR);
    const byAddress = new Map<string, SshAttemptAddressInfo>();
    for (const guess of week) {
      const known = byAddress.get(guess.address);
      byAddress.set(guess.address, {
        address: guess.address,
        count: (known?.count ?? 0) + 1,
        lastAtUnixMs: Math.max(known?.lastAtUnixMs ?? 0, guess.at),
        ...(guess.country
          ? { country: guess.country }
          : known?.country
            ? { country: known.country }
            : {}),
      });
    }
    const users = new Map<string, number>();
    for (const guess of week) users.set(guess.user, (users.get(guess.user) ?? 0) + 1);
    const active = this.active();
    return {
      last24Hours: week.filter((g) => g.at > now - 24 * HOUR).length,
      last7Days: week.length,
      addresses: [...byAddress.values()]
        .sort((a, b) => b.count - a.count || b.lastAtUnixMs - a.lastAtUnixMs)
        .slice(0, 50)
        .map((row) => {
          const block = active.find((b) => b.address === row.address);
          return block
            ? { ...row, blockId: block.id, blockedUntilUnixMs: block.expiresAtUnixMs }
            : row;
        }),
      users: [...users.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 20)
        .map(([userName, count]) => ({ userName, count })),
      ...(this.passwordsAccepted === undefined
        ? {}
        : { passwordsAccepted: this.passwordsAccepted }),
      firewall: this.firewall,
      firewallActive: this.firewallActive,
      settings: { ...this.settings },
      ...(this.settings.enabled && this.readProblem ? { readProblem: this.readProblem } : {}),
    };
  }

  blocks(): SshBlockInfo[] {
    return this.active().sort((a, b) => b.createdAtUnixMs - a.createdAtUnixMs);
  }

  block(request: BlockSshAddressRequest): BlockSshAddressResult {
    const checked = checkSshAddress(request.address);
    if (!checked.ok) return { problems: [checked.reason] };
    if (checked.value === this.appAddress) {
      return {
        problems: ['Runova is connected from that address right now, so it is never blocked.'],
      };
    }
    if (!this.firewallActive) {
      return {
        problems: [
          'The firewall did not take the block, so nothing changed: The firewall is off, so a block would do nothing. Turn it on under Firewall first.',
        ],
      };
    }
    const minutes = request.minutes ?? this.settings.blockMinutes;
    const now = this.deps.now();
    const address = checked.value.includes(':')
      ? `${checked.value.split('::')[0]}::/64`
      : checked.value;
    const existing = this.blocked.findIndex((b) => b.address === address);
    if (existing >= 0) this.blocked.splice(existing, 1);
    const block: SshBlockInfo = {
      id: this.nextBlockId++,
      address,
      ports: [22],
      reason: request.reason?.trim() || `Blocked by ${this.deps.userName()}`,
      automatic: false,
      createdAtUnixMs: now,
      expiresAtUnixMs: now + minutes * 60_000,
      createdBy: this.deps.userName(),
    };
    this.blocked.push(block);
    return { problems: [], blocked: { ...block } };
  }

  /** Lets the address in; forgiving also resets its count (T034), which the fake only notes. */
  unblock(blockId: number, forgive = false): string[] {
    const index = this.blocked.findIndex((b) => b.id === blockId);
    if (index < 0) return ['There is no such block.'];
    const [block] = this.blocked.splice(index, 1);
    if (forgive) this.forgiven.push(block.address);
    return [];
  }

  saveSettings(request: SaveSshGuardSettingsRequest): SshGuardSaveResult {
    const problems = checkSshGuardSettings(request);
    if (problems.length > 0) return { problems, settings: { ...this.settings } };
    this.settings = { ...this.settings, ...request, ...this.changed() };
    return { problems: [], settings: { ...this.settings } };
  }

  saveAutoBlock(autoBlock: boolean): SshGuardSaveResult {
    this.settings = { ...this.settings, autoBlock, ...this.changed() };
    return { problems: [], settings: { ...this.settings } };
  }

  /** A sign-in sshd accepted, now unless told otherwise; a key sign-in from a known place by default. */
  signIn(address: string, user = 'deploy', details: FakeSignIn = {}): SshSignInInfo {
    const row: SshSignInInfo = {
      id: this.nextSignInId++,
      user,
      method: 'publickey',
      address,
      port: 51234,
      atUnixMs: this.deps.now(),
      place: 'known',
      fromApp: false,
      trusted: false,
      notified: false,
      ...details,
    };
    this.signIns.push(row);
    return { ...row };
  }

  listSignIns(query: SshSignInsQuery): SshSignInsInfo {
    const limit = Math.min(Math.max(query.limit ?? 100, 1), 500);
    const address = query.address?.trim().toLowerCase();
    const items = this.signIns
      .filter((row) => !address || row.address === address)
      .sort((a, b) => b.atUnixMs - a.atUnixMs || b.id - a.id)
      .slice(0, limit)
      .map((row) => ({ ...row }));
    return { items, settings: structuredClone(this.signInSettings) };
  }

  saveSignInSettings(request: SaveSshSignInSettingsRequest): SshSignInSaveResult {
    const problems = checkSshSignInSettings(request);
    if (problems.length > 0) return { problems, settings: structuredClone(this.signInSettings) };
    this.signInSettings = { ...request, trusted: [...request.trusted], ...this.changed() };
    return { problems: [], settings: structuredClone(this.signInSettings) };
  }

  private active(): SshBlockInfo[] {
    const now = this.deps.now();
    return this.blocked.filter((b) => b.expiresAtUnixMs > now).map((b) => ({ ...b }));
  }

  private changed() {
    return { changedAtUnixMs: this.deps.now(), changedBy: this.deps.userName() };
  }
}
