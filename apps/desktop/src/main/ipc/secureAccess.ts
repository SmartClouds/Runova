import type { IpcMainInvokeEvent } from 'electron';
import { IPC } from '../../shared/ipcChannels';
import type {
  SecureAccessNameInput,
  SecureAccessSsh,
  SecureAccessStartInput,
} from '../../shared/secureAccessTypes';
import { labelProblem } from '../deploy/secureAccess/plan';
import type { SecureAccess } from '../deploy/secureAccess/service';
import { type DeployIpcRegistry, object, serverId, stepUpInput } from './deploy';

/**
 * Secure access channels (E186): what turning it on would do, starting and following the run,
 * and turning it off. Main window only, every argument checked here; the run and the core check
 * again what they are asked to do.
 */

export interface SecureAccessHandlerDeps {
  ipc: DeployIpcRegistry;
  access: Pick<SecureAccess, 'plan' | 'check' | 'checkName' | 'start' | 'turnOff' | 'status'>;
  /** True only for the main window's own frame. */
  guard: (event: IpcMainInvokeEvent) => boolean;
}

const ZONE_ID = /^[0-9a-f]{32}$/;
const SSH: ReadonlySet<unknown> = new Set<SecureAccessSsh>(['open', 'cloudflare', 'closed']);
const MAX_LABEL = 253;

function nameInput(value: unknown): SecureAccessNameInput {
  const input = object(value, 'a name for the server');
  if (typeof input.zoneId !== 'string' || !ZONE_ID.test(input.zoneId)) {
    throw new Error('That is not a domain in Cloudflare.');
  }
  if (typeof input.label !== 'string' || input.label.length > MAX_LABEL) {
    throw new Error('That name is too long.');
  }
  return {
    serverId: serverId(input.serverId),
    zoneId: input.zoneId,
    label: input.label.trim().toLowerCase(),
  };
}

export function startInput(value: unknown): SecureAccessStartInput {
  const input = object(value, 'the secure access settings');
  const name = nameInput(value);
  const problem = labelProblem(name.label);
  if (problem) throw new Error(problem);
  if (!SSH.has(input.ssh)) throw new Error('Choose what happens to SSH.');
  if (typeof input.acceptRisks !== 'boolean') {
    throw new Error('Say whether the ports may close all the same.');
  }
  return {
    ...stepUpInput(value),
    ...name,
    ssh: input.ssh as SecureAccessSsh,
    acceptRisks: input.acceptRisks,
  };
}

export function registerSecureAccessHandlers(deps: SecureAccessHandlerDeps): void {
  const { ipc, access } = deps;
  const handle = (channel: string, run: (...args: unknown[]) => unknown) => {
    ipc.handle(channel, async (event, ...args) => {
      if (!deps.guard(event)) throw new Error('Deploy is only available in the main window.');
      return run(...args);
    });
  };

  handle(IPC.secureAccess.plan, (id) => access.plan(serverId(id)));
  handle(IPC.secureAccess.check, (id) => access.check(serverId(id)));
  handle(IPC.secureAccess.checkName, (value) => access.checkName(nameInput(value)));
  handle(IPC.secureAccess.start, (value) => access.start(startInput(value)));
  handle(IPC.secureAccess.turnOff, (value) => access.turnOff(stepUpInput(value)));
  handle(IPC.secureAccess.status, (id) => access.status(serverId(id)));
}
