import { randomUUID } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { isEnvFileName, isOtherFileName, MAX_OTHER_FILE_BYTES } from '@runova/core';
import type {
  AddOtherFilesResult,
  OtherFileCopyResult,
  ProjectEnvironment,
  StoredEnvOtherFile,
  StoredProjectEnvironment,
} from '../../shared/apiTypes';
import { gitOrNull, isGitRepo } from '../git/plumbing';
import { decryptSecret, encryptSecret } from '../ssh/vault';
import {
  findEnvironment,
  leavesFolder,
  mutateEnvironments,
  readEnvironment,
  requireProject,
  toPublicEnvironment,
} from './service';

/**
 * An environment's other files: keystores, certificates, service account keys and the like. They
 * sit in a list of their own, apart from the env files, so nothing that works with env files (a
 * deploy, a link, AI access) ever comes across one. Their bytes are kept as base64 inside the
 * envelope, and they stay on this computer: sync leaves the list out (core's sync/policy.ts), a
 * password protected backup carries it.
 */

function findOtherFile(environment: StoredProjectEnvironment, fileId: string): StoredEnvOtherFile {
  const file = environment.otherFiles?.find((one) => one.id === fileId);
  if (!file) throw new Error('That file no longer exists.');
  return file;
}

/** The file's bytes, or an error fit to show. */
async function readPicked(path: string): Promise<Buffer> {
  const name = basename(path);
  const info = await stat(path).catch(() => null);
  if (!info) throw new Error(`${name} could not be read.`);
  if (info.isDirectory()) throw new Error(`${name} is a folder. Zip it first, or add its files.`);
  if (!info.isFile()) throw new Error(`${name} is not a file.`);
  if (info.size > MAX_OTHER_FILE_BYTES) throw new Error(`${name} is larger than 5 MB.`);
  try {
    return await readFile(path);
  } catch {
    throw new Error(`${name} could not be read.`);
  }
}

function assertOtherFileName(name: string): void {
  if (isEnvFileName(name)) throw new Error(`${name} is an env file. Add it under Env files.`);
  if (!isOtherFileName(name)) {
    throw new Error(`${name} has a name that can't be used on every system. Rename it first.`);
  }
}

function seal(bytes: Buffer): Promise<StoredEnvOtherFile['contentEnvelope']> {
  return encryptSecret(bytes.toString('base64'));
}

/** Saves what it can of `paths`; a file that won't do is named in `errors`, with the reason. */
export function addOtherFiles(
  environmentId: string,
  paths: readonly string[],
): Promise<AddOtherFilesResult> {
  return mutateEnvironments(async (environments) => {
    const environment = findEnvironment(environments, environmentId);
    const files = [...(environment.otherFiles ?? [])];
    const errors: string[] = [];
    let added = 0;
    for (const path of paths) {
      const fileName = basename(path);
      let bytes: Buffer;
      try {
        assertOtherFileName(fileName);
        // Two names that differ only in case are one file on Windows and macOS.
        if (files.some((one) => one.fileName.toLowerCase() === fileName.toLowerCase())) {
          throw new Error(
            `${fileName} is already saved here. Use Replace on its row for a newer one.`,
          );
        }
        bytes = await readPicked(path);
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
        continue;
      }
      // Outside the catch: a locked vault stops everything, it isn't this one file's problem.
      const contentEnvelope = await seal(bytes);
      files.push({
        id: randomUUID(),
        fileName,
        size: bytes.length,
        updatedAt: Date.now(),
        contentEnvelope,
      });
      added++;
    }
    if (added > 0) {
      environment.otherFiles = files;
      environment.updatedAt = Date.now();
    }
    return { environment: toPublicEnvironment(environment), added, errors };
  });
}

/** Takes the contents of the file at `path`. The saved name stays, so nothing that expects it breaks. */
export function replaceOtherFile(
  environmentId: string,
  fileId: string,
  path: string,
): Promise<ProjectEnvironment> {
  return mutateEnvironments(async (environments) => {
    const environment = findEnvironment(environments, environmentId);
    const file = findOtherFile(environment, fileId);
    const bytes = await readPicked(path);
    file.contentEnvelope = await seal(bytes);
    file.size = bytes.length;
    file.updatedAt = Date.now();
    environment.updatedAt = file.updatedAt;
    return toPublicEnvironment(environment);
  });
}

export function removeOtherFile(environmentId: string, fileId: string): Promise<void> {
  return mutateEnvironments((environments) => {
    const environment = findEnvironment(environments, environmentId);
    environment.otherFiles = (environment.otherFiles ?? []).filter((one) => one.id !== fileId);
    environment.updatedAt = Date.now();
  });
}

/** Where dialogs for this environment open: its project folder, when it has one here. */
export async function otherFilesFolder(environmentId: string): Promise<string | undefined> {
  const environment = await readEnvironment(environmentId);
  return (await requireProject(environment.projectId)).folderPath || undefined;
}

/** The path a save dialog suggests for a copy: the project folder, under the saved name. */
export async function otherFileCopyPath(environmentId: string, fileId: string): Promise<string> {
  const { fileName } = findOtherFile(await readEnvironment(environmentId), fileId);
  const folder = await otherFilesFolder(environmentId);
  return folder ? join(folder, fileName) : fileName;
}

/** Writes the file, byte for byte, to a path the person picked. */
export async function writeOtherFileCopy(
  environmentId: string,
  fileId: string,
  path: string,
): Promise<OtherFileCopyResult> {
  const file = findOtherFile(await readEnvironment(environmentId), fileId);
  const bytes = Buffer.from(await decryptSecret(file.contentEnvelope), 'base64');
  // These are keys more often than not, so other users of a shared computer can't read a new copy.
  await writeFile(path, bytes, { mode: 0o600 });

  const folder = await otherFilesFolder(environmentId);
  const inside = folder ? relative(folder, path) : '';
  const notIgnored =
    folder !== undefined &&
    !leavesFolder(inside) &&
    (await isGitRepo(folder)) &&
    // `check-ignore` exits non-zero when the path is not ignored, which gitOrNull turns into null.
    (await gitOrNull(folder, ['check-ignore', '-q', '--', inside])) === null;
  return { path, notIgnored };
}
