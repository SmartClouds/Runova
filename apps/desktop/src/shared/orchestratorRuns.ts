import { isRunOver, type OrchestrationState, runPhaseText, type StatusText } from '@runova/core';
import type { OrchestratorRunView, RunRecord } from './orchestratorTypes';

/** A run from either place it can be read: the live state, or the history. */
export interface RunInfo {
  id: string;
  projectId: string;
  title: string;
  goal: string | null;
  team: OrchestrationState['team'];
  status: StatusText;
  over: boolean;
  tasks: { id: string; title: string; stage: string }[];
  done: number;
  tokens: number;
  createdAt: number;
  endedAt: number | null;
  view: OrchestratorRunView | null;
}

export function runInfo(source: OrchestratorRunView | RunRecord): RunInfo {
  const view = 'state' in source ? source : null;
  const run = view ? view.state : (source as RunRecord);
  const over = isRunOver(run);
  return {
    id: run.id,
    projectId: run.projectId,
    title: run.title,
    goal: run.goal,
    team: run.team,
    status:
      view || over
        ? runPhaseText(run.phase, Boolean(view?.state.paused))
        : // The history knows of it, but nothing runs it any more.
          { label: 'Not finished', tone: 'neutral' },
    over: over || !view,
    tasks: run.tasks.map((task) => ({ id: task.id, title: task.title, stage: task.stage })),
    done: run.tasks.filter((task) => task.stage === 'done').length,
    tokens: run.tokens,
    createdAt: run.createdAt,
    endedAt: run.endedAt,
    view,
  };
}

/** Live runs first, then the history, each run once. */
export function mergeRuns(
  live: readonly OrchestratorRunView[],
  history: readonly RunRecord[],
): RunInfo[] {
  const seen = new Set(live.map((view) => view.state.id));
  const all = [...live.map(runInfo), ...history.filter((run) => !seen.has(run.id)).map(runInfo)];
  return all.sort((a, b) => Number(a.over) - Number(b.over) || b.createdAt - a.createdAt);
}
