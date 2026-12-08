import type { IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { IPC } from '../../shared/ipcChannels';
import type { DeploySiteFiles } from '../deploy/siteFiles/service';
import { registerDeploySiteFilesHandlers } from './deploySiteFiles';

/**
 * A website's changed files over IPC (T032): main window only, and every argument checked for its
 * shape and size before the service sees it.
 */

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

function harness(trusted = true) {
  const handlers = new Map<string, Listener>();
  const service = {
    status: vi.fn(async () => ({})),
    check: vi.fn(async () => ({})),
    preview: vi.fn(async () => ({})),
    expect: vi.fn(async () => ({ problems: [] })),
    unexpect: vi.fn(async () => ({})),
  };
  registerDeploySiteFilesHandlers({
    ipc: { handle: (channel, listener) => handlers.set(channel, listener) },
    files: service as unknown as DeploySiteFiles,
    guard: () => trusted,
  });
  const call = async (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error(`No handler for ${channel}`);
    return handler({} as IpcMainInvokeEvent, ...args);
  };
  return { handlers, service, call };
}

describe('registerDeploySiteFilesHandlers', () => {
  it('handles every channel of the group', () => {
    const { handlers } = harness();

    expect([...handlers.keys()].sort()).toEqual(Object.values(IPC.deploySiteFiles).sort());
  });

  it('answers only the main window', async () => {
    const { call, service } = harness(false);

    await expect(
      call(IPC.deploySiteFiles.status, { serverId: 'srv', siteId: 'shop' }),
    ).rejects.toThrow(/main window/);
    expect(service.status).not.toHaveBeenCalled();
  });

  it('passes a site, and refuses one that is not a site id', async () => {
    const { call, service } = harness();

    await call(IPC.deploySiteFiles.check, { serverId: 'srv', siteId: 'shop' });
    await expect(
      call(IPC.deploySiteFiles.check, { serverId: 'srv', siteId: '../shop' }),
    ).rejects.toThrow(/not a site/);
    expect(service.check).toHaveBeenCalledTimes(1);
    expect(service.check).toHaveBeenCalledWith({ serverId: 'srv', siteId: 'shop' });
  });

  it('checks a preview request', async () => {
    const { call, service } = harness();
    const base = { serverId: 'srv', siteId: 'shop' };

    await call(IPC.deploySiteFiles.preview, {
      ...base,
      source: 'container',
      path: '/srv/x.php',
      container: 'shop-web-1',
    });
    await expect(
      call(IPC.deploySiteFiles.preview, { ...base, source: 'ftp', path: 'x' }),
    ).rejects.toThrow();
    await expect(
      call(IPC.deploySiteFiles.preview, { ...base, source: 'disk', path: 'x'.repeat(5000) }),
    ).rejects.toThrow();
    await expect(
      call(IPC.deploySiteFiles.preview, { ...base, source: 'disk', path: 7 }),
    ).rejects.toThrow();

    expect(service.preview).toHaveBeenCalledWith({
      ...base,
      source: 'container',
      path: '/srv/x.php',
      container: 'shop-web-1',
    });
    expect(service.preview).toHaveBeenCalledTimes(1);
  });

  it('checks the paths to mark, leaving the reason rules to the service', async () => {
    const { call, service } = harness();
    const base = { serverId: 'srv', siteId: 'shop' };
    const item = { source: 'disk', path: 'files/uploads', folder: true };

    await call(IPC.deploySiteFiles.expect, { ...base, items: [item], reason: '' });
    await expect(
      call(IPC.deploySiteFiles.expect, { ...base, items: Array(501).fill(item), reason: 'r' }),
    ).rejects.toThrow();
    await expect(
      call(IPC.deploySiteFiles.expect, {
        ...base,
        items: [{ ...item, folder: 'yes' }],
        reason: 'r',
      }),
    ).rejects.toThrow();
    await expect(
      call(IPC.deploySiteFiles.expect, { ...base, items: [item], reason: 'x'.repeat(2000) }),
    ).rejects.toThrow();

    expect(service.expect).toHaveBeenCalledWith({ ...base, items: [item], reason: '' });
    expect(service.expect).toHaveBeenCalledTimes(1);
  });

  it('lets an expectation go by its id', async () => {
    const { call, service } = harness();

    await call(IPC.deploySiteFiles.unexpect, { serverId: 'srv', siteId: 'shop', expectationId: 4 });
    await expect(
      call(IPC.deploySiteFiles.unexpect, { serverId: 'srv', siteId: 'shop', expectationId: 0 }),
    ).rejects.toThrow();

    expect(service.unexpect).toHaveBeenCalledWith({
      serverId: 'srv',
      siteId: 'shop',
      expectationId: 4,
    });
  });
});
