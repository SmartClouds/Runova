import type { IpcMainInvokeEvent } from 'electron';
import {
  isServerChangeKind,
  MAX_ACCEPT,
  MAX_NOTE,
} from '../../shared/deploy/serverChangesValidation';
import type {
  DeployServerChangesAcceptInput,
  DeployServerChangesInput,
  DeployServerChangesUndoInput,
} from '../../shared/deployServerChangesTypes';
import { IPC } from '../../shared/ipcChannels';
import type { DeployServerChanges } from '../deploy/serverChanges/service';
import { type DeployIpcRegistry, object, serverId, stepUpInput } from './deploy';
import { bounded } from './deploySitesInput';

/**
 * The Server changes card (T037). Main window only, and every argument checked here for its shape
 * and size; the note is checked by the service with the form's rule, and the core checks
 * everything again, the role and the step-up included.
 */

export interface DeployServerChangesHandlerDeps {
  ipc: DeployIpcRegistry;
  changes: Pick<DeployServerChanges, 'report' | 'check' | 'accept' | 'undo'>;
  /** True only for the main window's own frame. */
  guard: (event: IpcMainInvokeEvent) => boolean;
}

function id(value: unknown, what: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    throw new Error(`That is not ${what}.`);
  }
  return value as number;
}

function reportInput(value: unknown): DeployServerChangesInput {
  const input = object(value, 'a server');
  if (input.kind !== undefined && !isServerChangeKind(input.kind)) {
    throw new Error('That is not a kind of change.');
  }
  if (input.all !== undefined && typeof input.all !== 'boolean') {
    throw new Error('That is not a choice of changes to show.');
  }
  return {
    serverId: serverId(input.serverId),
    ...(input.kind ? { kind: input.kind } : {}),
    ...(input.all ? { all: true } : {}),
    ...(input.beforeId !== undefined ? { beforeId: id(input.beforeId, 'a change') } : {}),
  };
}

function acceptInput(value: unknown): DeployServerChangesAcceptInput {
  const input = object(value, 'changes to accept');
  if (!Array.isArray(input.ids) || input.ids.length > MAX_ACCEPT) {
    throw new Error(`Give at most ${MAX_ACCEPT} changes.`);
  }
  // Room for spaces around it; the service trims and holds it to the core's limit.
  const note =
    input.note === undefined || input.note === null
      ? undefined
      : bounded(input.note, MAX_NOTE * 5, 'note', true);
  return {
    ...stepUpInput(value),
    ids: input.ids.map((item) => id(item, 'a change')),
    ...(note ? { note } : {}),
  };
}

function undoInput(value: unknown): DeployServerChangesUndoInput {
  const input = object(value, 'a change to undo');
  return { ...stepUpInput(value), id: id(input.id, 'a change') };
}

export function registerDeployServerChangesHandlers(deps: DeployServerChangesHandlerDeps): void {
  const { ipc, changes } = deps;
  const handle = (channel: string, run: (...args: unknown[]) => unknown) => {
    ipc.handle(channel, async (event, ...args) => {
      if (!deps.guard(event)) throw new Error('Deploy is only available in the main window.');
      return run(...args);
    });
  };

  handle(IPC.deployServerChanges.report, (value) => changes.report(reportInput(value)));
  handle(IPC.deployServerChanges.check, (value) => changes.check(reportInput(value)));
  handle(IPC.deployServerChanges.accept, (value) => changes.accept(acceptInput(value)));
  handle(IPC.deployServerChanges.undo, (value) => changes.undo(undoInput(value)));
}
