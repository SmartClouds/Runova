import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type FakeGitlab,
  GITLAB_TOKEN,
  PROJECT_ID,
  PROJECT_PATH,
  startFakeGitlab,
} from '../../test/main/fakeGitlab';
import { createGitlabClient, type GitlabClient } from './client';
import { findGitlabProjectId, forgetGitlabProjectIds, gitlabProjectId } from './projectId';

/**
 * Finding a project's id from its path. The fake GitLab sits behind a proxy that refuses encoded
 * slashes unless a test says otherwise, as many self-hosted servers behind Apache do.
 */

let gitlab: FakeGitlab;

const clientWith = (token: string): GitlabClient =>
  createGitlabClient({
    baseUrl: gitlab.url,
    token,
    transport: (url, init) => fetch(url, init),
    sleep: async () => undefined,
  });

beforeEach(async () => {
  forgetGitlabProjectIds();
  gitlab = await startFakeGitlab();
});

afterEach(() => gitlab.close());

describe('a project id', () => {
  it('comes from GraphQL, with the path only in the body', async () => {
    expect(await gitlabProjectId(clientWith(GITLAB_TOKEN), PROJECT_PATH)).toBe(PROJECT_ID);
    const [asked] = gitlab.seen(/^POST \/api\/graphql$/);
    expect(asked.body.variables).toEqual({ fullPath: PROJECT_PATH });
    expect(gitlab.requests.filter((one) => /%2f/i.test(one.path))).toEqual([]);
  });

  it('is asked for once per project and server', async () => {
    const client = clientWith(GITLAB_TOKEN);
    await gitlabProjectId(client, PROJECT_PATH);
    await gitlabProjectId(client, PROJECT_PATH.toUpperCase());
    expect(gitlab.seen(/^POST \/api\/graphql$/)).toHaveLength(1);
  });

  it('is asked for again after a while, in case the path now names another project', async () => {
    const client = clientWith(GITLAB_TOKEN);
    const start = Date.now();
    await findGitlabProjectId(client, PROJECT_PATH, start);
    await findGitlabProjectId(client, PROJECT_PATH, start + 31 * 60_000);
    expect(gitlab.seen(/^POST \/api\/graphql$/)).toHaveLength(2);
  });

  it('comes from the encoded path where GraphQL is switched off', async () => {
    gitlab.state.graphql = false;
    gitlab.state.encodedSlashes = 'accepted';
    expect(await gitlabProjectId(clientWith(GITLAB_TOKEN), PROJECT_PATH)).toBe(PROJECT_ID);
    expect(gitlab.seen(/^GET projects\/team%2Fsub%2Fapp$/)).toHaveLength(1);
  });

  it('is null for a project the account can not see, and is not remembered', async () => {
    const client = clientWith(GITLAB_TOKEN);
    expect(await findGitlabProjectId(client, 'team/hidden')).toBeNull();
    await expect(gitlabProjectId(client, 'team/hidden')).rejects.toMatchObject({
      kind: 'notFound',
      message: expect.stringContaining('team/hidden'),
    });
    gitlab.state.created.push({
      ...gitlab.state.project,
      id: 77,
      path_with_namespace: 'team/hidden',
    });
    expect(await findGitlabProjectId(client, 'team/hidden')).toBe(77);
  });

  it('is null when both ways are closed, rather than a page from the proxy', async () => {
    gitlab.state.graphql = false;
    expect(await findGitlabProjectId(clientWith(GITLAB_TOKEN), PROJECT_PATH)).toBeNull();
  });

  it('does not try the other way with a token GitLab refused', async () => {
    await expect(
      gitlabProjectId(clientWith('glpat-wrong.token'), PROJECT_PATH),
    ).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(gitlab.seen(/^GET projects\//)).toEqual([]);
  });
});
