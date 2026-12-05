import type { DeploySetupProgressEvent } from '@shared/deployTypes';
import { beforeEach, describe, expect, it } from 'vitest';
import { type FakeBridge, installRunovaBridge } from '../../../test/renderer/runovaBridge';
import { useDeploySetupStore } from './deploySetupStore';

/**
 * An install or removal keeps running in the main process when the Deploy page is left, so its
 * progress lives here rather than in the page, and coming back shows where it got to.
 */

const progress = (serverId: string, phase: 'preflight' | 'upload', status: 'running' | 'done') =>
  ({ serverId, progress: { phase, title: phase, status } }) satisfies DeploySetupProgressEvent;

let bridge: FakeBridge;

beforeEach(() => {
  useDeploySetupStore.setState({ runs: {} });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('deploySetupStore', () => {
  it('collects progress for its own server while an install runs', async () => {
    const call = deferred<unknown>();
    bridge = installRunovaBridge({ 'deploy.install': () => call.promise });

    const done = useDeploySetupStore.getState().install('srv-1', ['preflight', 'upload'], null);
    bridge.$emit('deploy.onSetupProgress', progress('srv-1', 'preflight', 'running'));
    bridge.$emit('deploy.onSetupProgress', progress('srv-2', 'upload', 'running'));
    bridge.$emit('deploy.onSetupProgress', progress('srv-1', 'preflight', 'done'));

    const run = useDeploySetupStore.getState().runs['srv-1'];
    expect(run?.status).toBe('running');
    expect(run?.events.map((event) => event.status)).toEqual(['running', 'done']);

    call.resolve({
      version: '1.53.0',
      release: 'r',
      transport: 'streamlocal',
      previousVersion: null,
    });
    await done;
    expect(useDeploySetupStore.getState().runs['srv-1']?.status).toBe('done');
    expect(bridge.$listenerCount('deploy.onSetupProgress')).toBe(0);
  });

  it('keeps the reason and its code when an install fails', async () => {
    bridge = installRunovaBridge({
      'deploy.install': async () => {
        throw new Error(
          "Error invoking remote method 'deploy:install': Error: [ssh:sudo-password-rejected] prod did not accept the sudo password for deployer.",
        );
      },
    });

    const result = await useDeploySetupStore.getState().install('srv-1', ['preflight'], 'nope');

    expect(result).toBeNull();
    expect(useDeploySetupStore.getState().runs['srv-1']).toMatchObject({
      status: 'failed',
      error: 'prod did not accept the sudo password for deployer.',
      errorCode: 'sudo-password-rejected',
    });
  });

  it('passes the removal choice and password through', async () => {
    bridge = installRunovaBridge({ 'deploy.uninstall': async () => undefined });

    const removed = await useDeploySetupStore.getState().uninstall('srv-1', false, 'pw');

    expect(removed).toBe(true);
    expect(bridge.$fn('deploy.uninstall')).toHaveBeenCalledWith({
      serverId: 'srv-1',
      keepData: false,
      sudoPassword: 'pw',
    });
    expect(useDeploySetupStore.getState().runs['srv-1']).toMatchObject({
      kind: 'uninstall',
      status: 'done',
    });
  });

  it('refuses to start a second run on a server that has one going', async () => {
    const call = deferred<unknown>();
    bridge = installRunovaBridge({ 'deploy.install': () => call.promise });

    const first = useDeploySetupStore.getState().install('srv-1', ['preflight'], null);
    const second = await useDeploySetupStore.getState().install('srv-1', ['preflight'], null);

    expect(second).toBeNull();
    expect(bridge.$fn('deploy.install')).toHaveBeenCalledTimes(1);
    call.resolve({ version: '1', release: 'r', transport: 'bridge', previousVersion: null });
    await first;
  });

  describe('a core update the core wants a step-up for', () => {
    const STEP_UP =
      "Error invoking remote method 'deploy:updateCore': Error: [core:stepUpRequired] Confirm your password to update the core.";
    const PLANNED = ['fetch', 'switch', 'health'] as const;
    const emit = (phase: 'fetch' | 'download' | 'upload', status: 'running' | 'done' | 'failed') =>
      bridge.$emit('deploy.onSetupProgress', {
        serverId: 'srv-1',
        progress: { phase, title: phase, status },
      });

    it('keeps the run on screen while the password is asked for, without the refused step', async () => {
      bridge = installRunovaBridge({
        'deploy.updateCore': async () => {
          emit('download', 'done');
          emit('upload', 'failed');
          throw new Error(STEP_UP);
        },
      });

      await expect(
        useDeploySetupStore.getState().updateCore('srv-1', [...PLANNED]),
      ).rejects.toThrow(/stepUpRequired/);

      const run = useDeploySetupStore.getState().runs['srv-1'];
      expect(run).toMatchObject({ kind: 'update', status: 'running', awaitingProof: true });
      expect(run?.events.map((event) => [event.phase, event.status])).toEqual([
        ['download', 'done'],
      ]);
      expect(bridge.$listenerCount('deploy.onSetupProgress')).toBe(0);
    });

    it('carries on in the same run when it tries again with the password', async () => {
      const second = deferred<unknown>();
      let calls = 0;
      bridge = installRunovaBridge({
        'deploy.updateCore': () => {
          calls += 1;
          if (calls === 1) {
            emit('fetch', 'running');
            return Promise.reject(new Error(STEP_UP));
          }
          return second.promise;
        },
      });
      // Every state the run goes through, to catch a moment without one.
      const seen: (string | undefined)[] = [];
      const unsubscribe = useDeploySetupStore.subscribe((state) =>
        seen.push(state.runs['srv-1']?.status),
      );

      await useDeploySetupStore
        .getState()
        .updateCore('srv-1', [...PLANNED])
        .catch(() => undefined);
      const done = useDeploySetupStore
        .getState()
        .updateCore('srv-1', [...PLANNED], { password: 'pw' });

      expect(bridge.$fn('deploy.updateCore')).toHaveBeenLastCalledWith({
        serverId: 'srv-1',
        password: 'pw',
      });
      const run = useDeploySetupStore.getState().runs['srv-1'];
      expect(run?.awaitingProof).toBeUndefined();
      expect(run?.events.map((event) => [event.phase, event.status])).toEqual([
        ['fetch', 'running'],
      ]);

      second.resolve({
        outcome: 'updated',
        version: '1.53.0',
        previousVersion: '1.52.0',
        via: 'server-download',
      });
      await done;
      unsubscribe();
      expect(seen).not.toContain(undefined);
      expect(useDeploySetupStore.getState().runs['srv-1']?.status).toBe('done');
    });

    it('drops the waiting run when no password comes, and leaves any other run alone', async () => {
      bridge = installRunovaBridge({
        'deploy.updateCore': async () => {
          throw new Error(STEP_UP);
        },
        'deploy.uninstall': async () => undefined,
      });
      await useDeploySetupStore
        .getState()
        .updateCore('srv-1', [...PLANNED])
        .catch(() => undefined);
      await useDeploySetupStore.getState().uninstall('srv-2', true, null);

      useDeploySetupStore.getState().dropAwaitingProof('srv-1');
      useDeploySetupStore.getState().dropAwaitingProof('srv-2');

      expect(useDeploySetupStore.getState().runs['srv-1']).toBeUndefined();
      expect(useDeploySetupStore.getState().runs['srv-2']?.status).toBe('done');
    });

    it('does not let a different kind of run take over the waiting one', async () => {
      bridge = installRunovaBridge({
        'deploy.updateCore': async () => {
          throw new Error(STEP_UP);
        },
        'deploy.install': async () => {
          installs += 1;
          return {};
        },
      });
      let installs = 0;
      await useDeploySetupStore
        .getState()
        .updateCore('srv-1', [...PLANNED])
        .catch(() => undefined);

      expect(await useDeploySetupStore.getState().install('srv-1', ['preflight'], null)).toBeNull();
      expect(installs).toBe(0);
      expect(useDeploySetupStore.getState().runs['srv-1']?.kind).toBe('update');
    });
  });

  it('forgets a finished run when asked', async () => {
    bridge = installRunovaBridge({ 'deploy.uninstall': async () => undefined });
    await useDeploySetupStore.getState().uninstall('srv-1', true, null);

    useDeploySetupStore.getState().clear('srv-1');

    expect(useDeploySetupStore.getState().runs['srv-1']).toBeUndefined();
  });
});
