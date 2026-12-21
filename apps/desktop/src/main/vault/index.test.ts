import { beforeEach, describe, expect, it } from 'vitest';
import { useTempUserData } from '../../test/main/ipcHarness';

/**
 * The app's one Vault service. Sync listens for the Vault opening, because entries (a team's
 * shared ones too) wait while it is locked and should arrive at once when it opens.
 */

useTempUserData();
let vault: typeof import('./index');

beforeEach(async () => {
  vault = await import('./index');
});

describe('onPasswordVaultUnlocked', () => {
  it('tells its listeners each time the Vault opens, never when it locks', async () => {
    const service = vault.getVaultService();
    let opened = 0;
    vault.onPasswordVaultUnlocked(() => {
      opened++;
    });

    await service.create('a long vault password');
    expect(opened).toBe(1);

    await service.lock('manual');
    expect(opened).toBe(1);

    expect((await service.unlock('a long vault password')).ok).toBe(true);
    expect(opened).toBe(2);
  });

  it('stops telling a listener that unsubscribed, and a wrong password tells no one', async () => {
    const service = vault.getVaultService();
    let opened = 0;
    const stop = vault.onPasswordVaultUnlocked(() => {
      opened++;
    });
    await service.create('a long vault password');
    await service.lock('manual');

    expect((await service.unlock('not the password')).ok).toBe(false);
    expect(opened).toBe(1);

    stop();
    expect((await service.unlock('a long vault password')).ok).toBe(true);
    expect(opened).toBe(1);
  });
});
