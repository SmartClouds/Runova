import { describe, expect, it, vi } from 'vitest';
import { createGitlabRecogniser } from './recognise';

/**
 * A self-hosted GitLab on a host name that says nothing (git.acme.dev) is still GitLab: asked
 * without a token, its API answers the way only GitLab does.
 */

type Answer = { status: number; body?: string; headers?: Record<string, string> };

function transportOf(answers: Record<string, Answer | 'fail'>) {
  return vi.fn(async (url: string, _init: RequestInit) => {
    const answer = answers[url];
    if (!answer || answer === 'fail') throw new TypeError('fetch failed');
    return new Response(answer.body ?? '', {
      status: answer.status,
      headers: answer.headers ?? { 'content-type': 'application/json' },
    });
  });
}

const BASE = 'https://git.acme.dev';
const VERSION = `${BASE}/api/v4/version`;
const PROJECT = `${BASE}/api/v4/projects/team%2Fapp`;

describe('createGitlabRecogniser', () => {
  it("knows GitLab by its API's own refusal, its version or its meta header", async () => {
    for (const answer of [
      { status: 401, body: '{"message":"401 Unauthorized"}' },
      { status: 200, body: '{"version":"17.5.1","revision":"abc"}' },
      { status: 403, body: 'nope', headers: { 'x-gitlab-meta': '{"correlation_id":"x"}' } },
    ]) {
      const recogniser = createGitlabRecogniser({ transport: transportOf({ [VERSION]: answer }) });
      expect(await recogniser.isGitlab(BASE)).toBe(true);
      expect(recogniser.known()).toEqual([{ baseUrl: BASE, connected: false }]);
    }
  });

  it('asks about the project when the version is not telling', async () => {
    const publicProject = createGitlabRecogniser({
      transport: transportOf({
        [VERSION]: { status: 404, body: 'Not here' },
        [PROJECT]: { status: 200, body: '{"id":5,"path_with_namespace":"team/app"}' },
      }),
    });
    expect(await publicProject.isGitlab(BASE, 'team/app')).toBe(true);

    const privateProject = createGitlabRecogniser({
      transport: transportOf({
        [VERSION]: { status: 404, body: 'Not here' },
        [PROJECT]: { status: 404, body: '{"message":"404 Project Not Found"}' },
      }),
    });
    expect(await privateProject.isGitlab(BASE, 'team/app')).toBe(true);
  });

  it('says no for anything else, and never follows a redirect or sends a token', async () => {
    const transport = transportOf({
      [VERSION]: { status: 401, body: '{"error":"unauthorized"}' },
      [PROJECT]: { status: 302, body: '', headers: { location: 'https://evil.example/' } },
    });
    const recogniser = createGitlabRecogniser({ transport });
    expect(await recogniser.isGitlab(BASE, 'team/app')).toBe(false);
    expect(recogniser.known()).toEqual([]);
    for (const [, init] of transport.mock.calls) {
      expect(init.redirect).toBe('manual');
      expect(new Headers(init.headers).has('authorization')).toBe(false);
      expect(new Headers(init.headers).has('private-token')).toBe(false);
    }
  });

  it('asks each server once at a time, and again only after a while', async () => {
    let now = 0;
    const transport = transportOf({ [VERSION]: { status: 404, body: '' } });
    const recogniser = createGitlabRecogniser({ transport, now: () => now });
    await Promise.all([recogniser.isGitlab(BASE), recogniser.isGitlab(BASE)]);
    expect(transport).toHaveBeenCalledTimes(1);
    await recogniser.isGitlab(BASE);
    expect(transport).toHaveBeenCalledTimes(1);
    now += 11 * 60_000;
    await recogniser.isGitlab(BASE);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('tries an unreachable server again sooner than one that said no', async () => {
    let now = 0;
    const transport = transportOf({ [VERSION]: 'fail' });
    const recogniser = createGitlabRecogniser({ transport, now: () => now });
    expect(await recogniser.isGitlab(BASE)).toBe(false);
    now += 61_000;
    await recogniser.isGitlab(BASE);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('only asks web addresses', async () => {
    const transport = transportOf({});
    const recogniser = createGitlabRecogniser({ transport });
    expect(await recogniser.isGitlab('file:///srv/git')).toBe(false);
    expect(await recogniser.isGitlab('ftp://git.acme.dev')).toBe(false);
    expect(transport).not.toHaveBeenCalled();
  });
});
