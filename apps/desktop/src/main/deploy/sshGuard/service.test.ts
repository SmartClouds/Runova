import { describe, expect, it } from 'vitest';
import { coreErrorCode } from '../../../shared/coreErrors';
import type { ICoreHub } from '../../../shared/deploy/protocol/generated/TypedSignalR.Client/Runova.ServerCore.Contracts';
import { FakeCore } from '../../../shared/deploy/testing/fakeCore';
import { DeploySshGuard, OLDER_CORE, OLDER_CORE_FORGIVE, OLDER_CORE_SIGN_INS } from './service';

/**
 * The SSH guard on a server (T031) through the fake core: reading the attempts, blocking with the
 * form's address check first, the settings, auto-block with its step-up, and a core from before
 * this feature turned into a sentence with the way out.
 */

const NOW = Date.UTC(2026, 11, 8, 10, 0);

function setup(roles = ['owner']) {
  const core = new FakeCore(() => NOW);
  core.roles = roles;
  const guard = new DeploySshGuard({
    links: { call: (_id, work) => work(core.connect() as unknown as ICoreHub) },
    roles: () => roles,
  });
  return { core, guard };
}

describe('DeploySshGuard', () => {
  it('reads the attempts and the blocks as any role', async () => {
    const { core, guard } = setup(['viewer']);
    core.sshGuard.guess('198.51.100.24', 'root', 12, 'NL');
    core.sshGuard.guess('198.51.100.25', 'admin', 2);

    const attempts = await guard.attempts('srv');

    expect([attempts.last24Hours, attempts.last7Days]).toEqual([14, 14]);
    expect(attempts.addresses.map((a) => [a.address, a.count, a.country])).toEqual([
      ['198.51.100.24', 12, 'NL'],
      ['198.51.100.25', 2, undefined],
    ]);
    expect(attempts.users.map((u) => u.userName)).toEqual(['root', 'admin']);
    expect(attempts.passwordsAccepted).toBe(true);
    expect(await guard.blocks('srv')).toEqual([]);
  });

  it('checks the address before the core hears of it, then blocks and unblocks', async () => {
    const { core, guard } = setup(['admin']);

    expect(await guard.block({ serverId: 'srv', address: '198.51.100.0/24' })).toEqual({
      problems: ['That is not an address. Write one such as 203.0.113.7 or 2001:db8::7.'],
    });
    const blocked = await guard.block({ serverId: 'srv', address: ' 198.51.100.24 ', minutes: 30 });

    expect(blocked.problems).toEqual([]);
    expect(blocked.blocked?.address).toBe('198.51.100.24');
    expect(blocked.blocked?.expiresAtUnixMs).toBe(NOW + 30 * 60_000);
    expect(await guard.unblock({ serverId: 'srv', blockId: blocked.blocked!.id })).toEqual([]);
    expect(core.sshGuard.blocked).toEqual([]);
  });

  it('refuses settings out of range without a call, and saves the rest', async () => {
    const { guard } = setup(['admin']);

    const refused = await guard.saveSettings({
      serverId: 'srv',
      settings: { enabled: true, attempts: 1, windowMinutes: 10, blockMinutes: 60 },
    });
    const saved = await guard.saveSettings({
      serverId: 'srv',
      settings: { enabled: true, attempts: 5, windowMinutes: 15, blockMinutes: 90 },
    });

    expect(refused).toEqual({
      problems: ['Flag an address after 3 to 100 wrong passwords.'],
      settings: null,
    });
    expect(saved.settings).toMatchObject({
      attempts: 5,
      windowMinutes: 15,
      blockMinutes: 90,
      autoBlock: false,
    });
  });

  it('turns auto-block on only for an Owner with a step-up', async () => {
    const admin = setup(['admin']);
    const refused = await admin.guard
      .saveAutoBlock({ serverId: 'srv', autoBlock: true, password: admin.core.password })
      .catch((error: unknown) => error);
    expect(coreErrorCode(refused)).toBe('forbidden');

    const owner = setup(['owner']);
    const asked = await owner.guard
      .saveAutoBlock({ serverId: 'srv', autoBlock: true })
      .catch((error: unknown) => error);
    expect(coreErrorCode(asked)).toBe('stepUpRequired');

    const saved = await owner.guard.saveAutoBlock({
      serverId: 'srv',
      autoBlock: true,
      password: owner.core.password,
    });
    expect(saved.settings.autoBlock).toBe(true);
  });

  it('forgives a block, and says to update a core from before forgiving (T034)', async () => {
    const { core, guard } = setup(['admin']);
    const blocked = await guard.block({ serverId: 'srv', address: '198.51.100.24', minutes: 30 });

    expect(await guard.forgive({ serverId: 'srv', blockId: blocked.blocked!.id })).toEqual([]);
    expect(core.sshGuard.forgiven).toEqual(['198.51.100.24']);
    const again = await guard.block({ serverId: 'srv', address: '198.51.100.24', minutes: 30 });
    core.forgiveMissing = true;
    await expect(guard.forgive({ serverId: 'srv', blockId: again.blocked!.id })).rejects.toThrow(
      OLDER_CORE_FORGIVE,
    );
  });

  it('says to update a core from before the SSH guard', async () => {
    const { core, guard } = setup();
    core.sshGuardMissing = true;

    await expect(guard.attempts('srv')).rejects.toThrow(OLDER_CORE);
  });

  it('reads the sign-ins, and one address of them, as any role (T033)', async () => {
    const { core, guard } = setup(['viewer']);
    core.sshGuard.signIn('198.51.100.24', 'deploy', { country: 'NL', atUnixMs: NOW - 2000 });
    core.sshGuard.signIn('192.0.2.77', 'deploy', {
      country: 'BR',
      place: 'newCountry',
      atUnixMs: NOW - 1000,
    });

    const all = await guard.signIns({ serverId: 'srv' });
    const one = await guard.signIns({ serverId: 'srv', address: ' 192.0.2.77 ', limit: 20 });

    expect(all.items.map((row) => [row.address, row.place])).toEqual([
      ['192.0.2.77', 'newCountry'],
      ['198.51.100.24', 'known'],
    ]);
    expect(one.items.map((row) => row.address)).toEqual(['192.0.2.77']);
    expect(all.settings.notify).toBe('newPlaces');
  });

  it('checks the sign-in settings first and saves them only for an Owner with a step-up (T033)', async () => {
    const settings = { notify: 'every' as const, trusted: ['203.0.113.0/24'], keepDays: 30 };
    const admin = setup(['admin']);
    const forbidden = await admin.guard
      .saveSignInSettings({ serverId: 'srv', settings, password: admin.core.password })
      .catch((error: unknown) => error);
    expect(coreErrorCode(forbidden)).toBe('forbidden');

    const owner = setup(['owner']);
    expect(
      await owner.guard.saveSignInSettings({
        serverId: 'srv',
        settings: { ...settings, keepDays: 1 },
      }),
    ).toEqual({ problems: ['Keep sign-ins for 7 to 365 days.'], settings: null });
    const asked = await owner.guard
      .saveSignInSettings({ serverId: 'srv', settings })
      .catch((error: unknown) => error);
    expect(coreErrorCode(asked)).toBe('stepUpRequired');

    const saved = await owner.guard.saveSignInSettings({
      serverId: 'srv',
      settings,
      password: owner.core.password,
    });
    expect(saved.settings).toMatchObject(settings);
  });

  it('says to update a core from before SSH sign-ins were recorded (T033)', async () => {
    const { core, guard } = setup();
    core.sshGuardMissing = true;

    await expect(guard.signIns({ serverId: 'srv' })).rejects.toThrow(OLDER_CORE_SIGN_INS);
  });
});
