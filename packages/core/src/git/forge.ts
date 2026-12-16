/**
 * Which service a repository lives on, and how to talk about it. A project's remote decides the
 * host: github.com, gitlab.com or a GitLab server somebody runs themselves. Everything here is
 * pure, so the main process, the windows and the tests all read a remote the same way.
 */

export type ForgeKind = 'github' | 'gitlab';

/** A GitLab server the user connected, as far as matching a remote needs to know it. */
export interface ForgeServer {
  /** The web address, with a port and a path when it has them. Never a trailing slash. */
  baseUrl: string;
  /** The host git uses over SSH, when it is not the one in the web address. */
  sshHost?: string | null;
  /**
   * False for a server the app recognised as GitLab by asking it, but holds no token for. A
   * remote there is a GitLab project that is not connected yet. Missing means connected.
   */
  connected?: boolean;
}

export interface GithubRepoId {
  kind: 'github';
  owner: string;
  repo: string;
}

export interface GitlabRepoId {
  kind: 'gitlab';
  baseUrl: string;
  /** Group, subgroups and project: `team/sub/app`. */
  path: string;
}

export type ForgeRepoId = GithubRepoId | GitlabRepoId;

export type RemoteHome =
  | { kind: 'github'; repo: GithubRepoId }
  | { kind: 'gitlab'; repo: GitlabRepoId; connected: boolean }
  /** A host nobody told the app about. It may well be a GitLab server. */
  | { kind: 'unknown'; baseUrl: string; path: string }
  /** A host that is known to be something else. */
  | { kind: 'other'; host: string }
  /** A local path, or nothing that reads as a repository. */
  | { kind: 'none' };

export interface RemoteAddress {
  scheme: 'https' | 'http' | 'ssh';
  host: string;
  /** Empty for the scheme's own port. */
  port: string;
  path: string;
}

export const GITLAB_COM = 'https://gitlab.com';

const GITHUB_HOSTS = new Set(['github.com', 'www.github.com', 'ssh.github.com']);
const GITLAB_COM_SSH_HOSTS = new Set(['gitlab.com', 'altssh.gitlab.com']);
const OTHER_HOSTS = /(^|\.)(bitbucket\.org|dev\.azure\.com|visualstudio\.com|codeberg\.org)$/;
const DEFAULT_PORT: Record<RemoteAddress['scheme'], string> = {
  https: '443',
  http: '80',
  ssh: '22',
};

/** What GitLab takes for one part of a path. The dot rules are checked apart. */
const GITLAB_SEGMENT = /^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/;

/** The host, port and path of a remote, without any credentials. Null for anything else. */
export function parseRemoteAddress(address: string): RemoteAddress | null {
  const raw = address.trim();
  if (!raw || /\s/.test(raw) || raw.startsWith('-')) return null;

  const url =
    /^(https?|ssh|git\+ssh|git\+https?):\/\/(?:[^/@]*@)?([^/:@]+)(?::(\d+))?\/(.+)$/i.exec(raw);
  let scheme: RemoteAddress['scheme'];
  let host: string;
  let port = '';
  let path: string;
  if (url) {
    const given = url[1].toLowerCase().replace(/^git\+/, '');
    scheme = given as RemoteAddress['scheme'];
    host = url[2];
    port = url[3] ?? '';
    path = url[4];
  } else {
    // scp-style, `git@host:team/app`. One letter before the colon is a Windows drive.
    const scp = /^(?:[^@\s/:]+@)?([^:\s/@]{2,}):(?!\/\/)(.+)$/.exec(raw);
    if (!scp) return null;
    scheme = 'ssh';
    host = scp[1];
    path = scp[2];
    if (/^[a-z][a-z0-9+.-]*$/i.test(host) && host.toLowerCase() === 'file') return null;
  }

  const cleaned = path
    .replace(/[?#].*$/, '')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.git$/i, '');
  if (!cleaned) return null;
  return {
    scheme,
    host: host.toLowerCase(),
    port: port === DEFAULT_PORT[scheme] ? '' : port,
    path: cleaned,
  };
}

/** A group and project path GitLab could have, with nothing in it that climbs or hides a slash. */
function gitlabPath(path: string): string | null {
  const segments = path.split('/').filter(Boolean);
  if (segments.length < 2) return null;
  const sound = segments.every((segment) => GITLAB_SEGMENT.test(segment) && !/^\.+$/.test(segment));
  return sound ? segments.join('/') : null;
}

/** A server's address without the scheme, which is how a key and a remote name it. */
export function serverAddress(baseUrl: string): string {
  return baseUrl.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

/** The host a server is shown as. */
export function serverHost(baseUrl: string): string {
  return serverAddress(baseUrl).split('/')[0];
}

/** What is left of `path` under `prefix`, or null when it is not under it. */
function below(path: string, prefix: string): string | null {
  if (!prefix) return path;
  return path.startsWith(`${prefix}/`) ? path.slice(prefix.length + 1) : null;
}

function pathOnServer(remote: RemoteAddress, server: ForgeServer): string | null {
  const [authority = '', ...rest] = serverAddress(server.baseUrl).split('/');
  const prefix = rest.join('/');
  if (remote.scheme !== 'ssh') {
    const given = remote.port ? `${remote.host}:${remote.port}` : remote.host;
    return given === authority.toLowerCase() ? below(remote.path, prefix) : null;
  }
  // Over SSH the port is git's own and a web path prefix is not part of the address.
  const webHost = authority.replace(/:\d+$/, '').toLowerCase();
  const hosts = [webHost, server.sshHost?.toLowerCase()];
  if (webHost === 'gitlab.com') hosts.push(...GITLAB_COM_SSH_HOSTS);
  return hosts.includes(remote.host) ? remote.path : null;
}

/** Where a remote points: GitHub, a GitLab server, some other host or nowhere useful. */
export function classifyRemote(address: string, servers: readonly ForgeServer[]): RemoteHome {
  const remote = parseRemoteAddress(address);
  if (!remote) return { kind: 'none' };

  if (GITHUB_HOSTS.has(remote.host)) {
    const [owner, repo, ...more] = remote.path.split('/');
    if (!owner || !repo || more.length > 0) return { kind: 'none' };
    return { kind: 'github', repo: { kind: 'github', owner, repo } };
  }

  // Longest address first, so a server under a sub-path wins over one at the root of its host.
  const ordered = [...servers].sort((a, b) => b.baseUrl.length - a.baseUrl.length);
  for (const server of ordered) {
    const rest = pathOnServer(remote, server);
    if (rest === null) continue;
    const path = gitlabPath(rest);
    if (!path) return { kind: 'none' };
    return {
      kind: 'gitlab',
      connected: server.connected !== false,
      repo: { kind: 'gitlab', baseUrl: server.baseUrl, path },
    };
  }

  if (OTHER_HOSTS.test(remote.host)) return { kind: 'other', host: remote.host };
  const path = gitlabPath(remote.path);
  if (!path) return { kind: 'none' };
  if (GITLAB_COM_SSH_HOSTS.has(remote.host)) {
    return {
      kind: 'gitlab',
      connected: false,
      repo: { kind: 'gitlab', baseUrl: GITLAB_COM, path },
    };
  }
  const scheme = remote.scheme === 'http' ? 'http' : 'https';
  const port = remote.scheme !== 'ssh' && remote.port ? `:${remote.port}` : '';
  const baseUrl = `${scheme}://${remote.host}${port}`;
  if (remote.host.split('.').includes('gitlab')) {
    return { kind: 'gitlab', connected: false, repo: { kind: 'gitlab', baseUrl, path } };
  }
  return { kind: 'unknown', baseUrl, path };
}

const GITLAB_KEY = 'gitlab:';

/**
 * A repository as one string, which is how runs and reviews name theirs. GitHub's is the
 * `owner/repo` it always was; GitLab's names the server too, since a path alone is not unique.
 */
export function repoKey(repo: ForgeRepoId): string {
  if (repo.kind === 'github') return `${repo.owner}/${repo.repo}`;
  return `${GITLAB_KEY}${serverAddress(repo.baseUrl)}/${repo.path}`;
}

export function isGitlabKey(key: string): boolean {
  return key.startsWith(GITLAB_KEY);
}

/** Reads a GitLab key back, but only for a server in `servers`. */
export function gitlabRepoFromKey(
  key: string,
  servers: readonly ForgeServer[],
): GitlabRepoId | null {
  if (!isGitlabKey(key)) return null;
  const address = key.slice(GITLAB_KEY.length);
  const ordered = [...servers].sort((a, b) => b.baseUrl.length - a.baseUrl.length);
  for (const server of ordered) {
    const rest = below(address, serverAddress(server.baseUrl));
    const path = rest === null ? null : gitlabPath(rest);
    if (path) return { kind: 'gitlab', baseUrl: server.baseUrl, path };
  }
  return null;
}

/** A key as people read it: without the marker and the server. */
export function repoKeyLabel(key: string): string {
  return isGitlabKey(key) ? key.slice(key.indexOf('/') + 1) : key;
}

/** GitLab's own pages, which end a server's address when one is pasted from the address bar. */
const GITLAB_PAGES = new Set([
  '-',
  'users',
  'api',
  'help',
  'dashboard',
  'explore',
  'admin',
  'profile',
]);

/** Cleans up a typed or pasted server address. Throws a sentence for the user when it can't. */
export function normalizeGitlabServer(input: string): string {
  const typed = input.trim();
  if (!typed) throw new Error('Enter the address of the GitLab server.');
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error('That is not a web address. Use something like https://gitlab.example.com.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('A GitLab address starts with https:// (or http://).');
  }
  if (url.username || url.password) {
    throw new Error('Leave the user name and password out of the address. The token goes below.');
  }
  if (GITHUB_HOSTS.has(url.hostname)) {
    throw new Error('That is GitHub, which signs in through the GitHub CLI instead.');
  }
  const segments = url.pathname.split('/').filter(Boolean);
  const end = segments.findIndex((segment) => GITLAB_PAGES.has(segment));
  const prefix = (end < 0 ? segments : segments.slice(0, end)).join('/');
  return `${url.protocol}//${url.host}${prefix ? `/${prefix}` : ''}`;
}

/** Why GitLab would not take this as a project's path, or null when it would. */
export function gitlabProblemWithPath(path: string): string | null {
  if (!path) return 'Enter a name for the project.';
  if (!/^[A-Za-z0-9_.-]+$/.test(path)) {
    return 'Use letters, digits, dots, dashes and underscores only.';
  }
  if (!/^[A-Za-z0-9_.]/.test(path)) return 'The name can not start with a dash.';
  if (/^\.+$/.test(path) || path.endsWith('.')) return 'The name can not end with a dot.';
  if (/\.(git|atom)$/i.test(path)) return 'The name can not end in .git or .atom.';
  return null;
}

/** How a host names the things both hosts have. */
export interface ForgeWords {
  /** The product: GitHub, GitLab. */
  name: string;
  /** In a sentence: `pull request`. */
  change: string;
  changes: string;
  /** At the start of a sentence or as a heading: `Pull request`. */
  changeTitle: string;
  changesTitle: string;
  changeShort: string;
  /** What goes before a change's number. Issues use `#` on both. */
  sigil: '#' | '!';
  /** The product's name for its pipelines, and the short name of their tab. */
  ci: string;
  ciTab: string;
  /** One go of a pipeline. */
  run: string;
  runTitle: string;
  notifications: string;
  /** Where a repository lives: an organization or a group. */
  owner: string;
  ownerTitle: string;
  repository: string;
  repositoryTitle: string;
}

const WORDS: Record<ForgeKind, ForgeWords> = {
  github: {
    name: 'GitHub',
    change: 'pull request',
    changes: 'pull requests',
    changeTitle: 'Pull request',
    changesTitle: 'Pull requests',
    changeShort: 'PR',
    sigil: '#',
    ci: 'GitHub Actions',
    ciTab: 'Actions',
    run: 'run',
    runTitle: 'Run',
    notifications: 'Notifications',
    owner: 'organization',
    ownerTitle: 'Owner',
    repository: 'repository',
    repositoryTitle: 'Repository',
  },
  gitlab: {
    name: 'GitLab',
    change: 'merge request',
    changes: 'merge requests',
    changeTitle: 'Merge request',
    changesTitle: 'Merge requests',
    changeShort: 'MR',
    sigil: '!',
    ci: 'GitLab CI/CD',
    ciTab: 'Pipelines',
    run: 'pipeline',
    runTitle: 'Pipeline',
    notifications: 'To-Do list',
    owner: 'group',
    ownerTitle: 'Group',
    repository: 'project',
    repositoryTitle: 'Project',
  },
};

export function forgeWords(kind: ForgeKind): ForgeWords {
  return WORDS[kind];
}

/** The pages of a repository that are opened in the browser. */
export interface ForgeLinks {
  repo: string;
  pipelines: string;
  branch: (name: string) => string;
  commit: (sha: string) => string;
  /** Where a pull or merge request for `head` is written by hand. */
  compare: (base: string, head: string) => string;
}

/** Both hosts take the slashes in a branch name as they are. */
function refPath(name: string): string {
  return name.split('/').map(encodeURIComponent).join('/');
}

export function forgeLinks({ kind, url }: { kind: ForgeKind; url: string }): ForgeLinks {
  if (kind === 'gitlab') {
    return {
      repo: url,
      pipelines: `${url}/-/pipelines`,
      branch: (name) => `${url}/-/tree/${refPath(name)}`,
      commit: (sha) => `${url}/-/commit/${encodeURIComponent(sha)}`,
      compare: (base, head) =>
        `${url}/-/merge_requests/new?${new URLSearchParams({
          'merge_request[source_branch]': head,
          'merge_request[target_branch]': base,
        }).toString()}`,
    };
  }
  return {
    repo: url,
    pipelines: `${url}/actions`,
    branch: (name) => `${url}/tree/${refPath(name)}`,
    commit: (sha) => `${url}/commit/${encodeURIComponent(sha)}`,
    compare: (base, head) => `${url}/compare/${refPath(base)}...${refPath(head)}?expand=1`,
  };
}

/** A repository as every screen shows and links it, whichever host it is on. */
export interface ForgeRef {
  kind: ForgeKind;
  /** See `repoKey`. */
  key: string;
  /** `owner/repo` or `group/sub/project`. */
  label: string;
  url: string;
  /** The host people see, with a port when it has one. */
  host: string;
  /** The server's own address. */
  baseUrl: string;
}

export function forgeRefOf(repo: ForgeRepoId): ForgeRef {
  const baseUrl = repo.kind === 'github' ? 'https://github.com' : repo.baseUrl;
  const label = repo.kind === 'github' ? `${repo.owner}/${repo.repo}` : repo.path;
  return {
    kind: repo.kind,
    key: repoKey(repo),
    label,
    url: `${baseUrl}/${label}`,
    host: serverHost(baseUrl),
    baseUrl,
  };
}

/** The host a repository key is from. Anything that is not GitLab's is an `owner/repo`. */
export function repoKeyKind(key: string): ForgeKind {
  return isGitlabKey(key) ? 'gitlab' : 'github';
}

/** The words for the host a run, or anything else that carries a repository key, came from. */
export function wordsForRepo(key: string): ForgeWords {
  return WORDS[repoKeyKind(key)];
}
