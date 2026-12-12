import type {
  ActivityActor,
  ActivityEntry,
  ActivityKind,
  AgentTeam,
  RunPhase,
  TaskStory,
} from '@runova/core';

/** What the orchestrator's main process side and the renderer tell each other (E148). */

/** An entry as the log returns it. `seq` is where it stands, for paging. */
export interface StoredActivity extends ActivityEntry {
  seq: number;
}

export interface ActivityQuery {
  projectId?: string | null;
  runId?: string | null;
  taskId?: string | null;
  /** The agent's name, as the log shows it. */
  actor?: string | null;
  kinds?: ActivityKind[];
  /** Text to find in what was said and done. */
  text?: string | null;
  /** Only entries before this `seq`. */
  before?: number | null;
  limit?: number;
}

export interface ActivityPage {
  entries: StoredActivity[];
  /** Pass as `before` for the next page. Null: there is no more. */
  next: number | null;
}

/** Someone who appears in the log, for its filter. */
export interface ActivityPerson extends Pick<ActivityActor, 'name' | 'kind'> {
  entries: number;
}

/** A run as the history keeps it, long after its live state is gone. */
export interface RunRecord {
  id: string;
  projectId: string;
  title: string;
  goal: string | null;
  team: AgentTeam;
  phase: RunPhase;
  tasks: { id: string; title: string; stage: string }[];
  tokens: number;
  createdAt: number;
  endedAt: number | null;
}

export interface TaskHistory {
  story: TaskStory;
  entries: StoredActivity[];
}
