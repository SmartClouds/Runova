import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { app } from 'electron';

/**
 * Files a phone attaches to what it sends a terminal. An agent CLI takes a file by its path, so
 * each one is kept under its own name in a folder of its own. They are only needed for the session
 * they were sent to, so anything older than a week goes whenever a new one comes.
 */

const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

async function pruneOld(root: string): Promise<void> {
  const cutoff = Date.now() - KEEP_MS;
  for (const name of await readdir(root).catch(() => [] as string[])) {
    const path = join(root, name);
    const info = await stat(path).catch(() => null);
    if (info && info.mtimeMs < cutoff) {
      await rm(path, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

/** Makes an empty file and returns its path. The name must already be safe to use as one. */
export async function createPhoneFile(name: string): Promise<string> {
  const root = join(app.getPath('userData'), 'phone-files');
  const folder = join(root, randomUUID().slice(0, 8));
  await mkdir(folder, { recursive: true });
  void pruneOld(root);
  const path = join(folder, name);
  await writeFile(path, '', { flag: 'wx' });
  return path;
}

export async function appendPhoneFile(path: string, bytes: Uint8Array): Promise<void> {
  await appendFile(path, bytes);
}

export async function removePhoneFile(path: string): Promise<void> {
  await rm(dirname(path), { recursive: true, force: true });
}
