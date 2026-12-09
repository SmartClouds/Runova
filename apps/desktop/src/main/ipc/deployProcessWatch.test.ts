import type { IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { IPC } from '../../shared/ipcChannels';
import type { DeployProcessWatch } from '../deploy/processWatch/service';
import { registerDeployProcessWatchHandlers } from './deployProcessWatch';

/**
 * Suspicious processes over IPC (T038): main window only, a process named by numbers and a
 * container by its full id, and every argument checked before the service sees it.
 */

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

function harness(trusted = true) {
  const handlers = new Map<string, Listener>();
  const service = {
    evidence: vi.fn(async () => ({})),
    tree: vi.fn(async () => ({})),
    kill: vi.fn(async () => ({ problems: [] })),
    stop: vi.fn(async () => ({ problems: [] })),
    review: vi.fn(async () => ({})),
  };
  registerDeployProcessWatchHandlers({
    ipc: { handle: (channel, listener) => handlers.set(channel, listener) },
    processes: service as unknown as DeployProcessWatch,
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
const ID = 'a'.repeat(64);

describe('registerDeployProcessWatchHandlers', () => {
  it('handles every channel of the group', () => {
    const { handlers } = harness();

    expect([...handlers.keys()].sort()).toEqual(Object.values(IPC.deployProcessWatch).sort());
  });

  it('answers only the main window', async () => {
    const { call, service } = harness(false);

    await expect(call(IPC.deployProcessWatch.evidence, SERVER)).rejects.toThrow(/main window/);
    expect(service.evidence).not.toHaveBeenCalled();
  });

  it('passes a clean kill through and drops anything extra', async () => {
    const { call, service } = harness();

    await call(IPC.deployProcessWatch.kill, {
      ...SERVER,
      container: ID,
      pid: 10_052,
      startTicks: 100_520,
      evidenceId: 3,
      command: 'kill -9 1',
    });

    expect(service.kill).toHaveBeenCalledWith({
      ...SERVER,
      container: ID,
      pid: 10_052,
      startTicks: 100_520,
      evidenceId: 3,
    });
  });

  it.each([
    [{ pid: '10052', startTicks: 1 }, /process id/],
    [{ pid: 0, startTicks: 1 }, /process id/],
    [{ pid: 5_000_000, startTicks: 1 }, /process id/],
    [{ pid: 5, startTicks: -1 }, /start time/],
    [{ pid: 5, startTicks: 1.5 }, /start time/],
    [{ pid: 5, startTicks: 1, container: 'shop-web-1' }, /container id/],
    [{ pid: 5, startTicks: 1, container: `${ID}; rm -rf /` }, /container id/],
  ])('refuses a kill of %j', async (input, reason) => {
    const { call, service } = harness();

    await expect(call(IPC.deployProcessWatch.kill, { ...SERVER, ...input })).rejects.toThrow(
      reason,
    );
    expect(service.kill).not.toHaveBeenCalled();
  });

  it('stops only a full container id', async () => {
    const { call, service } = harness();

    await expect(
      call(IPC.deployProcessWatch.stop, { ...SERVER, container: 'shop-web-1' }),
    ).rejects.toThrow(/container id/);
    await call(IPC.deployProcessWatch.stop, { ...SERVER, container: ID });

    expect(service.stop).toHaveBeenCalledWith({ ...SERVER, container: ID });
  });

  it('reads a tree by name and refuses a name a shell would like', async () => {
    const { call, service } = harness();

    await call(IPC.deployProcessWatch.tree, { ...SERVER, container: 'shop-web-1' });
    await expect(
      call(IPC.deployProcessWatch.tree, { ...SERVER, container: '$(id)' }),
    ).rejects.toThrow(/not a container/);

    expect(service.tree).toHaveBeenCalledTimes(1);
  });

  it('checks the evidence ids and the note size', async () => {
    const { call, service } = harness();

    await expect(
      call(IPC.deployProcessWatch.review, { ...SERVER, ids: Array(501).fill(1) }),
    ).rejects.toThrow(/at most 500/);
    await expect(call(IPC.deployProcessWatch.review, { ...SERVER, ids: ['1'] })).rejects.toThrow(
      /evidence/,
    );
    await expect(
      call(IPC.deployProcessWatch.review, { ...SERVER, ids: [1], note: 'x'.repeat(2_501) }),
    ).rejects.toThrow(/note/);
    await call(IPC.deployProcessWatch.review, { ...SERVER, ids: [1, 2], note: 'ours' });

    expect(service.review).toHaveBeenCalledWith({ ...SERVER, ids: [1, 2], note: 'ours' });
  });

  it('reads one piece of evidence or every status', async () => {
    const { call, service } = harness();

    await call(IPC.deployProcessWatch.evidence, { ...SERVER, id: 4 });
    await call(IPC.deployProcessWatch.evidence, { ...SERVER, all: true });
    await expect(call(IPC.deployProcessWatch.evidence, { ...SERVER, id: 0 })).rejects.toThrow();

    expect(service.evidence.mock.calls).toEqual([
      [{ ...SERVER, id: 4 }],
      [{ ...SERVER, all: true }],
    ]);
  });
});
