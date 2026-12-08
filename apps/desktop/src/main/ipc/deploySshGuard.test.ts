import type { IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { IPC } from '../../shared/ipcChannels';
import type { DeploySshGuard } from '../deploy/sshGuard/service';
import { registerDeploySshGuardHandlers } from './deploySshGuard';

/**
 * The SSH guard's channels (T031): main window only, every argument checked for its shape and size
 * before the service sees it, and the step-up proof passed along for auto-block.
 */

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

function harness(trusted = true) {
  const handlers = new Map<string, Listener>();
  const service = {
    attempts: vi.fn(async () => ({})),
    blocks: vi.fn(async () => []),
    block: vi.fn(async () => ({ problems: [] })),
    unblock: vi.fn(async () => []),
    forgive: vi.fn(async () => []),
    saveSettings: vi.fn(async () => ({ problems: [], settings: null })),
    saveAutoBlock: vi.fn(async () => ({ problems: [], settings: {} })),
    signIns: vi.fn(async () => ({ items: [], settings: {} })),
    saveSignInSettings: vi.fn(async () => ({ problems: [], settings: null })),
  };
  registerDeploySshGuardHandlers({
    ipc: { handle: (channel, listener) => handlers.set(channel, listener) },
    guardService: service as unknown as DeploySshGuard,
    guard: () => trusted,
  });
  const call = async (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error(`No handler for ${channel}`);
    return handler({} as IpcMainInvokeEvent, ...args);
  };
  return { handlers, service, call };
}

describe('registerDeploySshGuardHandlers', () => {
  it('handles every channel of the group', () => {
    const { handlers } = harness();

    expect([...handlers.keys()].sort()).toEqual(Object.values(IPC.deploySshGuard).sort());
  });

  it('answers only the main window', async () => {
    const { call, service } = harness(false);

    await expect(call(IPC.deploySshGuard.attempts, 'srv-1')).rejects.toThrow(/main window/);
    expect(service.attempts).not.toHaveBeenCalled();
  });

  it('reads the attempts and the blocks of a saved server only', async () => {
    const { call, service } = harness();

    await call(IPC.deploySshGuard.attempts, 'srv-1');
    await call(IPC.deploySshGuard.blocks, 'srv-1');
    await expect(call(IPC.deploySshGuard.attempts, '../x')).rejects.toThrow();

    expect(service.attempts).toHaveBeenCalledWith('srv-1');
    expect(service.blocks).toHaveBeenCalledWith('srv-1');
    expect(service.attempts).toHaveBeenCalledTimes(1);
  });

  it('passes a block with every field checked and drops an empty reason', async () => {
    const { call, service } = harness();

    await call(IPC.deploySshGuard.block, {
      serverId: 'srv-1',
      address: '198.51.100.24',
      minutes: 30,
      reason: '',
    });
    expect(service.block).toHaveBeenCalledWith({
      serverId: 'srv-1',
      address: '198.51.100.24',
      minutes: 30,
    });

    for (const bad of [
      { serverId: 'srv-1', address: '' },
      { serverId: 'srv-1', address: 'x'.repeat(65) },
      { serverId: 'srv-1', address: 7 },
      { serverId: 'srv-1', address: '198.51.100.24', minutes: 0 },
      { serverId: 'srv-1', address: '198.51.100.24', minutes: 1.5 },
      { serverId: 'srv-1', address: '198.51.100.24', reason: 'r'.repeat(201) },
      'nope',
    ]) {
      await expect(call(IPC.deploySshGuard.block, bad)).rejects.toThrow();
    }
    expect(service.block).toHaveBeenCalledTimes(1);
  });

  it('passes an unblock by its id only', async () => {
    const { call, service } = harness();

    await call(IPC.deploySshGuard.unblock, { serverId: 'srv-1', blockId: 4 });
    await expect(
      call(IPC.deploySshGuard.unblock, { serverId: 'srv-1', blockId: 0 }),
    ).rejects.toThrow();
    await expect(
      call(IPC.deploySshGuard.unblock, { serverId: 'srv-1', blockId: '4' }),
    ).rejects.toThrow();

    expect(service.unblock).toHaveBeenCalledWith({ serverId: 'srv-1', blockId: 4 });
    expect(service.unblock).toHaveBeenCalledTimes(1);
  });

  it('passes a forgive by its id only (T034)', async () => {
    const { call, service } = harness();

    await call(IPC.deploySshGuard.forgive, { serverId: 'srv-1', blockId: 4, extra: 1 });
    await expect(
      call(IPC.deploySshGuard.forgive, { serverId: 'srv-1', blockId: -1 }),
    ).rejects.toThrow();

    expect(service.forgive).toHaveBeenCalledWith({ serverId: 'srv-1', blockId: 4 });
    expect(service.forgive).toHaveBeenCalledTimes(1);
  });

  it('passes the settings as whole numbers and a flag', async () => {
    const { call, service } = harness();
    const settings = { enabled: true, attempts: 10, windowMinutes: 10, blockMinutes: 60 };

    await call(IPC.deploySshGuard.saveSettings, {
      serverId: 'srv-1',
      settings: { ...settings, extra: 'x' },
    });
    await expect(
      call(IPC.deploySshGuard.saveSettings, {
        serverId: 'srv-1',
        settings: { ...settings, enabled: 'yes' },
      }),
    ).rejects.toThrow();
    await expect(
      call(IPC.deploySshGuard.saveSettings, {
        serverId: 'srv-1',
        settings: { ...settings, attempts: -1 },
      }),
    ).rejects.toThrow();

    expect(service.saveSettings).toHaveBeenCalledWith({ serverId: 'srv-1', settings });
    expect(service.saveSettings).toHaveBeenCalledTimes(1);
  });

  it('passes auto-block with the step-up proof', async () => {
    const { call, service } = harness();

    await call(IPC.deploySshGuard.saveAutoBlock, {
      serverId: 'srv-1',
      autoBlock: true,
      password: 'pw',
    });
    await expect(
      call(IPC.deploySshGuard.saveAutoBlock, { serverId: 'srv-1', autoBlock: 'on' }),
    ).rejects.toThrow();

    expect(service.saveAutoBlock).toHaveBeenCalledWith({
      serverId: 'srv-1',
      autoBlock: true,
      password: 'pw',
    });
  });

  it('reads the sign-ins with an optional address and limit, both checked (T033)', async () => {
    const { call, service } = harness();

    await call(IPC.deploySshGuard.signIns, { serverId: 'srv-1' });
    await call(IPC.deploySshGuard.signIns, { serverId: 'srv-1', address: '192.0.2.77', limit: 20 });
    for (const bad of [
      { serverId: 'srv-1', address: 'x'.repeat(65) },
      { serverId: 'srv-1', address: 7 },
      { serverId: 'srv-1', limit: 0 },
      { serverId: 'srv-1', limit: 501 },
      { serverId: '../x' },
      'srv-1',
    ]) {
      await expect(call(IPC.deploySshGuard.signIns, bad)).rejects.toThrow();
    }

    expect(service.signIns.mock.calls).toEqual([
      [{ serverId: 'srv-1' }],
      [{ serverId: 'srv-1', address: '192.0.2.77', limit: 20 }],
    ]);
  });

  it('passes the sign-in settings with a known policy, a short list and the step-up proof (T033)', async () => {
    const { call, service } = harness();
    const settings = { notify: 'every', trusted: ['203.0.113.0/24'], keepDays: 30 };

    await call(IPC.deploySshGuard.saveSignInSettings, {
      serverId: 'srv-1',
      settings: { ...settings, extra: 'x' },
      password: 'pw',
    });
    for (const bad of [
      { serverId: 'srv-1', settings: { ...settings, notify: 'sometimes' } },
      { serverId: 'srv-1', settings: { ...settings, trusted: '203.0.113.0/24' } },
      { serverId: 'srv-1', settings: { ...settings, trusted: [7] } },
      { serverId: 'srv-1', settings: { ...settings, trusted: ['x'.repeat(65)] } },
      {
        serverId: 'srv-1',
        settings: { ...settings, trusted: Array.from({ length: 201 }, () => '10.0.0.1') },
      },
      { serverId: 'srv-1', settings: { ...settings, keepDays: 1.5 } },
    ]) {
      await expect(call(IPC.deploySshGuard.saveSignInSettings, bad)).rejects.toThrow();
    }

    expect(service.saveSignInSettings.mock.calls).toEqual([
      [{ serverId: 'srv-1', settings, password: 'pw' }],
    ]);
  });
});
