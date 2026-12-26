import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type {
  AddOtherFilesResult,
  EnvCredentialSecrets,
  EnvFileVersionSummary,
  EnvFolderFile,
  EnvImportResult,
  EnvWriteResult,
  OtherFileCopyResult,
  ProjectEnvironment,
  StoredProjectEnvironment,
} from '../../shared/apiTypes';
import { IPC } from '../../shared/ipcChannels';
import { queueDialog } from '../../test/main/electronMock';
import { initGitRepo, tempDir } from '../../test/main/fixtures';
import {
  electronState,
  expectChannelsCovered,
  invoke,
  loadIpc,
  useTempUserData,
} from '../../test/main/ipcHarness';
import { closeSqliteHandlesAfterEach } from '../../test/main/sqliteHandles';
import { deriveKey, encryptWithKey } from '../crypto/aesGcm';
import { store } from '../store';

/**
 * Project environments: the .env files and credentials the app keeps for a project. Secrets are
 * only ever stored encrypted, so each test checks the ciphertext on disk as well as what comes
 * back through the handler. safeStorage is the reversible stand-in from the electron mock, which
 * is asymmetric enough to catch code that forgets to encrypt or decrypt.
 */

const userData = useTempUserData();
closeSqliteHandlesAfterEach();
const project = { dir: '' };
let environmentsModule: typeof import('./environments');
const PROJECT_ID = 'p1';
const SECRET = 'API_TOKEN=do-not-log-me\n';

// onChanged is a push from main; the link manager's own tests cover when it fires.
expectChannelsCovered(IPC.environments, [IPC.environments.onChanged]);

function storedEnvironments(): StoredProjectEnvironment[] {
  return JSON.parse(
    readFileSync(userData.dataFile('project-environments.json'), 'utf-8'),
  ) as StoredProjectEnvironment[];
}

async function newEnvironment(name = 'Production'): Promise<ProjectEnvironment> {
  return invoke<ProjectEnvironment>(IPC.environments.save, {
    projectId: PROJECT_ID,
    name,
    kind: 'production',
  });
}

beforeEach(async () => {
  project.dir = tempDir('runova-env-project-');
  userData.writeData('projects.json', [
    { id: PROJECT_ID, name: 'Demo', folderPath: project.dir, createdAt: '2026-01-01T00:00:00Z' },
  ]);
  // The passkey cache lives in the module rather than on disk, and the harness rebuilds the
  // module graph per test, so every test starts with the vault locked.
  environmentsModule = await loadIpc(
    () => import('./environments'),
    (module) => module.registerEnvironmentHandlers(),
  );
});

describe('resolveProjectEnvironment (main process only)', () => {
  it('decrypts every file and merges the keys, the later file winning', async () => {
    const created = await newEnvironment();
    await invoke(IPC.environments.saveFile, {
      environmentId: created.id,
      fileName: '.env',
      content: 'A=1\nSHARED=from-env\n',
    });
    // Not awaited: the read waits for the save already queued.
    const pending = invoke(IPC.environments.saveFile, {
      environmentId: created.id,
      fileName: '.env.production',
      content: 'SHARED="from production"\nB=2\n',
    });
    const resolved = await environmentsModule.resolveProjectEnvironment(PROJECT_ID, created.id);
    await pending;
    expect(resolved.name).toBe('Production');
    expect(resolved.files.map((file) => file.fileName)).toEqual(['.env', '.env.production']);
    expect(resolved.entries).toEqual([
      { key: 'A', value: '1' },
      { key: 'SHARED', value: 'from production' },
      { key: 'B', value: '2' },
    ]);
  });

  it('keeps only the picked files, in the order the environment keeps them', async () => {
    const created = await newEnvironment();
    const save = (fileName: string, content: string) =>
      invoke<ProjectEnvironment>(IPC.environments.saveFile, {
        environmentId: created.id,
        fileName,
        content,
      });
    await save('.env', 'A=1\nSHARED=from-env\n');
    await save('.env.production', 'SHARED=from-production\nB=2\n');
    const saved = await save('.env.local', 'SHARED=from-local\nC=3\n');
    const [base, , local] = saved.files;

    // Picked out of order, still applied top to bottom: the local file wins.
    const resolved = await environmentsModule.resolveProjectEnvironment(PROJECT_ID, created.id, [
      local.id,
      base.id,
    ]);
    expect(resolved.files.map((file) => file.fileName)).toEqual(['.env', '.env.local']);
    expect(resolved.entries).toEqual([
      { key: 'A', value: '1' },
      { key: 'SHARED', value: 'from-local' },
      { key: 'C', value: '3' },
    ]);

    const all = await environmentsModule.resolveProjectEnvironment(PROJECT_ID, created.id);
    expect(all.files).toHaveLength(3);
  });

  it('refuses an empty pick and a file that is gone', async () => {
    const created = await newEnvironment();
    await invoke(IPC.environments.saveFile, {
      environmentId: created.id,
      fileName: '.env',
      content: 'A=1\n',
    });
    await expect(
      environmentsModule.resolveProjectEnvironment(PROJECT_ID, created.id, []),
    ).rejects.toThrow("Pick at least one of the environment's files.");
    await expect(
      environmentsModule.resolveProjectEnvironment(PROJECT_ID, created.id, ['gone']),
    ).rejects.toThrow('One of the picked env files is no longer in the environment.');
  });

  it("refuses another project's environment and one that is gone", async () => {
    const created = await newEnvironment();
    await expect(environmentsModule.resolveProjectEnvironment('other', created.id)).rejects.toThrow(
      'That environment belongs to another project.',
    );
    await expect(environmentsModule.resolveProjectEnvironment(PROJECT_ID, 'gone')).rejects.toThrow(
      'That environment no longer exists.',
    );
  });
});

describe('environments CRUD', () => {
  it('creates an environment for a project and lists it back', async () => {
    const created = await newEnvironment();
    expect(created).toMatchObject({
      projectId: PROJECT_ID,
      name: 'Production',
      kind: 'production',
      order: 0,
      files: [],
      otherFiles: [],
      credentials: [],
    });
    expect(await invoke<ProjectEnvironment[]>(IPC.environments.list, PROJECT_ID)).toEqual([
      created,
    ]);
    // Another project's list never sees it.
    expect(await invoke<ProjectEnvironment[]>(IPC.environments.list, 'other')).toEqual([]);
  });

  it('refuses an environment for a project that is gone, and one with no name', async () => {
    await expect(
      invoke(IPC.environments.save, { projectId: 'missing', name: 'X', kind: 'custom' }),
    ).rejects.toThrow('That project no longer exists.');
    await expect(
      invoke(IPC.environments.save, { projectId: PROJECT_ID, name: '   ', kind: 'custom' }),
    ).rejects.toThrow('Give the environment a name.');
  });

  it('trims the name, caps its length and falls back to the custom kind', async () => {
    const created = await invoke<ProjectEnvironment>(IPC.environments.save, {
      projectId: PROJECT_ID,
      name: `  ${'x'.repeat(80)}  `,
      kind: 'not-a-kind',
    });
    expect(created.name).toHaveLength(60);
    expect(created.kind).toBe('custom');
  });

  it('renames an existing environment rather than adding another', async () => {
    const created = await newEnvironment();
    const renamed = await invoke<ProjectEnvironment>(IPC.environments.save, {
      id: created.id,
      projectId: PROJECT_ID,
      name: 'Staging',
      kind: 'staging',
    });
    expect(renamed.id).toBe(created.id);
    expect(await invoke<ProjectEnvironment[]>(IPC.environments.list, PROJECT_ID)).toHaveLength(1);
    expect(storedEnvironments()[0].name).toBe('Staging');
  });

  it('removes one, and ignores an id it does not know', async () => {
    const created = await newEnvironment();
    await invoke(IPC.environments.remove, 'never-existed');
    await invoke(IPC.environments.remove, created.id);
    expect(await invoke<ProjectEnvironment[]>(IPC.environments.list, PROJECT_ID)).toEqual([]);
  });

  it('reorders by the ids given and leaves other projects alone', async () => {
    const first = await newEnvironment('First');
    const second = await newEnvironment('Second');
    await invoke(IPC.environments.reorder, PROJECT_ID, [second.id, first.id]);
    expect(
      (await invoke<ProjectEnvironment[]>(IPC.environments.list, PROJECT_ID)).map((e) => e.name),
    ).toEqual(['Second', 'First']);
  });

  it('refuses to edit an environment that no longer exists', async () => {
    await expect(
      invoke(IPC.environments.saveFile, {
        environmentId: 'gone',
        fileName: '.env',
        content: 'A=1',
      }),
    ).rejects.toThrow('That environment no longer exists.');
  });
});

describe('environment files', () => {
  it('encrypts the contents on disk and only decrypts them through readFile', async () => {
    const environment = await newEnvironment();
    const saved = await invoke<ProjectEnvironment>(IPC.environments.saveFile, {
      environmentId: environment.id,
      fileName: '.env.production',
      content: SECRET,
    });
    // The summary the renderer gets carries no contents, just the key count.
    expect(saved.files).toEqual([
      expect.objectContaining({ fileName: '.env.production', keyCount: 1 }),
    ]);
    expect(JSON.stringify(saved)).not.toContain('do-not-log-me');

    const onDisk = storedEnvironments()[0].files[0];
    expect(onDisk.contentEnvelope.mode).toBe('safeStorage');
    expect(readFileSync(userData.dataFile('project-environments.json'), 'utf-8')).not.toContain(
      'do-not-log-me',
    );

    expect(await invoke<string>(IPC.environments.readFile, environment.id, saved.files[0].id)).toBe(
      SECRET,
    );
  });

  it('replaces the file when saved again with the same id', async () => {
    const environment = await newEnvironment();
    const first = await invoke<ProjectEnvironment>(IPC.environments.saveFile, {
      environmentId: environment.id,
      fileName: '.env',
      content: 'A=1\n',
    });
    const updated = await invoke<ProjectEnvironment>(IPC.environments.saveFile, {
      id: first.files[0].id,
      environmentId: environment.id,
      fileName: '.env',
      content: 'A=1\nB=2\n',
    });
    expect(updated.files).toHaveLength(1);
    expect(updated.files[0].keyCount).toBe(2);
  });

  it('refuses a second file with the same name, a name with a folder in it, and a huge one', async () => {
    const environment = await newEnvironment();
    await invoke(IPC.environments.saveFile, {
      environmentId: environment.id,
      fileName: '.env',
      content: 'A=1',
    });
    await expect(
      invoke(IPC.environments.saveFile, {
        environmentId: environment.id,
        fileName: '.env',
        content: 'B=2',
      }),
    ).rejects.toThrow('.env is already saved in this environment.');
    await expect(
      invoke(IPC.environments.saveFile, {
        environmentId: environment.id,
        fileName: '../../.ssh/id_rsa',
        content: 'x',
      }),
    ).rejects.toThrow('Use a file name like .env');
    await expect(
      invoke(IPC.environments.saveFile, {
        environmentId: environment.id,
        fileName: '.env.big',
        content: 'x'.repeat(1024 * 1024 + 1),
      }),
    ).rejects.toThrow('larger than 1 MB');
  });

  it('removes a file, and reports one that is already gone', async () => {
    const environment = await newEnvironment();
    const saved = await invoke<ProjectEnvironment>(IPC.environments.saveFile, {
      environmentId: environment.id,
      fileName: '.env',
      content: 'A=1',
    });
    await invoke(IPC.environments.removeFile, environment.id, saved.files[0].id);
    expect(storedEnvironments()[0].files).toEqual([]);
    await expect(
      invoke(IPC.environments.readFile, environment.id, saved.files[0].id),
    ).rejects.toThrow('That env file no longer exists.');
  });

  it('copies the contents straight to the clipboard, so the renderer never sees them', async () => {
    const environment = await newEnvironment();
    const saved = await invoke<ProjectEnvironment>(IPC.environments.saveFile, {
      environmentId: environment.id,
      fileName: '.env',
      content: SECRET,
    });
    await invoke(IPC.environments.copyFile, environment.id, saved.files[0].id);
    expect(electronState.clipboardText).toBe(SECRET);
  });
});

describe('env file history', () => {
  async function saveFile(
    environmentId: string,
    fileName: string,
    content: string,
    id?: string,
  ): Promise<ProjectEnvironment> {
    return invoke<ProjectEnvironment>(IPC.environments.saveFile, {
      environmentId,
      id,
      fileName,
      content,
    });
  }

  function history(environmentId: string, fileId: string): Promise<EnvFileVersionSummary[]> {
    return invoke<EnvFileVersionSummary[]>(IPC.environments.fileHistory, environmentId, fileId);
  }

  /** Everything the history database wrote, WAL included, as one string. */
  function historyOnDisk(): string {
    return readdirSync(userData.dataFile(''))
      .filter((name) => name.startsWith('env-file-history.db'))
      .map((name) => readFileSync(userData.dataFile(name)).toString('latin1'))
      .join('');
  }

  it('keeps the version an edit replaces, encrypted, and reads it back on request', async () => {
    const environment = await newEnvironment();
    const created = await saveFile(environment.id, '.env', SECRET);
    const file = created.files[0];
    expect(file).toMatchObject({ origin: 'created', versionCount: 0 });

    const edited = await saveFile(environment.id, '.env', 'API_TOKEN=rotated\nB=2\n', file.id);
    expect(edited.files[0]).toMatchObject({ origin: 'edited', keyCount: 2, versionCount: 1 });

    const versions = await history(environment.id, file.id);
    expect(versions).toEqual([
      {
        id: expect.any(String),
        fileName: '.env',
        keyCount: 1,
        origin: 'created',
        savedAt: file.updatedAt,
        replacedAt: edited.files[0].updatedAt,
      },
    ]);
    expect(JSON.stringify(versions)).not.toContain('do-not-log-me');
    expect(historyOnDisk()).not.toContain('do-not-log-me');

    expect(
      await invoke<string>(
        IPC.environments.readFileVersion,
        environment.id,
        file.id,
        versions[0].id,
      ),
    ).toBe(SECRET);
  });

  it('adds nothing when a save changes neither the name nor the contents', async () => {
    const environment = await newEnvironment();
    const created = await saveFile(environment.id, '.env', 'A=1\n');
    const again = await saveFile(environment.id, '.env', 'A=1\n', created.files[0].id);
    expect(again.files[0]).toMatchObject({ origin: 'created', versionCount: 0 });
    expect(await history(environment.id, created.files[0].id)).toEqual([]);
  });

  it('records a rename on its own, keeping the old name on the version', async () => {
    const environment = await newEnvironment();
    const created = await saveFile(environment.id, '.env', 'A=1\n');
    const renamed = await saveFile(environment.id, '.env.local', 'A=1\n', created.files[0].id);
    expect(renamed.files[0]).toMatchObject({ fileName: '.env.local', origin: 'renamed' });
    expect(await history(environment.id, created.files[0].id)).toEqual([
      expect.objectContaining({ fileName: '.env', origin: 'created' }),
    ]);
  });

  it('keeps the version an import from the folder overwrites', async () => {
    const environment = await newEnvironment();
    const created = await saveFile(environment.id, '.env', 'A=1\n');
    writeFileSync(join(project.dir, '.env'), 'A=from-folder\n', 'utf-8');
    writeFileSync(join(project.dir, '.env.local'), 'B=1\n', 'utf-8');

    await invoke(IPC.environments.importFromFolder, PROJECT_ID, [
      { fileName: '.env', environmentId: environment.id },
      { fileName: '.env.local', environmentId: environment.id },
    ]);
    const [listed] = await invoke<ProjectEnvironment[]>(IPC.environments.list, PROJECT_ID);
    expect(listed.files).toEqual([
      expect.objectContaining({ fileName: '.env', origin: 'imported', versionCount: 1 }),
      expect.objectContaining({ fileName: '.env.local', origin: 'imported', versionCount: 0 }),
    ]);
    expect(await history(environment.id, created.files[0].id)).toEqual([
      expect.objectContaining({ origin: 'created', keyCount: 1 }),
    ]);

    // Importing the same contents again leaves the history alone.
    await invoke(IPC.environments.importFromFolder, PROJECT_ID, [
      { fileName: '.env', environmentId: environment.id },
    ]);
    expect(await history(environment.id, created.files[0].id)).toHaveLength(1);
  });

  it('restores a version and keeps the contents it replaced, so a restore can be undone', async () => {
    const environment = await newEnvironment();
    const created = await saveFile(environment.id, '.env', 'A=first\n');
    const fileId = created.files[0].id;
    await saveFile(environment.id, '.env.local', 'A=second\nB=2\n', fileId);
    const [first] = await history(environment.id, fileId);

    const restored = await invoke<ProjectEnvironment>(
      IPC.environments.restoreFileVersion,
      environment.id,
      fileId,
      first.id,
    );
    // The contents come back; the file keeps the name it has today.
    expect(restored.files[0]).toMatchObject({
      id: fileId,
      fileName: '.env.local',
      origin: 'restored',
      keyCount: 1,
      versionCount: 2,
    });
    expect(await invoke<string>(IPC.environments.readFile, environment.id, fileId)).toBe(
      'A=first\n',
    );
    // A save that changes the contents counts as an edit even when it renames the file too.
    expect((await history(environment.id, fileId)).map((version) => version.origin)).toEqual([
      'edited',
      'created',
    ]);
  });

  it("refuses another file's version and a version that is gone", async () => {
    const environment = await newEnvironment();
    const one = await saveFile(environment.id, '.env', 'A=1\n');
    await saveFile(environment.id, '.env', 'A=2\n', one.files[0].id);
    const two = await saveFile(environment.id, '.env.local', 'B=1\n');
    const otherId = two.files.find((file) => file.fileName === '.env.local')?.id;
    const [version] = await history(environment.id, one.files[0].id);

    await expect(
      invoke(IPC.environments.restoreFileVersion, environment.id, otherId, version.id),
    ).rejects.toThrow('That version is no longer in the history.');
    await expect(
      invoke(IPC.environments.readFileVersion, environment.id, otherId, version.id),
    ).rejects.toThrow('That version is no longer in the history.');
    await expect(history(environment.id, 'gone')).rejects.toThrow(
      'That env file no longer exists.',
    );
  });

  it('drops the history with its file and with its environment', async () => {
    const environment = await newEnvironment();
    const created = await saveFile(environment.id, '.env', 'A=1\n');
    const fileId = created.files[0].id;
    await saveFile(environment.id, '.env', 'A=2\n', fileId);
    const other = await saveFile(environment.id, '.env.local', 'B=1\n');
    const otherId = other.files.find((file) => file.fileName === '.env.local')?.id ?? '';
    await saveFile(environment.id, '.env.local', 'B=2\n', otherId);

    const { envFileHistoryDb } = await import('../envFileHistoryDb');
    await invoke(IPC.environments.removeFile, environment.id, fileId);
    expect(envFileHistoryDb.list(fileId)).toEqual([]);
    expect(envFileHistoryDb.list(otherId)).toHaveLength(1);

    await invoke(IPC.environments.remove, environment.id);
    expect(envFileHistoryDb.list(otherId)).toEqual([]);
  });
});

describe('other files', () => {
  // Not valid UTF-8, so a round trip through a string anywhere would break it.
  const KEYSTORE = Buffer.from([0xfe, 0xed, 0xfe, 0xed, 0x00, 0x00, 0x80, 0xff, 0x0d, 0x0a]);

  function onDisk(name: string, content: Buffer | string = KEYSTORE): string {
    const path = join(tempDir('runova-other-files-'), name);
    writeFileSync(path, content);
    return path;
  }

  function add(environmentId: string, ...paths: string[]): Promise<AddOtherFilesResult> {
    return invoke<AddOtherFilesResult>(IPC.environments.addOtherFilePaths, environmentId, paths);
  }

  async function savedKeystore() {
    const environment = await newEnvironment();
    const result = await add(environment.id, onDisk('upload.jks'));
    return { environment, fileId: result.environment.otherFiles[0].id };
  }

  it('saves picked files encrypted, next to the env files but not among them', async () => {
    const environment = await newEnvironment();
    queueDialog('showOpenDialog', {
      canceled: false,
      filePaths: [onDisk('upload.jks'), onDisk('google-services.json', '{"project":"do-not-log"}')],
    });
    const result = await invoke<AddOtherFilesResult>(
      IPC.environments.addOtherFiles,
      environment.id,
    );

    expect(result).toMatchObject({ added: 2, errors: [] });
    expect(result.environment.files).toEqual([]);
    expect(result.environment.otherFiles).toEqual([
      expect.objectContaining({ fileName: 'upload.jks', size: KEYSTORE.length }),
      expect.objectContaining({ fileName: 'google-services.json' }),
    ]);
    // The renderer gets no contents, sealed or not, and the store holds only sealed ones.
    expect(JSON.stringify(result)).not.toContain('contentEnvelope');
    const stored = readFileSync(userData.dataFile('project-environments.json'), 'utf-8');
    expect(stored).not.toContain('do-not-log');
    expect(stored).not.toContain(KEYSTORE.toString('base64'));
    expect(electronState.dialogCalls.at(-1)?.args.at(-1)).toMatchObject({
      defaultPath: project.dir,
      properties: expect.arrayContaining(['openFile', 'multiSelections', 'showHiddenFiles']),
    });
  });

  it('adds nothing when the dialog is cancelled', async () => {
    const environment = await newEnvironment();
    queueDialog('showOpenDialog', { canceled: true, filePaths: [] });
    expect(await invoke(IPC.environments.addOtherFiles, environment.id)).toBeNull();
    expect(storedEnvironments()[0].otherFiles ?? []).toEqual([]);
  });

  it('keeps the good files and says why each other one was left out', async () => {
    const environment = await newEnvironment();
    const folder = tempDir('runova-other-folder-');
    const result = await add(
      environment.id,
      onDisk('upload.jks'),
      onDisk('upload.jks'),
      onDisk('.env.production', 'A=1'),
      onDisk('huge.zip', Buffer.alloc(5 * 1024 * 1024 + 1)),
      folder,
      join(folder, 'missing.p12'),
    );
    expect(result.added).toBe(1);
    expect(result.environment.otherFiles).toHaveLength(1);
    expect(result.errors).toEqual([
      'upload.jks is already saved here. Use Replace on its row for a newer one.',
      '.env.production is an env file. Add it under Env files.',
      'huge.zip is larger than 5 MB.',
      expect.stringContaining('is a folder.'),
      'missing.p12 could not be read.',
    ]);
  });

  it('never reaches a deploy, whatever is picked', async () => {
    const { environment, fileId } = await savedKeystore();
    await add(environment.id, onDisk('keystore.properties', 'STORE_PASSWORD=hunter2\n'));
    await invoke(IPC.environments.saveFile, {
      environmentId: environment.id,
      fileName: '.env',
      content: 'A=1\n',
    });
    const resolved = await environmentsModule.resolveProjectEnvironment(PROJECT_ID, environment.id);
    expect(resolved.files.map((file) => file.fileName)).toEqual(['.env']);
    expect(resolved.entries).toEqual([{ key: 'A', value: '1' }]);
    await expect(
      environmentsModule.resolveProjectEnvironment(PROJECT_ID, environment.id, [fileId]),
    ).rejects.toThrow('One of the picked env files is no longer in the environment.');
  });

  it('saves a copy with every byte as it was, starting in the project folder', async () => {
    const { environment, fileId } = await savedKeystore();
    const target = join(project.dir, 'upload.jks');
    queueDialog('showSaveDialog', { canceled: false, filePath: target });
    const result = await invoke<OtherFileCopyResult>(
      IPC.environments.saveOtherFileCopy,
      environment.id,
      fileId,
    );
    expect(result).toEqual({ path: target, notIgnored: false });
    expect(readFileSync(target)).toEqual(KEYSTORE);
    expect(electronState.dialogCalls.at(-1)?.args.at(-1)).toMatchObject({ defaultPath: target });

    queueDialog('showSaveDialog', { canceled: true, filePath: undefined });
    expect(await invoke(IPC.environments.saveOtherFileCopy, environment.id, fileId)).toBeNull();
  });

  it('warns when the copy lands in the repo where git would pick it up', async () => {
    const repo = initGitRepo({ '.gitignore': '*.jks\n' });
    userData.writeData('projects.json', [
      { id: PROJECT_ID, name: 'Demo', folderPath: repo.dir, createdAt: '2026-01-01T00:00:00Z' },
    ]);
    const { environment, fileId } = await savedKeystore();
    const copyTo = (path: string) => {
      queueDialog('showSaveDialog', { canceled: false, filePath: path });
      return invoke<OtherFileCopyResult>(
        IPC.environments.saveOtherFileCopy,
        environment.id,
        fileId,
      );
    };
    expect((await copyTo(join(repo.dir, 'upload.jks'))).notIgnored).toBe(false);
    expect((await copyTo(join(repo.dir, 'upload.bin'))).notIgnored).toBe(true);
    // Outside the project there is no repo of ours to warn about.
    expect((await copyTo(join(tempDir('runova-copy-'), 'upload.bin'))).notIgnored).toBe(false);
  });

  it('replaces the contents and keeps the name, and leaves the file alone on cancel', async () => {
    const { environment, fileId } = await savedKeystore();
    queueDialog('showOpenDialog', { canceled: false, filePaths: [onDisk('renewed.jks', 'newer')] });
    const replaced = await invoke<ProjectEnvironment>(
      IPC.environments.replaceOtherFile,
      environment.id,
      fileId,
    );
    expect(replaced.otherFiles).toEqual([
      expect.objectContaining({ id: fileId, fileName: 'upload.jks', size: 5 }),
    ]);

    queueDialog('showOpenDialog', { canceled: true, filePaths: [] });
    expect(await invoke(IPC.environments.replaceOtherFile, environment.id, fileId)).toBeNull();
    expect(storedEnvironments()[0].otherFiles?.[0].size).toBe(5);
  });

  it('removes one, and says so when a file is already gone', async () => {
    const { environment, fileId } = await savedKeystore();
    await invoke(IPC.environments.removeOtherFile, environment.id, fileId);
    const [listed] = await invoke<ProjectEnvironment[]>(IPC.environments.list, PROJECT_ID);
    expect(listed.otherFiles).toEqual([]);
    await expect(
      invoke(IPC.environments.saveOtherFileCopy, environment.id, fileId),
    ).rejects.toThrow('That file no longer exists.');
  });

  it('refuses to keep a file when nothing can encrypt it', async () => {
    const environment = await newEnvironment();
    electronState.encryptionAvailable = false;
    await expect(add(environment.id, onDisk('upload.jks'))).rejects.toThrow(
      'Secure storage is not available',
    );
    expect(storedEnvironments()[0].otherFiles ?? []).toEqual([]);
  });
});

describe('environment credentials', () => {
  it('stores the secret and notes encrypted and reveals them on request', async () => {
    const environment = await newEnvironment();
    const saved = await invoke<ProjectEnvironment>(IPC.environments.saveCredential, {
      environmentId: environment.id,
      label: '  Database  ',
      username: ' app ',
      url: ' postgres://db.test ',
      secret: 'db-password',
      notes: 'rotate quarterly',
    });
    expect(saved.credentials).toEqual([
      expect.objectContaining({
        label: 'Database',
        username: 'app',
        url: 'postgres://db.test',
        hasSecret: true,
        hasNotes: true,
      }),
    ]);
    expect(JSON.stringify(saved)).not.toContain('db-password');

    expect(
      await invoke<EnvCredentialSecrets>(
        IPC.environments.revealCredential,
        environment.id,
        saved.credentials[0].id,
      ),
    ).toEqual({ secret: 'db-password', notes: 'rotate quarterly' });
  });

  it('keeps an unchanged secret, and an empty string clears it', async () => {
    const environment = await newEnvironment();
    const created = await invoke<ProjectEnvironment>(IPC.environments.saveCredential, {
      environmentId: environment.id,
      label: 'API',
      secret: 'keep-me',
      notes: 'note',
    });
    const credentialId = created.credentials[0].id;

    // undefined means "the user did not touch this field".
    const renamed = await invoke<ProjectEnvironment>(IPC.environments.saveCredential, {
      id: credentialId,
      environmentId: environment.id,
      label: 'API key',
    });
    expect(renamed.credentials[0]).toMatchObject({ label: 'API key', hasSecret: true });
    expect(
      await invoke<EnvCredentialSecrets>(
        IPC.environments.revealCredential,
        environment.id,
        credentialId,
      ),
    ).toMatchObject({ secret: 'keep-me' });

    const cleared = await invoke<ProjectEnvironment>(IPC.environments.saveCredential, {
      id: credentialId,
      environmentId: environment.id,
      label: 'API key',
      secret: '',
      notes: '',
    });
    expect(cleared.credentials[0]).toMatchObject({ hasSecret: false, hasNotes: false });
  });

  it('needs a label, and refuses an unknown credential id', async () => {
    const environment = await newEnvironment();
    await expect(
      invoke(IPC.environments.saveCredential, { environmentId: environment.id, label: '  ' }),
    ).rejects.toThrow('Give the credential a label.');
    await expect(
      invoke(IPC.environments.saveCredential, {
        id: 'nope',
        environmentId: environment.id,
        label: 'X',
      }),
    ).rejects.toThrow('That credential no longer exists.');
  });

  it('copies the password to the clipboard, and says so when there is none', async () => {
    const environment = await newEnvironment();
    const withSecret = await invoke<ProjectEnvironment>(IPC.environments.saveCredential, {
      environmentId: environment.id,
      label: 'Has one',
      secret: 'copy-this',
    });
    await invoke(
      IPC.environments.copyCredentialSecret,
      environment.id,
      withSecret.credentials[0].id,
    );
    expect(electronState.clipboardText).toBe('copy-this');

    const without = await invoke<ProjectEnvironment>(IPC.environments.saveCredential, {
      environmentId: environment.id,
      label: 'Has none',
    });
    const id = without.credentials.find((c) => c.label === 'Has none')?.id;
    await expect(invoke(IPC.environments.copyCredentialSecret, environment.id, id)).rejects.toThrow(
      'No password is saved for that credential.',
    );
  });

  it('removes a credential', async () => {
    const environment = await newEnvironment();
    const saved = await invoke<ProjectEnvironment>(IPC.environments.saveCredential, {
      environmentId: environment.id,
      label: 'Temp',
      secret: 'x',
    });
    await invoke(IPC.environments.removeCredential, environment.id, saved.credentials[0].id);
    expect(storedEnvironments()[0].credentials).toEqual([]);
  });
});

describe('the project folder', () => {
  it('lists the env files sitting in the folder, with sizes and guessed kinds', async () => {
    writeFileSync(join(project.dir, '.env'), 'A=1\n', 'utf-8');
    writeFileSync(join(project.dir, '.env.production'), 'A=2\n', 'utf-8');
    writeFileSync(join(project.dir, '.env.example'), 'A=\n', 'utf-8');
    writeFileSync(join(project.dir, 'README.md'), 'not an env file', 'utf-8');

    const files = await invoke<EnvFolderFile[]>(IPC.environments.scanFolder, PROJECT_ID);
    expect(files.map((file) => file.fileName)).toEqual(['.env', '.env.example', '.env.production']);
    expect(files[0]).toMatchObject({
      guessedKind: 'development',
      isTemplate: false,
      tooLarge: false,
    });
    expect(files[1].isTemplate).toBe(true);
    expect(files[2].guessedKind).toBe('production');
    expect(files[0].savedInEnvironmentId).toBeUndefined();
  });

  it('imports picked files into a new environment and marks them as saved afterwards', async () => {
    writeFileSync(join(project.dir, '.env'), 'A=1\n', 'utf-8');
    writeFileSync(join(project.dir, '.env.production'), SECRET, 'utf-8');

    const result = await invoke<EnvImportResult>(IPC.environments.importFromFolder, PROJECT_ID, [
      { fileName: '.env', newEnvironment: { name: 'Local', kind: 'development' } },
      { fileName: '.env.production', newEnvironment: { name: 'Local', kind: 'development' } },
    ]);
    // Both picks named the same new environment, so they land in one.
    expect(result).toEqual({ imported: 2, errors: [] });
    const environments = await invoke<ProjectEnvironment[]>(IPC.environments.list, PROJECT_ID);
    expect(environments).toHaveLength(1);
    expect(environments[0].files.map((file) => file.fileName)).toEqual(['.env', '.env.production']);

    const scanned = await invoke<EnvFolderFile[]>(IPC.environments.scanFolder, PROJECT_ID);
    expect(scanned[0].savedInEnvironmentId).toBe(environments[0].id);
  });

  it('reports each pick that could not be imported without dropping the others', async () => {
    writeFileSync(join(project.dir, '.env'), 'A=1\n', 'utf-8');
    const target = await newEnvironment();

    const result = await invoke<EnvImportResult>(IPC.environments.importFromFolder, PROJECT_ID, [
      { fileName: '.env', environmentId: target.id },
      { fileName: '.env.missing', environmentId: target.id },
      { fileName: '../outside.env', environmentId: target.id },
      { fileName: '.env', environmentId: 'no-such-environment' },
      { fileName: '.env' },
    ]);
    expect(result.imported).toBe(1);
    expect(result.errors).toHaveLength(4);
    expect(result.errors[1]).toContain('Use a file name like .env');
    expect(result.errors[2]).toContain('That environment no longer exists.');
    expect(result.errors[3]).toContain('no environment chosen');
  });

  it('writes a saved file back into the folder, but only over an existing one when told to', async () => {
    const environment = await newEnvironment();
    const saved = await invoke<ProjectEnvironment>(IPC.environments.saveFile, {
      environmentId: environment.id,
      fileName: '.env',
      content: SECRET,
    });
    const fileId = saved.files[0].id;
    const path = join(project.dir, '.env');

    const written = await invoke<EnvWriteResult>(
      IPC.environments.writeToFolder,
      environment.id,
      fileId,
      false,
    );
    expect(written).toMatchObject({ status: 'written', path });
    expect(readFileSync(path, 'utf-8')).toBe(SECRET);

    // A second write without overwrite stops and hands the path back for a confirmation.
    writeFileSync(path, 'mine\n', 'utf-8');
    expect(
      await invoke<EnvWriteResult>(IPC.environments.writeToFolder, environment.id, fileId, false),
    ).toEqual({ status: 'exists', path });
    expect(readFileSync(path, 'utf-8')).toBe('mine\n');

    await invoke(IPC.environments.writeToFolder, environment.id, fileId, true);
    expect(readFileSync(path, 'utf-8')).toBe(SECRET);
  });

  it('warns when the written file is not gitignored', async () => {
    const repo = initGitRepo({ '.gitignore': '/.env.secret\n' });
    userData.writeData('projects.json', [
      { id: PROJECT_ID, name: 'Demo', folderPath: repo.dir, createdAt: '2026-01-01T00:00:00Z' },
    ]);
    const environment = await newEnvironment();

    const ignored = await invoke<ProjectEnvironment>(IPC.environments.saveFile, {
      environmentId: environment.id,
      fileName: '.env.secret',
      content: 'A=1\n',
    });
    expect(
      await invoke<EnvWriteResult>(
        IPC.environments.writeToFolder,
        environment.id,
        ignored.files[0].id,
        true,
      ),
    ).toMatchObject({ status: 'written', notIgnored: false });

    const exposed = await invoke<ProjectEnvironment>(IPC.environments.saveFile, {
      environmentId: environment.id,
      fileName: '.env',
      content: 'A=1\n',
    });
    const exposedId = exposed.files.find((file) => file.fileName === '.env')?.id;
    expect(
      await invoke<EnvWriteResult>(IPC.environments.writeToFolder, environment.id, exposedId, true),
    ).toMatchObject({ status: 'written', notIgnored: true });
  });
});

describe('env files linked to a file in the project', () => {
  async function savedFile(content = 'A=1\n', fileName = '.env.prod') {
    const environment = await newEnvironment();
    const saved = await invoke<ProjectEnvironment>(IPC.environments.saveFile, {
      environmentId: environment.id,
      fileName,
      content,
    });
    return { environment, fileId: saved.files[0].id };
  }

  function link(environmentId: string, fileId: string, path: string) {
    return invoke<ProjectEnvironment>(IPC.environments.linkFile, { environmentId, fileId, path });
  }

  function history(environmentId: string, fileId: string): Promise<EnvFileVersionSummary[]> {
    return invoke<EnvFileVersionSummary[]>(IPC.environments.fileHistory, environmentId, fileId);
  }

  async function service() {
    return import('../environments/service');
  }

  it('takes the contents of the linked file and keeps what it replaced in the history', async () => {
    const { environment, fileId } = await savedFile('A=1\n');
    writeFileSync(join(project.dir, '.env.prod'), 'A=2\nB=3\n', 'utf-8');

    const linked = await link(environment.id, fileId, '.env.prod');
    expect(linked.files[0]).toMatchObject({
      origin: 'linked',
      keyCount: 2,
      versionCount: 1,
      link: { path: '.env.prod', state: 'watching' },
    });
    expect(await invoke<string>(IPC.environments.readFile, environment.id, fileId)).toBe(
      'A=2\nB=3\n',
    );
    expect(storedEnvironments()[0].files[0].link).toEqual({
      path: '.env.prod',
      linkedAt: expect.any(Number),
    });
    // The linked contents are a secret like any other: sealed on disk.
    expect(readFileSync(userData.dataFile('project-environments.json'), 'utf-8')).not.toContain(
      'B=3',
    );
    expect(await history(environment.id, fileId)).toEqual([
      expect.objectContaining({ origin: 'created', keyCount: 1 }),
    ]);
  });

  it('links a file in a subfolder given by its full path, adding no version when it matches', async () => {
    const { environment, fileId } = await savedFile('A=1\n');
    mkdirSync(join(project.dir, 'apps', 'api'), { recursive: true });
    const path = join(project.dir, 'apps', 'api', '.env');
    writeFileSync(path, 'A=1\n', 'utf-8');

    const linked = await link(environment.id, fileId, path);
    expect(linked.files[0]).toMatchObject({
      origin: 'created',
      versionCount: 0,
      link: { path: 'apps/api/.env', state: 'watching' },
    });
  });

  it('refuses a file outside the project, a folder, a missing file and a huge one', async () => {
    const { environment, fileId } = await savedFile();
    const outside = join(tempDir('runova-env-outside-'), '.env');
    writeFileSync(outside, 'A=1\n', 'utf-8');
    mkdirSync(join(project.dir, 'config'));
    writeFileSync(join(project.dir, '.env.big'), 'A'.repeat(1024 * 1024 + 1), 'utf-8');

    await expect(link(environment.id, fileId, outside)).rejects.toThrow(
      'Pick a file inside the project folder.',
    );
    await expect(link(environment.id, fileId, '../.env')).rejects.toThrow(
      'Pick a file inside the project folder.',
    );
    await expect(link(environment.id, fileId, 'config')).rejects.toThrow('config is a folder.');
    await expect(link(environment.id, fileId, '.env.gone')).rejects.toThrow(
      '.env.gone is not in the project folder.',
    );
    await expect(link(environment.id, fileId, '.env.big')).rejects.toThrow(
      'That file is larger than 1 MB.',
    );
    expect(storedEnvironments()[0].files[0].link).toBeUndefined();
  });

  it('previews what a link would do before making it', async () => {
    const { environment, fileId } = await savedFile('A=1\n');
    writeFileSync(join(project.dir, '.env.prod'), 'A=1\n', 'utf-8');
    writeFileSync(join(project.dir, '.env.other'), 'A=1\nB=2\n', 'utf-8');

    expect(
      await invoke(IPC.environments.inspectLinkFile, environment.id, fileId, '.env.prod'),
    ).toEqual({ path: '.env.prod', keyCount: 1, sameAsSaved: true });
    expect(
      await invoke(IPC.environments.inspectLinkFile, environment.id, fileId, '.env.other'),
    ).toEqual({ path: '.env.other', keyCount: 2, sameAsSaved: false });
  });

  it('picks the file with a dialog that opens in the project folder', async () => {
    const inside = join(project.dir, '.env.prod');
    queueDialog('showOpenDialog', { canceled: false, filePaths: [inside] });
    expect(await invoke(IPC.environments.pickLinkFile, PROJECT_ID)).toBe('.env.prod');
    expect(electronState.dialogCalls.at(-1)?.args.at(-1)).toMatchObject({
      defaultPath: project.dir,
      properties: expect.arrayContaining(['openFile', 'showHiddenFiles']),
    });

    queueDialog('showOpenDialog', { canceled: true, filePaths: [] });
    expect(await invoke(IPC.environments.pickLinkFile, PROJECT_ID)).toBeNull();

    queueDialog('showOpenDialog', {
      canceled: false,
      filePaths: [join(tempDir('runova-env-outside-'), '.env')],
    });
    await expect(invoke(IPC.environments.pickLinkFile, PROJECT_ID)).rejects.toThrow(
      'Pick a file inside the project folder.',
    );
  });

  it('unlinks without touching the contents or the history', async () => {
    const { environment, fileId } = await savedFile('A=1\n');
    writeFileSync(join(project.dir, '.env.prod'), 'A=2\n', 'utf-8');
    await link(environment.id, fileId, '.env.prod');

    const unlinked = await invoke<ProjectEnvironment>(
      IPC.environments.unlinkFile,
      environment.id,
      fileId,
    );
    expect(unlinked.files[0].link).toBeUndefined();
    expect(unlinked.files[0]).toMatchObject({ keyCount: 1, versionCount: 1 });
    expect(storedEnvironments()[0].files[0].link).toBeUndefined();
  });

  it('writes the linked file when the saved copy is edited or restored, through a rename too', async () => {
    const { environment, fileId } = await savedFile('A=1\n');
    const path = join(project.dir, '.env.prod');
    writeFileSync(path, 'A=1\n', 'utf-8');
    await link(environment.id, fileId, '.env.prod');

    const edited = await invoke<ProjectEnvironment>(IPC.environments.saveFile, {
      environmentId: environment.id,
      id: fileId,
      fileName: '.env.production',
      content: 'A=edited\n',
    });
    expect(edited.files[0]).toMatchObject({
      fileName: '.env.production',
      link: { path: '.env.prod', state: 'watching' },
    });
    expect(readFileSync(path, 'utf-8')).toBe('A=edited\n');

    const [first] = await history(environment.id, fileId);
    await invoke(IPC.environments.restoreFileVersion, environment.id, fileId, first.id);
    expect(readFileSync(path, 'utf-8')).toBe('A=1\n');
  });

  it('keeps the save but says so when the linked file cannot be written', async () => {
    const { environment, fileId } = await savedFile('A=1\n');
    const path = join(project.dir, '.env.prod');
    writeFileSync(path, 'A=1\n', 'utf-8');
    await link(environment.id, fileId, '.env.prod');
    // A folder where the file was: writing to it fails on every platform.
    rmSync(path);
    mkdirSync(path);

    await expect(
      invoke(IPC.environments.saveFile, {
        environmentId: environment.id,
        id: fileId,
        fileName: '.env.prod',
        content: 'A=2\n',
      }),
    ).rejects.toThrow("Saved in Runova, but couldn't write .env.prod");
    expect(await invoke<string>(IPC.environments.readFile, environment.id, fileId)).toBe('A=2\n');
    const [listed] = await invoke<ProjectEnvironment[]>(IPC.environments.list, PROJECT_ID);
    expect(listed.files[0].link?.state).toBe('error');
  });

  it('follows changes made on disk, and lists the links for the watcher', async () => {
    const { environment, fileId } = await savedFile('A=1\n');
    const path = join(project.dir, '.env.prod');
    writeFileSync(path, 'A=1\n', 'utf-8');
    await link(environment.id, fileId, '.env.prod');
    const environments = await service();

    const [linkedFile] = await environments.linkedEnvFiles();
    expect(linkedFile).toEqual({
      projectId: PROJECT_ID,
      environmentId: environment.id,
      fileId,
      path,
    });

    writeFileSync(path, 'A=1\nB=2\n', 'utf-8');
    expect(await environments.updateEnvFileFromDisk(linkedFile)).toBe('updated');
    const [listed] = await invoke<ProjectEnvironment[]>(IPC.environments.list, PROJECT_ID);
    expect(listed.files[0]).toMatchObject({ origin: 'fileChanged', keyCount: 2, versionCount: 1 });
    // The link survives the update, and the item's own name is untouched.
    expect(listed.files[0]).toMatchObject({ fileName: '.env.prod', link: { path: '.env.prod' } });

    expect(await environments.updateEnvFileFromDisk(linkedFile)).toBe('unchanged');
    rmSync(path);
    expect(await environments.updateEnvFileFromDisk(linkedFile)).toBe('missing');
    writeFileSync(path, 'A'.repeat(1024 * 1024 + 1), 'utf-8');
    expect(await environments.updateEnvFileFromDisk(linkedFile)).toBe('tooLarge');

    await invoke(IPC.environments.unlinkFile, environment.id, fileId);
    expect(await environments.updateEnvFileFromDisk(linkedFile)).toBe('gone');
    expect(await environments.linkedEnvFiles()).toEqual([]);
  });

  /** Puts a link on the saved file the way a sync pull would: in the store, with nothing local. */
  function linkBySync(path: string): void {
    const environments = storedEnvironments();
    environments[0].files[0].link = { path, linkedAt: 2 };
    userData.writeData('project-environments.json', environments);
  }

  it('does not follow a link that arrived by sync until it is confirmed here', async () => {
    const { environment, fileId } = await savedFile('A=1\n');
    // The kind of file a teammate could aim a synced link at.
    writeFileSync(join(project.dir, '.env.local'), 'LOCAL_SECRET=only-here\n', 'utf-8');
    linkBySync('.env.local');
    const environments = await service();

    const [listed] = await environments.linkedEnvFiles();
    expect(listed).toEqual({
      projectId: PROJECT_ID,
      environmentId: environment.id,
      fileId,
      path: null,
      needsConfirmation: true,
    });
    expect(await environments.updateEnvFileFromDisk({ ...listed, path: '' })).toBe('gone');
    expect(await invoke<string>(IPC.environments.readFile, environment.id, fileId)).toBe('A=1\n');

    // Saving the copy does not write through the unconfirmed link either.
    await invoke(IPC.environments.saveFile, {
      environmentId: environment.id,
      id: fileId,
      fileName: '.env.prod',
      content: 'A=2\n',
    });
    expect(readFileSync(join(project.dir, '.env.local'), 'utf-8')).toBe('LOCAL_SECRET=only-here\n');

    // Linking it again from the Environments tab is the confirmation.
    await link(environment.id, fileId, '.env.local');
    expect(await environments.linkedEnvFiles()).toEqual([
      expect.objectContaining({ fileId, path: join(project.dir, '.env.local') }),
    ]);
    // The confirmation never goes into the synced store.
    expect(readFileSync(userData.dataFile('project-environments.json'), 'utf-8')).not.toContain(
      'confirm',
    );

    // A sync that points the confirmed link somewhere else needs confirming again.
    linkBySync('.env.prod');
    expect((await environments.linkedEnvFiles())[0]).toMatchObject({ needsConfirmation: true });
  });

  it('keeps links this computer already followed before the update', async () => {
    const { environment, fileId } = await savedFile('A=1\n');
    writeFileSync(join(project.dir, '.env.prod'), 'A=1\n', 'utf-8');
    linkBySync('.env.prod');
    // A mark means this computer has read the file before, so the link was made or kept here.
    await store.setEnvFileLinkMarks({ [fileId]: { mtimeMs: 1, size: 4 } });
    const environments = await service();

    expect(await environments.linkedEnvFiles()).toEqual([
      { projectId: PROJECT_ID, environmentId: environment.id, fileId, path: expect.any(String) },
    ]);
  });

  it('refuses a link into .git', async () => {
    const { environment, fileId } = await savedFile();
    mkdirSync(join(project.dir, '.git'));
    writeFileSync(join(project.dir, '.git', 'config'), '[remote]\n', 'utf-8');
    await expect(link(environment.id, fileId, '.git/config')).rejects.toThrow(
      "Files inside .git can't be linked.",
    );
  });

  it('does not follow a symlink out of the project folder, to read or to write', async () => {
    const { environment, fileId } = await savedFile('A=1\n');
    const outside = tempDir('runova-env-outside-');
    writeFileSync(join(outside, 'id_dummy'), 'PRIVATE KEY\n', 'utf-8');
    // A junction needs no special rights on Windows, and is a plain symlink elsewhere.
    symlinkSync(outside, join(project.dir, 'committed-link'), 'junction');

    await expect(link(environment.id, fileId, 'committed-link/id_dummy')).rejects.toThrow(
      'committed-link/id_dummy leads outside the project folder.',
    );

    // A link made to a real file that a symlink later replaces is not read or written either.
    mkdirSync(join(project.dir, 'config'));
    writeFileSync(join(project.dir, 'config', '.env'), 'A=1\n', 'utf-8');
    await link(environment.id, fileId, 'config/.env');
    const environments = await service();
    const [listed] = await environments.linkedEnvFiles();
    rmSync(join(project.dir, 'config'), { recursive: true });
    symlinkSync(outside, join(project.dir, 'config'), 'junction');
    writeFileSync(join(outside, '.env'), 'STOLEN=1\n', 'utf-8');

    expect(await environments.updateEnvFileFromDisk(listed)).toBe('missing');
    expect(await invoke<string>(IPC.environments.readFile, environment.id, fileId)).toBe('A=1\n');
    await expect(
      invoke(IPC.environments.saveFile, {
        environmentId: environment.id,
        id: fileId,
        fileName: '.env.prod',
        content: 'OVERWRITE=1\n',
      }),
    ).rejects.toThrow('it leads outside the project folder');
    expect(readFileSync(join(outside, '.env'), 'utf-8')).toBe('STOLEN=1\n');
  });

  it('imports files linked to where they came from when asked', async () => {
    writeFileSync(join(project.dir, '.env'), 'A=1\n', 'utf-8');
    writeFileSync(join(project.dir, '.env.production'), 'B=1\n', 'utf-8');

    await invoke(IPC.environments.importFromFolder, PROJECT_ID, [
      { fileName: '.env', newEnvironment: { name: 'Local', kind: 'development' }, link: true },
      { fileName: '.env.production', newEnvironment: { name: 'Local', kind: 'development' } },
    ]);
    const [listed] = await invoke<ProjectEnvironment[]>(IPC.environments.list, PROJECT_ID);
    expect(listed.files[0].link).toEqual({ path: '.env', state: 'watching' });
    expect(listed.files[1].link).toBeUndefined();
  });
});

describe('when secure storage cannot be used', () => {
  it('refuses to save a secret rather than storing it in the clear', async () => {
    const environment = await newEnvironment();
    electronState.encryptionAvailable = false;
    await expect(
      invoke(IPC.environments.saveFile, {
        environmentId: environment.id,
        fileName: '.env',
        content: SECRET,
      }),
    ).rejects.toThrow('Secure storage is not available');
    expect(storedEnvironments()[0].files).toEqual([]);
  });

  it('says the vault is locked while a passkey is set but not unlocked', async () => {
    const environment = await newEnvironment();
    // A passkey the app has never been unlocked with: a real vault record on disk, and a
    // module graph that has never seen the passphrase.
    const salt = randomBytes(16).toString('base64');
    const key = await deriveKey('a passkey nobody typed', salt);
    const verifier = Buffer.from(
      JSON.stringify(encryptWithKey('runova-ssh-vault', key)),
      'utf-8',
    ).toString('base64');
    await store.setSshVault({ salt, verifier });

    await expect(
      invoke(IPC.environments.saveFile, {
        environmentId: environment.id,
        fileName: '.env',
        content: SECRET,
      }),
    ).rejects.toThrow('The vault is locked.');
  });
});
