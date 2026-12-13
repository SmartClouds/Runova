import { writeFile } from 'node:fs/promises';
import { ACTIVITY_KINDS, taskStory } from '@runova/core';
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
import { prepareRun } from '../orchestrator/prepare';
import { getOrchestratorRuntime, type OrchestratorRuntime } from '../orchestrator/runtime';
import {
  listTeams,
  optionsPatchSchema,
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

const id = z.string().min(1).max(128);
const runId = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);
const taskId = z.string().regex(/^T\d{3,}$/);
const words = z.string().trim().min(1).max(20_000);
const note = z.string().trim().max(20_000);

const startSchema = z
  .object({
    projectId: id,
    goal: note.nullish(),
    taskIds: z.array(taskId).max(200).nullish(),
    title: z.string().trim().max(200).nullish(),
    team: teamSchema,
    options: optionsPatchSchema.optional(),
    worktrees: z.boolean(),
  })
  .strict();

const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('planApproved') }).strict(),
  z.object({ type: z.literal('planRejected'), note }).strict(),
  z
    .object({
      type: z.literal('userAnswered'),
      questionId: z.string().regex(/^Q\d{1,6}$/),
      text: words,
    })
    .strict(),
  z.object({ type: z.literal('userMessage'), text: words }).strict(),
  z.object({ type: z.literal('userRetried'), taskId, note }).strict(),
  z.object({ type: z.literal('userSkipped'), taskId }).strict(),
  z.object({ type: z.literal('optionsChanged'), patch: optionsPatchSchema }).strict(),
  z.object({ type: z.literal('pause') }).strict(),
  z.object({ type: z.literal('resume'), withoutTests: z.boolean().optional() }).strict(),
  z.object({ type: z.literal('stop') }).strict(),
  z.object({ type: z.literal('land') }).strict(),
]);

const activitySchema = z
  .object({
    projectId: id.nullish(),
    runId: runId.nullish(),
    taskId: taskId.nullish(),
    actor: z.string().max(200).nullish(),
    kinds: z.array(z.enum(ACTIVITY_KINDS)).max(ACTIVITY_KINDS.length).optional(),
    text: z.string().max(500).nullish(),
    before: z.number().int().nonnegative().nullish(),
    limit: z.number().int().min(1).max(500).optional(),
  })
  .strict();

const scopeSchema = z.object({ projectId: id.nullish(), runId: runId.nullish() }).strict();

function runtime(): OrchestratorRuntime {
  const current = getOrchestratorRuntime();
  if (!current) throw new Error('The orchestrator is still starting. Try again in a moment.');
  return current;
}

export function registerOrchestratorHandlers(): void {
  ipcMain.handle(IPC.orchestrator.runs, (_event, projectId: unknown): OrchestratorRunView[] =>
    runtime().driver.runs(id.nullish().parse(projectId)),
  );
  ipcMain.handle(IPC.orchestrator.run, (_event, run: unknown): OrchestratorRunView | null =>
    runtime().driver.run(runId.parse(run)),
  );
  ipcMain.handle(
    IPC.orchestrator.prepare,
    (_event, projectId: unknown): Promise<OrchestratorPreparation> =>
      prepareRun(id.parse(projectId)),
  );
  ipcMain.handle(
    IPC.orchestrator.start,
    (_event, input: unknown): Promise<OrchestratorStartResult> =>
      runtime().driver.start(startSchema.parse(input)),
  );
  ipcMain.handle(IPC.orchestrator.act, (_event, run: unknown, action: unknown): void =>
    runtime().driver.send(runId.parse(run), actionSchema.parse(action)),
  );
  ipcMain.handle(
    IPC.orchestrator.discard,
    (_event, run: unknown): Promise<void> => runtime().driver.discard(runId.parse(run)),
  );
  ipcMain.handle(IPC.orchestrator.feed, (_event, run: unknown): OrchestratorFeedEvent[] =>
    runtime().driver.feed(runId.parse(run)),
  );

  ipcMain.handle(IPC.orchestrator.teams, () => listTeams());
  ipcMain.handle(IPC.orchestrator.saveTeam, (_event, team: unknown) =>
    saveTeam(teamSchema.parse(team)),
  );
  ipcMain.handle(IPC.orchestrator.removeTeam, (_event, teamId: unknown) =>
    removeTeam(id.parse(teamId)),
  );
  ipcMain.handle(
    IPC.orchestrator.settings,
    (_event, projectId: unknown): Promise<OrchestratorProjectSettings> =>
      projectSettings(id.parse(projectId)),
  );
  ipcMain.handle(
    IPC.orchestrator.saveSettings,
    (_event, projectId: unknown, patch: unknown): Promise<OrchestratorProjectSettings> =>
      saveProjectSettings(id.parse(projectId), settingsPatchSchema.parse(patch)),
  );

  ipcMain.handle(
    IPC.orchestrator.activity,
    (_event, query: unknown): ActivityPage => runtime().activity.query(activitySchema.parse(query)),
  );
  ipcMain.handle(IPC.orchestrator.people, (_event, scope: unknown): ActivityPerson[] =>
    runtime().activity.people(scopeSchema.parse(scope)),
  );
  ipcMain.handle(IPC.orchestrator.history, (_event, projectId: unknown): RunRecord[] =>
    runtime().activity.runs(id.nullish().parse(projectId)),
  );
  ipcMain.handle(
    IPC.orchestrator.taskHistory,
    (_event, projectId: unknown, task: unknown): TaskHistory => {
      const wanted = taskId.parse(task);
      const entries = runtime().activity.forTask(id.parse(projectId), wanted);
      return { story: taskStory(entries, wanted), entries };
    },
  );
  ipcMain.handle(
    IPC.orchestrator.exportRun,
    async (_event, run: unknown, format: unknown): Promise<string | null> => {
      const kind = z.enum(['markdown', 'json']).parse(format);
      const file = exportRun(runtime().activity, runId.parse(run), kind);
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
    const wanted = runId.parse(run);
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
