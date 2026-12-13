import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  type AppNotification,
  getCliDefinition,
  guardThreshold,
  nextTaskId,
  type OrchestrationState,
  parseTaskFile,
  type RunNoticeKind,
  relayCapabilities,
} from '@runova/core';
import { app } from 'electron';
import { IPC } from '../../shared/ipcChannels';
import type { OrchestratorRunView, OrchestratorTabEvent } from '../../shared/orchestratorTypes';
import { setContextGuard } from '../agents/claudeHooks';
import { readSessionUsage, readTranscriptUsage } from '../agents/sessionUsage';
import { agentStatus } from '../agents/statusTracker';
import { isOnPath, supportsHeadlessPrompt } from '../cli/headlessPrompt';
import { streamHeadlessCliPrompt } from '../cli/headlessStream';
import { appNotificationInbox } from '../deploy/watcher';
import { broadcastToWindows } from '../ipc/send';
import { runningSessionIds, subscribeTerminalExit } from '../ipc/terminal';
import { forwardNotification } from '../notifications/forward';
import { showOsNotification } from '../notifications/osNotification';
import { contextWindowFor, readContextTokens } from '../relay/contextMeter';
import { planCommitter, schedulePlanCommit } from '../relay/planCommit';
import { getRelayRuntime } from '../relay/runtime';
import { relaySettings } from '../relay/store';
import {
  applyProposalFiles,
  readBoardFiles,
  relayFolder,
  setTaskStatusFile,
} from '../relay/taskFiles';
import { store } from '../store';
import { findProjectScope } from '../worktrees/resolve';
import { openActivityDb } from './activityDb';
import { createOrchestratorDriver, type OrchestratorDriver } from './driver';
import { teamGate } from './gate';
import { lanesBlocker } from './lanes';
import { handleTeamMcp } from './mcp';
import { createPlanRecorder } from './planRecords';
import { docsFor, setUpWorktree } from './prepare';
import { runCommandLine } from './runCommand';
import { getOrchestratorRuntime, setOrchestratorRuntime } from './runtime';
import {
  adoptWorkerSession,
  endWorkerSession,
  sendToWorker,
  sessionTab,
  startWorkerSession,
} from './sessions';
import { loadRunFiles, pruneOrchestratorProjects, saveRunFile } from './store';
import { runBreakDownTurn, runHeadTurn, runReviewTurn } from './turns';
import { TeamWorkspace, type WorkspaceHooks, type WorkspaceRecord } from './workspace';

const TICK_MS = 5_000;
/** A busy run changes many times a second. The window hears of it this often. */
const EMIT_MS = 100;
/** Which transcript reader knows each CLI's tokens. */
const USAGE_PROVIDER: Record<string, string> = {
  'claude-code': 'claude-code',
  'codex-cli': 'codex',
};

const inbox = appNotificationInbox({
  update: (change) => store.updateAppNotifications(change),
  changed: () => broadcastToWindows(IPC.appNotifications.onChanged),
});

async function folderOf(projectId: string, docsFolder: string) {
  const project = await findProjectScope(projectId);
  if (!project) throw new Error('That project is no longer in Runova.');
  return relayFolder(project.folderPath, docsFolder);
}

/** Sends the newest view of each run, a few times a second at most. */
function viewSender(): (view: OrchestratorRunView) => void {
  const waiting = new Map<string, OrchestratorRunView>();
  let timer: NodeJS.Timeout | null = null;
  return (view) => {
    waiting.set(view.state.id, view);
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      const views = [...waiting.values()];
      waiting.clear();
      for (const next of views) broadcastToWindows(IPC.orchestrator.onRun, next);
    }, EMIT_MS);
  };
}

const FINISHED: ReadonlySet<RunNoticeKind> = new Set(['ready', 'finished']);

async function notify(
  state: OrchestrationState,
  notice: { kind: RunNoticeKind; title: string; body: string },
): Promise<void> {
  const project = await findProjectScope(state.projectId).catch(() => null);
  const finished = FINISHED.has(notice.kind);
  const route = `/orchestrator?run=${encodeURIComponent(state.id)}`;
  const notification: AppNotification = {
    id: `orchestrator:${state.id}:${Date.now().toString(36)}:${notice.kind}`,
    kind: finished ? 'orchestrator-finished' : 'orchestrator-attention',
    title: notice.title,
    body: notice.body,
    projectId: state.projectId,
    projectName: project?.name ?? '',
    htmlUrl: null,
    route,
    createdAt: new Date().toISOString(),
    read: false,
  };
  await inbox.add(notification).catch(() => undefined);
  forwardNotification({
    category: 'relay',
    status: finished ? 'finished' : 'attention',
    project: project?.name ?? 'Runova',
    itemId: state.projectId,
  });
  showOsNotification({
    title: notice.title,
    body: project ? `${project.name}: ${notice.body}` : notice.body,
    route,
  });
}

/** Starts what runs teams, and picks up the runs that were going. Called once at startup. */
export async function startOrchestratorService(): Promise<void> {
  if (getOrchestratorRuntime()) return;
  const activity = openActivityDb(
    join(app.getPath('userData'), 'data', 'orchestrator-activity.db'),
  );
  const tabs = new Map<string, OrchestratorTabEvent>();
  const recorder = createPlanRecorder({
    folder: folderOf,
    changed: (projectId) => filesChanged(projectId),
  });
  let driver: OrchestratorDriver;

  function filesChanged(projectId: string): void {
    broadcastToWindows(IPC.relay.onChanged, { projectId, reason: 'files' });
    schedulePlanCommit(projectId);
  }

  function showTab(event: OrchestratorTabEvent): void {
    tabs.set(event.tabId, event);
    broadcastToWindows(IPC.orchestrator.onTab, event);
  }

  function runIdOf(tabId: string): string {
    return driver.sessionFor(tabId)?.run.id ?? '';
  }

  function workspaceHooks(state: OrchestrationState): WorkspaceHooks {
    return {
      setUp: (cwd, signal) => {
        // The user may have put the command right since the run started.
        const { setupCommand } = (driver.run(state.id)?.state ?? state).options;
        return setUpWorktree(state.projectId, cwd, setupCommand, signal);
      },
      // The driver keeps the record with the run and saves both.
      save: async () => undefined,
    };
  }

  const turn = (options: { cwd: string; signal: AbortSignal; onLine: (line: string) => void }) => ({
    ...options,
    stream: streamHeadlessCliPrompt,
  });

  driver = createOrchestratorDriver({
    now: Date.now,
    newId: () => randomUUID().slice(0, 8),
    loadRuns: async () => {
      const ids = new Set((await store.getProjects()).map((project) => project.id));
      await pruneOrchestratorProjects(ids).catch(() => undefined);
      return loadRunFiles(ids);
    },
    saveRun: saveRunFile,
    project: async (projectId) => {
      const project = await findProjectScope(projectId);
      return project ? { id: projectId, name: project.name, folderPath: project.folderPath } : null;
    },
    holdPlanCommits: (projectId, work) => planCommitter().holdOff(projectId, work),
    busy: async (projectId) =>
      getRelayRuntime()?.active(projectId)
        ? 'A relay is set up on this project. Cancel it or let it finish first.'
        : null,
    cliProblem: async (cliId, part) => {
      const cli = getCliDefinition(cliId);
      if (!cli) return `Runova does not know the CLI "${cliId}".`;
      if (part === 'turn' && !supportsHeadlessPrompt(cli)) {
        return `${cli.name} can not run in the background, so it can not lead or review.`;
      }
      return (await isOnPath(cli))
        ? null
        : `${cli.name} was not found on this computer. Install it, or pick another CLI for that agent.`;
    },
    docsFolder: async (projectId) => (await relaySettings(projectId)).docsFolder,
    taskBudget: async (projectId) => (await relaySettings(projectId)).options.defaultBudget,
    boardFiles: async (projectId, docsFolder) =>
      (await readBoardFiles(await folderOf(projectId, docsFolder))).files,
    setTaskStatus: async (projectId, docsFolder, taskId, status) => {
      await setTaskStatusFile(await folderOf(projectId, docsFolder), taskId, status);
    },
    applyPlan: async (projectId, docsFolder, proposal) =>
      (await applyProposalFiles(await folderOf(projectId, docsFolder), proposal)).written,
    taskSpecs: async (cwd, docsFolder, file) =>
      docsFor(cwd, docsFolder, parseTaskFile(file.file, file.content).specs),
    nextTaskId: (files) => nextTaskId(files.map((file) => file.task.id)),
    lanesBlocker,
    openWorkspace: async (project, state) =>
      TeamWorkspace.open(
        {
          folder: project.folderPath,
          runId: state.id,
          useLanes: state.lanes,
          baseDir: (await store.getSettings()).worktrees.baseDir,
        },
        workspaceHooks(state),
      ),
    restoreWorkspace: (record: WorkspaceRecord, state) =>
      new TeamWorkspace(record, workspaceHooks(state)),
    headTurn: (options, input, turnId) => runHeadTurn(turn(options), input, turnId),
    reviewTurn: (options, input) => runReviewTurn(turn(options), input),
    breakDownTurn: (options, input) => runBreakDownTurn(turn(options), input),
    runCommand: runCommandLine,
    startSession: async (request) => {
      const started = await startWorkerSession(request);
      showTab(sessionTab(runIdOf(request.tabId), request));
      return started;
    },
    adoptSession: async (request) => {
      await adoptWorkerSession(request);
      showTab(sessionTab(runIdOf(request.tabId), request));
    },
    sendToSession: sendToWorker,
    endSession: (projectId, tabId, keepTab) => {
      tabs.delete(tabId);
      endWorkerSession(tabId, keepTab);
      if (!keepTab) broadcastToWindows(IPC.orchestrator.onCloseTab, { projectId, tabId });
    },
    liveSessions: runningSessionIds,
    watchExit: (tabId, listener) => subscribeTerminalExit(tabId, () => listener()),
    readContext: async (tabId) => {
      const path = agentStatus.transcriptPath(tabId);
      return path ? readContextTokens(path) : null;
    },
    readTokens: async (tabId, cliId) => {
      const provider = USAGE_PROVIDER[cliId];
      const path = agentStatus.transcriptPath(tabId);
      const conversation = agentStatus.conversationTab(tabId)?.conversationId;
      if (!provider || !(path || conversation)) return null;
      const usage = path
        ? await readTranscriptUsage(provider, path)
        : await readSessionUsage(provider, conversation ?? '');
      // What was read back from the cache is left out: it would dwarf the work itself.
      return usage.status === 'ok' ? usage.tokens.total - usage.tokens.cacheRead : null;
    },
    contextLimit: async (projectId, tabId) => {
      const { options } = await relaySettings(projectId);
      if (options.runPastBudget) return null;
      return guardThreshold({
        budget: options.defaultBudget,
        share: options.guardShare,
        window: contextWindowFor(agentStatus.model(tabId)),
      });
    },
    armGuard: setContextGuard,
    hasMcp: (cliId) => relayCapabilities(cliId).mcp !== null,
    activity,
    record: (state, entry) => recorder.record(state, entry),
    notify: (state, notice) => void notify(state, notice),
    emitRun: viewSender(),
    emitActivity: (entry) => broadcastToWindows(IPC.orchestrator.onActivity, entry),
    emitFeed: (event) => broadcastToWindows(IPC.orchestrator.onFeed, event),
    emitFilesChanged: filesChanged,
  });
  const created = driver;

  setOrchestratorRuntime({
    driver: created,
    activity,
    tabs: () => [...tabs.values()],
    gate: (body) => {
      const answer = teamGate(
        {
          driver: created,
          forwardStop: (tabId) => void agentStatus.hook(tabId, 'stop'),
        },
        body,
      );
      return answer.handled ? { output: answer.output } : null;
    },
    mcp: (body) =>
      typeof body.sessionId === 'string' && created.owns(body.sessionId)
        ? handleTeamMcp(created, body)
        : null,
  });
  agentStatus.subscribe((tabId, status) => created.onAgentStatus(tabId, status));

  await created.startup();
  setInterval(() => void created.tick().catch(() => undefined), TICK_MS).unref();
}
