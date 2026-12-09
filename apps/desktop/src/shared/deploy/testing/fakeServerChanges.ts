import type {
  AcceptServerChangesRequest,
  AlertSeverity,
  ServerChangeInfo,
  ServerChangesActionResult,
  ServerChangesQuery,
  ServerChangesReport,
  UndoServerChangeRequest,
  WatchedPlaceInfo,
} from '../protocol/generated/Runova.ServerCore.Contracts';
import { checkAcceptNote, MAX_ACCEPT, MAX_PAGE } from '../serverChangesValidation';

/**
 * The Server changes check on the pretend server (T037). A test plants a change with `plant`
 * (`plantKey` for an added SSH key): it waits with an alert, as on a real core. "This was me"
 * settles it, Undo takes an added key away unless it is the app's own key, and the alert resolves
 * once nothing waits.
 */

export interface FakeServerChangesDeps {
  now: () => number;
  userName: () => string;
  raise: (severity: AlertSeverity, message: string) => void;
  resolve: () => void;
}

/** The core's watched places, in its order (WatchedSources.All). */
export const WATCHED_PLACES: WatchedPlaceInfo[] = [
  {
    kind: 'sshKey',
    label: 'SSH keys of root and every user in /home',
    paths: ['/root/.ssh/authorized_keys', '/home/*/.ssh/authorized_keys'],
  },
  { kind: 'user', label: 'Users', paths: ['/etc/passwd'] },
  { kind: 'sudo', label: 'Members of the sudo and wheel groups', paths: ['/etc/group'] },
  { kind: 'sudo', label: 'sudo rules', paths: ['/etc/sudoers', '/etc/sudoers.d/*'] },
  { kind: 'shadow', label: 'Passwords (only that /etc/shadow changed)', paths: ['/etc/shadow'] },
  {
    kind: 'cron',
    label: 'Scheduled jobs (cron)',
    paths: [
      '/etc/crontab',
      '/etc/cron.d/*',
      '/etc/cron.hourly/*',
      '/etc/cron.daily/*',
      '/var/spool/cron/*',
      '/var/spool/cron/crontabs/*',
    ],
  },
  { kind: 'unit', label: 'systemd units', paths: ['/etc/systemd/system/*'] },
  {
    kind: 'preload',
    label: 'Libraries preloaded into every program',
    paths: ['/etc/ld.so.preload'],
  },
  {
    kind: 'setId',
    label: 'SUID and SGID files',
    paths: [
      '/bin',
      '/sbin',
      '/usr/bin',
      '/usr/sbin',
      '/usr/local/bin',
      '/usr/local/sbin',
      '/tmp',
      '/var/tmp',
      '/dev/shm',
    ],
  },
  {
    kind: 'sshConfig',
    label: 'SSH server settings',
    paths: ['/etc/ssh/sshd_config', '/etc/ssh/sshd_config.d/*'],
  },
];

const DEFAULT_PAGE = 50;

export class FakeServerChanges {
  readonly changes: ServerChangeInfo[] = [];
  /** Fingerprints Undo refuses, as the key the app's SSH connection signed in with. */
  readonly appKeys = new Set<string>();
  /** The checks asked for. */
  checks = 0;
  /** What Undo was sent as the saved server's key, call by call. */
  readonly undoKeys: (string | undefined)[] = [];
  /** When the baseline was taken; a day before the first report unless a test sets it (null: none yet). */
  baselineAtUnixMs: number | null | undefined;
  private nextId = 1;

  constructor(private readonly deps: FakeServerChangesDeps) {}

  /** A change that waits, with the alert raised for it. */
  plant(
    change: Partial<ServerChangeInfo> & Pick<ServerChangeInfo, 'kind' | 'summary'>,
  ): ServerChangeInfo {
    const now = this.deps.now();
    const row: ServerChangeInfo = {
      id: this.nextId++,
      action: 'added',
      severity: 'warning',
      status: 'pending',
      before: [],
      after: [],
      canUndo: false,
      detectedAtUnixMs: now,
      lastSeenAtUnixMs: now,
      ...change,
    };
    this.changes.push(row);
    this.alert();
    return row;
  }

  /** A new SSH key for a user, the way the core words it. */
  plantKey(fingerprint: string, comment = 'laptop', user = 'root'): ServerChangeInfo {
    const file =
      user === 'root' ? '/root/.ssh/authorized_keys' : `/home/${user}/.ssh/authorized_keys`;
    return this.plant({
      kind: 'sshKey',
      severity: 'critical',
      summary: `New SSH key for ${user}: ED25519 ${fingerprint} comment '${comment}'`,
      file,
      after: [`ED25519 ${fingerprint} comment '${comment}'`],
      canUndo: true,
      key: { user, file, type: 'ED25519', fingerprint, comment, options: [] },
    });
  }

  report(query: ServerChangesQuery | null | undefined): ServerChangesReport {
    const limit = Math.min(Math.max(query?.limit ?? DEFAULT_PAGE, 1), MAX_PAGE);
    const status = query?.allStatuses ? undefined : (query?.status ?? 'pending');
    const matching = [...this.changes]
      .reverse()
      .filter((row) => !status || row.status === status)
      .filter((row) => !query?.kind || row.kind === query.kind)
      .filter((row) => query?.beforeId == null || row.id < query.beforeId);
    const page = matching.slice(0, limit);
    const last = page.at(-1);
    return {
      changes: page,
      ...(matching.length > limit && last ? { nextBeforeId: last.id } : {}),
      pending: this.changes.filter((row) => row.status === 'pending').length,
      watched: WATCHED_PLACES,
      ...(this.baselineAtUnixMs !== null
        ? { baselineAtUnixMs: this.baselineAtUnixMs ?? this.deps.now() - 86_400_000 }
        : {}),
      checkedAtUnixMs: this.deps.now(),
      problems: [],
    };
  }

  check(): ServerChangesReport {
    this.checks += 1;
    return this.report(undefined);
  }

  accept(request: AcceptServerChangesRequest): ServerChangesActionResult {
    if (request.ids.length === 0 || request.ids.length > MAX_ACCEPT) {
      throw new Error('Pick the changes that were you.');
    }
    const note = checkAcceptNote(request.note ?? undefined);
    if (!note.ok) throw new Error(note.reason);
    const waiting = this.changes.filter(
      (row) => request.ids.includes(row.id) && row.status === 'pending',
    );
    for (const row of waiting) {
      Object.assign(row, {
        status: 'accepted',
        canUndo: false,
        resolvedAtUnixMs: this.deps.now(),
        resolvedBy: this.deps.userName(),
        ...(note.value ? { note: note.value } : {}),
      });
    }
    this.settle();
    const problems =
      waiting.length === 0
        ? ['Those changes are no longer waiting.']
        : waiting.length < new Set(request.ids).size
          ? [`${new Set(request.ids).size - waiting.length} of the changes were no longer waiting.`]
          : [];
    return { problems, report: this.report(undefined) };
  }

  undo(request: UndoServerChangeRequest): ServerChangesActionResult {
    this.undoKeys.push(request.appKeyFingerprint ?? undefined);
    const row = this.changes.find((change) => change.id === request.id);
    const refuse = (reason: string) => ({ problems: [reason], report: this.report(undefined) });
    if (!row || !row.canUndo || row.status !== 'pending' || !row.key) {
      return refuse('Only an added SSH key that is still waiting can be undone.');
    }
    if (
      this.appKeys.has(row.key.fingerprint) ||
      request.appKeyFingerprint === row.key.fingerprint
    ) {
      return refuse(
        'This is the key the app signs in to the server with, so the core will not remove it.',
      );
    }
    Object.assign(row, {
      status: 'undone',
      canUndo: false,
      resolvedAtUnixMs: this.deps.now(),
      resolvedBy: this.deps.userName(),
    });
    this.settle();
    return { problems: [], report: this.report(undefined) };
  }

  /** The alert resolves once nothing waits; settling some changes does not raise it again. */
  private settle(): void {
    if (!this.changes.some((row) => row.status === 'pending')) this.deps.resolve();
  }

  /** One alert for everything waiting, at the highest severity, raised again for a new change. */
  private alert(): void {
    const pending = this.changes.filter((row) => row.status === 'pending').reverse();
    const lines = pending.slice(0, 3).map((row) => row.summary);
    if (pending.length > 3) lines.push(`and ${pending.length - 3} more.`);
    const severity = pending.some((row) => row.severity === 'critical') ? 'critical' : 'warning';
    this.deps.raise(severity, lines.join('\n'));
  }
}
