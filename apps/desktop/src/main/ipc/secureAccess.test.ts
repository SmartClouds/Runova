import type { IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { IPC } from '../../shared/ipcChannels';
import type { SecureAccess } from '../deploy/secureAccess/service';
import { registerSecureAccessHandlers } from './secureAccess';

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

function harness(trusted = true) {
  const handlers = new Map<string, Listener>();
  const access = {
    plan: vi.fn(async () => ({})),
    check: vi.fn(async () => ({})),
    checkName: vi.fn(async () => ({})),
    start: vi.fn(async () => ({})),
    turnOff: vi.fn(async () => ({})),
    status: vi.fn(() => null),
  };
  registerSecureAccessHandlers({
    ipc: { handle: (channel, listener) => handlers.set(channel, listener) },
    access: access as unknown as SecureAccess,
    guard: () => trusted,
  });
  const call = async (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error(`No handler for ${channel}`);
    return handler({} as IpcMainInvokeEvent, ...args);
  };
  return { handlers, access, call };
}

const ZONE = '023e105f4ecef8ad9ca31a8372d0c353';
const START = {
  serverId: 'srv-1',
  zoneId: ZONE,
  label: ' Runova-Prod ',
  ssh: 'cloudflare',
  acceptRisks: false,
};

describe('registerSecureAccessHandlers', () => {
  it('handles every channel of the group but the event', () => {
    const { handlers } = harness();
    const { onChanged: _event, ...calls } = IPC.secureAccess;

    expect([...handlers.keys()].sort()).toEqual(Object.values(calls).sort());
  });

  it('answers only the main window', async () => {
    const { call, access } = harness(false);

    await expect(call(IPC.secureAccess.plan, 'srv-1')).rejects.toThrow(/main window/);
    expect(access.plan).not.toHaveBeenCalled();
  });

  it('starts with a tidied name and only the fields it knows', async () => {
    const { call, access } = harness();

    await call(IPC.secureAccess.start, { ...START, password: 'pw', extra: 'x' });

    expect(access.start).toHaveBeenCalledWith({
      serverId: 'srv-1',
      zoneId: ZONE,
      label: 'runova-prod',
      ssh: 'cloudflare',
      acceptRisks: false,
      password: 'pw',
    });
  });

  it.each([
    ['a zone that is no id', { zoneId: '../accounts' }],
    ['a name with a dot', { label: 'a.b' }],
    ['a way for SSH it does not know', { ssh: 'mesh' }],
    ['consent that is not a yes or no', { acceptRisks: 'yes' }],
    ['a server id that is none', { serverId: '../x' }],
  ])('refuses %s', async (_what, wrong) => {
    const { call, access } = harness();

    await expect(call(IPC.secureAccess.start, { ...START, ...wrong })).rejects.toThrow();
    expect(access.start).not.toHaveBeenCalled();
  });

  it('lets a wrong name through to the check, which says what is wrong with it', async () => {
    const { call, access } = harness();

    await call(IPC.secureAccess.checkName, { serverId: 'srv-1', zoneId: ZONE, label: 'A.b' });
    await expect(
      call(IPC.secureAccess.checkName, { serverId: 'srv-1', zoneId: ZONE, label: 'a'.repeat(300) }),
    ).rejects.toThrow();

    expect(access.checkName).toHaveBeenCalledWith({
      serverId: 'srv-1',
      zoneId: ZONE,
      label: 'a.b',
    });
  });

  it('passes the password on for turning it off', async () => {
    const { call, access } = harness();

    await call(IPC.secureAccess.turnOff, { serverId: 'srv-1', password: 'pw' });
    await call(IPC.secureAccess.status, 'srv-1');

    expect(access.turnOff).toHaveBeenCalledWith({ serverId: 'srv-1', password: 'pw' });
    expect(access.status).toHaveBeenCalledWith('srv-1');
  });
});
