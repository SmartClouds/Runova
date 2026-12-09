import type { IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { IPC } from '../../shared/ipcChannels';
import type { DeployServerChanges } from '../deploy/serverChanges/service';
import { registerDeployServerChangesHandlers } from './deployServerChanges';

/**
 * The Server changes card over IPC (T037): main window only, and every argument checked for its
 * shape and size before the service sees it.
 */

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

function harness(trusted = true) {
  const handlers = new Map<string, Listener>();
  const service = {
    report: vi.fn(async () => ({})),
    check: vi.fn(async () => ({})),
    accept: vi.fn(async () => ({ problems: [] })),
    undo: vi.fn(async () => ({ problems: [] })),
  };
  registerDeployServerChangesHandlers({
    ipc: { handle: (channel, listener) => handlers.set(channel, listener) },
    changes: service as unknown as DeployServerChanges,
    guard: () => trusted,
  });
  const call = async (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error(`No handler for ${channel}`);
    return handler({} as IpcMainInvokeEvent, ...args);
  };
  return { handlers, service, call };
}

const SERVER = { serverId: 'srv' };

describe('registerDeployServerChangesHandlers', () => {
  it('handles every channel of the group', () => {
    const { handlers } = harness();

    expect([...handlers.keys()].sort()).toEqual(Object.values(IPC.deployServerChanges).sort());
  });

  it('answers only the main window', async () => {
    const { call, service } = harness(false);

    await expect(call(IPC.deployServerChanges.report, SERVER)).rejects.toThrow(/main window/);
    expect(service.report).not.toHaveBeenCalled();
  });

  it('passes a filter it knows and refuses one it does not', async () => {
    const { call, service } = harness();

    await call(IPC.deployServerChanges.report, {
      ...SERVER,
      kind: 'sshKey',
      all: true,
      beforeId: 9,
    });
    await expect(
      call(IPC.deployServerChanges.report, { ...SERVER, kind: 'rootkit' }),
    ).rejects.toThrow(/kind of change/);
    await expect(call(IPC.deployServerChanges.report, { ...SERVER, all: 'yes' })).rejects.toThrow();
    await expect(call(IPC.deployServerChanges.report, { ...SERVER, beforeId: -1 })).rejects.toThrow(
      /not a change/,
    );

    expect(service.report).toHaveBeenCalledTimes(1);
    expect(service.report).toHaveBeenCalledWith({
      ...SERVER,
      kind: 'sshKey',
      all: true,
      beforeId: 9,
    });
  });

  it('passes ids, a note and the step-up to accept, and refuses what is not', async () => {
    const { call, service } = harness();

    await call(IPC.deployServerChanges.accept, {
      ...SERVER,
      ids: [1, 2],
      note: 'me',
      password: 'pw',
    });
    await call(IPC.deployServerChanges.accept, { ...SERVER, ids: [3] });
    await expect(call(IPC.deployServerChanges.accept, { ...SERVER, ids: ['1'] })).rejects.toThrow(
      /not a change/,
    );
    await expect(
      call(IPC.deployServerChanges.accept, {
        ...SERVER,
        ids: Array.from({ length: 501 }, (_, i) => i + 1),
      }),
    ).rejects.toThrow(/at most 500/);
    await expect(
      call(IPC.deployServerChanges.accept, { ...SERVER, ids: [1], note: 'x'.repeat(2501) }),
    ).rejects.toThrow(/note/);

    expect(service.accept.mock.calls).toEqual([
      [{ ...SERVER, ids: [1, 2], note: 'me', password: 'pw' }],
      [{ ...SERVER, ids: [3] }],
    ]);
  });

  it('passes one change to undo with the step-up', async () => {
    const { call, service } = harness();

    await call(IPC.deployServerChanges.undo, { ...SERVER, id: 4, totpCode: '123456' });
    await expect(call(IPC.deployServerChanges.undo, { ...SERVER, id: 1.5 })).rejects.toThrow(
      /not a change/,
    );

    expect(service.undo).toHaveBeenCalledWith({ ...SERVER, id: 4, totpCode: '123456' });
  });
});
