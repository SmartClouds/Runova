import type { ICoreHub } from '../../../shared/deploy/protocol/generated/TypedSignalR.Client/Runova.ServerCore.Contracts';
import {
  checkAcceptNote,
  FINGERPRINT,
  MAX_ACCEPT,
} from '../../../shared/deploy/serverChangesValidation';
import type {
  DeployServerChangesAcceptInput,
  DeployServerChangesInput,
  DeployServerChangesUndoInput,
  ServerChangesActionResult,
  ServerChangesReport,
} from '../../../shared/deployServerChangesTypes';
import { ADMIN_ROLES, type CoreCallDeps, callCore } from '../coreCalls';

/**
 * The Server changes card (T037). Admins read what changed in the places attackers use to stay
 * and check now; "This was me" and Undo for an added SSH key need a fresh step-up. Undo sends the
 * fingerprint of the key this computer signs in to the server with, so the core refuses to remove
 * it even when the app came in another way.
 */

/** What a core without this feature answers to an unknown hub method. */
const MISSING_METHOD = /Method does not exist/i;
export const OLDER_CORE =
  'This server runs an older core that does not watch for server changes. Update the core from the Overview, then try again.';

export interface DeployServerChangesDeps extends CoreCallDeps {
  /** The SHA256 fingerprint of the saved server's SSH key; undefined for a password login. */
  appKeyFingerprint: (serverId: string) => Promise<string | undefined>;
}

export class DeployServerChanges {
  constructor(private readonly deps: DeployServerChangesDeps) {}

  report({
    serverId,
    kind,
    all,
    beforeId,
  }: DeployServerChangesInput): Promise<ServerChangesReport> {
    return this.call(serverId, (hub) =>
      hub.getServerChanges({
        ...(kind ? { kind } : {}),
        ...(all ? {} : { status: 'pending' }),
        allStatuses: all === true,
        ...(beforeId ? { beforeId } : {}),
      }),
    );
  }

  check({ serverId }: DeployServerChangesInput): Promise<ServerChangesReport> {
    return this.call(serverId, (hub) => hub.checkServerChanges());
  }

  async accept(input: DeployServerChangesAcceptInput): Promise<ServerChangesActionResult> {
    const ids = [...new Set(input.ids)];
    if (ids.length === 0 || ids.length > MAX_ACCEPT) {
      throw new Error(`Pick between 1 and ${MAX_ACCEPT} changes.`);
    }
    const note = checkAcceptNote(input.note);
    if (!note.ok) throw new Error(note.reason);
    return this.call(
      input.serverId,
      async (hub) => {
        await this.stepUp(hub, input);
        return hub.acceptServerChanges({ ids, ...(note.value ? { note: note.value } : {}) });
      },
      true,
    );
  }

  async undo(input: DeployServerChangesUndoInput): Promise<ServerChangesActionResult> {
    const appKey = await this.appKey(input.serverId);
    return this.call(
      input.serverId,
      async (hub) => {
        await this.stepUp(hub, input);
        return hub.undoServerChange({
          id: input.id,
          ...(appKey ? { appKeyFingerprint: appKey } : {}),
        });
      },
      true,
    );
  }

  /** A key that cannot be read is no reason to refuse Undo: the core still knows its own login. */
  private async appKey(serverId: string): Promise<string | undefined> {
    try {
      const fingerprint = await this.deps.appKeyFingerprint(serverId);
      return fingerprint && FINGERPRINT.test(fingerprint) ? fingerprint : undefined;
    } catch {
      return undefined;
    }
  }

  private async stepUp(
    hub: ICoreHub,
    input: { password?: string; totpCode?: string },
  ): Promise<void> {
    if (!input.password && !input.totpCode) return;
    await hub.stepUp({
      ...(input.password ? { password: input.password } : {}),
      ...(input.totpCode ? { totpCode: input.totpCode } : {}),
    });
  }

  private async call<T>(
    serverId: string,
    work: (hub: ICoreHub) => Promise<T>,
    stepUp = false,
  ): Promise<T> {
    try {
      return await callCore(this.deps, serverId, work, stepUp ? { stepUpFor: ADMIN_ROLES } : {});
    } catch (error) {
      if (error instanceof Error && MISSING_METHOD.test(error.message)) {
        throw new Error(OLDER_CORE);
      }
      throw error;
    }
  }
}
