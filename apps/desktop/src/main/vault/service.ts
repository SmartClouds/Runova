import { randomUUID } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import {
  type DuplicatePolicy,
  detectDelimiter,
  detectImportFormat,
  exportEntriesCsv,
  findDuplicates,
  type GenericMapping,
  hostOf,
  type ImportMapResult,
  loginTargetUrl,
  mapImportRows,
  type OtpParams,
  otpCode,
  otpErrorText,
  parseCsv,
  planImport,
  readOtp,
  type SaveVaultCategoryInput,
  type SaveVaultEntryInput,
  suggestGenericMapping,
  type VaultCategory,
  type VaultEntry,
  type VaultEntrySummary,
  type VaultExportFormat,
  type VaultFieldRef,
  type VaultImportFormat,
  writeOtpLink,
} from '@runova/core';
import type {
  VaultCopyResult,
  VaultImportPreview,
  VaultImportResult,
  VaultLockReason,
  VaultLoginFilledEvent,
  VaultLoginResult,
  VaultLoginTarget,
  VaultOtpCode,
  VaultStateEvent,
  VaultStatus,
  VaultUnlockResult,
} from '../../shared/apiTypes';
import { AttemptLimiter } from './attemptLimiter';
import { type LoginPage, startFill } from './autofill/fillSession';
import { ClipboardGuard, type ClipboardPort } from './clipboardGuard';
import { IdleTimer } from './idleLock';
import type { KdfCost } from './kdf';
import type { PowerPort, VaultFilePort } from './ports';
import { VaultError, VaultSession } from './session';
import { resolveVaultTimers, type VaultTimerSettings, type VaultTimers } from './timers';

export interface VaultServiceSettings extends VaultTimerSettings {
  vaultLockOnSystemLock: boolean;
}

export interface VaultEvents {
  stateChanged(event: VaultStateEvent): void;
  entriesChanged(): void;
  clipboardSettled(event: { cleared: boolean }): void;
  /** How a one-click login went, for a toast. */
  loginFilled?(event: VaultLoginFilledEvent): void;
}

/** Opens pages for one-click login. Main wires it to a BrowserWindow and the default browser. */
export interface VaultLoginPort {
  openWindow(url: string): LoginPage;
  openExternal(url: string): Promise<void>;
}

export interface VaultServiceDeps {
  files: VaultFilePort;
  clipboard: ClipboardPort;
  events: VaultEvents;
  env: Record<string, string | undefined>;
  isPackaged: boolean;
  cost?: KdfCost;
  login?: VaultLoginPort;
}

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
const SAMPLE_ROWS = 5;

interface PendingImport {
  fileName: string;
  rows: string[][];
  format: VaultImportFormat | null;
}

const DEFAULT_SETTINGS: VaultServiceSettings = {
  vaultAutoLockMinutes: 15,
  vaultClipboardClearSeconds: 30,
  vaultLockOnSystemLock: true,
};

/**
 * Everything the Vault IPC handlers call. Wraps the session with the parts that depend on time
 * and the OS: idle and system locking, password backoff, the clipboard, and CSV files.
 */
export class VaultService {
  private readonly session: VaultSession;
  private readonly limiter = new AttemptLimiter({ freeFailures: 2, baseMs: 1000, maxMs: 30_000 });
  private readonly idle = new IdleTimer(() => void this.lock('idle'));
  private readonly clipboardGuard: ClipboardGuard;
  private readonly pendingImports = new Map<string, PendingImport>();
  private settings = DEFAULT_SETTINGS;
  private timers: VaultTimers;
  private unlocking = false;
  private detachPower: (() => void) | null = null;
  /** One-click logins still waiting for their page. Each holds a password until it stops. */
  private readonly fills = new Set<() => void>();

  constructor(private readonly deps: VaultServiceDeps) {
    this.session = new VaultSession({ files: deps.files, cost: deps.cost });
    this.clipboardGuard = new ClipboardGuard(deps.clipboard, (result) =>
      deps.events.clipboardSettled(result),
    );
    this.timers = resolveVaultTimers(DEFAULT_SETTINGS, deps.env, deps.isPackaged);
  }

  applySettings(settings: VaultServiceSettings): void {
    this.settings = settings;
    this.timers = resolveVaultTimers(settings, this.deps.env, this.deps.isPackaged);
    this.limiter.setBaseMs(this.timers.backoffBaseMs);
    if (this.session.isUnlocked()) this.idle.arm(this.timers.autoLockMs);
  }

  attachPower(power: PowerPort): void {
    this.detachPower?.();
    this.detachPower = power.onSystemLock(() => {
      if (this.settings.vaultLockOnSystemLock && this.session.isUnlocked()) {
        void this.lock('system');
      }
    });
  }

  async status(): Promise<VaultStatus> {
    return {
      state: await this.session.state(),
      retryAfterMs: this.limiter.retryAfterMs(Date.now()),
      autoLockMinutes: this.settings.vaultAutoLockMinutes,
      clipboardClearSeconds: this.settings.vaultClipboardClearSeconds,
    };
  }

  async create(password: string): Promise<void> {
    await this.session.create(password);
    this.idle.arm(this.timers.autoLockMs);
    this.deps.events.stateChanged({ state: 'unlocked' });
  }

  async unlock(password: string): Promise<VaultUnlockResult> {
    const wait = this.limiter.retryAfterMs(Date.now());
    if (wait > 0) return { ok: false, reason: 'throttled', retryAfterMs: wait };
    if (this.unlocking) return { ok: false, reason: 'busy', retryAfterMs: 0 };
    this.unlocking = true;
    try {
      if (!(await this.session.unlock(password))) {
        this.limiter.recordFailure(Date.now());
        return {
          ok: false,
          reason: 'wrong-password',
          retryAfterMs: this.limiter.retryAfterMs(Date.now()),
        };
      }
    } finally {
      this.unlocking = false;
    }
    this.limiter.reset();
    this.idle.arm(this.timers.autoLockMs);
    this.deps.events.stateChanged({ state: 'unlocked' });
    return { ok: true };
  }

  async lock(reason: VaultLockReason): Promise<void> {
    const wasUnlocked = this.session.isUnlocked();
    this.idle.stop();
    await this.clipboardGuard.clearIfOurs();
    // Pending imports hold the parsed file, passwords included.
    this.pendingImports.clear();
    for (const stop of [...this.fills]) stop();
    await this.session.lock();
    if (wasUnlocked) this.deps.events.stateChanged({ state: 'locked', reason });
  }

  async verifyPassword(password: string): Promise<boolean> {
    this.idle.touch();
    return this.session.verifyPassword(password);
  }

  async changePassword(current: string, next: string): Promise<boolean> {
    this.idle.touch();
    return this.session.changePassword(current, next);
  }

  async reset(): Promise<void> {
    this.idle.stop();
    await this.clipboardGuard.clearIfOurs();
    this.pendingImports.clear();
    await this.session.reset();
    this.limiter.reset();
    this.deps.events.stateChanged({ state: 'uninitialized', reason: 'reset' });
  }

  touch(): void {
    this.idle.touch();
  }

  list(): VaultEntrySummary[] {
    const list = this.session.list();
    this.idle.touch();
    return list;
  }

  getForEdit(id: string): VaultEntry {
    const entry = this.session.getEntry(id);
    this.idle.touch();
    return entry;
  }

  reveal(id: string, ref: VaultFieldRef): string {
    const value = this.session.reveal(id, ref);
    this.idle.touch();
    return value;
  }

  copy(id: string, ref: VaultFieldRef): Promise<VaultCopyResult> {
    const value = this.session.reveal(id, ref);
    this.idle.touch();
    this.session.markUsed(id);
    return this.clipboardGuard.copy(value, this.timers.clipboardClearMs);
  }

  /**
   * The code for a login's authenticator key (E181). Worked out here so the renderer only ever
   * holds the code. Showing a code is not a use of the entry; copying it is.
   */
  async otpCode(id: string): Promise<VaultOtpCode> {
    // No idle touch: the code row asks again each time a code runs out, and a code left on
    // show must not keep the vault open.
    const key = this.session.reveal(id, 'totpSecret');
    if (!key.trim()) throw new VaultError('not-found', 'This entry has no authenticator key.');
    const read = readOtp(key);
    if (!read.ok) return { ok: false, message: otpErrorText(read.error) };
    return this.shownCode(read.otp);
  }

  private async shownCode(otp: OtpParams): Promise<VaultOtpCode> {
    const shown = await otpCode(otp, Date.now());
    // A counter code's next one is only for after Next is pressed, so it is never handed out.
    const next = otp.type === 'hotp' ? null : shown.next;
    return { ok: true, kind: otp.type, digits: otp.digits, ...shown, next };
  }

  async copyOtpCode(id: string): Promise<VaultCopyResult> {
    const shown = await this.otpCode(id);
    if (!shown.ok) throw new VaultError('invalid', shown.message);
    this.idle.touch();
    this.session.markUsed(id);
    return this.clipboardGuard.copy(shown.code, this.timers.clipboardClearMs);
  }

  /**
   * The next code of a counter-based (HOTP) entry. The counter is moved on and saved, inside the
   * vault's write queue, before the code is given, and a synced copy never moves it back, so each
   * press gives a code no press gave before.
   */
  async otpNext(id: string): Promise<VaultOtpCode> {
    const saved = await this.changed(
      this.session.rewriteTotpSecret(id, (current) => {
        const read = readOtp(current);
        if (!read.ok || read.otp.type !== 'hotp') {
          throw new VaultError('invalid', 'Only a counter-based code has a next code.');
        }
        const counter = BigInt(read.otp.counter);
        if (counter >= 2n ** 64n - 1n) {
          throw new VaultError('invalid', 'This code has used every counter it has.');
        }
        return writeOtpLink({ ...read.otp, counter: (counter + 1n).toString() });
      }),
    );
    // The code of the counter this press saved, not a fresh read that a second press could
    // already have moved on.
    const read = readOtp(saved);
    if (!read.ok) throw new VaultError('invalid', otpErrorText(read.error));
    return this.shownCode(read.otp);
  }

  save(input: SaveVaultEntryInput): Promise<VaultEntrySummary> {
    return this.changed(this.session.save(input));
  }

  remove(ids: string[]): Promise<number> {
    return this.changed(this.session.remove(ids));
  }

  patch(id: string, change: { favorite?: boolean; tags?: string[] }): Promise<VaultEntrySummary> {
    return this.changed(this.session.patch(id, change));
  }

  duplicate(id: string): Promise<VaultEntrySummary> {
    return this.changed(this.session.duplicate(id));
  }

  /**
   * Sync (E48) reads and writes entries in the background, so none of it counts as use: the idle
   * lock keeps counting, and a locked vault simply waits for the next sync.
   */
  isUnlocked(): boolean {
    return this.session.isUnlocked();
  }

  /** Every entry in full, secrets included. Main only; for sync. */
  entriesForSync(): VaultEntry[] {
    return this.session.allEntries();
  }

  async putFromSync(entry: VaultEntry): Promise<void> {
    await this.session.put(entry);
    this.deps.events.entriesChanged();
  }

  async removeFromSync(id: string): Promise<void> {
    if (await this.session.remove([id])) this.deps.events.entriesChanged();
  }

  listCategories(): VaultCategory[] {
    const list = this.session.listCategories();
    this.idle.touch();
    return list;
  }

  saveCategory(input: SaveVaultCategoryInput): Promise<VaultCategory> {
    return this.changed(this.session.saveCategory(input));
  }

  deleteCategory(id: string): Promise<number> {
    return this.changed(this.session.deleteCategory(id));
  }

  reorderCategories(ids: string[]): Promise<void> {
    return this.changed(this.session.reorderCategories(ids));
  }

  moveEntries(ids: string[], categoryId: string | null): Promise<number> {
    return this.changed(this.session.moveEntries(ids, categoryId));
  }

  /**
   * One-click login. The window target opens Runova's login window and fills the form there once
   * the page is on one of the entry's hosts. The system browser can't be typed into, so it gets
   * the site and the password goes on the clipboard, cleared like any other copy.
   */
  async openLogin(id: string, target: VaultLoginTarget): Promise<VaultLoginResult> {
    const ready = this.loginEntry(id);
    if (!ready.ok) return ready;
    const { entry, url, login } = ready;
    this.session.markUsed(id);
    if (target === 'system') {
      const copied = entry.password
        ? await this.clipboardGuard.copy(entry.password, this.timers.clipboardClearMs)
        : null;
      await login.openExternal(url);
      return { ok: true, clearsAt: copied?.clearsAt ?? null };
    }
    this.fill(entry, login.openWindow(url));
    return { ok: true, clearsAt: null };
  }

  /** Fills a page the renderer already opened, such as a Workspace browser tab. */
  fillGuest(id: string, page: LoginPage): VaultLoginResult {
    const ready = this.loginEntry(id);
    if (!ready.ok) return ready;
    this.session.markUsed(id);
    this.fill(ready.entry, page);
    return { ok: true, clearsAt: null };
  }

  async importOpen(filePath: string): Promise<VaultImportPreview> {
    this.session.list();
    const info = await stat(filePath);
    if (info.size > MAX_IMPORT_BYTES) {
      throw new VaultError('invalid', 'That file is larger than 10 MB. Split it and try again.');
    }
    const text = await readFile(filePath, 'utf-8');
    const rows = parseCsv(text, { delimiter: detectDelimiter(text) });
    if (rows.length === 0) throw new VaultError('invalid', 'That file has no rows to import.');
    const token = randomUUID();
    this.pendingImports.set(token, {
      fileName: basename(filePath),
      rows,
      format: detectImportFormat(rows[0]),
    });
    this.idle.touch();
    return this.importPreview(token, null);
  }

  importPreview(token: string, mapping: GenericMapping | null): VaultImportPreview {
    const pending = this.pendingImport(token);
    const headers = pending.rows[0];
    const suggested = suggestGenericMapping(headers);
    const mapped = this.mapPending(pending, mapping);
    const duplicates = findDuplicates(this.session.allEntries(), mapped.entries);
    this.idle.touch();
    return {
      token,
      fileName: pending.fileName,
      format: pending.format,
      headers,
      mapping: mapping ?? suggested,
      rowCount: pending.rows.length - 1,
      importable: mapped.entries.length,
      duplicates: {
        identical: duplicates.filter((d) => d.kind === 'identical').length,
        conflict: duplicates.filter((d) => d.kind === 'conflict').length,
      },
      skipped: mapped.skipped,
      sample: mapped.entries.slice(0, SAMPLE_ROWS).map((entry) => ({
        type: entry.type,
        title: entry.title,
        username: entry.type === 'login' ? (entry.username ?? '') : '',
        host:
          entry.type === 'login' || entry.type === 'apiKey' ? hostOf(entry.urls?.[0] ?? '') : '',
      })),
    };
  }

  async importCommit(
    token: string,
    mapping: GenericMapping | null,
    policy: DuplicatePolicy,
  ): Promise<VaultImportResult> {
    const pending = this.pendingImport(token);
    this.pendingImports.delete(token);
    const mapped = this.mapPending(pending, mapping);
    let counts = { added: 0, replaced: 0, skipped: 0 };
    await this.session.replaceAll((entries) => {
      const plan = planImport(entries, mapped.entries, policy, {
        now: Date.now(),
        newId: randomUUID,
      });
      counts = { added: plan.added, replaced: plan.replaced, skipped: plan.skipped };
      return plan.entries;
    });
    this.idle.touch();
    this.deps.events.entriesChanged();
    return { ...counts, invalid: mapped.skipped };
  }

  importCancel(token: string): void {
    this.pendingImports.delete(token);
  }

  /** Plain text on disk, so it asks for the master password again first. */
  async exportCsv(password: string, format: VaultExportFormat, filePath: string): Promise<boolean> {
    if (!(await this.session.verifyPassword(password))) return false;
    const csv = exportEntriesCsv(this.session.allEntries(), format, this.session.listCategories());
    await writeFile(filePath, csv, { encoding: 'utf-8', mode: 0o600 });
    this.idle.touch();
    return true;
  }

  async shutdown(): Promise<void> {
    this.detachPower?.();
    this.detachPower = null;
    await this.lock('quit');
    this.clipboardGuard.dispose();
  }

  private async changed<T>(work: Promise<T>): Promise<T> {
    const result = await work;
    this.idle.touch();
    this.deps.events.entriesChanged();
    return result;
  }

  private loginEntry(id: string):
    | {
        ok: true;
        entry: Extract<VaultEntry, { type: 'login' }>;
        url: string;
        login: VaultLoginPort;
      }
    | Extract<VaultLoginResult, { ok: false }> {
    const entry = this.session.getEntry(id);
    this.idle.touch();
    if (entry.type !== 'login') return { ok: false, reason: 'not-login' };
    const url = loginTargetUrl(entry.urls);
    if (!url) return { ok: false, reason: 'no-url' };
    if (!this.deps.login) return { ok: false, reason: 'unavailable' };
    return { ok: true, entry, url, login: this.deps.login };
  }

  private fill(entry: Extract<VaultEntry, { type: 'login' }>, page: LoginPage): void {
    const stop = startFill({
      page,
      urls: entry.urls,
      creds: {
        username: entry.username,
        password: entry.password,
        submit: entry.autoSubmit === true,
      },
      isUnlocked: () => this.session.isUnlocked(),
      onDone: (outcome) => this.deps.events.loginFilled?.({ entryId: entry.id, ...outcome }),
      onStop: () => this.fills.delete(stop),
    });
    this.fills.add(stop);
  }

  private pendingImport(token: string): PendingImport {
    this.session.list();
    const pending = this.pendingImports.get(token);
    if (!pending) throw new VaultError('not-found', 'This import has expired. Start it again.');
    return pending;
  }

  private mapPending(pending: PendingImport, mapping: GenericMapping | null): ImportMapResult {
    if (pending.format && !mapping) return mapImportRows(pending.rows, pending.format);
    return mapImportRows(pending.rows, mapping ?? suggestGenericMapping(pending.rows[0]));
  }
}
