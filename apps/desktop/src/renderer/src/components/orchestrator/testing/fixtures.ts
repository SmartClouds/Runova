import {
  type ActivityActor,
  type ActivityEntry,
  type AgentTeam,
  createOrchestration,
  type OrchestrationState,
  type OrchestratorTask,
  RUNOVA_ACTOR,
  runInbox,
  TEAM_PRESETS,
  type WorkSession,
} from '@runova/core';
import type { OrchestratorRunView, RunRecord, StoredActivity } from '@shared/orchestratorTypes';

/** Shapes for the orchestrator's renderer tests: a team, a run in any state, and its log. */

export const T0 = Date.UTC(2026, 11, 13, 10);
export const MIN = 60_000;
export const team = TEAM_PRESETS[0] as AgentTeam;

export function task(id: string, patch: Partial<OrchestratorTask> = {}): OrchestratorTask {
  const [base] = createOrchestration({
    id: 'x',
    projectId: 'p1',
    title: '',
    goal: null,
    docsFolder: 'docs',
    team,
    options: {},
    lanes: true,
    tasks: [{ id, title: `Build ${id}`, file: `${id}.md`, depends: [] }],
    now: T0,
  }).tasks;
  return { ...(base as OrchestratorTask), ...patch };
}

export function assigned(id: string, patch: Partial<OrchestratorTask> = {}): OrchestratorTask {
  return task(id, {
    assignment: {
      tests: 'builder',
      build: 'builder',
      review: 'head',
      areas: [`src/${id}`],
      testFirst: true,
      why: `${id} touches its own files.`,
    },
    ...patch,
  });
}

export function session(patch: Partial<WorkSession> = {}): WorkSession {
  return {
    id: 's1',
    tabId: 'tab-1',
    seatId: 'builder#1',
    no: 1,
    phase: 'working',
    startedAt: T0,
    exact: true,
    started: true,
    sawWork: true,
    quietSince: null,
    reminded: false,
    contextTokens: null,
    ...patch,
  };
}

export function state(patch: Partial<OrchestrationState> = {}): OrchestrationState {
  return {
    ...createOrchestration({
      id: 'run1',
      projectId: 'p1',
      title: 'Build the shop',
      goal: null,
      docsFolder: 'docs',
      team,
      options: { testCommand: 'npm test' },
      lanes: true,
      tasks: [],
      now: T0,
    }),
    phase: 'running',
    planApproved: true,
    tasks: [assigned('T001'), assigned('T002')],
    ...patch,
  };
}

export function view(
  patch: Partial<OrchestrationState> = {},
  kept: string[] = [],
): OrchestratorRunView {
  const full = state(patch);
  return { state: full, inbox: runInbox(full), kept };
}

export function record(patch: Partial<RunRecord> = {}): RunRecord {
  return {
    id: 'old1',
    projectId: 'p1',
    title: 'Add the checkout',
    goal: null,
    team,
    phase: 'complete',
    tasks: [{ id: 'T001', title: 'Build T001', stage: 'done' }],
    tokens: 120_000,
    createdAt: T0 - 60 * MIN,
    endedAt: T0 - 20 * MIN,
    ...patch,
  };
}

export const opus: ActivityActor = {
  kind: 'head',
  seatId: 'head',
  name: 'Opus',
  role: 'Head',
  cliId: 'claude-code',
  model: 'opus',
  effort: 'high',
};

export const sonnet: ActivityActor = {
  ...opus,
  kind: 'agent',
  seatId: 'builder#1',
  name: 'Sonnet 1',
  role: 'Builder',
  model: 'sonnet',
  effort: 'medium',
};

export function entry(no: number, patch: Partial<ActivityEntry> = {}): StoredActivity {
  return {
    seq: no,
    id: `run1:${no}`,
    runId: 'run1',
    projectId: 'p1',
    at: T0 + no * MIN,
    taskId: 'T001',
    actor: RUNOVA_ACTOR,
    kind: 'work',
    summary: `Entry ${no}`,
    detail: '',
    stage: null,
    result: null,
    questionId: null,
    ...patch,
  };
}
