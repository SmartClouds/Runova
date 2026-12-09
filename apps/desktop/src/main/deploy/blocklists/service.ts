import { checkApiKey, MAX_ADDRESS, SOURCE_ID } from '../../../shared/deploy/blocklistValidation';
import type { ICoreHub } from '../../../shared/deploy/protocol/generated/TypedSignalR.Client/Runova.ServerCore.Contracts';
import type {
  BlocklistAddressCheck,
  BlocklistsInfo,
  BlocklistsResult,
  DeployBlocklistCheckInput,
  DeployBlocklistKeyInput,
  DeployBlocklistProof,
  DeployBlocklistSourceInput,
} from '../../../shared/deployBlocklistsTypes';
import { type CoreCallDeps, callCore } from '../coreCalls';

/**
 * Shared blocklists (T039). Anyone signed in reads the sources and checks an address. An Owner
 * with a step-up turns a source on (accepting its provider's terms) and saves an API key; an Admin
 * turns one off or asks for an update. The key goes to the core once and is never read back.
 */

const OWNER_ROLES: ReadonlySet<string> = new Set(['owner']);

/** What a core without this feature answers to an unknown hub method. */
const MISSING_METHOD = /Method does not exist/i;
export const OLDER_CORE =
  'This server runs an older core without shared blocklists. Update the core from the Overview, then try again.';

async function stepUp(hub: ICoreHub, proof: DeployBlocklistProof): Promise<void> {
  if (proof.password || proof.totpCode) {
    await hub.stepUp({
      ...(proof.password ? { password: proof.password } : {}),
      ...(proof.totpCode ? { totpCode: proof.totpCode } : {}),
    });
  }
}

function sourceId(id: string): string {
  if (!SOURCE_ID.test(id)) throw new Error('Pick a blocklist.');
  return id;
}

export class DeployBlocklists {
  constructor(private readonly deps: CoreCallDeps) {}

  list(serverId: string): Promise<BlocklistsInfo> {
    return this.call(serverId, (hub) => hub.listBlocklists());
  }

  check({ serverId, address }: DeployBlocklistCheckInput): Promise<BlocklistAddressCheck> {
    const trimmed = address.trim();
    if (trimmed === '' || trimmed.length > MAX_ADDRESS) {
      return Promise.resolve({ problems: ['Type an IP address.'], matches: [] });
    }
    return this.call(serverId, (hub) => hub.checkBlocklistAddress({ address: trimmed }));
  }

  enable(input: DeployBlocklistSourceInput): Promise<BlocklistsResult> {
    const id = sourceId(input.sourceId);
    return this.call(
      input.serverId,
      async (hub) => {
        await stepUp(hub, input);
        return hub.enableBlocklist({ sourceId: id });
      },
      OWNER_ROLES,
    );
  }

  disable({ serverId, sourceId: id }: DeployBlocklistSourceInput): Promise<BlocklistsResult> {
    const checked = sourceId(id);
    return this.call(serverId, (hub) => hub.disableBlocklist({ sourceId: checked }));
  }

  async saveKey(input: DeployBlocklistKeyInput): Promise<BlocklistsResult> {
    const id = sourceId(input.sourceId);
    const problem = checkApiKey(input.key);
    if (problem) throw new Error(problem);
    const key = input.key.trim();
    return this.call(
      input.serverId,
      async (hub) => {
        await stepUp(hub, input);
        return hub.saveBlocklistKey({ sourceId: id, ...(key ? { key } : {}) });
      },
      OWNER_ROLES,
    );
  }

  refresh(serverId: string): Promise<BlocklistsResult> {
    return this.call(serverId, (hub) => hub.refreshBlocklists());
  }

  private async call<T>(
    serverId: string,
    work: (hub: ICoreHub) => Promise<T>,
    stepUpFor?: ReadonlySet<string>,
  ): Promise<T> {
    try {
      return await callCore(this.deps, serverId, work, stepUpFor ? { stepUpFor } : {});
    } catch (error) {
      if (error instanceof Error && MISSING_METHOD.test(error.message)) {
        throw new Error(OLDER_CORE);
      }
      throw error;
    }
  }
}
