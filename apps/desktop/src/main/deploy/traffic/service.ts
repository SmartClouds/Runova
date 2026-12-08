import type {
  AttackSummary,
  BlockAddressResult,
  BlockedAddressInfo,
  TrafficDimensionPage,
  TrafficReport,
  TrafficStatus,
  TrapCheck,
  TrapSaveResult,
  TrapsInfo,
} from '../../../shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import type { ICoreHub } from '../../../shared/deploy/protocol/generated/TypedSignalR.Client/Runova.ServerCore.Contracts';
import {
  checkAttackSettings,
  checkAutoBlock,
  checkNetwork,
  checkTrafficSettings,
  checkTrapPath,
} from '../../../shared/deploy/trafficValidation';
import type {
  DeployAttackInput,
  DeployAttackListInput,
  DeployAttackResult,
  DeployAttackSettingsInput,
  DeployAutoBlockInput,
  DeployBlockInput,
  DeployTrafficDeleteInput,
  DeployTrafficDimensionInput,
  DeployTrafficProof,
  DeployTrafficReportInput,
  DeployTrafficSaveResult,
  DeployTrafficSettingsInput,
  DeployTrapInput,
  DeployTrapRemoveInput,
  DeployTrapsInput,
  DeployUnblockInput,
} from '../../../shared/deployTrafficTypes';
import { ADMIN_ROLES, type CoreCallDeps, callCore } from '../coreCalls';

/**
 * Website traffic statistics (E109) and attack detection (E110) on a server. Every role reads the
 * reports and the attacks; Admins change statistics and detection, block and unblock. Deleting the
 * statistics cannot be undone, so it takes a step-up; auto-block lets the core cut visitors off by
 * itself, so it is an Owner's call with one. A step-up is made on the way when the call is handed
 * the password or a code. Settings are checked with the form's own rules before the core hears of
 * them, and the core checks them again.
 */

const OWNER_ROLES: ReadonlySet<string> = new Set(['owner']);

/** What a core without this feature answers to an unknown hub method. */
const MISSING_METHOD = /Method does not exist/i;
export const OLDER_CORE =
  'This server runs an older core without traffic statistics. Update the core from the Overview, then try again.';

/** A core from before the auto-block ladder (T034) can let an address in but not forgive it. */
export const OLDER_CORE_FORGIVE =
  'This server runs an older core that cannot forgive a block. Update the core from the Overview, or just let the address in.';

/** A core from before trap paths (T035). */
export const OLDER_CORE_TRAPS =
  'This server runs an older core without trap paths. Update the core from the Overview, then try again.';

async function stepUp(hub: ICoreHub, proof: DeployTrafficProof): Promise<void> {
  if (proof.password || proof.totpCode) {
    await hub.stepUp({
      ...(proof.password ? { password: proof.password } : {}),
      ...(proof.totpCode ? { totpCode: proof.totpCode } : {}),
    });
  }
}

function saved(result: { problems: string[]; status?: TrafficStatus }): DeployTrafficSaveResult {
  return { problems: result.problems, status: result.status ?? null };
}

export class DeployTraffic {
  constructor(private readonly deps: CoreCallDeps) {}

  status(serverId: string): Promise<TrafficStatus> {
    return this.call(serverId, (hub) => hub.getTrafficStatus());
  }

  report({ serverId, ...request }: DeployTrafficReportInput): Promise<TrafficReport> {
    return this.call(serverId, (hub) => hub.getTrafficReport(request));
  }

  dimension({ serverId, ...request }: DeployTrafficDimensionInput): Promise<TrafficDimensionPage> {
    return this.call(serverId, (hub) => hub.getTrafficDimension(request));
  }

  async saveSettings({
    serverId,
    settings,
  }: DeployTrafficSettingsInput): Promise<DeployTrafficSaveResult> {
    const problems = checkTrafficSettings(settings);
    if (problems.length > 0) return { problems, status: null };
    return saved(await this.call(serverId, (hub) => hub.saveTrafficSettings(settings)));
  }

  deleteData(input: DeployTrafficDeleteInput): Promise<TrafficStatus> {
    return this.call(
      input.serverId,
      async (hub) => {
        await stepUp(hub, input);
        // The core reads null as every site; the generated signature only knows the string.
        return hub.deleteTrafficData(input.siteId as string);
      },
      ADMIN_ROLES,
    );
  }

  attacks({ serverId, ...query }: DeployAttackListInput): Promise<AttackSummary> {
    return this.call(serverId, (hub) => hub.listAttacks(query));
  }

  /** One attack in full; no details from a core that only lists attacks. */
  async attack({ serverId, id }: DeployAttackInput): Promise<DeployAttackResult> {
    try {
      return { details: await callCore(this.deps, serverId, (hub) => hub.getAttack(id)) };
    } catch (error) {
      if (error instanceof Error && MISSING_METHOD.test(error.message)) return { details: null };
      throw error;
    }
  }

  async saveAttackSettings({
    serverId,
    settings,
  }: DeployAttackSettingsInput): Promise<DeployTrafficSaveResult> {
    const problems = checkAttackSettings(settings);
    if (problems.length > 0) return { problems, status: null };
    return saved(await this.call(serverId, (hub) => hub.saveAttackSettings(settings)));
  }

  async saveAutoBlock(input: DeployAutoBlockInput): Promise<DeployTrafficSaveResult> {
    const problems = checkAutoBlock(input.settings);
    if (problems.length > 0) return { problems, status: null };
    const result = await this.call(
      input.serverId,
      async (hub) => {
        await stepUp(hub, input);
        return hub.saveAutoBlock(input.settings);
      },
      OWNER_ROLES,
    );
    return saved(result);
  }

  blocked(serverId: string): Promise<BlockedAddressInfo[]> {
    return this.call(serverId, (hub) => hub.listBlockedAddresses());
  }

  async block({ serverId, ...request }: DeployBlockInput): Promise<BlockAddressResult> {
    const network = checkNetwork(request.network);
    if (!network.ok) return { problems: [network.reason] };
    return this.call(serverId, (hub) => hub.blockAddress({ ...request, network: network.value }));
  }

  unblock({ serverId, blockId }: DeployUnblockInput): Promise<void> {
    return this.call(serverId, (hub) => hub.unblockAddress(blockId));
  }

  /** Lets the address in and forgives its earlier blocks, so its next one is the first again (T034). */
  forgive({ serverId, blockId }: DeployUnblockInput): Promise<void> {
    return this.call(serverId, (hub) => hub.forgiveAddress(blockId), undefined, OLDER_CORE_FORGIVE);
  }

  /** A site's trap paths, what they caught and the suggested ones it lacks (T035). */
  traps({ serverId, siteId }: DeployTrapsInput): Promise<TrapsInfo> {
    return this.call(serverId, (hub) => hub.listTraps(siteId), undefined, OLDER_CORE_TRAPS);
  }

  /** Whether the path can be a trap on the site, with its real visitors over the last week. */
  checkTrap({ serverId, ...request }: DeployTrapInput): Promise<TrapCheck> {
    const shape = checkTrapPath(request.path);
    if (!shape.ok) {
      return Promise.resolve({
        prefix: request.prefix,
        requests: 0,
        visitors: 0,
        problem: shape.reason,
      });
    }
    return this.call(serverId, (hub) => hub.checkTrap(request), undefined, OLDER_CORE_TRAPS);
  }

  /** Sets a trap path, checked here first and again by the core, which refuses one real visitors use. */
  addTrap({ serverId, ...request }: DeployTrapInput): Promise<TrapSaveResult> {
    const shape = checkTrapPath(request.path);
    if (!shape.ok) return Promise.resolve({ problems: [shape.reason] });
    return this.call(serverId, (hub) => hub.addTrap(request), undefined, OLDER_CORE_TRAPS);
  }

  addSuggestedTraps({ serverId, siteId }: DeployTrapsInput): Promise<TrapSaveResult> {
    return this.call(serverId, (hub) => hub.addSuggestedTraps(siteId), undefined, OLDER_CORE_TRAPS);
  }

  removeTrap({ serverId, siteId, trapId }: DeployTrapRemoveInput): Promise<TrapSaveResult> {
    return this.call(
      serverId,
      (hub) => hub.removeTrap(siteId, trapId),
      undefined,
      OLDER_CORE_TRAPS,
    );
  }

  private async call<T>(
    serverId: string,
    work: (hub: ICoreHub) => Promise<T>,
    stepUpFor?: ReadonlySet<string>,
    olderCore = OLDER_CORE,
  ): Promise<T> {
    try {
      return await callCore(this.deps, serverId, work, stepUpFor ? { stepUpFor } : {});
    } catch (error) {
      if (error instanceof Error && MISSING_METHOD.test(error.message)) {
        throw new Error(olderCore);
      }
      throw error;
    }
  }
}
