import {
  CONTAINER_ID,
  checkReviewNote,
  MAX_REVIEW,
} from '../../../shared/deploy/processWatchValidation';
import type { ICoreHub } from '../../../shared/deploy/protocol/generated/TypedSignalR.Client/Runova.ServerCore.Contracts';
import type {
  DeployContainerProcessesInput,
  DeployKillProcessInput,
  DeployProcessEvidenceInput,
  DeployReviewProcessEvidenceInput,
  DeployStopProcessContainerInput,
  ProcessActionResult,
  ProcessEvidenceReport,
  ProcessTreeInfo,
} from '../../../shared/deployProcessWatchTypes';
import { type CoreCallDeps, callCore } from '../coreCalls';

/**
 * Suspicious processes (T038). Admins read what the core's process watch flagged and a
 * container's live process tree, and Kill a process, Stop its container or mark the evidence
 * reviewed. None of it needs a step-up: the user chose Admin alone, so a shell can be stopped fast.
 * Kill names the process by pid and start time, so a pid used again by a new process is never hit.
 */

/** What a core without this feature answers to an unknown hub method. */
const MISSING_METHOD = /Method does not exist/i;
export const OLDER_CORE =
  'This server runs an older core that does not watch processes. Update the core from the Overview, then try again.';

export class DeployProcessWatch {
  constructor(private readonly deps: CoreCallDeps) {}

  evidence({ serverId, id, all }: DeployProcessEvidenceInput): Promise<ProcessEvidenceReport> {
    return this.call(serverId, (hub) =>
      hub.getProcessEvidence({
        ...(id ? { id } : {}),
        includeReviewed: all === true || id !== undefined,
      }),
    );
  }

  tree({ serverId, container }: DeployContainerProcessesInput): Promise<ProcessTreeInfo> {
    return this.call(serverId, (hub) => hub.getContainerProcesses(container ? { container } : {}));
  }

  kill(input: DeployKillProcessInput): Promise<ProcessActionResult> {
    if (input.container !== undefined && !CONTAINER_ID.test(input.container)) {
      return Promise.reject(new Error('That is not a container id.'));
    }
    return this.call(input.serverId, (hub) =>
      hub.killProcess({
        ...(input.container ? { container: input.container } : {}),
        pid: input.pid,
        startTicks: input.startTicks,
        ...(input.evidenceId ? { evidenceId: input.evidenceId } : {}),
      }),
    );
  }

  stop(input: DeployStopProcessContainerInput): Promise<ProcessActionResult> {
    if (!CONTAINER_ID.test(input.container)) {
      return Promise.reject(new Error('That is not a container id.'));
    }
    return this.call(input.serverId, (hub) =>
      hub.stopProcessContainer({
        container: input.container,
        ...(input.evidenceId ? { evidenceId: input.evidenceId } : {}),
      }),
    );
  }

  async review(input: DeployReviewProcessEvidenceInput): Promise<ProcessEvidenceReport> {
    const ids = [...new Set(input.ids)];
    if (ids.length === 0 || ids.length > MAX_REVIEW) {
      throw new Error(`Pick between 1 and ${MAX_REVIEW} pieces of evidence.`);
    }
    const note = checkReviewNote(input.note);
    if (!note.ok) throw new Error(note.reason);
    return this.call(input.serverId, (hub) =>
      hub.reviewProcessEvidence({ ids, ...(note.value ? { note: note.value } : {}) }),
    );
  }

  private async call<T>(serverId: string, work: (hub: ICoreHub) => Promise<T>): Promise<T> {
    try {
      return await callCore(this.deps, serverId, work);
    } catch (error) {
      if (error instanceof Error && MISSING_METHOD.test(error.message)) {
        throw new Error(OLDER_CORE);
      }
      throw error;
    }
  }
}
