import type { ActivityEntry, AgentTeam } from '@runova/core';
import { ipcRenderer } from 'electron';
import { IPC } from '../shared/ipcChannels';
import type {
  ActivityPage,
  ActivityPerson,
  ActivityQuery,
  OrchestratorAction,
  OrchestratorCloseTabEvent,
  OrchestratorExportFormat,
  OrchestratorFeedEvent,
  OrchestratorPreparation,
  OrchestratorProjectSettings,
  OrchestratorRunView,
  OrchestratorSettingsPatch,
  OrchestratorStartInput,
  OrchestratorStartResult,
  OrchestratorTabEvent,
  RunRecord,
  TaskHistory,
} from '../shared/orchestratorTypes';

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const channels = IPC.orchestrator;

/** The orchestrator (E149): teams, their runs, and everything that happened in them. */
export function createOrchestrator() {
  return {
    runs: (projectId?: string | null): Promise<OrchestratorRunView[]> =>
      ipcRenderer.invoke(channels.runs, projectId ?? null),
    run: (runId: string): Promise<OrchestratorRunView | null> =>
      ipcRenderer.invoke(channels.run, runId),
    prepare: (projectId: string): Promise<OrchestratorPreparation> =>
      ipcRenderer.invoke(channels.prepare, projectId),
    start: (input: OrchestratorStartInput): Promise<OrchestratorStartResult> =>
      ipcRenderer.invoke(channels.start, input),
    act: (runId: string, action: OrchestratorAction): Promise<void> =>
      ipcRenderer.invoke(channels.act, runId, action),
    discard: (runId: string): Promise<void> => ipcRenderer.invoke(channels.discard, runId),
    feed: (runId: string): Promise<OrchestratorFeedEvent[]> =>
      ipcRenderer.invoke(channels.feed, runId),
    teams: (): Promise<AgentTeam[]> => ipcRenderer.invoke(channels.teams),
    saveTeam: (team: AgentTeam): Promise<AgentTeam[]> =>
      ipcRenderer.invoke(channels.saveTeam, team),
    removeTeam: (teamId: string): Promise<AgentTeam[]> =>
      ipcRenderer.invoke(channels.removeTeam, teamId),
    settings: (projectId: string): Promise<OrchestratorProjectSettings> =>
      ipcRenderer.invoke(channels.settings, projectId),
    saveSettings: (
      projectId: string,
      patch: OrchestratorSettingsPatch,
    ): Promise<OrchestratorProjectSettings> =>
      ipcRenderer.invoke(channels.saveSettings, projectId, patch),
    activity: (query: ActivityQuery): Promise<ActivityPage> =>
      ipcRenderer.invoke(channels.activity, query),
    people: (scope: {
      projectId?: string | null;
      runId?: string | null;
    }): Promise<ActivityPerson[]> => ipcRenderer.invoke(channels.people, scope),
    history: (projectId?: string | null): Promise<RunRecord[]> =>
      ipcRenderer.invoke(channels.history, projectId ?? null),
    taskHistory: (projectId: string, taskId: string): Promise<TaskHistory> =>
      ipcRenderer.invoke(channels.taskHistory, projectId, taskId),
    exportRun: (runId: string, format: OrchestratorExportFormat): Promise<string | null> =>
      ipcRenderer.invoke(channels.exportRun, runId, format),
    removeRun: (runId: string): Promise<void> => ipcRenderer.invoke(channels.removeRun, runId),
    tabs: (): Promise<OrchestratorTabEvent[]> => ipcRenderer.invoke(channels.tabs),
    onRun: (callback: (view: OrchestratorRunView) => void) => subscribe(channels.onRun, callback),
    onRunRemoved: (callback: (runId: string) => void) => subscribe(channels.onRunRemoved, callback),
    onActivity: (callback: (entry: ActivityEntry) => void) =>
      subscribe(channels.onActivity, callback),
    onFeed: (callback: (event: OrchestratorFeedEvent) => void) =>
      subscribe(channels.onFeed, callback),
    onTab: (callback: (event: OrchestratorTabEvent) => void) => subscribe(channels.onTab, callback),
    onCloseTab: (callback: (event: OrchestratorCloseTabEvent) => void) =>
      subscribe(channels.onCloseTab, callback),
  };
}
