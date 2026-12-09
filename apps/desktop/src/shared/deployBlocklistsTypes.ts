import type {
  BlocklistAddressCheck,
  BlocklistDrop,
  BlocklistDropCount,
  BlocklistMatch,
  BlocklistSourceInfo,
  BlocklistState,
  BlocklistsInfo,
  BlocklistsResult,
} from './deploy/protocol/generated/Runova.ServerCore.Contracts';

/**
 * Shared blocklists (T039): well-known lists of bad addresses the server downloads itself and has
 * nginx refuse on every site. An API key a source needs goes to the core and never comes back:
 * the app only learns that one is saved.
 */

export type {
  BlocklistAddressCheck,
  BlocklistDrop,
  BlocklistDropCount,
  BlocklistMatch,
  BlocklistSourceInfo,
  BlocklistState,
  BlocklistsInfo,
  BlocklistsResult,
};

/** A password or an authenticator code, for the calls that need a step-up. */
export interface DeployBlocklistProof {
  password?: string;
  totpCode?: string;
}

/** Turn a source on (Owner, step-up) or off (Admin). */
export interface DeployBlocklistSourceInput extends DeployBlocklistProof {
  serverId: string;
  sourceId: string;
}

/** Save a source's API key, or remove it with an empty key (Owner, step-up). */
export interface DeployBlocklistKeyInput extends DeployBlocklistProof {
  serverId: string;
  sourceId: string;
  key: string;
}

export interface DeployBlocklistCheckInput {
  serverId: string;
  address: string;
}
