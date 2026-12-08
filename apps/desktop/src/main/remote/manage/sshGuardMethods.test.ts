import { MANAGE_METHODS } from '@runova/protocol';
import { describe, expect, it, vi } from 'vitest';
import { FakeSshGuard } from '../../../shared/deploy/testing/fakeSshGuard';
import { ManageError } from './session';
import { type ManageSshGuardDeps, sshGuardMethods } from './sshGuardMethods';

/**
 * Wrong SSH passwords for a phone (T031): the attempts and the blocked list in one read, and
 * blocking or unblocking one address with the computer's own checks. Settings and auto-block stay
 * on the computer.
 */

const context = { phone: { key: 'k', name: 'Runova app', scopes: ['deploy' as const] } };
const NOW = Date.UTC(2026, 11, 8, 10, 0);

function deps(role = 'Admin') {
  const fake = new FakeSshGuard({ now: () => NOW, userName: () => 'sam' });
  fake.guess('198.51.100.24', 'root', 12, 'NL');
  fake.guess('198.51.100.25', 'admin', 2);
  const guard = {
    attempts: vi.fn(async (_id: string) => fake.attempts()),
    blocks: vi.fn(async (_id: string) => fake.blocks()),
    block: vi.fn(async ({ serverId: _s, ...request }) => fake.block(request)),
    unblock: vi.fn(async ({ blockId }) => fake.unblock(blockId)),
    signIns: vi.fn(async ({ serverId: _s, ...query }) => fake.listSignIns(query)),
  } as unknown as ManageSshGuardDeps['guard'];
  const all: ManageSshGuardDeps = {
    access: vi.fn(async () => ({
      state: 'signed-in' as const,
      user: { userName: 'sam', roles: [role], twoFactorEnabled: false },
    })),
    guard,
  };
  return { deps: all, guard, fake };
}

function call(d: ManageSshGuardDeps, method: string, params: unknown) {
  const handler = sshGuardMethods(d)[method];
  if (!handler) throw new Error(`no ${method}`);
  return handler(params, context) as Promise<Record<string, unknown>>;
}

async function refused(work: Promise<unknown>): Promise<ManageError> {
  const error = await work.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ManageError);
  return error as ManageError;
}

describe('sshGuardMethods', () => {
  it('names every method in the protocol: one read, and block and unblock as dangerous', () => {
    const { deps: d } = deps();

    expect(Object.keys(sshGuardMethods(d)).sort()).toEqual([
      'deploy.sshAttempts',
      'deploy.sshBlock',
      'deploy.sshUnblock',
    ]);
    expect(MANAGE_METHODS['deploy.sshAttempts']).toMatchObject({ scope: 'deploy', risk: 'read' });
    expect(MANAGE_METHODS['deploy.sshBlock']?.risk).toBe('danger');
    expect(MANAGE_METHODS['deploy.sshUnblock']?.risk).toBe('danger');
    expect(
      Object.keys(MANAGE_METHODS).filter((name) => /^deploy\.ssh.*(Settings|AutoBlock)/.test(name)),
    ).toEqual([]);
  });

  it('reads the attempts, the user names and the blocked list in one call, with country names', async () => {
    const { deps: d, fake } = deps('viewer');
    fake.block({ address: '198.51.100.25' });

    const read = await call(d, 'deploy.sshAttempts', { serverId: 'srv-1' });

    expect(read).toMatchObject({
      role: 'viewer',
      last24Hours: 14,
      last7Days: 14,
      passwordsAccepted: true,
      firewall: 'ufw',
      firewallActive: true,
      attempts: 10,
      windowMinutes: 10,
      autoBlock: false,
      readProblem: null,
      users: [
        { userName: 'root', count: 12 },
        { userName: 'admin', count: 2 },
      ],
    });
    expect(read.addresses).toEqual([
      expect.objectContaining({
        address: '198.51.100.24',
        count: 12,
        countryName: 'Netherlands',
        blockId: null,
      }),
      expect.objectContaining({
        address: '198.51.100.25',
        count: 2,
        countryName: null,
        blockId: 1,
      }),
    ]);
    expect(read.blocks).toEqual([
      expect.objectContaining({
        id: 1,
        address: '198.51.100.25',
        automatic: false,
        createdBy: 'sam',
        ports: [22],
      }),
    ]);
  });

  it('adds the newest 20 sign-ins with their country and whether the place was new (T033)', async () => {
    const { deps: d, fake, guard } = deps();
    fake.signIn('198.51.100.24', 'deploy', { country: 'NL', atUnixMs: NOW - 60_000 });
    fake.signIn('192.0.2.77', 'deploy', {
      country: 'BR',
      place: 'newCountry',
      method: 'password',
      atUnixMs: NOW - 30_000,
    });
    fake.signIn('203.0.113.50', 'deploy', { fromApp: true, place: 'firstEver', atUnixMs: NOW });

    const read = await call(d, 'deploy.sshAttempts', { serverId: 'srv-1' });

    expect(guard.signIns).toHaveBeenCalledWith({ serverId: 'srv-1', limit: 20 });
    expect(read.signIns).toEqual([
      {
        user: 'deploy',
        method: 'Key',
        address: '203.0.113.50',
        country: null,
        countryName: null,
        newPlace: false,
        fromApp: true,
        trusted: false,
        at: NOW,
      },
      {
        user: 'deploy',
        method: 'Password',
        address: '192.0.2.77',
        country: 'BR',
        countryName: 'Brazil',
        newPlace: true,
        fromApp: false,
        trusted: false,
        at: NOW - 30_000,
      },
      expect.objectContaining({
        address: '198.51.100.24',
        newPlace: false,
        countryName: 'Netherlands',
      }),
    ]);
  });

  it('still reads the attempts from a core that does not record sign-ins (T033)', async () => {
    const { deps: d, guard } = deps();
    vi.mocked(guard.signIns).mockRejectedValueOnce(new Error('older core'));

    const read = await call(d, 'deploy.sshAttempts', { serverId: 'srv-1' });

    expect(read.signIns).toEqual([]);
    expect(read.last24Hours).toBe(14);
  });

  it('refuses a server id that is not one before asking the core', async () => {
    const { deps: d, guard } = deps();

    const error = await refused(call(d, 'deploy.sshAttempts', { serverId: '../x' }));

    expect(error.code).toBe('bad-params');
    expect(guard.attempts).not.toHaveBeenCalled();
  });

  it('blocks an address with the phone as the reason, and says why the core refused one', async () => {
    const { deps: d, guard, fake } = deps();

    const done = await call(d, 'deploy.sshBlock', { serverId: 'srv-1', address: '198.51.100.24' });

    expect(done).toMatchObject({ ok: true });
    expect(String(done.message)).toContain('198.51.100.24');
    expect(guard.block).toHaveBeenCalledWith({
      serverId: 'srv-1',
      address: '198.51.100.24',
      reason: 'Blocked from the phone',
    });
    expect(fake.blocked).toHaveLength(1);

    fake.appAddress = '203.0.113.9';
    const error = await refused(
      call(d, 'deploy.sshBlock', { serverId: 'srv-1', address: '203.0.113.9' }),
    );
    expect(error.message).toContain('never blocked');
  });

  it.each([
    [{ serverId: 'srv-1', address: '' }],
    [{ serverId: 'srv-1', address: 7 }],
    [{ serverId: 'srv-1', address: 'x'.repeat(65) }],
    [{ serverId: '../x', address: '198.51.100.24' }],
  ])('refuses a block that is not one before asking the core: %j', async (params) => {
    const { deps: d, guard } = deps();

    expect((await refused(call(d, 'deploy.sshBlock', params))).code).toBe('bad-params');
    expect(guard.block).not.toHaveBeenCalled();
  });

  it('unblocks by id, and passes the core’s words when there is no such block', async () => {
    const { deps: d, fake } = deps();
    const id = fake.block({ address: '198.51.100.24' }).blocked?.id;

    expect(await call(d, 'deploy.sshUnblock', { serverId: 'srv-1', blockId: id })).toMatchObject({
      ok: true,
    });
    expect(fake.blocked).toEqual([]);
    const error = await refused(call(d, 'deploy.sshUnblock', { serverId: 'srv-1', blockId: id }));
    expect(error.message).toBe('There is no such block.');
    expect(
      (await refused(call(d, 'deploy.sshUnblock', { serverId: 'srv-1', blockId: 0 }))).code,
    ).toBe('bad-params');
  });
});
