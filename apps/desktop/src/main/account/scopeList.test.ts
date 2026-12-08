import { describe, expect, it, vi } from 'vitest';
import type { SyncScopeInfo } from '../sync/types';
import { createScopeList } from './scopeList';

function scope(id: number, keyVersion: number | null): SyncScopeInfo {
  return {
    id,
    kind: 'personal',
    teamId: null,
    name: 'Personal',
    canWrite: true,
    canManage: true,
    epoch: 1,
    latestRevision: 0,
    keyVersion,
    policy: { servers: false, environments: false, everything: false },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('scope list', () => {
  it('lists the scopes and lets the key service drop keys the server moved past', async () => {
    const forgetIfStale = vi.fn(async () => undefined);
    const list = createScopeList({ list: async () => [scope(1, 2)], forgetIfStale });

    expect(await list.refresh()).toEqual([scope(1, 2)]);
    expect(list.current()).toEqual([scope(1, 2)]);
    expect(forgetIfStale).toHaveBeenCalledWith(1, 2);
  });

  it('shows a key set here at once, before the next listing', async () => {
    const list = createScopeList({
      list: async () => [scope(1, null)],
      forgetIfStale: async () => undefined,
    });
    await list.refresh();

    await list.settingKey(1, async () => ({ version: 1 }));

    expect(list.current()[0]?.keyVersion).toBe(1);
  });

  it('does not let a listing read before the key was set suspend the new key', async () => {
    const first = deferred<SyncScopeInfo[]>();
    const answers = [first.promise, Promise.resolve([scope(1, 1)])];
    const forgetIfStale = vi.fn(async () => undefined);
    const list = createScopeList({
      list: () => answers.shift() ?? Promise.resolve([scope(1, 1)]),
      forgetIfStale,
    });

    const refreshing = list.refresh();
    await list.settingKey(1, async () => {
      // The server answered the listing before the key reached it.
      first.resolve([scope(1, null)]);
      await Promise.resolve();
      return { version: 1 };
    });
    const listed = await refreshing;

    expect(forgetIfStale).not.toHaveBeenCalledWith(1, null);
    expect(listed[0]?.keyVersion).toBe(1);
  });

  it('keeps the key it set when the server keeps answering from before it', async () => {
    const forgetIfStale = vi.fn(async () => undefined);
    let setting: Promise<unknown> | null = null;
    const list = createScopeList({
      list: async () => {
        // A key is set while every listing is in flight.
        if (!setting) setting = list.settingKey(1, async () => ({ version: 1 }));
        await setting;
        setting = null;
        return [scope(1, null)];
      },
      forgetIfStale,
    });

    const listed = await list.refresh();

    expect(forgetIfStale).not.toHaveBeenCalled();
    expect(listed[0]?.keyVersion).toBe(1);
  });

  it('forgets the list on sign-out', async () => {
    const list = createScopeList({
      list: async () => [scope(1, 1)],
      forgetIfStale: async () => undefined,
    });
    await list.refresh();

    list.clear();

    expect(list.current()).toEqual([]);
  });
});
