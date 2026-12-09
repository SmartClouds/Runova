import type {
  AcceptServerChangesRequest,
  ServerChangeAction,
  ServerChangeInfo,
  ServerChangeKind,
  ServerChangeStatus,
  ServerChangesActionResult,
  ServerChangesQuery,
  ServerChangesReport,
  ServerKeyInfo,
  UndoServerChangeRequest,
  WatchedPlaceInfo,
} from './deploy/protocol/generated/Runova.ServerCore.Contracts';

/**
 * The Server changes card (T037): what changed in the places attackers use to stay (SSH keys,
 * users, sudo, cron, units, ld.so.preload, SUID files, sshd's settings). Admins read it and check
 * now; "This was me" and Undo for an added key need a fresh step-up.
 */

export type {
  AcceptServerChangesRequest,
  ServerChangeAction,
  ServerChangeInfo,
  ServerChangeKind,
  ServerChangeStatus,
  ServerChangesActionResult,
  ServerChangesQuery,
  ServerChangesReport,
  ServerKeyInfo,
  UndoServerChangeRequest,
  WatchedPlaceInfo,
};

export interface DeployServerChangesInput {
  serverId: string;
  /** Only this kind; every kind when absent. */
  kind?: ServerChangeKind;
  /** Every status instead of only the changes still waiting. */
  all?: boolean;
  /** The next page: changes older than this id. */
  beforeId?: number;
}

export interface DeployServerChangesAcceptInput {
  serverId: string;
  ids: number[];
  note?: string;
  password?: string;
  totpCode?: string;
}

export interface DeployServerChangesUndoInput {
  serverId: string;
  id: number;
  password?: string;
  totpCode?: string;
}
