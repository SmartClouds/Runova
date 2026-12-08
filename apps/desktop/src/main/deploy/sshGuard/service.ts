import type { ICoreHub } from '../../../shared/deploy/protocol/generated/TypedSignalR.Client/Runova.ServerCore.Contracts';
import { checkSshAddress, checkSshGuardSettings } from '../../../shared/deploy/sshGuardValidation';
import { checkSshSignInSettings } from '../../../shared/deploy/sshSignInValidation';
import type {
  BlockSshAddressResult,
  DeploySshAutoBlockInput,
  DeploySshBlockInput,
  DeploySshGuardSaveResult,
  DeploySshGuardSettingsInput,
  DeploySshSignInSaveResult,
  DeploySshSignInSettingsInput,
  DeploySshSignInsInput,
  DeploySshUnblockInput,
  SshAttemptsInfo,
  SshBlockInfo,
  SshGuardSaveResult,
  SshSignInsInfo,
} from '../../../shared/deploySshGuardTypes';
import { type CoreCallDeps, callCore } from '../coreCalls';

/**
 * The SSH guard on a server (T031). Every role reads the attempts and the blocks; Admins block,
 * unblock and set the guard up. Auto-block lets the core block addresses by itself, so it is an
 * Owner's call with a step-up, made on the way when the call is handed the password or a code.
 * Addresses and settings are checked with the form's rules first, and the core checks them again.
 * The sign-ins it reads (T033) are listed for every role; their settings decide who hears about a
 * sign-in, so they are an Owner's call with a step-up too.
 */

const OWNER_ROLES: ReadonlySet<string> = new Set(['owner']);

/** What a core without this feature answers to an unknown hub method. */
const MISSING_METHOD = /Method does not exist/i;
export const OLDER_CORE =
  'This server runs an older core that does not track SSH sign-in attempts. Update the core from the Overview, then try again.';

/** A core from before the auto-block ladder (T034) can let an address in but not forgive it. */
export const OLDER_CORE_FORGIVE =
  'This server runs an older core that cannot forgive a block. Update the core from the Overview, or just let the address in.';

export const OLDER_CORE_SIGN_INS =
  'This server runs an older core that does not record SSH sign-ins. Update the core from the Overview, then try again.';

export class DeploySshGuard {
  constructor(private readonly deps: CoreCallDeps) {}

  attempts(serverId: string): Promise<SshAttemptsInfo> {
    return this.call(serverId, (hub) => hub.getSshAttempts());
  }

  blocks(serverId: string): Promise<SshBlockInfo[]> {
    return this.call(serverId, (hub) => hub.listSshBlocks());
  }

  async block({ serverId, address, ...rest }: DeploySshBlockInput): Promise<BlockSshAddressResult> {
    const checked = checkSshAddress(address);
    if (!checked.ok) return { problems: [checked.reason] };
    return this.call(serverId, (hub) => hub.blockSshAddress({ address: checked.value, ...rest }));
  }

  unblock({ serverId, blockId }: DeploySshUnblockInput): Promise<string[]> {
    return this.call(serverId, (hub) => hub.unblockSshAddress(blockId));
  }

  /** Lets the address in and forgives its earlier blocks, so its next one is the first again (T034). */
  forgive({ serverId, blockId }: DeploySshUnblockInput): Promise<string[]> {
    return this.call(
      serverId,
      (hub) => hub.forgiveSshAddress(blockId),
      undefined,
      OLDER_CORE_FORGIVE,
    );
  }

  async saveSettings({
    serverId,
    settings,
  }: DeploySshGuardSettingsInput): Promise<DeploySshGuardSaveResult> {
    const problems = checkSshGuardSettings(settings);
    if (problems.length > 0) return { problems, settings: null };
    return this.call(serverId, (hub) => hub.saveSshGuardSettings(settings));
  }

  saveAutoBlock(input: DeploySshAutoBlockInput): Promise<SshGuardSaveResult> {
    return this.call(
      input.serverId,
      async (hub) => {
        if (input.password || input.totpCode) {
          await hub.stepUp({
            ...(input.password ? { password: input.password } : {}),
            ...(input.totpCode ? { totpCode: input.totpCode } : {}),
          });
        }
        return hub.saveSshAutoBlock(input.autoBlock);
      },
      OWNER_ROLES,
    );
  }

  signIns({ serverId, address, limit }: DeploySshSignInsInput): Promise<SshSignInsInfo> {
    const query = {
      ...(address?.trim() ? { address: address.trim().toLowerCase() } : {}),
      ...(limit === undefined ? {} : { limit }),
    };
    return this.call(serverId, (hub) => hub.listSshSignIns(query), undefined, OLDER_CORE_SIGN_INS);
  }

  async saveSignInSettings(
    input: DeploySshSignInSettingsInput,
  ): Promise<DeploySshSignInSaveResult> {
    const problems = checkSshSignInSettings(input.settings);
    if (problems.length > 0) return { problems, settings: null };
    return this.call(
      input.serverId,
      async (hub) => {
        if (input.password || input.totpCode) {
          await hub.stepUp({
            ...(input.password ? { password: input.password } : {}),
            ...(input.totpCode ? { totpCode: input.totpCode } : {}),
          });
        }
        return hub.saveSshSignInSettings(input.settings);
      },
      OWNER_ROLES,
      OLDER_CORE_SIGN_INS,
    );
  }

  private async call<T>(
    serverId: string,
    work: (hub: ICoreHub) => Promise<T>,
    stepUpFor?: ReadonlySet<string>,
    older = OLDER_CORE,
  ): Promise<T> {
    try {
      return await callCore(this.deps, serverId, work, stepUpFor ? { stepUpFor } : {});
    } catch (error) {
      if (error instanceof Error && MISSING_METHOD.test(error.message)) {
        throw new Error(older);
      }
      throw error;
    }
  }
}
