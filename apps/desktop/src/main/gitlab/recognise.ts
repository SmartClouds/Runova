import type { ForgeServer } from '@runova/core';
import { net } from 'electron';
import { readCapped } from '../network/requestFailure';
import type { GitlabTransport } from './client';

/**
 * Tells a self-hosted GitLab from any other host, before anyone connected it. A company's GitLab
 * is often at a name like git.acme.dev, which says nothing, so the app asks the server itself:
 * without a token, GitLab's API refuses in words of its own, tells its version, or tells whether
 * a project is there. Nothing is sent but the address, and a redirect is never followed.
 *
 * Once recognised, a server is offered as a GitLab that is not connected yet: its projects get
 * GitLab's words and mark, can be cloned when public, and ask for a token where one is needed.
 */

/** A server that said yes is asked again only after this long, in case it moved. */
const KNOWN_TTL_MS = 24 * 60 * 60_000;
/** One that answered, but not like GitLab. */
const NOT_GITLAB_TTL_MS = 10 * 60_000;
/** One that did not answer at all, maybe for want of a network. */
const UNREACHABLE_TTL_MS = 60_000;
const TIMEOUT_MS = 5000;
const MAX_BYTES = 16 * 1024;

export interface GitlabRecogniserDeps {
  transport: GitlabTransport;
  now?: () => number;
  timeoutMs?: number;
}

export interface GitlabRecogniser {
  /** True when the server answers like GitLab. `path` is a project there, which helps a locked server. */
  isGitlab(baseUrl: string, path?: string | null): Promise<boolean>;
  /** The servers recognised so far, as GitLab servers that are not connected. */
  known(): ForgeServer[];
}

type Verdict = 'gitlab' | 'other' | 'unreachable';

function messageOf(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { message?: unknown };
    return typeof parsed?.message === 'string' ? parsed.message : null;
  } catch {
    return null;
  }
}

function jsonOf(body: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(body);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function createGitlabRecogniser(deps: GitlabRecogniserDeps): GitlabRecogniser {
  const now = deps.now ?? Date.now;
  const verdicts = new Map<string, { verdict: Verdict; at: number }>();
  const asking = new Map<string, Promise<boolean>>();

  async function get(url: string): Promise<{ status: number; headers: Headers; body: string }> {
    const response = await deps.transport(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS),
    });
    let body = '';
    try {
      body = await readCapped(response, MAX_BYTES);
    } catch {
      // Too big to be the small answer GitLab gives here.
    }
    return { status: response.status, headers: response.headers, body };
  }

  async function ask(baseUrl: string, path: string | null): Promise<Verdict> {
    let answered = false;
    try {
      const version = await get(`${baseUrl}/api/v4/version`);
      answered = true;
      if (version.headers.has('x-gitlab-meta')) return 'gitlab';
      if (version.status === 401 && messageOf(version.body) === '401 Unauthorized') return 'gitlab';
      const json = version.status === 200 ? jsonOf(version.body) : null;
      if (typeof json?.version === 'string' && typeof json.revision === 'string') return 'gitlab';
    } catch {
      // Asked again below, or given up on.
    }
    if (path) {
      try {
        const project = await get(`${baseUrl}/api/v4/projects/${encodeURIComponent(path)}`);
        answered = true;
        if (project.headers.has('x-gitlab-meta')) return 'gitlab';
        if (project.status === 404 && messageOf(project.body) === '404 Project Not Found') {
          return 'gitlab';
        }
        const json = project.status === 200 ? jsonOf(project.body) : null;
        const named = json?.path_with_namespace;
        if (typeof named === 'string' && named.toLowerCase() === path.toLowerCase())
          return 'gitlab';
      } catch {
        // Nothing more to ask.
      }
    }
    return answered ? 'other' : 'unreachable';
  }

  function fresh(baseUrl: string): Verdict | null {
    const known = verdicts.get(baseUrl);
    if (!known) return null;
    const ttl =
      known.verdict === 'gitlab'
        ? KNOWN_TTL_MS
        : known.verdict === 'other'
          ? NOT_GITLAB_TTL_MS
          : UNREACHABLE_TTL_MS;
    return now() - known.at < ttl ? known.verdict : null;
  }

  return {
    async isGitlab(baseUrl, path = null) {
      const base = baseUrl.replace(/\/+$/, '');
      if (!/^https?:\/\/[^/]/i.test(base)) return false;
      const known = fresh(base);
      if (known) return known === 'gitlab';
      const pending = asking.get(base);
      if (pending) return pending;
      const work = ask(base, path)
        .then((verdict) => {
          verdicts.set(base, { verdict, at: now() });
          return verdict === 'gitlab';
        })
        .finally(() => asking.delete(base));
      asking.set(base, work);
      return work;
    },
    known() {
      return [...verdicts.entries()]
        .filter(([, known]) => known.verdict === 'gitlab')
        .map(([baseUrl]) => ({ baseUrl, connected: false }));
    },
  };
}

let shared: GitlabRecogniser | null = null;

/** The app's one recogniser, over Electron's network stack (proxy and company certificates). */
export function getGitlabRecogniser(): GitlabRecogniser {
  shared ??= createGitlabRecogniser({ transport: (url, init) => net.fetch(url, init) });
  return shared;
}

/** For tests: the recogniser the app uses. */
export function setGitlabRecogniser(next: GitlabRecogniser | null): void {
  shared = next;
}
