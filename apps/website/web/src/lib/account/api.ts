/**
 * The account panel's calls to the website API (E48), on the same origin with the session cookie
 * and the antiforgery header (lib/admin/api.ts does the request itself). Shapes follow
 * docs/website/api-contract.md.
 */
export { type ApiResponse, apiRequest, type Problem } from '../admin/api';

/**
 * A path inside the account panel or the staff admin, or the panel's home: never another origin or
 * a sign-in page. Staff sign in on the account's sign-in page too, so it takes them back to the
 * admin page they asked for. Only the path is checked; the query may hold anything (the desktop
 * sign-in carries a loopback URL).
 */
export function safeAccountPath(next: string | null): string {
  const path = next?.split(/[?#]/, 1)[0] ?? '';
  if (!next || !/^\/(?:account|admin)(?:\/|$)/.test(path) || /[\\]|\/\/|:/.test(path)) {
    return '/account';
  }
  if (/^\/(?:account\/(?:sign-in|register)|admin\/sign-in)(?:\/|$)/.test(path)) return '/account';
  return next;
}

/** Whether a sign-in is on its way to the staff admin rather than the account panel. */
export const goesToAdmin = (path: string) => /^\/admin(?:[/?#]|$)/.test(path);

export interface Account {
  id: number;
  email: string;
  displayName: string;
  emailConfirmed: boolean;
  hasPassword: boolean;
  twoFactorEnabled: boolean;
  logins: string[];
  /** How many passkeys the account has (E115). */
  passkeyCount: number;
  staff: boolean;
  createdAt: string;
  lastSignInAt: string | null;
  version: string;
}

export interface Session {
  id: number;
  kind: 'web' | 'desktop' | 'mobile' | 'mail';
  deviceName: string;
  platform: string;
  appVersion: string | null;
  ip: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

/** A Runova Mail server of the account, which may wake the phones that listen to it (E159). */
export interface MailServer {
  id: number;
  serverId: string;
  name: string;
  /** Whether the server has traded its key. */
  registered: boolean;
  /** Of a key that was not used yet. */
  keyExpiresAt: string | null;
  phones: number;
  createdAt: string;
  lastEventAt: string | null;
}

export interface Activity {
  id: number;
  action: string;
  teamId: number | null;
  ip: string | null;
  device: string | null;
  at: string;
  details: Record<string, unknown> | null;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface SyncScope {
  id: number;
  kind: 'personal' | 'team';
  teamId: number | null;
  name: string;
  canWrite: boolean;
  canManage: boolean;
  latestRevision: number;
  epoch: number;
  keyVersion: number | null;
  policy: { servers: boolean; environments: boolean; everything: boolean };
}

export interface SyncUsage {
  records: number;
  bytes: number;
  quotaBytes: number;
  collections: Record<string, number>;
}

export type TeamRole = 'owner' | 'admin' | 'member' | 'viewer';

export interface Team {
  id: number;
  name: string;
  role: TeamRole;
  memberCount: number;
  scopeId: number;
  createdAt: string;
}

export interface TeamMember {
  userId: number;
  email: string;
  displayName: string;
  role: TeamRole;
  joinedAt: string;
}

export interface TeamInvitation {
  id: number;
  email: string;
  role: TeamRole;
  createdAt: string;
  expiresAt: string;
}

export interface MyInvitation {
  id: number;
  teamId: number;
  teamName: string;
  role: TeamRole;
  invitedBy: string;
  expiresAt: string;
}

export interface StepUp {
  password: string | null;
  code: string | null;
  /** The answer to a step-up passkey challenge, sent instead of the password or code (E115). */
  passkeyChallengeId?: string;
  passkeyCredential?: Record<string, unknown>;
}

/** One of the account's passkeys, as the Security page lists them. */
export interface Passkey {
  /** The credential id, base64url. */
  id: string;
  name: string;
  createdAt: string;
  /** Whether the passkey syncs between devices (a password manager or a phone's cloud keychain). */
  synced: boolean;
}

/** The names people see for the synced collections, matching the app's Sync screen. */
export const COLLECTION_LABELS: Record<string, string> = {
  projects: 'Projects',
  environments: 'Environments',
  'ssh-servers': 'SSH servers',
  'rdp-servers': 'Remote desktops',
  'database-connections': 'Database connections',
  'vault-entries': 'Vault',
  'health-targets': 'Monitors',
  'health-history': 'Monitoring history',
  'api-collections': 'API client',
  'error-tracking': 'Error tracking',
  'prompt-templates': 'Prompt templates',
  blueprints: 'Blueprints',
  settings: 'Settings',
};

export const ROLE_LABELS: Record<TeamRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  viewer: 'Viewer',
};

export const ROLE_HINTS: Record<TeamRole, string> = {
  owner: 'Everything, including other Owners and deleting the team',
  admin: 'Invites people and manages Members and Viewers',
  member: 'Reads and changes what the team shares',
  viewer: 'Reads what the team shares, never changes it',
};
