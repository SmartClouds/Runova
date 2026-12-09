import type { IpcMainInvokeEvent } from 'electron';
import { MAX_ADDRESS, SOURCE_ID } from '../../shared/deploy/blocklistValidation';
import type {
  DeployBlocklistCheckInput,
  DeployBlocklistKeyInput,
  DeployBlocklistProof,
  DeployBlocklistSourceInput,
} from '../../shared/deployBlocklistsTypes';
import { IPC } from '../../shared/ipcChannels';
import type { DeployBlocklists } from '../deploy/blocklists/service';
import { type DeployIpcRegistry, object, optionalText, serverId, text } from './deploy';

/**
 * Shared blocklists (T039). Main window only, and every argument checked here for its shape and
 * size; the core checks everything again, the role and the step-up included.
 */

export interface DeployBlocklistsHandlerDeps {
  ipc: DeployIpcRegistry;
  blocklists: Pick<
    DeployBlocklists,
    'list' | 'check' | 'enable' | 'disable' | 'saveKey' | 'refresh'
  >;
  /** True only for the main window's own frame. */
  guard: (event: IpcMainInvokeEvent) => boolean;
}

const MAX_PASSWORD = 1024;
const MAX_CODE = 16;
/** Room for spaces around a key; the service trims it and checks it again. */
const MAX_KEY_INPUT = 1024;

function sourceId(value: unknown): string {
  if (typeof value !== 'string' || !SOURCE_ID.test(value)) throw new Error('Pick a blocklist.');
  return value;
}

function proof(input: Record<string, unknown>): DeployBlocklistProof {
  const password = optionalText(input.password, MAX_PASSWORD, 'password');
  const totpCode = optionalText(input.totpCode, MAX_CODE, 'authenticator code');
  return { ...(password ? { password } : {}), ...(totpCode ? { totpCode } : {}) };
}

function sourceInput(value: unknown): DeployBlocklistSourceInput {
  const input = object(value, 'a blocklist');
  return {
    serverId: serverId(input.serverId),
    sourceId: sourceId(input.sourceId),
    ...proof(input),
  };
}

function keyInput(value: unknown): DeployBlocklistKeyInput {
  const input = object(value, 'an API key');
  if (typeof input.key !== 'string' || input.key.length > MAX_KEY_INPUT) {
    throw new Error('That is not an API key.');
  }
  return {
    serverId: serverId(input.serverId),
    sourceId: sourceId(input.sourceId),
    key: input.key,
    ...proof(input),
  };
}

function checkInput(value: unknown): DeployBlocklistCheckInput {
  const input = object(value, 'an address');
  return {
    serverId: serverId(input.serverId),
    address: text(input.address, MAX_ADDRESS * 2, 'address'),
  };
}

export function registerDeployBlocklistsHandlers(deps: DeployBlocklistsHandlerDeps): void {
  const { ipc, blocklists } = deps;
  const handle = (channel: string, run: (...args: unknown[]) => unknown) => {
    ipc.handle(channel, async (event, ...args) => {
      if (!deps.guard(event)) throw new Error('Deploy is only available in the main window.');
      return run(...args);
    });
  };

  handle(IPC.deployBlocklists.list, (id) => blocklists.list(serverId(id)));
  handle(IPC.deployBlocklists.check, (value) => blocklists.check(checkInput(value)));
  handle(IPC.deployBlocklists.enable, (value) => blocklists.enable(sourceInput(value)));
  handle(IPC.deployBlocklists.disable, (value) => blocklists.disable(sourceInput(value)));
  handle(IPC.deployBlocklists.saveKey, (value) => blocklists.saveKey(keyInput(value)));
  handle(IPC.deployBlocklists.refresh, (id) => blocklists.refresh(serverId(id)));
}
