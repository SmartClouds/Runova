import type {
  BlockSshAddressResult,
  SaveSshGuardSettingsRequest,
  SaveSshSignInSettingsRequest,
  SshAttemptAddressInfo,
  SshAttemptsInfo,
  SshAttemptUserInfo,
  SshBlockInfo,
  SshGuardSaveResult,
  SshGuardSettings,
  SshSignInInfo,
  SshSignInNotify,
  SshSignInPlace,
  SshSignInSaveResult,
  SshSignInSettings,
  SshSignInsInfo,
} from './deploy/protocol/generated/Runova.ServerCore.Contracts';

/**
 * The SSH guard on a server (T031): wrong SSH passwords read from sshd's log, an alert while someone
 * keeps guessing and sshd accepts passwords, and blocks at the firewall. Every role reads; Admins
 * block, unblock and set the guard up; auto-block is an Owner's call with a step-up. The sign-ins
 * sshd accepted (T033) are listed for every role; their settings are an Owner's call with a step-up.
 */

export type {
  BlockSshAddressResult,
  SaveSshSignInSettingsRequest,
  SshAttemptAddressInfo,
  SshAttemptsInfo,
  SshAttemptUserInfo,
  SshBlockInfo,
  SshGuardSaveResult,
  SshGuardSettings,
  SshSignInInfo,
  SshSignInNotify,
  SshSignInPlace,
  SshSignInSaveResult,
  SshSignInSettings,
  SshSignInsInfo,
};

export interface DeploySshBlockInput {
  serverId: string;
  address: string;
  minutes?: number;
  reason?: string;
}

export interface DeploySshUnblockInput {
  serverId: string;
  blockId: number;
}

export interface DeploySshGuardSettingsInput {
  serverId: string;
  settings: SaveSshGuardSettingsRequest;
}

/** Auto-block on or off; the password or a code when the core asked for a step-up. */
export interface DeploySshAutoBlockInput {
  serverId: string;
  autoBlock: boolean;
  password?: string;
  totpCode?: string;
}

/** Saved when `problems` is empty; `settings` is how the guard now stands, or null when the form's own check refused. */
export interface DeploySshGuardSaveResult {
  problems: string[];
  settings: SshGuardSettings | null;
}

/** The newest sign-ins, or one address's when `address` is given. */
export interface DeploySshSignInsInput {
  serverId: string;
  address?: string;
  limit?: number;
}

/** The sign-in settings; the password or a code when the core asked for a step-up. */
export interface DeploySshSignInSettingsInput {
  serverId: string;
  settings: SaveSshSignInSettingsRequest;
  password?: string;
  totpCode?: string;
}

/** Saved when `problems` is empty; `settings` is null when the form's own check refused. */
export interface DeploySshSignInSaveResult {
  problems: string[];
  settings: SshSignInSettings | null;
}
