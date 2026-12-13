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

/** The orchestrator (E149): teams, their runs, and everything that happened in them. */
export function createOrchestrator() {
  return {
    runs: (projectId?: string | null): Promise<OrchestratorRunView[]> =>
      ipcRenderer.invoke(IPC.orchestrator.runs, projectId ?? null),
    run: (runId: string): Promise<OrchestratorRunView | null> =>
      ipcRenderer.invoke(IPC.orchestrator.run, runId),
    prepare: (projectId: string): Promise<OrchestratorPreparation> =>
      ipcRenderer.invoke(IPC.orchestrator.prepare, projectId),
    start: (input: OrchestratorStartInput): Promise<OrchestratorStartResult> =>
      ipcRenderer.invoke(IPC.orchestrator.start, input),
    act: (runId: string, action: OrchestratorAction): Promise<void> =>
      ipcRenderer.invoke(IPC.orchestrator.act, runId, action),
    discard: (runId: string): Promise<void> => ipcRenderer.invoke(IPC.orchestrator.discard, runId),
    feed: (runId: string): Promise<OrchestratorFeedEvent[]> =>
      ipcRenderer.invoke(IPC.orchestrator.feed, runId),
    teams: (): Promise<AgentTeam[]> => ipcRenderer.invoke(IPC.orchestrator.teams),
    saveTeam: (team: AgentTeam): Promise<AgentTeam[]> =>
      ipcRenderer.invoke(IPC.orchestrator.saveTeam, team),
    removeTeam: (teamId: string): Promise<AgentTeam[]> =>
      ipcRenderer.invoke(IPC.orchestrator.removeTeam, teamId),
    settings: (projectId: string): Promise<OrchestratorProjectSettings> =>
      ipcRenderer.invoke(IPC.orchestrator.settings, projectId),
    saveSettings: (
      projectId: string,
      patch: OrchestratorSettingsPatch,
    ): Promise<OrchestratorProjectSettings> =>
      ipcRenderer.invoke(IPC.orchestrator.saveSettings, projectId, patch),
    activity: (query: ActivityQuery): Promise<ActivityPage> =>
      ipcRenderer.invoke(IPC.orchestrator.activity, query),
    people: (scope: {
      projectId?: string | null;
      runId?: string | null;
    }): Promise<ActivityPerson[]> => ipcRenderer.invoke(IPC.orchestrator.people, scope),
    history: (projectId?: string | null): Promise<RunRecord[]> =>
      ipcRenderer.invoke(IPC.orchestrator.history, projectId ?? null),
    taskHistory: (projectId: string, taskId: string): Promise<TaskHistory> =>
      ipcRenderer.invoke(IPC.orchestrator.taskHistory, projectId, taskId),
    exportRun: (runId: string, format: OrchestratorExportFormat): Promise<string | null> =>
      ipcRenderer.invoke(IPC.orchestrator.exportRun, runId, format),
    removeRun: (runId: string): Promise<void> =>
      ipcRenderer.invoke(IPC.orchestrator.removeRun, runId),
    tabs: (): Promise<OrchestratorTabEvent[]> => ipcRenderer.invoke(IPC.orchestrator.tabs),
    onRun: (callback: (view: OrchestratorRunView) => void) =>
      subscribe(IPC.orchestrator.onRun, callback),
    onRunRemoved: (callback: (runId: string) => void) =>
      subscribe(IPC.orchestrator.onRunRemoved, callback),
    onActivity: (callback: (entry: ActivityEntry) => void) =>
      subscribe(IPC.orchestrator.onActivity, callback),
    onFeed: (callback: (event: OrchestratorFeedEvent) => void) =>
      subscribe(IPC.orchestrator.onFeed, callback),
    onTab: (callback: (event: OrchestratorTabEvent) => void) =>
      subscribe(IPC.orchestrator.onTab, callback),
    onCloseTab: (callback: (event: OrchestratorCloseTabEvent) => void) =>
      subscribe(IPC.orchestrator.onCloseTab, callback),
  };
}
