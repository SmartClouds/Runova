import type { IpcMainInvokeEvent } from 'electron';
import {
  CONTAINER_ID,
  CONTAINER_REF,
  MAX_NOTE,
  MAX_REVIEW,
} from '../../shared/deploy/processWatchValidation';
import type {
  DeployContainerProcessesInput,
  DeployKillProcessInput,
  DeployProcessEvidenceInput,
  DeployReviewProcessEvidenceInput,
  DeployStopProcessContainerInput,
} from '../../shared/deployProcessWatchTypes';
import { IPC } from '../../shared/ipcChannels';
import type { DeployProcessWatch } from '../deploy/processWatch/service';
import { type DeployIpcRegistry, object, serverId } from './deploy';
import { bounded } from './deploySitesInput';

/**
 * Suspicious processes (T038). Main window only, and every argument checked here for its shape
 * and size; the core checks everything again, the role included. A process is only ever named by
 * numbers (pid and start time) and a container by its full id, never by text a shell could read.
 */

export interface DeployProcessWatchHandlerDeps {
  ipc: DeployIpcRegistry;
  processes: Pick<DeployProcessWatch, 'evidence' | 'tree' | 'kill' | 'stop' | 'review'>;
  /** True only for the main window's own frame. */
  guard: (event: IpcMainInvokeEvent) => boolean;
}

/** The largest pid Linux hands out (PID_MAX_LIMIT). */
const MAX_PID = 4_194_304;

function whole(value: unknown, what: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) {
    throw new Error(`That is not ${what}.`);
  }
  return value as number;
}

function containerId(value: unknown): string {
  if (typeof value !== 'string' || !CONTAINER_ID.test(value)) {
    throw new Error('That is not a container id.');
  }
  return value;
}

function evidenceInput(value: unknown): DeployProcessEvidenceInput {
  const input = object(value, 'a server');
  if (input.all !== undefined && typeof input.all !== 'boolean') {
    throw new Error('That is not a choice of evidence to show.');
  }
  return {
    serverId: serverId(input.serverId),
    ...(input.id !== undefined ? { id: whole(input.id, 'a piece of evidence', 1) } : {}),
    ...(input.all ? { all: true } : {}),
  };
}

function treeInput(value: unknown): DeployContainerProcessesInput {
  const input = object(value, 'a container');
  if (
    input.container !== undefined &&
    (typeof input.container !== 'string' || !CONTAINER_REF.test(input.container))
  ) {
    throw new Error('That is not a container.');
  }
  return {
    serverId: serverId(input.serverId),
    ...(input.container ? { container: input.container as string } : {}),
  };
}

function killInput(value: unknown): DeployKillProcessInput {
  const input = object(value, 'a process to kill');
  return {
    serverId: serverId(input.serverId),
    ...(input.container !== undefined ? { container: containerId(input.container) } : {}),
    pid: whole(input.pid, 'a process id', 1, MAX_PID),
    startTicks: whole(input.startTicks, 'a start time', 0),
    ...(input.evidenceId !== undefined
      ? { evidenceId: whole(input.evidenceId, 'a piece of evidence', 1) }
      : {}),
  };
}

function stopInput(value: unknown): DeployStopProcessContainerInput {
  const input = object(value, 'a container to stop');
  return {
    serverId: serverId(input.serverId),
    container: containerId(input.container),
    ...(input.evidenceId !== undefined
      ? { evidenceId: whole(input.evidenceId, 'a piece of evidence', 1) }
      : {}),
  };
}

function reviewInput(value: unknown): DeployReviewProcessEvidenceInput {
  const input = object(value, 'evidence to mark reviewed');
  if (!Array.isArray(input.ids) || input.ids.length > MAX_REVIEW) {
    throw new Error(`Give at most ${MAX_REVIEW} pieces of evidence.`);
  }
  // Room for spaces around it; the service trims and holds it to the core's limit.
  const note =
    input.note === undefined || input.note === null
      ? undefined
      : bounded(input.note, MAX_NOTE * 5, 'note', true);
  return {
    serverId: serverId(input.serverId),
    ids: input.ids.map((item) => whole(item, 'a piece of evidence', 1)),
    ...(note ? { note } : {}),
  };
}

export function registerDeployProcessWatchHandlers(deps: DeployProcessWatchHandlerDeps): void {
  const { ipc, processes } = deps;
  const handle = (channel: string, run: (...args: unknown[]) => unknown) => {
    ipc.handle(channel, async (event, ...args) => {
      if (!deps.guard(event)) throw new Error('Deploy is only available in the main window.');
      return run(...args);
    });
  };

  handle(IPC.deployProcessWatch.evidence, (value) => processes.evidence(evidenceInput(value)));
  handle(IPC.deployProcessWatch.tree, (value) => processes.tree(treeInput(value)));
  handle(IPC.deployProcessWatch.kill, (value) => processes.kill(killInput(value)));
  handle(IPC.deployProcessWatch.stop, (value) => processes.stop(stopInput(value)));
  handle(IPC.deployProcessWatch.review, (value) => processes.review(reviewInput(value)));
}
