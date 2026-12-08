import type { SyncScopeInfo } from '../sync/types';

/**
 * The scopes the account syncs, as last listed by the server, kept in step with the keys set on
 * this computer. Setting a key shows on the scope at once instead of after the next sync (which
 * may be a while, or fail), so the screen stops offering "Set a key" for a scope that has one.
 *
 * A listing the server answered before a new key reached it says the scope has no key. Handing
 * that to the key service would suspend the key just set, and the next listing would drop it, so
 * a listing that overlapped setting a key is read again, and never used to drop a key.
 */

const LIST_TRIES = 3;

export function createScopeList(deps: {
  list: () => Promise<SyncScopeInfo[]>;
  forgetIfStale: (scopeId: number, serverVersion: number | null) => Promise<void>;
}) {
  let scopes: SyncScopeInfo[] = [];
  /** Goes up whenever a key starts or finishes being set here. */
  let changes = 0;
  /** Keys being set here right now. */
  let setting = 0;
  /** Versions of keys set here since the last listing that saw them settle. */
  const setHere = new Map<number, number>();

  const withKeysSetHere = (listed: SyncScopeInfo[]): SyncScopeInfo[] =>
    listed.map((scope) => {
      const version = setHere.get(scope.id);
      return version !== undefined && (scope.keyVersion === null || scope.keyVersion < version)
        ? { ...scope, keyVersion: version }
        : scope;
    });

  return {
    current: (): SyncScopeInfo[] => scopes,

    async refresh(): Promise<SyncScopeInfo[]> {
      for (let tries = 1; ; tries++) {
        const started = changes;
        const listed = await deps.list();
        const settled = changes === started && setting === 0;
        if (!settled && tries < LIST_TRIES) continue;
        if (!settled) {
          scopes = withKeysSetHere(listed);
          return scopes;
        }
        setHere.clear();
        scopes = listed;
        for (const scope of listed) {
          if (changes !== started || setting > 0) break;
          await deps.forgetIfStale(scope.id, scope.keyVersion);
        }
        return scopes;
      }
    },

    /** Runs setting (or replacing) a scope's key, then shows the new version on the scope. */
    async settingKey<T extends { version: number }>(
      scopeId: number,
      set: () => Promise<T>,
    ): Promise<T> {
      setting++;
      changes++;
      try {
        const made = await set();
        setHere.set(scopeId, made.version);
        scopes = withKeysSetHere(scopes);
        return made;
      } finally {
        setting--;
        changes++;
      }
    },

    clear(): void {
      scopes = [];
      setHere.clear();
    },
  };
}

export type ScopeList = ReturnType<typeof createScopeList>;
