import type { IpcMainInvokeEvent } from 'electron';
import type { SiteFileExpectItem } from '../../shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { MAX_EXPECT_ITEMS, MAX_EXPECT_REASON } from '../../shared/deploy/siteFilesValidation';
import type {
  DeploySiteFilePreviewInput,
  DeploySiteFilesExpectInput,
  DeploySiteFilesInput,
  DeploySiteFileUnexpectInput,
} from '../../shared/deploySiteFilesTypes';
import { IPC } from '../../shared/ipcChannels';
import type { DeploySiteFiles } from '../deploy/siteFiles/service';
import { type DeployIpcRegistry, object, serverId } from './deploy';
import { bounded, flag, oneOf, siteId } from './deploySitesInput';

/**
 * A website's changed files (T032). Main window only, and every argument checked here for its
 * shape and size; whether a path belongs to the site, and the reason, are checked by the service
 * with the form's rules and by the core again.
 */

export interface DeploySiteFilesHandlerDeps {
  ipc: DeployIpcRegistry;
  files: Pick<DeploySiteFiles, 'status' | 'check' | 'preview' | 'expect' | 'unexpect'>;
  /** True only for the main window's own frame. */
  guard: (event: IpcMainInvokeEvent) => boolean;
}

/** The core's own limit on a path. */
const MAX_PATH = 4096;
const MAX_CONTAINER = 255;
const SOURCES = ['disk', 'container'] as const;

function siteInput(value: unknown): DeploySiteFilesInput {
  const input = object(value, 'a website');
  return { serverId: serverId(input.serverId), siteId: siteId(input.siteId) };
}

function previewInput(value: unknown): DeploySiteFilePreviewInput {
  const input = object(value, 'a file to show');
  return {
    ...siteInput(value),
    source: oneOf(input.source, SOURCES, 'place'),
    path: bounded(input.path, MAX_PATH, 'path'),
    ...(input.container === undefined || input.container === null
      ? {}
      : { container: bounded(input.container, MAX_CONTAINER, 'container') }),
  };
}

function item(value: unknown): SiteFileExpectItem {
  const input = object(value, 'a path');
  return {
    source: oneOf(input.source, SOURCES, 'place'),
    path: bounded(input.path, MAX_PATH, 'path'),
    folder: flag(input.folder, 'a folder'),
  };
}

function expectInput(value: unknown): DeploySiteFilesExpectInput {
  const input = object(value, 'paths to mark');
  if (!Array.isArray(input.items) || input.items.length > MAX_EXPECT_ITEMS) {
    throw new Error(`Give at most ${MAX_EXPECT_ITEMS} paths.`);
  }
  return {
    ...siteInput(value),
    items: input.items.map(item),
    // Room for spaces around it; the service trims and holds it to the core's limit.
    reason: bounded(input.reason, MAX_EXPECT_REASON * 5, 'reason', true),
  };
}

function unexpectInput(value: unknown): DeploySiteFileUnexpectInput {
  const input = object(value, 'an expected path');
  const id = input.expectationId;
  if (!Number.isSafeInteger(id) || (id as number) < 1)
    throw new Error('That is not an expected path.');
  return { ...siteInput(value), expectationId: id as number };
}

export function registerDeploySiteFilesHandlers(deps: DeploySiteFilesHandlerDeps): void {
  const { ipc, files } = deps;
  const handle = (channel: string, run: (...args: unknown[]) => unknown) => {
    ipc.handle(channel, async (event, ...args) => {
      if (!deps.guard(event)) throw new Error('Deploy is only available in the main window.');
      return run(...args);
    });
  };

  handle(IPC.deploySiteFiles.status, (value) => files.status(siteInput(value)));
  handle(IPC.deploySiteFiles.check, (value) => files.check(siteInput(value)));
  handle(IPC.deploySiteFiles.preview, (value) => files.preview(previewInput(value)));
  handle(IPC.deploySiteFiles.expect, (value) => files.expect(expectInput(value)));
  handle(IPC.deploySiteFiles.unexpect, (value) => files.unexpect(unexpectInput(value)));
}
