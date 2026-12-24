/**
 * Secure access (E186): a server reached through one domain behind its Cloudflare Tunnel, with
 * its ports closed, turned on with one button. The run lives in the main process, so it goes on
 * when the page is closed, and a phone can follow the same one.
 */

/** What becomes of SSH: left as it is, moved behind the tunnel for this app only, or closed. */
export type SecureAccessSsh = 'open' | 'cloudflare' | 'closed';

export type SecureAccessStepId =
  // Turning it on, in this order.
  | 'check'
  | 'nginx'
  | 'tunnel'
  | 'domain'
  | 'proof'
  | 'ports'
  | 'ssh'
  // Turning it off, after its own check.
  | 'reopen'
  | 'domainOff'
  | 'cleanUp';

export type SecureAccessStepState = 'waiting' | 'running' | 'done' | 'skipped' | 'failed';

export interface SecureAccessStep {
  id: SecureAccessStepId;
  state: SecureAccessStepState;
  /** Why a step was skipped, or what it left for the person to know. */
  note?: string;
}

export interface SecureAccessRun {
  serverId: string;
  kind: 'on' | 'off';
  state: 'running' | 'done' | 'failed';
  /** The full name, such as runova-prod.example.com. */
  domain: string;
  steps: SecureAccessStep[];
  /** Why it stopped. It can carry a core or Cloudflare error code, as any error over IPC does. */
  error?: string;
  startedAt: number;
  /** What a run that turns it on was asked for, to try again with; null when turning it off. */
  choice: SecureAccessChoice | null;
}

export interface SecureAccessChoice {
  zoneId: string;
  label: string;
  ssh: SecureAccessSsh;
  acceptRisks: boolean;
}

export interface SecureAccessZone {
  id: string;
  name: string;
}

/**
 * Something on this server that would stop answering once ports 80 and 443 close:
 * - `not-on-cloudflare`: the site's name is not in the Cloudflare account that holds the tunnel.
 * - `mail`: mail is delivered to this name, and a tunnel carries no mail.
 * - `deep-name`: Cloudflare's free certificate does not cover a name this deep.
 * - `other-server`: another program answers on the port.
 */
export interface SecureAccessRisk {
  kind: 'not-on-cloudflare' | 'mail' | 'deep-name' | 'other-server';
  /** The site's name, or the program and its port. */
  name: string;
}

export interface SecureAccessNow {
  domain: string;
  /** The tunnel is connected to Cloudflare. */
  connected: boolean;
  /** Ports 80 and 443 are closed. */
  portsClosed: boolean;
  ssh: 'open' | 'cloudflare' | 'mesh' | 'closed';
  /** The core opens SSH again by itself when the domain stops answering. */
  reopensSsh: boolean;
  /** It did just that. */
  sshReopened: boolean;
  warnings: string[];
  /** This computer's last check of the domain; null when there was none. */
  check: { ok: boolean; message: string | null; checkedAt: number } | null;
}

export interface SecureAccessPlan {
  /** `partial`: the domain works through the tunnel and ports are still open. */
  state: 'off' | 'partial' | 'on';
  cloudflare: 'ready' | 'no-account' | 'locked' | 'no-zones';
  /** The zones a name can be made in, the best one first. */
  zones: SecureAccessZone[];
  /** A free name in the first zone, without the zone. */
  suggestedLabel: string;
  /** What closing SSH means here. */
  sshWay: Exclude<SecureAccessSsh, 'open'>;
  risks: SecureAccessRisk[];
  /** The core is new enough to reopen SSH by itself; an older one keeps SSH open. */
  canCloseSsh: boolean;
  /** Why it cannot be turned on now. It can carry a Cloudflare error code. */
  problem: string | null;
  now: SecureAccessNow | null;
  run: SecureAccessRun | null;
}

export interface SecureAccessNameInput {
  serverId: string;
  zoneId: string;
  label: string;
}

export interface SecureAccessNameCheck {
  /** `own`: the server's core domain already. */
  state: 'free' | 'own' | 'taken' | 'invalid';
  message: string | null;
}

export interface SecureAccessStartInput extends SecureAccessNameInput {
  ssh: SecureAccessSsh;
  /** The person saw what would stop answering and wants the ports closed all the same. */
  acceptRisks: boolean;
  password?: string;
  totpCode?: string;
}

export interface SecureAccessOffInput {
  serverId: string;
  password?: string;
  totpCode?: string;
}
