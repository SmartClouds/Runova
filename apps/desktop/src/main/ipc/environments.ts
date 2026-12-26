import {
  BrowserWindow,
  clipboard,
  dialog,
  type IpcMainInvokeEvent,
  ipcMain,
  type OpenDialogOptions,
} from 'electron';
import type {
  EnvImportPick,
  LinkEnvFileInput,
  SaveEnvCredentialInput,
  SaveEnvFileInput,
  SaveEnvironmentInput,
} from '../../shared/apiTypes';
import { IPC } from '../../shared/ipcChannels';
import {
  addOtherFiles,
  otherFileCopyPath,
  otherFilesFolder,
  removeOtherFile,
  replaceOtherFile,
  writeOtherFileCopy,
} from '../environments/otherFiles';
import {
  envCredentialSecret,
  envFileHistory,
  envLinkPathFor,
  importEnvFromFolder,
  inspectEnvLinkFile,
  linkEnvFile,
  listEnvironments,
  readEnvFile,
  readEnvFileVersion,
  removeEnvCredential,
  removeEnvFile,
  removeEnvironment,
  reorderEnvironments,
  restoreEnvFileVersion,
  revealEnvCredential,
  saveEnvCredential,
  saveEnvFile,
  saveEnvironment,
  scanEnvFolder,
  unlinkEnvFile,
  writeEnvToFolder,
} from '../environments/service';
import { store } from '../store';

/**
 * The Environments tab's side of a project's environments. The work lives in
 * environments/service.ts, which AI access calls too.
 */
export {
  type ResolvedEnvFile,
  type ResolvedProjectEnvironment,
  resolveProjectEnvironment,
  toPublicEnvironment,
} from '../environments/service';

/** The files picked in a dialog on top of the window that asked; none when it was cancelled. */
async function pickFiles(event: IpcMainInvokeEvent, options: OpenDialogOptions): Promise<string[]> {
  const win = BrowserWindow.fromWebContents(event.sender);
  const result = win
    ? await dialog.showOpenDialog(win, options)
    : await dialog.showOpenDialog(options);
  return result.canceled ? [] : result.filePaths;
}

export function registerEnvironmentHandlers(): void {
  ipcMain.handle(IPC.environments.list, (_event, projectId: string) => listEnvironments(projectId));
  ipcMain.handle(IPC.environments.save, (_event, input: SaveEnvironmentInput) =>
    saveEnvironment(input),
  );
  ipcMain.handle(IPC.environments.remove, (_event, id: string) => removeEnvironment(id));
  ipcMain.handle(IPC.environments.reorder, (_event, projectId: string, orderedIds: string[]) =>
    reorderEnvironments(projectId, orderedIds),
  );
  ipcMain.handle(IPC.environments.saveFile, (_event, input: SaveEnvFileInput) =>
    saveEnvFile(input),
  );
  ipcMain.handle(IPC.environments.removeFile, (_event, environmentId: string, fileId: string) =>
    removeEnvFile(environmentId, fileId),
  );
  ipcMain.handle(IPC.environments.readFile, (_event, environmentId: string, fileId: string) =>
    readEnvFile(environmentId, fileId),
  );
  // Copying happens here so the plaintext never has to pass through the renderer.
  ipcMain.handle(
    IPC.environments.copyFile,
    async (_event, environmentId: string, fileId: string): Promise<void> => {
      await clipboard.writeText(await readEnvFile(environmentId, fileId));
    },
  );
  ipcMain.handle(IPC.environments.fileHistory, (_event, environmentId: string, fileId: string) =>
    envFileHistory(environmentId, fileId),
  );
  ipcMain.handle(
    IPC.environments.readFileVersion,
    (_event, environmentId: string, fileId: string, versionId: string) =>
      readEnvFileVersion(environmentId, fileId, versionId),
  );
  ipcMain.handle(
    IPC.environments.restoreFileVersion,
    (_event, environmentId: string, fileId: string, versionId: string) =>
      restoreEnvFileVersion(environmentId, fileId, versionId),
  );
  ipcMain.handle(IPC.environments.saveCredential, (_event, input: SaveEnvCredentialInput) =>
    saveEnvCredential(input),
  );
  ipcMain.handle(
    IPC.environments.removeCredential,
    (_event, environmentId: string, credentialId: string) =>
      removeEnvCredential(environmentId, credentialId),
  );
  ipcMain.handle(
    IPC.environments.revealCredential,
    (_event, environmentId: string, credentialId: string) =>
      revealEnvCredential(environmentId, credentialId),
  );
  ipcMain.handle(
    IPC.environments.copyCredentialSecret,
    async (_event, environmentId: string, credentialId: string): Promise<void> => {
      await clipboard.writeText(await envCredentialSecret(environmentId, credentialId));
    },
  );
  ipcMain.handle(IPC.environments.scanFolder, (_event, projectId: string) =>
    scanEnvFolder(projectId),
  );
  ipcMain.handle(
    IPC.environments.importFromFolder,
    (_event, projectId: string, picks: EnvImportPick[]) => importEnvFromFolder(projectId, picks),
  );
  ipcMain.handle(
    IPC.environments.writeToFolder,
    (_event, environmentId: string, fileId: string, overwrite: boolean) =>
      writeEnvToFolder(environmentId, fileId, overwrite),
  );
  ipcMain.handle(IPC.environments.pickLinkFile, async (event, projectId: string) => {
    const project = (await store.getProjects()).find((p) => p.id === projectId);
    if (!project) throw new Error('That project no longer exists.');
    const options: OpenDialogOptions = {
      title: 'Link a file in this project',
      buttonLabel: 'Link',
      defaultPath: project.folderPath,
      // Env files start with a dot, which macOS and Linux hide by default.
      properties: ['openFile', 'showHiddenFiles'],
    };
    const [picked] = await pickFiles(event, options);
    return picked ? envLinkPathFor(projectId, picked) : null;
  });
  ipcMain.handle(
    IPC.environments.inspectLinkFile,
    (_event, environmentId: string, fileId: string, path: string) =>
      inspectEnvLinkFile(environmentId, fileId, path),
  );
  ipcMain.handle(IPC.environments.linkFile, (_event, input: LinkEnvFileInput) =>
    linkEnvFile(input),
  );
  ipcMain.handle(IPC.environments.unlinkFile, (_event, environmentId: string, fileId: string) =>
    unlinkEnvFile(environmentId, fileId),
  );
  ipcMain.handle(IPC.environments.addOtherFiles, async (event, environmentId: string) => {
    const paths = await pickFiles(event, {
      title: 'Add files to this environment',
      buttonLabel: 'Add',
      defaultPath: await otherFilesFolder(environmentId),
      properties: ['openFile', 'multiSelections', 'showHiddenFiles'],
    });
    return paths.length > 0 ? addOtherFiles(environmentId, paths) : null;
  });
  ipcMain.handle(
    IPC.environments.addOtherFilePaths,
    (_event, environmentId: string, paths: string[]) => addOtherFiles(environmentId, paths),
  );
  ipcMain.handle(
    IPC.environments.replaceOtherFile,
    async (event, environmentId: string, fileId: string) => {
      const [picked] = await pickFiles(event, {
        title: 'Replace with a newer file',
        buttonLabel: 'Replace',
        defaultPath: await otherFilesFolder(environmentId),
        properties: ['openFile', 'showHiddenFiles'],
      });
      return picked ? replaceOtherFile(environmentId, fileId, picked) : null;
    },
  );
  ipcMain.handle(
    IPC.environments.saveOtherFileCopy,
    async (event, environmentId: string, fileId: string) => {
      const options = {
        title: 'Save a copy',
        defaultPath: await otherFileCopyPath(environmentId, fileId),
      };
      const win = BrowserWindow.fromWebContents(event.sender);
      const result = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) return null;
      return writeOtherFileCopy(environmentId, fileId, result.filePath);
    },
  );
  ipcMain.handle(
    IPC.environments.removeOtherFile,
    (_event, environmentId: string, fileId: string) => removeOtherFile(environmentId, fileId),
  );
}
