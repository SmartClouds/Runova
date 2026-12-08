import { ipcRenderer } from 'electron';
import type {
  AttackSummary,
  BlockAddressResult,
  BlockedAddressInfo,
  DeployAttackInput,
  DeployAttackListInput,
  DeployAttackResult,
  DeployAttackSettingsInput,
  DeployAutoBlockInput,
  DeployBlockInput,
  DeployTrafficDeleteInput,
  DeployTrafficDimensionInput,
  DeployTrafficGeolocationInput,
  DeployTrafficLiveEvent,
  DeployTrafficLiveWatchInput,
  DeployTrafficReportInput,
  DeployTrafficSaveResult,
  DeployTrafficSettingsInput,
  DeployTrapInput,
  DeployTrapRemoveInput,
  DeployTrapsInput,
  DeployUnblockInput,
  TrafficDimensionPage,
  TrafficGeolocationStatus,
  TrafficReport,
  TrafficStatus,
  TrapCheck,
  TrapSaveResult,
  TrapsInfo,
} from '../shared/deployTrafficTypes';
import { IPC } from '../shared/ipcChannels';

type Subscribe = <T>(channel: string, callback: (payload: T) => void) => () => void;

/**
 * A server's Traffic section (E109, E110): reports, the settings, attacks and blocking, live
 * visitors, and Cloudflare's visitor location. A missing role comes back as `[core:forbidden]`; a
 * missing step-up (deleting statistics, auto-block) as `[core:stepUpRequired]`: pass the password or
 * a code, as the Telegram calls do.
 */
export function createDeployTraffic(subscribe: Subscribe) {
  return {
    status: (serverId: string): Promise<TrafficStatus> =>
      ipcRenderer.invoke(IPC.deployTraffic.status, serverId),
    report: (input: DeployTrafficReportInput): Promise<TrafficReport> =>
      ipcRenderer.invoke(IPC.deployTraffic.report, input),
    dimension: (input: DeployTrafficDimensionInput): Promise<TrafficDimensionPage> =>
      ipcRenderer.invoke(IPC.deployTraffic.dimension, input),
    saveSettings: (input: DeployTrafficSettingsInput): Promise<DeployTrafficSaveResult> =>
      ipcRenderer.invoke(IPC.deployTraffic.saveSettings, input),
    deleteData: (input: DeployTrafficDeleteInput): Promise<TrafficStatus> =>
      ipcRenderer.invoke(IPC.deployTraffic.deleteData, input),
    attacks: (input: DeployAttackListInput): Promise<AttackSummary> =>
      ipcRenderer.invoke(IPC.deployTraffic.attacks, input),
    attack: (input: DeployAttackInput): Promise<DeployAttackResult> =>
      ipcRenderer.invoke(IPC.deployTraffic.attack, input),
    saveAttackSettings: (input: DeployAttackSettingsInput): Promise<DeployTrafficSaveResult> =>
      ipcRenderer.invoke(IPC.deployTraffic.saveAttackSettings, input),
    saveAutoBlock: (input: DeployAutoBlockInput): Promise<DeployTrafficSaveResult> =>
      ipcRenderer.invoke(IPC.deployTraffic.saveAutoBlock, input),
    blocked: (serverId: string): Promise<BlockedAddressInfo[]> =>
      ipcRenderer.invoke(IPC.deployTraffic.blocked, serverId),
    block: (input: DeployBlockInput): Promise<BlockAddressResult> =>
      ipcRenderer.invoke(IPC.deployTraffic.block, input),
    unblock: (input: DeployUnblockInput): Promise<void> =>
      ipcRenderer.invoke(IPC.deployTraffic.unblock, input),
    /** Lets the address in and forgives its earlier blocks, so its next one is the first (T034). */
    forgive: (input: DeployUnblockInput): Promise<void> =>
      ipcRenderer.invoke(IPC.deployTraffic.forgive, input),
    /** A site's trap paths, what they caught and the suggested ones it lacks (T035). */
    traps: (input: DeployTrapsInput): Promise<TrapsInfo> =>
      ipcRenderer.invoke(IPC.deployTraffic.traps, input),
    /** Whether the path can be a trap, with the real visitors it had over the last week. */
    checkTrap: (input: DeployTrapInput): Promise<TrapCheck> =>
      ipcRenderer.invoke(IPC.deployTraffic.checkTrap, input),
    addTrap: (input: DeployTrapInput): Promise<TrapSaveResult> =>
      ipcRenderer.invoke(IPC.deployTraffic.addTrap, input),
    addSuggestedTraps: (input: DeployTrapsInput): Promise<TrapSaveResult> =>
      ipcRenderer.invoke(IPC.deployTraffic.addSuggestedTraps, input),
    removeTrap: (input: DeployTrapRemoveInput): Promise<TrapSaveResult> =>
      ipcRenderer.invoke(IPC.deployTraffic.removeTrap, input),
    /** Starts live visitors for this window; readings arrive on onLive. */
    watchLive: (input: DeployTrafficLiveWatchInput): Promise<string> =>
      ipcRenderer.invoke(IPC.deployTraffic.watchLive, input),
    unwatchLive: (subscriptionId: string): Promise<boolean> =>
      ipcRenderer.invoke(IPC.deployTraffic.unwatchLive, subscriptionId),
    onLive: (callback: (event: DeployTrafficLiveEvent) => void): (() => void) =>
      subscribe(IPC.deployTraffic.onLive, callback),
    geolocation: (serverId: string): Promise<TrafficGeolocationStatus> =>
      ipcRenderer.invoke(IPC.deployTraffic.geolocation, serverId),
    turnOnGeolocation: (input: DeployTrafficGeolocationInput): Promise<TrafficGeolocationStatus> =>
      ipcRenderer.invoke(IPC.deployTraffic.turnOnGeolocation, input),
  };
}
