import { describe, expect, it, vi } from 'vitest';
import { IPC } from '../../shared/ipcChannels';
import { type MailHandlerDeps, readInstall, readSignIn, registerMailHandlers } from './mail';

const SIGN_IN = { server: null, url: 'mail.a.com', email: 'a@a.com', password: 'p' };
const INSTALL = {
  serverId: 's',
  domain: 'Example.com',
  displayName: 'Sam',
  email: 'a@a.com',
  password: 'p',
};

describe('what the Mail page may ask', () => {
  it('takes nothing along that it does not know', () => {
    expect(readSignIn({ ...SIGN_IN, code: '', evil: 1 })).toEqual(SIGN_IN);
    expect(readSignIn({ ...SIGN_IN, server: 'x', recoveryCode: 'r' })).toEqual({
      ...SIGN_IN,
      server: 'x',
      recoveryCode: 'r',
    });
    expect(readInstall({ ...INSTALL, evil: 1 })).toEqual({ ...INSTALL, domain: 'example.com' });
    expect(readInstall({ ...INSTALL, domain: null }).domain).toBeNull();
  });

  it.each([
    'a b.com',
    'com',
    '-a.com',
    'a..com',
    'https://a.com',
    'a.com/x',
    `${'a'.repeat(260)}.com`,
  ])('refuses %s as a domain', (domain) => {
    expect(() => readInstall({ ...INSTALL, domain })).toThrow('not a domain');
  });

  it('refuses what is not a form', () => {
    expect(() => readInstall(null)).toThrow('not a request of the Mail page');
    expect(() => readInstall([])).toThrow('not a request');
    expect(() => readInstall({ ...INSTALL, serverId: '' })).toThrow('server is missing');
    expect(() => readInstall({ ...INSTALL, email: 5 })).toThrow('email address cannot be read');
    expect(() => readSignIn({ ...SIGN_IN, password: 'x'.repeat(2001) })).toThrow('password');
  });

  it('answers the main window alone', async () => {
    const handlers = new Map<string, (event: unknown, input?: unknown) => unknown>();
    const connections = {
      list: vi.fn(async () => []),
      request: vi.fn(async () => ({ status: 200, body: 1 })),
      signIn: vi.fn(),
      remove: vi.fn(async () => undefined),
    };
    const installer = { install: vi.fn(), update: vi.fn() };
    registerMailHandlers({
      ipc: { handle: (channel: string, work: never) => handlers.set(channel, work) },
      guard: (event: unknown) => event === 'ours',
      connections,
      installer,
      canInstall: () => true,
    } as unknown as MailHandlerDeps);

    const channels = Object.values(IPC.mail).filter((name) => !name.startsWith('mail:on'));
    expect([...handlers.keys()].sort()).toEqual([...channels].sort());
    for (const work of handlers.values()) expect(() => work('theirs')).toThrow('Not allowed');
    expect(connections.list).not.toHaveBeenCalled();

    const ask = (channel: string, input?: unknown) => handlers.get(channel)?.('ours', input);
    expect(await ask(IPC.mail.canInstall)).toBe(true);
    expect(await ask(IPC.mail.servers)).toEqual([]);
    expect(await ask(IPC.mail.request, { a: 1 })).toEqual({ status: 200, body: 1 });
    await ask(IPC.mail.signIn, SIGN_IN);
    expect(connections.signIn).toHaveBeenCalledWith(SIGN_IN);
    await ask(IPC.mail.remove, 'x');
    expect(connections.remove).toHaveBeenCalledWith('x');
    await ask(IPC.mail.install, INSTALL);
    expect(installer.install).toHaveBeenCalledWith({ ...INSTALL, domain: 'example.com' });
    await ask(IPC.mail.update, 'x');
    expect(installer.update).toHaveBeenCalledWith('x');
    await expect(ask(IPC.mail.update, {})).rejects.toThrow('cannot be read');
  });
});
