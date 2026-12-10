import type { IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { IPC } from '../../shared/ipcChannels';
import type { DeployBackups } from '../deploy/backups';
import type { DeployHardening } from '../deploy/hardening';
import type { DeployService } from '../deploy/service';
import { registerDeployHardeningHandlers } from './deployHardening';

/**
 * The Security center's channels answer only the main window and check every argument: the SSH
 * change says what to change, decisions name a change id, a backup passphrase is long enough, and
 * a restore names its file by a token from the open dialog, never a path.
 */

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

const ID = '00000000-0000-4000-9000-000000000001';
const PASSPHRASE = 'orange tractor bicycle lamp';

function harness(trusted = true) {
  const handlers = new Map<string, Listener>();
  const hardening = {
    checklist: vi.fn(async () => ({})),
    previewSsh: vi.fn(async () => ({})),
    applySsh: vi.fn(async () => ({})),
    confirmSsh: vi.fn(async () => ({})),
    revertSsh: vi.fn(async () => ({})),
    previewPortFix: vi.fn(async () => ({})),
    applyPortFix: vi.fn(async () => ({})),
    ignoreItem: vi.fn(async () => ({})),
    unignoreItem: vi.fn(async () => undefined),
  };
  const backups = {
    create: vi.fn(async () => ({ saved: false })),
    pick: vi.fn(async () => null),
    resolve: vi.fn((token: string) => {
      if (token !== ID) throw new Error('Pick the backup file again.');
      return '/home/me/web.rnbackup';
    }),
  };
  const service = {
    restore: vi.fn(async (_input: unknown, onProgress: (p: unknown) => void) => {
      onProgress({ phase: 'stage', title: 'Stage', status: 'running' });
      return {};
    }),
  };
  const progress = vi.fn();
  registerDeployHardeningHandlers({
    ipc: { handle: (channel, listener) => handlers.set(channel, listener) },
    hardening: hardening as unknown as DeployHardening,
    backups: backups as unknown as DeployBackups,
    service: service as unknown as Pick<DeployService, 'restore'>,
    restoreProgress: progress,
    guard: () => trusted,
  });
  const call = async (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error(`No handler for ${channel}`);
    return handler({ sender: { id: 1 } } as unknown as IpcMainInvokeEvent, ...args);
  };
  return { handlers, hardening, backups, service, progress, call };
}

const SSH = { serverId: 'srv-1', disablePasswordLogin: true, restrictRootLogin: false };
const RESTORE = {
  serverId: 'srv-1',
  fileToken: ID,
  passphrase: PASSPHRASE,
  sudoPassword: null,
  userName: 'maria',
  password: 'correct horse battery staple',
};

describe('registerDeployHardeningHandlers', () => {
  it('handles every invoke channel of the group', () => {
    const { handlers } = harness();
    const invokes = Object.entries(IPC.deployHardening)
      .filter(([name]) => !name.startsWith('on'))
      .map(([, channel]) => channel);

    expect([...handlers.keys()].sort()).toEqual(invokes.sort());
  });

  it('answers only the main window', async () => {
    const { call, hardening } = harness(false);

    await expect(call(IPC.deployHardening.checklist, 'srv-1')).rejects.toThrow(/main window/);
    expect(hardening.checklist).not.toHaveBeenCalled();
  });

  it('checks SSH changes and decisions', async () => {
    const { call, hardening } = harness();

    await call(IPC.deployHardening.previewSsh, SSH);
    await call(IPC.deployHardening.applySsh, { ...SSH, restrictRootLogin: true });
    await call(IPC.deployHardening.confirmSsh, { serverId: 'srv-1', changeId: ID });
    await call(IPC.deployHardening.revertSsh, { serverId: 'srv-1', changeId: ID });

    expect(hardening.applySsh).toHaveBeenCalledWith({ ...SSH, restrictRootLogin: true });
    await expect(
      call(IPC.deployHardening.applySsh, { ...SSH, disablePasswordLogin: false }),
    ).rejects.toThrow(/Say what to change/);
    await expect(
      call(IPC.deployHardening.applySsh, { ...SSH, disablePasswordLogin: 'yes' }),
    ).rejects.toThrow(/password login/);
    await expect(
      call(IPC.deployHardening.confirmSsh, { serverId: 'srv-1', changeId: '../x' }),
    ).rejects.toThrow(/not an SSH change/);
    await expect(call(IPC.deployHardening.checklist, '../etc')).rejects.toThrow();
  });

  it('checks port fixes: a stack id, a service name and a yes or no on direct use (T040)', async () => {
    const { call, hardening } = harness();
    const fix = { serverId: 'srv-1', stackId: ID, service: 'web', acceptDirectUse: true };

    await call(IPC.deployHardening.previewPortFix, { ...fix, acceptDirectUse: undefined });
    await call(IPC.deployHardening.applyPortFix, fix);

    expect(hardening.previewPortFix).toHaveBeenCalledWith({ ...fix, acceptDirectUse: false });
    expect(hardening.applyPortFix).toHaveBeenCalledWith(fix);
    await expect(
      call(IPC.deployHardening.applyPortFix, { ...fix, stackId: 'site' }),
    ).rejects.toThrow(/Name the app/);
    await expect(
      call(IPC.deployHardening.applyPortFix, { ...fix, service: 'web; rm -rf /' }),
    ).rejects.toThrow(/service/);
    await expect(
      call(IPC.deployHardening.applyPortFix, { ...fix, acceptDirectUse: 'yes' }),
    ).rejects.toThrow(/directly/);
    expect(hardening.applyPortFix).toHaveBeenCalledTimes(1);
  });

  it('checks ignores: a known item id, a subject on one line and a reason (T040)', async () => {
    const { call, hardening } = harness();
    const ignore = {
      serverId: 'srv-1',
      itemId: 'container-ports',
      subject: 'shop/web',
      reason: '  Behind the VPN. ',
    };

    await call(IPC.deployHardening.ignoreItem, ignore);
    await call(IPC.deployHardening.unignoreItem, { serverId: 'srv-1', ignoreId: 7 });

    expect(hardening.ignoreItem).toHaveBeenCalledWith({ ...ignore, reason: 'Behind the VPN.' });
    expect(hardening.unignoreItem).toHaveBeenCalledWith({ serverId: 'srv-1', ignoreId: 7 });
    await expect(
      call(IPC.deployHardening.ignoreItem, { ...ignore, reason: '   ' }),
    ).rejects.toThrow(/why/);
    await expect(
      call(IPC.deployHardening.ignoreItem, { ...ignore, reason: 'x'.repeat(201) }),
    ).rejects.toThrow(/200/);
    await expect(
      call(IPC.deployHardening.ignoreItem, { ...ignore, reason: 'two\nlines' }),
    ).rejects.toThrow(/one line/);
    await expect(
      call(IPC.deployHardening.ignoreItem, { ...ignore, itemId: '../x' }),
    ).rejects.toThrow(/checklist item/);
    await expect(
      call(IPC.deployHardening.ignoreItem, { ...ignore, subject: 'a\nb' }),
    ).rejects.toThrow(/container/);
    await expect(
      call(IPC.deployHardening.unignoreItem, { serverId: 'srv-1', ignoreId: 1.5 }),
    ).rejects.toThrow(/ignored/);
    expect(hardening.ignoreItem).toHaveBeenCalledTimes(1);
  });

  it('checks the backup passphrase before anything happens', async () => {
    const { call, backups } = harness();

    await call(IPC.deployHardening.createBackup, { serverId: 'srv-1', passphrase: PASSPHRASE });
    await expect(
      call(IPC.deployHardening.createBackup, { serverId: 'srv-1', passphrase: 'short' }),
    ).rejects.toThrow(/at least 12/);

    expect(backups.create).toHaveBeenCalledTimes(1);
  });

  it('backs up with a recovery phrase by id and restores with it typed any way (E107)', async () => {
    const { phraseRegistry } = await import('../phrase');
    const { call, backups, service } = harness();
    const made = phraseRegistry.create({ purpose: 'server-backup', label: 'web-1', owner: 1 });
    const words = made.words.join(' ');

    await call(IPC.deployHardening.createBackup, {
      serverId: 'srv-1',
      passphrase: { phraseId: made.id },
    });
    await call(IPC.deployHardening.restore, { ...RESTORE, passphrase: ` ${words.toUpperCase()} ` });

    expect(backups.create).toHaveBeenCalledWith({ serverId: 'srv-1', passphrase: words });
    expect(service.restore).toHaveBeenCalledWith(
      expect.objectContaining({ passphrase: words }),
      expect.any(Function),
    );
  });

  it('restores the picked file by its token and passes the steps to the window', async () => {
    const { call, service, progress } = harness();

    await call(IPC.deployHardening.restore, RESTORE);

    expect(service.restore).toHaveBeenCalledWith(
      {
        serverId: 'srv-1',
        passphrase: PASSPHRASE,
        sudoPassword: null,
        userName: 'maria',
        password: 'correct horse battery staple',
        file: '/home/me/web.rnbackup',
      },
      expect.any(Function),
    );
    expect(progress).toHaveBeenCalledWith(
      expect.anything(),
      'srv-1',
      expect.objectContaining({ phase: 'stage' }),
    );
  });

  it('refuses a restore without a token from the dialog, or with a bad account', async () => {
    const { call, service } = harness();

    await expect(
      call(IPC.deployHardening.restore, { ...RESTORE, fileToken: '/etc/shadow' }),
    ).rejects.toThrow(/Pick the backup file again/);
    await expect(
      call(IPC.deployHardening.restore, {
        ...RESTORE,
        fileToken: '00000000-0000-4000-9000-000000000002',
      }),
    ).rejects.toThrow(/Pick the backup file again/);
    await expect(
      call(IPC.deployHardening.restore, { ...RESTORE, userName: 'a b' }),
    ).rejects.toThrow(/user name/);
    await expect(
      call(IPC.deployHardening.restore, { ...RESTORE, passphrase: 'two\nlines' }),
    ).rejects.toThrow(/passphrase/);
    await expect(
      call(IPC.deployHardening.restore, { ...RESTORE, sudoPassword: 5 }),
    ).rejects.toThrow(/sudo/);
    expect(service.restore).not.toHaveBeenCalled();
  });
});
