import { classifyRemote, type ForgeServer, parseRemoteAddress, type RemoteHome } from './forge.js';

/**
 * The same address with any embedded userinfo removed.
 *
 * A remote cloned with a token is stored verbatim as
 * `https://user:ghp_xxx@github.com/org/repo.git`, so anywhere that address is
 * shown, saved or opened in a browser would carry the token with it. The
 * scp-style `git@host:owner/repo` form has no password field, so it is left alone.
 */
export function stripRemoteCredentials(address: string): string {
  const url = address.trim();
  const match = /^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@(.*)$/i.exec(url);
  return match ? `${match[1]}${match[2]}` : url;
}

/**
 * Turns any way of writing a repository address into a link a browser can open,
 * which is all a project's stored `repoUrl` is ever used for.
 *
 * Handles the three forms people arrive with: an ssh remote (`ssh://git@host/owner/repo`
 * or the scp-style `git@host:owner/repo.git`), a full http(s) URL, and a bare
 * `host/owner/repo` someone copied out of the address bar. The trailing `.git` goes
 * either way, and an address in some other scheme is left exactly as it was typed.
 * Credentials embedded in the remote never survive into the link.
 */
export function browsableRepoUrl(address: string): string {
  const url = stripRemoteCredentials(address.trim().replace(/\.git$/i, ''));
  if (!url) return '';

  const ssh = /^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(url);
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`;

  // scp-style, e.g. git@github.com:me/my-app
  const scp = /^[^@\s/]+@([^:\s/]+):(.+)$/.exec(url);
  if (scp) return `https://${scp[1]}/${scp[2]}`;

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) return url;
  return `https://${url}`;
}

/** True for github.com, with or without the www a browser address bar may show. */
function isGithubHost(host: string): boolean {
  return /^(www\.)?github\.com$/i.test(host);
}

/**
 * `owner/repo` from the path part of a GitHub address, or null without both. Anything after
 * the repo is dropped, so a link copied from a file or branch page (`owner/repo/tree/main`)
 * still clones the repo instead of handing git an address it can't use.
 */
function githubRepoPath(path: string): string | null {
  const segments = path
    .replace(/[?#].*$/, '')
    .split('/')
    .filter(Boolean);
  if (segments.length < 2) return null;
  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/i, '');
  if (!owner || !repo) return null;
  return `${owner}/${repo}`;
}

/** `host/team/app` copied without its scheme. The dot keeps a relative folder out. */
const BARE_ADDRESS = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?\/.+/i;

/** What a typed address points at, so a form can say so and offer to connect an unknown server. */
export function cloneAddressHome(
  address: string,
  servers: readonly ForgeServer[] = [],
): RemoteHome {
  const raw = stripRemoteCredentials(address.trim());
  if (!raw || /\s/.test(raw)) return { kind: 'none' };
  const full = BARE_ADDRESS.test(raw) ? `https://${raw}` : raw;
  // GitLab puts its own pages after `/-/`, so everything from there on is not the project.
  const home = classifyRemote(full.replace(/\/-\/.*$/, ''), servers);
  if (home.kind !== 'none') return home;
  // A GitHub link may go deeper into the repository than owner/repo.
  const url = /^https?:\/\/([^/]+)\/(.+)$/i.exec(full);
  const repoPath = url && isGithubHost(url[1]) ? githubRepoPath(url[2]) : null;
  if (!repoPath) return home;
  const [owner, repo] = repoPath.split('/');
  return { kind: 'github', repo: { kind: 'github', owner, repo } };
}

/**
 * The address to clone, for GitHub and for GitLab servers the app knows (gitlab.com, hosts that
 * are called gitlab, and every connected one). Accepts the forms users paste: an https URL with or
 * without .git, a bare host/owner/repo, scp-style and ssh:// addresses, and a browser link deeper
 * into the repository. Local paths, file:// URLs and unknown hosts give null, so a project never
 * clones from an unexpected place.
 *
 * What comes back is an https address, since that is where the saved sign-in works. The one
 * exception is an SSH address on a server that is not connected, where only the user's key helps.
 */
export function normalizeCloneUrl(
  address: string,
  servers: readonly ForgeServer[] = [],
): string | null {
  const home = cloneAddressHome(address, servers);
  if (home.kind === 'github') return `https://github.com/${home.repo.owner}/${home.repo.repo}`;
  if (home.kind !== 'gitlab') return null;
  if (!home.connected && parseRemoteAddress(address)?.scheme === 'ssh') return address.trim();
  return `${home.repo.baseUrl}/${home.repo.path}`;
}

/** True when the address is one a project can clone. */
export function isClonableUrl(address: string, servers: readonly ForgeServer[] = []): boolean {
  return normalizeCloneUrl(address, servers) !== null;
}
