import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ForgeServer } from '@runova/core';
import { app } from 'electron';
import { z } from 'zod';
import type { SecretEnvelope } from '../../shared/apiTypes';
import type { GitlabConnectionSummary } from '../../shared/gitlabTypes';
import type { SealedSecretStore } from '../ssh/vault';

/**
 * The GitLab servers the user connected (E137), in `gitlab-connections.json` in the app's data
 * folder. A token is only ever stored sealed with the Servers vault, and moves with a passkey
 * change. Every change goes through one queue, so two of them at once cannot lose either.
 *
 * A file that does not parse is refused rather than written over, since that would lose the
 * setup. Entries that do not fit the schema are dropped.
 */

export interface StoredGitlabConnection extends Omit<GitlabConnectionSummary, 'locked'> {
  tokenEnvelope: SecretEnvelope;
}

const FILE = 'gitlab-connections.json';

const envelopeSchema = z.union([
  z.object({ mode: z.literal('safeStorage'), ciphertext: z.string() }),
  z.object({
    mode: z.literal('passphrase'),
    iv: z.string(),
    authTag: z.string(),
    ciphertext: z.string(),
  }),
]);

const time = z.number().int().nonnegative();

const connectionSchema = z.object({
  id: z.string().min(1).max(128),
  baseUrl: z
    .string()
    .max(2048)
    .regex(/^https?:\/\/[^\s/@]+(?:\/[^\s?#]*[^\s?#/])?$/i),
  sshHost: z.string().min(1).max(255).nullable(),
  username: z.string().min(1).max(255),
  name: z.string().max(255).nullable(),
  version: z.string().max(100).nullable(),
  scopes: z.array(z.string().max(100)).nullable(),
  expiresAt: z.string().max(40).nullable(),
  createdAt: time,
  checkedAt: time.nullable(),
  problem: z.string().max(2000).nullable(),
  tokenEnvelope: envelopeSchema,
});

function filePath(): string {
  return join(app.getPath('userData'), 'data', FILE);
}

/** Written to a temporary name and renamed over, readable only by the user. */
async function writeConnections(connections: StoredGitlabConnection[]): Promise<void> {
  const path = filePath();
  await mkdir(join(app.getPath('userData'), 'data'), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify({ connections }, null, 2), {
      encoding: 'utf-8',
      mode: 0o600,
    });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function readUnqueued(): Promise<StoredGitlabConnection[]> {
  let raw: string;
  try {
    raw = await readFile(filePath(), 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch {
    throw new Error(`${FILE} is not valid JSON. Fix or remove it to use GitLab.`);
  }
  const entries = (value as { connections?: unknown } | null)?.connections;
  const connections: StoredGitlabConnection[] = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const parsed = connectionSchema.safeParse(entry);
    if (parsed.success && !connections.some((one) => one.id === parsed.data.id)) {
      connections.push(parsed.data);
    }
  }
  return connections;
}

let queue: Promise<unknown> = Promise.resolve();

export async function readGitlabConnections(): Promise<StoredGitlabConnection[]> {
  await queue;
  return readUnqueued();
}

/** Reads the file, lets `change` edit the list in place, and writes it back if it did. */
export function mutateGitlabConnections<T>(
  change: (connections: StoredGitlabConnection[]) => Promise<T> | T,
): Promise<T> {
  const next = queue.then(async () => {
    const connections = await readUnqueued();
    const before = JSON.stringify(connections);
    const result = await change(connections);
    if (JSON.stringify(connections) !== before) await writeConnections(connections);
    return result;
  });
  queue = next.catch(() => undefined);
  return next;
}

/** The connected servers for matching a remote. A file that can't be read matches nothing. */
export async function gitlabServers(): Promise<ForgeServer[]> {
  const connections = await readGitlabConnections().catch(() => []);
  return connections.map(({ baseUrl, sshHost }) => ({ baseUrl, sshHost }));
}

/** Moves every sealed token when the Servers passkey changes (see ssh/vault.ts). */
export const gitlabSealedKeys: SealedSecretStore = {
  prepare: async (move) => {
    const moved = new Map<string, SecretEnvelope>();
    for (const connection of await readGitlabConnections()) {
      moved.set(connection.id, await move(connection.tokenEnvelope));
    }
    return () =>
      mutateGitlabConnections((connections) => {
        for (const connection of connections) {
          const next = moved.get(connection.id);
          if (next) connection.tokenEnvelope = next;
        }
      });
  },
};
