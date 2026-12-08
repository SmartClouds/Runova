import type { IpcMainInvokeEvent } from 'electron';
import type {
  DeploySshAutoBlockInput,
  DeploySshBlockInput,
  DeploySshGuardSettingsInput,
  DeploySshSignInSettingsInput,
  DeploySshSignInsInput,
  DeploySshUnblockInput,
} from '../../shared/deploySshGuardTypes';
import { IPC } from '../../shared/ipcChannels';
import type { DeploySshGuard } from '../deploy/sshGuard/service';
import { type DeployIpcRegistry, object, serverId, stepUpInput } from './deploy';
import { bounded, flag, oneOf } from './deploySitesInput';

/**
 * The SSH guard's channels (T031) and the sign-ins it reads (T033). Main window only, and every argument checked here for its shape
 * and size; whether an address is one, and whether a setting is in range, is checked by the service
 * with the form's rules, and by the core again.
 */

export interface DeploySshGuardHandlerDeps {
  ipc: DeployIpcRegistry;
  guardService: Pick<
    DeploySshGuard,
    | 'attempts'
    | 'blocks'
    | 'block'
    | 'unblock'
    | 'forgive'
    | 'saveSettings'
    | 'saveAutoBlock'
    | 'signIns'
    | 'saveSignInSettings'
  >;
  /** True only for the main window's own frame. */
  guard: (event: IpcMainInvokeEvent) => boolean;
}

const MAX_ADDRESS = 64;
const MAX_REASON = 200;
const BIG = 1_000_000;
/** More than the core keeps, so the service's own check can say how many it takes. */
const MAX_TRUSTED = 200;
const MAX_LISTED = 500;

function count(value: unknown, what: string, min: number, max: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) {
    throw new Error(`The ${what} must be a whole number from ${min} to ${max}.`);
  }
  return value as number;
}

function blockInput(value: unknown): DeploySshBlockInput {
  const input = object(value, 'an address to block');
  return {
    serverId: serverId(input.serverId),
    address: bounded(input.address, MAX_ADDRESS, 'address'),
    ...(input.minutes === undefined || input.minutes === null
      ? {}
      : { minutes: count(input.minutes, 'block length', 1, BIG) }),
    ...(input.reason === undefined || input.reason === null || input.reason === ''
      ? {}
      : { reason: bounded(input.reason, MAX_REASON, 'reason') }),
  };
}

function unblockInput(value: unknown): DeploySshUnblockInput {
  const input = object(value, 'a block to lift');
  return {
    serverId: serverId(input.serverId),
    blockId: count(input.blockId, 'block', 1, Number.MAX_SAFE_INTEGER),
  };
}

function settingsInput(value: unknown): DeploySshGuardSettingsInput {
  const input = object(value, 'SSH guard settings');
  const settings = object(input.settings, 'SSH guard settings');
  return {
    serverId: serverId(input.serverId),
    settings: {
      enabled: flag(settings.enabled, 'the SSH guard'),
      attempts: count(settings.attempts, 'number of wrong passwords', 0, BIG),
      windowMinutes: count(settings.windowMinutes, 'window', 0, BIG),
      blockMinutes: count(settings.blockMinutes, 'block length', 0, BIG),
    },
  };
}

function autoBlockInput(value: unknown): DeploySshAutoBlockInput {
  const input = object(value, 'auto-block');
  return { ...stepUpInput(value), autoBlock: flag(input.autoBlock, 'auto-block') };
}

function signInsInput(value: unknown): DeploySshSignInsInput {
  const input = object(value, 'sign-ins to read');
  return {
    serverId: serverId(input.serverId),
    ...(input.address === undefined || input.address === null || input.address === ''
      ? {}
      : { address: bounded(input.address, MAX_ADDRESS, 'address') }),
    ...(input.limit === undefined || input.limit === null
      ? {}
      : { limit: count(input.limit, 'number of sign-ins', 1, MAX_LISTED) }),
  };
}

function signInSettingsInput(value: unknown): DeploySshSignInSettingsInput {
  const input = object(value, 'SSH sign-in settings');
  const settings = object(input.settings, 'SSH sign-in settings');
  if (!Array.isArray(settings.trusted) || settings.trusted.length > MAX_TRUSTED) {
    throw new Error(`The trusted list must be a list of at most ${MAX_TRUSTED} entries.`);
  }
  return {
    ...stepUpInput(value),
    settings: {
      notify: oneOf(settings.notify, ['newPlaces', 'every', 'never'] as const, 'notice setting'),
      trusted: settings.trusted.map((entry) => bounded(entry, MAX_ADDRESS, 'trusted entry')),
      keepDays: count(settings.keepDays, 'number of days', 0, BIG),
    },
  };
}

/** The same checks for the phone's calls (T031). */
export const deploySshGuardInputs = { blockInput, unblockInput };

export function registerDeploySshGuardHandlers(deps: DeploySshGuardHandlerDeps): void {
  const { ipc, guardService } = deps;
  const handle = (channel: string, run: (...args: unknown[]) => unknown) => {
    ipc.handle(channel, async (event, ...args) => {
      if (!deps.guard(event)) throw new Error('Deploy is only available in the main window.');
      return run(...args);
    });
  };

  handle(IPC.deploySshGuard.attempts, (id) => guardService.attempts(serverId(id)));
  handle(IPC.deploySshGuard.blocks, (id) => guardService.blocks(serverId(id)));
  handle(IPC.deploySshGuard.block, (value) => guardService.block(blockInput(value)));
  handle(IPC.deploySshGuard.unblock, (value) => guardService.unblock(unblockInput(value)));
  handle(IPC.deploySshGuard.forgive, (value) => guardService.forgive(unblockInput(value)));
  handle(IPC.deploySshGuard.saveSettings, (value) =>
    guardService.saveSettings(settingsInput(value)),
  );
  handle(IPC.deploySshGuard.saveAutoBlock, (value) =>
    guardService.saveAutoBlock(autoBlockInput(value)),
  );
  handle(IPC.deploySshGuard.signIns, (value) => guardService.signIns(signInsInput(value)));
  handle(IPC.deploySshGuard.saveSignInSettings, (value) =>
    guardService.saveSignInSettings(signInSettingsInput(value)),
  );
}
