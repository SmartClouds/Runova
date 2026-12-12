import type { OrchestratorTabEvent } from '../../shared/orchestratorTypes';
import type { ActivityDb } from './activityDb';
import type { OrchestratorDriver } from './driver';

/**
 * What runs teams. The IPC handlers and Relay reach it through here, so they do not depend on how
 * it is built or when it starts.
 */
export interface OrchestratorRuntime {
  driver: OrchestratorDriver;
  activity: ActivityDb;
  /** The terminals of agents that are at work, for a window that just opened. */
  tabs(): OrchestratorTabEvent[];
  /** A hook of an agent's session. Null: the session is not a team's. */
  gate(body: Record<string, unknown>): { output: Record<string, unknown> | null } | null;
  /** A tool call of an agent's session. Null: the session is not a team's. */
  mcp(body: Record<string, unknown>): Promise<{ status: number; payload: unknown }> | null;
}

let runtime: OrchestratorRuntime | null = null;

export function setOrchestratorRuntime(next: OrchestratorRuntime | null): void {
  runtime = next;
}

export function getOrchestratorRuntime(): OrchestratorRuntime | null {
  return runtime;
}
