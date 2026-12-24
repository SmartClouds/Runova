import { open, stat } from 'node:fs/promises';
import os from 'node:os';
import { chatReaderFor } from '@runova/core';
import type { ManageTerminal } from '@runova/protocol';
import { agentStatus } from '../../agents/statusTracker';
import { androidSnapshot } from '../../android/runtime';
import { getAndroidSdk } from '../../android/sdk';
import { isDockerAvailable, listContainers } from '../../docker/dockerCli';
import { getErrorTrackingService } from '../../errorTracking/service';
import { readErrorTracking } from '../../errorTracking/store';
import { repoKeyOfFolder } from '../../forge/resolve';
import { readGithubAccount } from '../../git/githubAccount';
import { getGitlabService } from '../../gitlab/service';
import {
  checkHealthNow,
  healthTargetDetail,
  listHealthSummaries,
  setHealthPaused,
} from '../../ipc/health';
import { ipGeo } from '../../ipc/ipGeo';
import { setProjectArchived } from '../../ipc/projects';
import { sampleSystemStats } from '../../ipc/systemStats';
import {
  createTerminalSession,
  runningSessionIds,
  subscribeTerminalExit,
  subscribeTerminalOutput,
  terminalSessionShell,
  terminalUsage,
  writeToSession,
} from '../../ipc/terminal';
import { appendPhoneFile, createPhoneFile, removePhoneFile } from '../../phoneFiles';
import {
  cancelWorkflowRun,
  dispatchWorkflow,
  fetchJobLog,
  fetchProjectsLatestRuns,
  fetchRunDetails,
  fetchWorkflowRefs,
} from '../../pipelines/forgePipelines';
import { refreshProjectPipelineStatus, schedulePipelineCheck } from '../../pipelines/watcher';
import { keepAwake } from '../../power/keepAwake';
import { phoneProjectIcon } from '../../projectIcons';
import { getRelayRuntime } from '../../relay/runtime';
import { runningSftpTransfers } from '../../sftp';
import { store } from '../../store';
import { studioService } from '../../studio';
import { onStudioEvent } from '../../studio/host';
import { getAllUsage } from '../../usage';
import { readGeminiAuth } from '../../usage/geminiQuota';
import { getVaultService } from '../../vault';
import { listNetworkInterfaces } from '../networkInterfaces';
import { liveAgents } from './liveAgents';
import { liveChat } from './liveChat';
import { liveClis } from './liveClis';
import { liveCloudflare, liveCloudflareOrigin, liveSecureAccess } from './liveCloudflare';
import { liveDeploy, liveProcessWatch, liveSshGuard, liveTraffic } from './liveDeploy';
import { liveGit } from './liveGit';
import { liveTasks } from './liveTasks';
import { liveTeams } from './liveTeams';
import type { ManageMethodDeps } from './methods';
import { reuseFor } from './reuseFor';
import { statusFeed } from './statusFeed';

/** One `gh api` call per repo, so phones polling the overview share an answer this long. */
const OVERVIEW_REUSE_MS = 15_000;

async function listTerminals(): Promise<ManageTerminal[]> {
  const { sessions } = await terminalUsage();
  const tabs = new Map(agentStatus.tabs().map((tab) => [tab.sessionId, tab]));
  return sessions.map((session) => {
    const tab = tabs.get(session.sessionId);
    const cliId = tab?.cliId ?? session.cliId ?? null;
    return {
      sessionId: session.sessionId,
      title: tab?.title ?? session.cliId ?? 'Terminal',
      projectId: tab?.projectId ?? session.projectId ?? null,
      cliId,
      status: agentStatus.status(session.sessionId),
      createdAt: session.createdAt,
      chat: chatReaderFor(cliId) !== null,
    };
  });
}

/** Only when an SDK is there, the way the desktop's status bar asks. */
async function androidEmulators(): Promise<{ state: string }[] | null> {
  if ((await getAndroidSdk()).status !== 'found') return null;
  return (await androidSnapshot()).emulators;
}

async function relayRuns() {
  const runtime = getRelayRuntime();
  if (!runtime) return [];
  return (await store.getProjects()).flatMap((project) => runtime.runs(project.id));
}

/** The app's real services, behind the shape the methods are tested against. */
export const liveManageDeps: Omit<ManageMethodDeps, 'forgetPhone' | 'setPhoneSealKey'> = {
  listProjects: () => store.getProjects(),
  setProjectArchived: async (projectId, archived) => {
    const projects = await store.getProjects();
    if (!projects.some((project) => project.id === projectId)) return null;
    return setProjectArchived(projectId, archived);
  },
  phoneIcon: phoneProjectIcon,
  listTerminals,
  terminalShell: terminalSessionShell,
  attachTerminal: async (sessionId, shell) => {
    const result = await createTerminalSession(
      { sessionId, attachOnly: true, shell: shell as never },
      null,
    );
    return result?.snapshot ?? null;
  },
  onTerminalOutput: subscribeTerminalOutput,
  onTerminalExit: (sessionId, listener) => subscribeTerminalExit(sessionId, () => listener()),
  writeTerminal: writeToSession,
  terminalProcesses: async (sessionId) => {
    const { sessions } = await terminalUsage();
    const session = sessions.find((candidate) => candidate.sessionId === sessionId);
    return (session?.processes ?? []).map((process) => ({
      name: process.name,
      cpuPercent: process.cpuPercent,
      memBytes: process.memBytes,
    }));
  },
  attach: {
    shell: terminalSessionShell,
    platform: process.platform,
    now: Date.now,
    create: createPhoneFile,
    append: appendPhoneFile,
    remove: removePhoneFile,
  },
  chat: liveChat,
  git: liveGit,
  status: {
    system: sampleSystemStats,
    usage: async () => getAllUsage((await store.getSettings()).usageProviderConfigs ?? {}),
    shownLimits: async () => (await store.getSettings()).statusBarUsage,
    now: Date.now,
    bar: {
      agents: () =>
        agentStatus.tabs().map((tab) => ({
          cliId: tab.cliId,
          status: agentStatus.status(tab.sessionId),
        })),
      terminals: async () => (await runningSessionIds()).length,
      relays: relayRuns,
      transfers: runningSftpTransfers,
      // The account runtime only exists once Anywhere is set up, so that file fills this in.
      sync: async () => null,
      github: readGithubAccount,
      gitlab: () => getGitlabService().list(),
      docker: async () => ((await isDockerAvailable()) ? listContainers() : null),
      android: androidEmulators,
      keepAwake: () => keepAwake.status(),
      feed: () => statusFeed.current(),
    },
  },
  dashboard: {
    system: sampleSystemStats,
    usage: async () => getAllUsage((await store.getSettings()).usageProviderConfigs ?? {}),
    interfaces: listNetworkInterfaces,
    ipGeo,
    computer: () => {
      const cpus = os.cpus();
      return {
        hostname: os.hostname(),
        platform: process.platform,
        release: os.release(),
        arch: os.arch(),
        uptimeSeconds: Math.round(os.uptime()),
        cpuModel: cpus[0]?.model.trim() ?? '',
        cpuCoreCount: cpus.length,
        memTotalBytes: os.totalmem(),
      };
    },
    agents: () =>
      agentStatus.tabs().map((tab) => ({
        cliId: tab.cliId,
        status: agentStatus.status(tab.sessionId),
      })),
    geminiAuth: () => readGeminiAuth(),
    now: Date.now,
  },
  vault: {
    status: () => getVaultService().status(),
    unlock: (password) => getVaultService().unlock(password),
    lock: () => getVaultService().lock('manual'),
    list: () => getVaultService().list(),
    reveal: (id, field) => getVaultService().reveal(id, field),
    save: (input) => getVaultService().save(input),
    remove: (id) => getVaultService().remove([id]),
  },
  deploy: liveDeploy,
  traffic: liveTraffic,
  sshGuard: liveSshGuard,
  processWatch: liveProcessWatch,
  tasks: liveTasks,
  teams: liveTeams,
  cloudflare: liveCloudflare,
  cloudflareOrigin: liveCloudflareOrigin,
  secureAccess: liveSecureAccess,
  monitoring: {
    list: () => listHealthSummaries(),
    detail: healthTargetDetail,
    check: checkHealthNow,
    setPaused: setHealthPaused,
    now: () => Date.now(),
  },
  pipelines: {
    status: refreshProjectPipelineStatus,
    overview: reuseFor(OVERVIEW_REUSE_MS, fetchProjectsLatestRuns),
    repoOf: async (projectId) => {
      const project = (await store.getProjects()).find((one) => one.id === projectId);
      return project ? repoKeyOfFolder(project.folderPath) : null;
    },
    details: fetchRunDetails,
    jobLog: fetchJobLog,
    refs: fetchWorkflowRefs,
    dispatch: dispatchWorkflow,
    cancel: cancelWorkflowRun,
    afterAction: schedulePipelineCheck,
  },
  studio: {
    service: studioService,
    onEvent: onStudioEvent,
    now: Date.now,
    files: {
      stat: async (path) => {
        try {
          const { size, mtimeMs } = await stat(path);
          return { size, mtimeMs };
        } catch {
          return null;
        }
      },
      read: async (path, offset, length) => {
        const handle = await open(path, 'r');
        try {
          const buffer = Buffer.alloc(length);
          const { bytesRead } = await handle.read(buffer, 0, length, offset);
          return buffer.subarray(0, bytesRead);
        } finally {
          await handle.close();
        }
      },
    },
  },
  agents: liveAgents,
  clis: liveClis,
  errorTracking: {
    issues: (query) => getErrorTrackingService().listIssues(query),
    linked: async () => (await readErrorTracking()).links.length > 0,
    issue: (ref) => getErrorTrackingService().getIssue(ref),
    setStatus: (change) => getErrorTrackingService().setIssueStatus(change),
    now: Date.now,
  },
};
