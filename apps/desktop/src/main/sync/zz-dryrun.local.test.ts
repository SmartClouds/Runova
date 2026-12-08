import { copyFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'vitest';
import { useTempUserData } from '../../test/main/ipcHarness';

// Temporary local dry run, not committed.
const userData = useTempUserData();
const SOURCE = 'C:/Users/arc13/AppData/Roaming/Runova/data';

it('dry run', async () => {
  for (const name of readdirSync(SOURCE)) {
    if (name.endsWith('.json')) copyFileSync(join(SOURCE, name), userData.dataFile(name));
  }
  const { store } = await import('../store');
  const { createSyncAdapters } = await import('./adapters/index');
  const { createSyncEngine } = await import('./engine');
  const { openSyncDb } = await import('./syncDb');
  const { createMemorySyncServer } = await import('./testing/memoryServer');
  const health = await import('../health/store');
  const et = await import('../errorTracking/store');
  const cs = await import('../apiClient/collectionStore');
  const empty = { all: async () => [], put: async () => {}, remove: async () => {} };
  const adapters = createSyncAdapters({
    secrets: { open: ((e: unknown) => e) as never, seal: ((p: unknown) => p) as never },
    projects: store,
    environments: store,
    sshServers: store,
    rdpServers: store,
    databaseConnections: empty as never,
    healthTargets: { read: health.readHealthTargets, mutate: health.mutateHealth, changed: () => {} },
    errorTracking: { read: et.readErrorTracking, mutate: et.mutateErrorTracking, changed: () => {} },
    apiCollections: {
      all: () => cs.collectionStore.all(),
      put: (m: never, c: never) => cs.collectionStore.put(m, c),
      remove: (id: string) => cs.collectionStore.remove(id),
    } as never,
    promptTemplates: store,
    blueprints: store,
    settings: store,
    vault: {
      isUnlocked: () => false,
      entriesForSync: async () => [],
      putFromSync: async () => {},
      removeFromSync: async () => {},
    } as never,
  });
  for (const a of adapters) {
    try {
      const items = await a.list();
      console.log(a.collection.id, items.length);
    } catch (error) {
      console.log('LIST FAILED', a.collection.id, error);
    }
  }
  const server = createMemorySyncServer();
  const base = server.client();
  const api = {
    ...base,
    push: async (scopeId: number, records: { payload: string | null; collection: string }[]) => {
      const body = JSON.stringify({ records });
      const per: Record<string, number> = {};
      for (const r of records) per[r.collection] = (per[r.collection] ?? 0) + (r.payload?.length ?? 0);
      console.log('PUSH', records.length, 'records', body.length, 'bytes', JSON.stringify(per));
      return base.push(scopeId, records as never);
    },
  };
  const engine = createSyncEngine({
    api: api as never,
    db: openSyncDb(join(userData.dir, 'sync-state.db')),
    adapters,
    key: async () => null,
  });
  try {
    await engine.sync();
    console.log('SYNC OK', engine.status());
  } catch (error) {
    console.log('SYNC FAILED', error);
  }
}, 120_000);
