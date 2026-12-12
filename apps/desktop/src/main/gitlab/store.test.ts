import { readFileSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { useTempUserData } from '../../test/main/ipcHarness';
import type { StoredGitlabConnection } from './store';

/**
 * Where GitLab connections live (E137): `gitlab-connections.json` in the app's data folder. The
 * token is only ever on disk sealed, every change goes through one queue, and anything malformed
 * is dropped rather than trusted.
 */

const userData = useTempUserData();
const TOKEN = 'glpat-plain.text.never.on.disk';

beforeAll(async () => {
  await import('./store');
}, 120_000);

let gitlab: typeof import('./store');
let vault: typeof import('../ssh/vault');

beforeEach(async () => {
  gitlab = await import('./store');
  vault = await import('../ssh/vault');
});

const file = () => userData.dataFile('gitlab-connections.json');

async function connection(
  overrides: Partial<StoredGitlabConnection> = {},
): Promise<StoredGitlabConnection> {
  return {
    id: 'g1',
    baseUrl: 'https://git.corp.example',
    sshHost: null,
    username: 'lin',
    name: 'Lin',
    version: '18.1.0',
    scopes: ['api'],
    expiresAt: null,
    createdAt: 1,
    checkedAt: 1,
    problem: null,
    tokenEnvelope: await vault.encryptSecret(TOKEN),
    ...overrides,
  };
}

describe('the connections file', () => {
  it('is empty before anything is saved', async () => {
    expect(await gitlab.readGitlabConnections()).toEqual([]);
  });

  it('keeps a connection and never the plain token', async () => {
    const saved = await connection();
    await gitlab.mutateGitlabConnections((all) => void all.push(saved));
    expect(await gitlab.readGitlabConnections()).toEqual([saved]);
    expect(readFileSync(file(), 'utf-8')).not.toContain(TOKEN);
  });

  it('drops entries that make no sense and keeps the rest', async () => {
    const good = await connection();
    await mkdir(dirname(file()), { recursive: true });
    writeFileSync(
      file(),
      JSON.stringify({
        connections: [
          good,
          { ...good, id: 'g2', baseUrl: 'javascript:alert(1)' },
          { ...good, id: 'g3', tokenEnvelope: TOKEN },
          { ...good },
          'nonsense',
        ],
      }),
    );
    expect(await gitlab.readGitlabConnections()).toEqual([good]);
  });

  it('refuses a broken file instead of writing over it', async () => {
    await mkdir(dirname(file()), { recursive: true });
    writeFileSync(file(), '{ broken');
    await expect(gitlab.readGitlabConnections()).rejects.toThrow('gitlab-connections.json');
    await expect(gitlab.mutateGitlabConnections((all) => void all.pop())).rejects.toThrow();
    expect(readFileSync(file(), 'utf-8')).toBe('{ broken');
  });

  it('does not lose a change made at the same time as another', async () => {
    const all = await Promise.all(
      ['a', 'b', 'c'].map((id) => connection({ id, baseUrl: `https://${id}.example` })),
    );
    await Promise.all(
      all.map((one) => gitlab.mutateGitlabConnections((list) => void list.push(one))),
    );
    expect((await gitlab.readGitlabConnections()).map((one) => one.id).sort()).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('moves the sealed tokens along with a passkey change', async () => {
    const saved = await connection();
    await gitlab.mutateGitlabConnections((all) => void all.push(saved));
    const next = await vault.encryptSecret('moved');
    const commit = await gitlab.gitlabSealedKeys.prepare(async () => next);
    expect((await gitlab.readGitlabConnections())[0].tokenEnvelope).toEqual(saved.tokenEnvelope);
    await commit();
    expect((await gitlab.readGitlabConnections())[0].tokenEnvelope).toEqual(next);
  });

  it('answers remote matching with nothing when the file can not be read', async () => {
    await mkdir(dirname(file()), { recursive: true });
    writeFileSync(file(), '{ broken');
    expect(await gitlab.gitlabServers()).toEqual([]);
  });
});
