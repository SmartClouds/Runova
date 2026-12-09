import type {
  ContainerProcessesQuery,
  KillProcessRequest,
  ProcessActionResult,
  ProcessConnectionInfo,
  ProcessEvidenceInfo,
  ProcessEvidenceQuery,
  ProcessEvidenceReport,
  ProcessEvidenceStatus,
  ProcessNodeInfo,
  ProcessReasonInfo,
  ProcessRule,
  ProcessTreeInfo,
  ReviewProcessEvidenceRequest,
  StopProcessContainerRequest,
} from './deploy/protocol/generated/Runova.ServerCore.Contracts';

/**
 * Suspicious processes (T038): what the core's process watch flagged (a web runtime starting a
 * shell, a crypto miner...), the evidence it kept, and the live process tree of a container.
 * Admins only, since command lines can hold secrets. A command line is always an argument array.
 */

export type {
  ContainerProcessesQuery,
  KillProcessRequest,
  ProcessActionResult,
  ProcessConnectionInfo,
  ProcessEvidenceInfo,
  ProcessEvidenceQuery,
  ProcessEvidenceReport,
  ProcessEvidenceStatus,
  ProcessNodeInfo,
  ProcessReasonInfo,
  ProcessRule,
  ProcessTreeInfo,
  ReviewProcessEvidenceRequest,
  StopProcessContainerRequest,
};

export interface DeployProcessEvidenceInput {
  serverId: string;
  /** One piece of evidence, with its snapshot. */
  id?: number;
  /** Reviewed evidence too, not only what is open. */
  all?: boolean;
}

export interface DeployContainerProcessesInput {
  serverId: string;
  /** The container's id or name; the host's own processes when absent. */
  container?: string;
}

export interface DeployKillProcessInput {
  serverId: string;
  /** The container's full id; absent for a process on the host. */
  container?: string;
  pid: number;
  startTicks: number;
  evidenceId?: number;
}

export interface DeployStopProcessContainerInput {
  serverId: string;
  /** The container's full id. */
  container: string;
  evidenceId?: number;
}

export interface DeployReviewProcessEvidenceInput {
  serverId: string;
  ids: number[];
  note?: string;
}
