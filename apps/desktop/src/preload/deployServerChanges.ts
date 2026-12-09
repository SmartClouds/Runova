import { ipcRenderer } from 'electron';
import type {
  DeployServerChangesAcceptInput,
  DeployServerChangesInput,
  DeployServerChangesUndoInput,
  ServerChangesActionResult,
  ServerChangesReport,
} from '../shared/deployServerChangesTypes';
import { IPC } from '../shared/ipcChannels';

/**
 * The Server changes card (T037). A missing role comes back as `[core:forbidden]`, a missing
 * step-up as `[core:stepUpRequired]`.
 */
export function createDeployServerChanges() {
  return {
    report: (input: DeployServerChangesInput): Promise<ServerChangesReport> =>
      ipcRenderer.invoke(IPC.deployServerChanges.report, input),
    check: (input: DeployServerChangesInput): Promise<ServerChangesReport> =>
      ipcRenderer.invoke(IPC.deployServerChanges.check, input),
    accept: (input: DeployServerChangesAcceptInput): Promise<ServerChangesActionResult> =>
      ipcRenderer.invoke(IPC.deployServerChanges.accept, input),
    undo: (input: DeployServerChangesUndoInput): Promise<ServerChangesActionResult> =>
      ipcRenderer.invoke(IPC.deployServerChanges.undo, input),
  };
}
