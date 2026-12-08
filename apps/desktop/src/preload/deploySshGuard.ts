import { ipcRenderer } from 'electron';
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
} from '../shared/deploySshGuardTypes';
import { IPC } from '../shared/ipcChannels';

/**
 * A server's SSH guard (T031): wrong SSH passwords, the blocks at the firewall, and the settings;
 * and the sign-ins sshd accepted with their settings (T033). A
 * missing role comes back as `[core:forbidden]`; a missing step-up (auto-block) as
 * `[core:stepUpRequired]`: pass the password or a code.
 */
export function createDeploySshGuard() {
  return {
    attempts: (serverId: string): Promise<SshAttemptsInfo> =>
      ipcRenderer.invoke(IPC.deploySshGuard.attempts, serverId),
    blocks: (serverId: string): Promise<SshBlockInfo[]> =>
      ipcRenderer.invoke(IPC.deploySshGuard.blocks, serverId),
    block: (input: DeploySshBlockInput): Promise<BlockSshAddressResult> =>
      ipcRenderer.invoke(IPC.deploySshGuard.block, input),
    unblock: (input: DeploySshUnblockInput): Promise<string[]> =>
      ipcRenderer.invoke(IPC.deploySshGuard.unblock, input),
    /** Lets the address in and forgives its earlier blocks, so its next one is the first (T034). */
    forgive: (input: DeploySshUnblockInput): Promise<string[]> =>
      ipcRenderer.invoke(IPC.deploySshGuard.forgive, input),
    saveSettings: (input: DeploySshGuardSettingsInput): Promise<DeploySshGuardSaveResult> =>
      ipcRenderer.invoke(IPC.deploySshGuard.saveSettings, input),
    saveAutoBlock: (input: DeploySshAutoBlockInput): Promise<SshGuardSaveResult> =>
      ipcRenderer.invoke(IPC.deploySshGuard.saveAutoBlock, input),
    signIns: (input: DeploySshSignInsInput): Promise<SshSignInsInfo> =>
      ipcRenderer.invoke(IPC.deploySshGuard.signIns, input),
    saveSignInSettings: (input: DeploySshSignInSettingsInput): Promise<DeploySshSignInSaveResult> =>
      ipcRenderer.invoke(IPC.deploySshGuard.saveSignInSettings, input),
  };
}
