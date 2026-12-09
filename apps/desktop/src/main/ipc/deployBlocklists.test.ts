import type { IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { IPC } from '../../shared/ipcChannels';
import type { DeployBlocklists } from '../deploy/blocklists/service';
import { registerDeployBlocklistsHandlers } from './deployBlocklists';

/**
 * Shared blocklists over IPC (T039): main window only, a source named by its id, and every
 * argument checked for its shape and size before the service sees it.
 */

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

function harness(trusted = true) {
  const handlers = new Map<string, Listener>();
  const service = {
    list: vi.fn(async () => ({})),
    check: vi.fn(async () => ({})),
    enable: vi.fn(async () => ({})),
    disable: vi.fn(async () => ({})),
    saveKey: vi.fn(async () => ({})),
    refresh: vi.fn(async () => ({})),
  };
  registerDeployBlocklistsHandlers({
    ipc: { handle: (channel, listener) => handlers.set(channel, listener) },
    blocklists: service as unknown as DeployBlocklists,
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

describe('registerDeployBlocklistsHandlers', () => {
  it('handles every channel of the group', () => {
    const { handlers } = harness();

    expect([...handlers.keys()].sort()).toEqual(Object.values(IPC.deployBlocklists).sort());
  });

  it('answers only the main window', async () => {
    const { call, service } = harness(false);

    await expect(call(IPC.deployBlocklists.list, 'srv')).rejects.toThrow(/main window/);
    expect(service.list).not.toHaveBeenCalled();
  });

  it('passes a clean enable through with its proof and drops anything extra', async () => {
    const { call, service } = harness();

    await call(IPC.deployBlocklists.enable, {
      ...SERVER,
      sourceId: 'firehol-level1',
      password: 'pw',
      url: 'https://evil.test/list',
    });

    expect(service.enable).toHaveBeenCalledWith({
      ...SERVER,
      sourceId: 'firehol-level1',
      password: 'pw',
    });
  });

  it.each([
    ['no id', {}],
    ['an id with a path', { sourceId: '../abuseipdb' }],
    ['an id in capitals', { sourceId: 'FireHOL' }],
    ['a number', { sourceId: 7 }],
    ['a long id', { sourceId: 'a'.repeat(65) }],
  ])('refuses %s', async (_what, extra) => {
    const { call, service } = harness();

    await expect(call(IPC.deployBlocklists.disable, { ...SERVER, ...extra })).rejects.toThrow(
      /Pick a blocklist/,
    );
    expect(service.disable).not.toHaveBeenCalled();
  });

  it('takes an empty key (remove it) and refuses a key that is not text or far too long', async () => {
    const { call, service } = harness();

    await call(IPC.deployBlocklists.saveKey, { ...SERVER, sourceId: 'abuseipdb', key: '' });
    await expect(
      call(IPC.deployBlocklists.saveKey, { ...SERVER, sourceId: 'abuseipdb', key: 42 }),
    ).rejects.toThrow(/not an API key/);
    await expect(
      call(IPC.deployBlocklists.saveKey, {
        ...SERVER,
        sourceId: 'abuseipdb',
        key: 'k'.repeat(5000),
      }),
    ).rejects.toThrow(/not an API key/);

    expect(service.saveKey).toHaveBeenCalledTimes(1);
  });

  it('refuses an address that is not short text', async () => {
    const { call, service } = harness();

    await call(IPC.deployBlocklists.check, { ...SERVER, address: '45.148.10.7' });
    await expect(
      call(IPC.deployBlocklists.check, { ...SERVER, address: 'x'.repeat(500) }),
    ).rejects.toThrow();
    await expect(
      call(IPC.deployBlocklists.check, { ...SERVER, address: ['1.2.3.4'] }),
    ).rejects.toThrow();

    expect(service.check).toHaveBeenCalledTimes(1);
  });

  it('refuses a server that is not saved', async () => {
    const { call } = harness();

    await expect(call(IPC.deployBlocklists.refresh, '../srv')).rejects.toThrow(/saved server/);
  });
});
