import { writeFile } from 'node:fs/promises';
import { taskStory } from '@runova/core';
import { dialog, ipcMain } from 'electron';
import { z } from 'zod';
import { IPC } from '../../shared/ipcChannels';
import type {
  ActivityPage,
  ActivityPerson,
  OrchestratorFeedEvent,
  OrchestratorPreparation,
  OrchestratorProjectSettings,
  OrchestratorRunView,
  OrchestratorStartResult,
  OrchestratorTabEvent,
  RunRecord,
  TaskHistory,
} from '../../shared/orchestratorTypes';
import { exportRun } from '../orchestrator/exportRun';
import {
  actionSchema,
  activitySchema,
  projectIdSchema,
  runIdSchema,
  scopeSchema,
  startSchema,
  taskIdSchema,
} from '../orchestrator/input';
import { prepareRun } from '../orchestrator/prepare';
import { getOrchestratorRuntime, type OrchestratorRuntime } from '../orchestrator/runtime';
import {
  listTeams,
  projectSettings,
  removeRunFile,
  removeTeam,
  saveProjectSettings,
  saveTeam,
  settingsPatchSchema,
  teamSchema,
} from '../orchestrator/store';
import { broadcastToWindows } from './send';

/**
 * The orchestrator (E149). Ids, plain data and the user's own words come in, each checked here.
 * The renderer can do what a user does to a run; what agents do only ever comes from the driver.
 */

function runtime(): OrchestratorRuntime {
  const current = getOrchestratorRuntime();
  if (!current) throw new Error('The orchestrator is still starting. Try again in a moment.');
  return current;
}

export function registerOrchestratorHandlers(): void {
  ipcMain.handle(IPC.orchestrator.runs, (_event, projectId: unknown): OrchestratorRunView[] =>
    runtime().driver.runs(projectIdSchema.nullish().parse(projectId)),
  );
  ipcMain.handle(IPC.orchestrator.run, (_event, run: unknown): OrchestratorRunView | null =>
    runtime().driver.run(runIdSchema.parse(run)),
  );
  ipcMain.handle(
    IPC.orchestrator.prepare,
    (_event, projectId: unknown): Promise<OrchestratorPreparation> =>
      prepareRun(projectIdSchema.parse(projectId)),
  );
  ipcMain.handle(
    IPC.orchestrator.start,
    (_event, input: unknown): Promise<OrchestratorStartResult> =>
      runtime().driver.start(startSchema.parse(input)),
  );
  ipcMain.handle(IPC.orchestrator.act, (_event, run: unknown, action: unknown): void =>
    runtime().driver.send(runIdSchema.parse(run), actionSchema.parse(action)),
  );
  ipcMain.handle(
    IPC.orchestrator.discard,
    (_event, run: unknown): Promise<void> => runtime().driver.discard(runIdSchema.parse(run)),
  );
  ipcMain.handle(IPC.orchestrator.feed, (_event, run: unknown): OrchestratorFeedEvent[] =>
    runtime().driver.feed(runIdSchema.parse(run)),
  );

  ipcMain.handle(IPC.orchestrator.teams, () => listTeams());
  ipcMain.handle(IPC.orchestrator.saveTeam, (_event, team: unknown) =>
    saveTeam(teamSchema.parse(team)),
  );
  ipcMain.handle(IPC.orchestrator.removeTeam, (_event, teamId: unknown) =>
    removeTeam(projectIdSchema.parse(teamId)),
  );
  ipcMain.handle(
    IPC.orchestrator.settings,
    (_event, projectId: unknown): Promise<OrchestratorProjectSettings> =>
      projectSettings(projectIdSchema.parse(projectId)),
  );
  ipcMain.handle(
    IPC.orchestrator.saveSettings,
    (_event, projectId: unknown, patch: unknown): Promise<OrchestratorProjectSettings> =>
      saveProjectSettings(projectIdSchema.parse(projectId), settingsPatchSchema.parse(patch)),
  );

  ipcMain.handle(
    IPC.orchestrator.activity,
    (_event, query: unknown): ActivityPage => runtime().activity.query(activitySchema.parse(query)),
  );
  ipcMain.handle(IPC.orchestrator.people, (_event, scope: unknown): ActivityPerson[] =>
    runtime().activity.people(scopeSchema.parse(scope)),
  );
  ipcMain.handle(IPC.orchestrator.history, (_event, projectId: unknown): RunRecord[] =>
    runtime().activity.runs(projectIdSchema.nullish().parse(projectId)),
  );
  ipcMain.handle(
    IPC.orchestrator.taskHistory,
    (_event, projectId: unknown, task: unknown): TaskHistory => {
      const wanted = taskIdSchema.parse(task);
      const entries = runtime().activity.forTask(projectIdSchema.parse(projectId), wanted);
      return { story: taskStory(entries, wanted), entries };
    },
  );
  ipcMain.handle(
    IPC.orchestrator.exportRun,
    async (_event, run: unknown, format: unknown): Promise<string | null> => {
      const kind = z.enum(['markdown', 'json']).parse(format);
      const file = exportRun(runtime().activity, runIdSchema.parse(run), kind);
      if (!file) throw new Error('That run is no longer in the history.');
      const picked = await dialog.showSaveDialog({
        defaultPath: file.fileName,
        filters:
          kind === 'markdown'
            ? [{ name: 'Markdown', extensions: ['md'] }]
            : [{ name: 'JSON', extensions: ['json'] }],
      });
      if (picked.canceled || !picked.filePath) return null;
      await writeFile(picked.filePath, file.content, 'utf8');
      return picked.filePath;
    },
  );
  ipcMain.handle(IPC.orchestrator.removeRun, async (_event, run: unknown): Promise<void> => {
    const { driver, activity } = runtime();
    const wanted = runIdSchema.parse(run);
    await driver.forget(wanted);
    await removeRunFile(wanted);
    activity.removeRun(wanted);
    broadcastToWindows(IPC.orchestrator.onRunRemoved, wanted);
  });

  ipcMain.handle(
    IPC.orchestrator.tabs,
    (): OrchestratorTabEvent[] => getOrchestratorRuntime()?.tabs() ?? [],
  );
}
