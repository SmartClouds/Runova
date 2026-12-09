import { ipcRenderer } from 'electron';
import type {
  BlocklistAddressCheck,
  BlocklistsInfo,
  BlocklistsResult,
  DeployBlocklistCheckInput,
  DeployBlocklistKeyInput,
  DeployBlocklistSourceInput,
} from '../shared/deployBlocklistsTypes';
import { IPC } from '../shared/ipcChannels';

/**
 * Shared blocklists (T039). A missing role comes back as `[core:forbidden]` and a missing step-up
 * as `[core:stepUpRequired]`; a refusal (no key saved yet...) comes back in `problems`.
 */
export function createDeployBlocklists() {
  return {
    list: (serverId: string): Promise<BlocklistsInfo> =>
      ipcRenderer.invoke(IPC.deployBlocklists.list, serverId),
    check: (input: DeployBlocklistCheckInput): Promise<BlocklistAddressCheck> =>
      ipcRenderer.invoke(IPC.deployBlocklists.check, input),
    enable: (input: DeployBlocklistSourceInput): Promise<BlocklistsResult> =>
      ipcRenderer.invoke(IPC.deployBlocklists.enable, input),
    disable: (input: DeployBlocklistSourceInput): Promise<BlocklistsResult> =>
      ipcRenderer.invoke(IPC.deployBlocklists.disable, input),
    saveKey: (input: DeployBlocklistKeyInput): Promise<BlocklistsResult> =>
      ipcRenderer.invoke(IPC.deployBlocklists.saveKey, input),
    refresh: (serverId: string): Promise<BlocklistsResult> =>
      ipcRenderer.invoke(IPC.deployBlocklists.refresh, serverId),
  };
}
