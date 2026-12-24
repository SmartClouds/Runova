import { ipcRenderer } from 'electron';
import { IPC } from '../shared/ipcChannels';
import type {
  SecureAccessNameCheck,
  SecureAccessNameInput,
  SecureAccessOffInput,
  SecureAccessPlan,
  SecureAccessRun,
  SecureAccessStartInput,
} from '../shared/secureAccessTypes';

/**
 * Secure access (E186): one name and one button for the domain, the tunnel and the firewall. The
 * run goes on in the main process; `onChanged` tells of each step. Starting and turning off may
 * need a step-up (`[core:stepUpRequired]`).
 */
export const secureAccess = {
  plan: (serverId: string): Promise<SecureAccessPlan> =>
    ipcRenderer.invoke(IPC.secureAccess.plan, serverId),
  check: (serverId: string): Promise<SecureAccessPlan> =>
    ipcRenderer.invoke(IPC.secureAccess.check, serverId),
  checkName: (input: SecureAccessNameInput): Promise<SecureAccessNameCheck> =>
    ipcRenderer.invoke(IPC.secureAccess.checkName, input),
  start: (input: SecureAccessStartInput): Promise<SecureAccessRun> =>
    ipcRenderer.invoke(IPC.secureAccess.start, input),
  turnOff: (input: SecureAccessOffInput): Promise<SecureAccessRun> =>
    ipcRenderer.invoke(IPC.secureAccess.turnOff, input),
  status: (serverId: string): Promise<SecureAccessRun | null> =>
    ipcRenderer.invoke(IPC.secureAccess.status, serverId),
  onChanged: (cb: (run: SecureAccessRun) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, run: SecureAccessRun) => cb(run);
    ipcRenderer.on(IPC.secureAccess.onChanged, listener);
    return () => {
      ipcRenderer.removeListener(IPC.secureAccess.onChanged, listener);
    };
  },
};
