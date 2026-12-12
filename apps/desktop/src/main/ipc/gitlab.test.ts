import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GitlabConnectionSummary, GitlabNamespace } from '../../shared/gitlabTypes';
import { IPC } from '../../shared/ipcChannels';
import { type FakeGitlab, GITLAB_TOKEN, startFakeGitlab } from '../../test/main/fakeGitlab';
import {
  expectChannelsCovered,
  invoke,
  loadIpc,
  useTempUserData,
} from '../../test/main/ipcHarness';

/**
 * The GitLab channels (E137) with the real service behind them: every field is checked on the way
 * in, the token never comes back out, and publishing a project says plainly what went wrong.
 */

useTempUserData();
expectChannelsCovered(IPC.gitlab, [IPC.gitlab.onChanged]);

let gitlab: FakeGitlab;
let connection: GitlabConnectionSummary;

beforeEach(async () => {
  gitlab = await startFakeGitlab();
  await loadIpc(
    () => import('./gitlab'),
    async (module) => {
      const { createGitlabService } = await import('../gitlab/service');
      module.registerGitlabHandlers({
        service: createGitlabService({ transport: (url, init) => fetch(url, init) }),
      });
    },
  );
  await expect.poll(() => invoke(IPC.gitlab.list).then(() => true)).toBe(true);
  connection = await invoke(IPC.gitlab.connect, { server: gitlab.url, token: GITLAB_TOKEN });
}, 120_000);

afterEach(() => gitlab.close());

describe('connections', () => {
  it('check, save, list and remove one, never showing the token', async () => {
    const check = await invoke(IPC.gitlab.checkToken, { server: gitlab.url, token: GITLAB_TOKEN });
    expect(check).toMatchObject({ username: 'me', connected: true });
    const list = await invoke<GitlabConnectionSummary[]>(IPC.gitlab.list);
    expect(list).toHaveLength(1);
    expect(JSON.stringify([check, list, connection])).not.toContain(GITLAB_TOKEN);
    await invoke(IPC.gitlab.remove, connection.id);
    expect(await invoke(IPC.gitlab.list)).toEqual([]);
  });

  it('refuse input of the wrong shape', async () => {
    for (const bad of [
      null,
      {},
      { server: 1, token: 'x' },
      { server: 'x', token: 'y'.repeat(5000) },
    ]) {
      await expect(invoke(IPC.gitlab.checkToken, bad)).rejects.toThrow(/not valid/);
    }
    await expect(invoke(IPC.gitlab.remove, { id: 1 })).rejects.toThrow(/not valid/);
  });
});

describe('publishing', () => {
  const input = (overrides: Record<string, unknown> = {}) => ({
    connectionId: connection.id,
    namespace: 'team/sub',
    name: 'new-app',
    ...overrides,
  });

  it('offers the user first, then the groups', async () => {
    expect(await invoke<GitlabNamespace[]>(IPC.gitlab.namespaces, connection.id)).toEqual([
      { path: 'me', name: 'Me Myself', kind: 'user', visibility: 'public' },
      { path: 'team', name: 'Team', kind: 'group', visibility: 'private' },
      { path: 'team/sub', name: 'Team / Sub', kind: 'group', visibility: 'internal' },
    ]);
  });

  it('says whether a project is there already', async () => {
    expect(await invoke(IPC.gitlab.lookupProject, input())).toEqual({ ok: true, exists: false });
    expect(await invoke(IPC.gitlab.lookupProject, input({ name: 'app' }))).toMatchObject({
      ok: true,
      exists: true,
      repo: { fullName: 'team/sub/app', htmlUrl: `${gitlab.url}/team/sub/app`, isPrivate: true },
    });
  });

  it('creates one in a group or under the user', async () => {
    const made = await invoke(
      IPC.gitlab.createProject,
      input({ visibility: 'internal', description: 'Hi' }),
    );
    expect(made).toMatchObject({
      ok: true,
      repo: { fullName: 'team/sub/new-app', cloneUrl: `${gitlab.url}/team/sub/new-app.git` },
    });
    expect(gitlab.seen(/^POST projects$/)[0].body).toEqual({
      name: 'new-app',
      path: 'new-app',
      namespace_id: 11,
      visibility: 'internal',
      description: 'Hi',
      initialize_with_readme: false,
    });
    await invoke(IPC.gitlab.createProject, input({ namespace: 'me', visibility: 'private' }));
    expect(gitlab.seen(/^POST projects$/)[1].body).not.toHaveProperty('namespace_id');
    expect(await invoke(IPC.gitlab.createProject, input({ visibility: 'internal' }))).toMatchObject(
      { ok: false, error: expect.stringContaining('already been taken') },
    );
  });

  it('refuses a name GitLab would not take and a group the user does not have', async () => {
    for (const name of ['../x', 'a b', '-x', 'x.git', '']) {
      expect(
        await invoke(IPC.gitlab.createProject, input({ name, visibility: 'private' })),
        name,
      ).toMatchObject({ ok: false });
    }
    expect(
      await invoke(IPC.gitlab.createProject, input({ namespace: 'other', visibility: 'private' })),
    ).toMatchObject({ ok: false, error: expect.stringContaining('other') });
    await expect(
      invoke(IPC.gitlab.createProject, input({ visibility: 'everyone' })),
    ).rejects.toThrow(/not valid/);
    expect(gitlab.seen(/^POST projects$/)).toEqual([]);
  });
});
