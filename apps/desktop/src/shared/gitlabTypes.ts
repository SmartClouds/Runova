/** GitLab connections as the windows see them (E137). A saved token never comes back out. */

export interface GitlabConnectionSummary {
  id: string;
  /** The server's web address, such as `https://gitlab.com`. */
  baseUrl: string;
  /** The host git uses over SSH, when the server named another one. */
  sshHost: string | null;
  username: string;
  name: string | null;
  version: string | null;
  /** The token's scopes, or null when the server would not say. */
  scopes: string[] | null;
  /** The day the token stops working (`2027-01-31`), or null when it has no end or won't say. */
  expiresAt: string | null;
  createdAt: number;
  checkedAt: number | null;
  /** Why the last call failed, when that is about the connection and not the request. */
  problem: string | null;
  /** True while the Servers passkey has to be entered before the token can be read. */
  locked: boolean;
}

export interface GitlabTokenCheckInput {
  server: string;
  token: string;
  /** The person accepted sending the token to a server without TLS. */
  acceptInsecure?: boolean;
}

export interface GitlabTokenCheck {
  baseUrl: string;
  username: string;
  name: string | null;
  version: string | null;
  scopes: string[] | null;
  missingScopes: string[];
  expiresAt: string | null;
  /** The server is reached without TLS, so the token crosses the network in the open. */
  insecure: boolean;
  /** There is a connection to this server already. Saving replaces its token. */
  connected: boolean;
}

/** What creating a token asks for, shown next to the button that opens the page. */
export const GITLAB_TOKEN_SCOPES = ['api', 'write_repository'] as const;

/** True when a token would cross a network in the open: plain http to anywhere but this computer. */
export function isInsecureServer(baseUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:') return false;
  return !/^(localhost|127(\.\d{1,3}){3}|\[::1\])$/i.test(url.hostname);
}

/** The server's page for making a token, filled in where the server still supports that. */
export function tokenPageUrl(baseUrl: string): string {
  const query = new URLSearchParams({ name: 'Runova', scopes: GITLAB_TOKEN_SCOPES.join(',') });
  return `${baseUrl}/-/user_settings/personal_access_tokens?${query.toString()}`;
}

export type GitlabVisibility = 'private' | 'internal' | 'public';

/** Somewhere a project can be created: the user's own space, or a group. */
export interface GitlabNamespace {
  path: string;
  name: string;
  kind: 'user' | 'group';
  /** The most open a project in it may be. */
  visibility: GitlabVisibility;
}

export interface GitlabProjectLookupInput {
  connectionId: string;
  namespace: string;
  name: string;
}

export interface GitlabCreateProjectInput extends GitlabProjectLookupInput {
  visibility: GitlabVisibility;
  description?: string;
}
