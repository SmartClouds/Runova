import { ipcRenderer } from 'electron';
import type {
  DeployContainerProcessesInput,
  DeployKillProcessInput,
  DeployProcessEvidenceInput,
  DeployReviewProcessEvidenceInput,
  DeployStopProcessContainerInput,
  ProcessActionResult,
  ProcessEvidenceReport,
  ProcessTreeInfo,
} from '../shared/deployProcessWatchTypes';
import { IPC } from '../shared/ipcChannels';

/**
 * Suspicious processes (T038). A missing role comes back as `[core:forbidden]`; a refusal (the
 * process already ended, it is the container's main process...) comes back in `problems`.
 */
export function createDeployProcessWatch() {
  return {
    evidence: (input: DeployProcessEvidenceInput): Promise<ProcessEvidenceReport> =>
      ipcRenderer.invoke(IPC.deployProcessWatch.evidence, input),
    tree: (input: DeployContainerProcessesInput): Promise<ProcessTreeInfo> =>
      ipcRenderer.invoke(IPC.deployProcessWatch.tree, input),
    kill: (input: DeployKillProcessInput): Promise<ProcessActionResult> =>
      ipcRenderer.invoke(IPC.deployProcessWatch.kill, input),
    stop: (input: DeployStopProcessContainerInput): Promise<ProcessActionResult> =>
      ipcRenderer.invoke(IPC.deployProcessWatch.stop, input),
    review: (input: DeployReviewProcessEvidenceInput): Promise<ProcessEvidenceReport> =>
      ipcRenderer.invoke(IPC.deployProcessWatch.review, input),
  };
}
