import { prepareRun } from '../../orchestrator/prepare';
import { getOrchestratorRuntime, type OrchestratorRuntime } from '../../orchestrator/runtime';
import { listTeams, projectSettings } from '../../orchestrator/store';
import { buildRelayBoard } from '../../relay/board';
import { store } from '../../store';
import type { ManageTeamDeps } from './teamMethods';

function runtime(): OrchestratorRuntime {
  const live = getOrchestratorRuntime();
  if (!live) throw new Error('Teams are still starting on the computer. Try again in a moment.');
  return live;
}

/** Teams on the phone (E169), through the same runs, log and saved teams as the window. */
export const liveTeams: ManageTeamDeps = {
  now: () => Date.now(),
  projects: async () => (await store.getProjects()).map(({ id, name }) => ({ id, name })),
  live: () => runtime().driver.runs(null),
  feed: (runId) => runtime().driver.feed(runId),
  send: (runId, action) => runtime().driver.send(runId, action),
  start: (input) => runtime().driver.start(input),
  activity: {
    runs: (projectId, limit) => runtime().activity.runs(projectId, limit),
    run: (runId) => runtime().activity.run(runId),
    forRun: (runId) => runtime().activity.forRun(runId),
    query: (query) => runtime().activity.query(query),
    people: (scope) => runtime().activity.people(scope),
  },
  teams: listTeams,
  settings: projectSettings,
  prepare: prepareRun,
  tasks: async (projectId) =>
    (await buildRelayBoard(projectId)).tasks.map(({ id, title, status, depends }) => ({
      id,
      title,
      status,
      depends,
    })),
};
