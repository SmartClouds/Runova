import { agentTypeLabel, type Project } from '@runova/core';
import type { ManageProject, ManageTerminal, ManageTerminalProcess } from '@runova/protocol';
import { agentMethods, type ManageAgentDeps } from './agentMethods';
import { attachMethods, type ManageAttachDeps } from './attachMethods';
import { chatStreams, type ManageChatDeps } from './chatMethods';
import { cliMethods, type ManageCliDeps } from './cliMethods';
import { cloudflareMethods, type ManageCloudflareDeps } from './cloudflareMethods';
import {
  cloudflareOriginMethods,
  type ManageCloudflareOriginDeps,
} from './cloudflareOriginMethods';
import { dashboardMethods, type ManageDashboardDeps } from './dashboardMethods';
import { deployMethods, type ManageDeployDeps } from './deployMethods';
import { gitMethods, type ManageGitDeps } from './gitMethods';
import {
  type ManageErrorTrackingDeps,
  type ManageMonitoringDeps,
  type ManagePipelineDeps,
  opsMethods,
} from './opsMethods';
import { type ManageProcessEvidenceDeps, processEvidenceMethods } from './processEvidenceMethods';
import { type ManageSecureAccessDeps, secureAccessMethods } from './secureAccessMethods';
import { ManageError, type ManageMethods } from './session';
import { type ManageSshGuardDeps, sshGuardMethods } from './sshGuardMethods';
import { type ManageStatusDeps, statusMethods } from './statusMethods';
import { type ManageStudioDeps, studioDownloads, studioMethods } from './studioMethods';
import { type ManageTaskDeps, taskMethods } from './taskMethods';
import { type ManageTeamDeps, teamMethods } from './teamMethods';
import { sessionIdOf } from './terminalParams';
import { type ManageTrafficDeps, trafficMethods } from './trafficMethods';
import { type ManageVaultDeps, vaultMethods } from './vaultMethods';

export interface TerminalSnapshot {
  data: string;
  cols: number;
  rows: number;
}

/** What the methods need from the rest of the app, so each can be tested without it. */
export interface ManageMethodDeps {
  listProjects(): Promise<Project[]>;
  /** Moves a project in or out of the archive, the same way the Projects page does. Null when it is gone. */
  setProjectArchived(projectId: string, archived: boolean): Promise<Project | null>;
  /** The project's icon shrunk for a phone, or null when there is nothing a phone can draw. */
  phoneIcon(dataUrl: string | null): Promise<string | null>;
  listTerminals(): Promise<ManageTerminal[]>;
  /** The shell a session already runs, which an attach has to name or it would be recorded wrong. */
  terminalShell(sessionId: string): string;
  /** The screen as it stands, or null when the session has ended. Never takes a size. */
  attachTerminal(sessionId: string, shell: string): Promise<TerminalSnapshot | null>;
  onTerminalOutput(sessionId: string, listener: (data: string) => void): () => void;
  onTerminalExit(sessionId: string, listener: () => void): () => void;
  writeTerminal(sessionId: string, data: string): void;
  terminalProcesses(sessionId: string): Promise<ManageTerminalProcess[]>;
  /** Where files sent to a terminal are kept. */
  attach: ManageAttachDeps;
  /** A CLI's conversation, for the chat view. */
  chat: ManageChatDeps;
  git: ManageGitDeps;
  status: ManageStatusDeps;
  /** The dashboard a phone opens on (E179). */
  dashboard: ManageDashboardDeps;
  vault: ManageVaultDeps;
  deploy: ManageDeployDeps;
  /** Website traffic and attacks of a Deploy server (E111). */
  traffic: ManageTrafficDeps;
  /** Wrong SSH passwords and the blocks at the firewall of a Deploy server (T031). */
  sshGuard: ManageSshGuardDeps;
  /** Suspicious processes on a Deploy server, read only (T038). */
  processWatch: ManageProcessEvidenceDeps;
  cloudflare: ManageCloudflareDeps;
  cloudflareOrigin: ManageCloudflareOriginDeps;
  secureAccess: ManageSecureAccessDeps;
  /** Takes a phone off this computer's trusted list. */
  forgetPhone(key: string): Promise<void>;
  /** Remembers the key this phone opens sealed notifications with. */
  setPhoneSealKey(key: string, sealKey: string): Promise<void>;
  monitoring: ManageMonitoringDeps;
  pipelines: ManagePipelineDeps;
  errorTracking: ManageErrorTrackingDeps;
  studio: ManageStudioDeps;
  agents: ManageAgentDeps;
  /** Opening a new CLI in a project. */
  clis: ManageCliDeps;
  /** The plan and its tasks (E124). */
  tasks: ManageTaskDeps;
  /** Teams of agents (E169). */
  teams: ManageTeamDeps;
}

/** Far past anything typed or pasted on a phone. */
const MAX_INPUT_CHARS = 64 * 1024;

async function toManageProject(
  project: Project,
  phoneIcon: ManageMethodDeps['phoneIcon'],
): Promise<ManageProject> {
  const agentType = project.agentType ?? 'generic';
  return {
    id: project.id,
    name: project.name,
    description: project.description ?? '',
    tags: project.tags,
    agentType,
    agentLabel: agentTypeLabel(agentType),
    pinned: project.pinned === true,
    archived: project.archived === true,
    icon: project.iconDataUrl ? await phoneIcon(project.iconDataUrl) : null,
    iconBgColor: project.iconBgColor ?? null,
    iconColor: project.iconColor ?? null,
    hasRepository: Boolean(project.repoUrl),
  };
}

function archiveParamsOf(params: unknown): { projectId: string; archived: boolean } {
  const { projectId, archived } = (params ?? {}) as { projectId?: unknown; archived?: unknown };
  if (typeof projectId !== 'string' || projectId.length === 0 || typeof archived !== 'boolean') {
    throw new ManageError('bad-params', 'Say which project, and whether to archive it.');
  }
  return { projectId, archived };
}

const SEAL_KEY_BYTES = 32;

function sealKeyOf(params: unknown): string {
  const value = (params as { publicKey?: unknown } | null | undefined)?.publicKey;
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new ManageError('bad-params', 'That is not a key.');
  }
  if (Buffer.from(value, 'base64url').length !== SEAL_KEY_BYTES) {
    throw new ManageError('bad-params', 'That is not a key.');
  }
  return value;
}

/** Every method a phone can reach, by the names in `MANAGE_METHODS`. */
export function createManageMethods(deps: ManageMethodDeps): ManageMethods {
  const downloads = studioDownloads(deps.studio);
  return {
    calls: {
      'projects.list': async () =>
        Promise.all(
          (await deps.listProjects()).map((project) => toManageProject(project, deps.phoneIcon)),
        ),
      'projects.setArchived': async (params) => {
        const { projectId, archived } = archiveParamsOf(params);
        const updated = await deps.setProjectArchived(projectId, archived);
        if (!updated)
          throw new ManageError('failed', 'That project is no longer on this computer.');
        return toManageProject(updated, deps.phoneIcon);
      },
      'phone.forget': async (_params, context) => {
        await deps.forgetPhone(context.phone.key);
        return { ok: true, message: 'This computer has forgotten this phone.' };
      },
      'phone.setSealKey': async (params, context) => {
        await deps.setPhoneSealKey(context.phone.key, sealKeyOf(params));
      },
      'terminals.list': () => deps.listTerminals(),
      'terminals.processes': (params) => deps.terminalProcesses(sessionIdOf(params)),
      'terminals.write': (params) => {
        const sessionId = sessionIdOf(params);
        const data = (params as { data?: unknown }).data;
        if (typeof data !== 'string' || data.length > MAX_INPUT_CHARS) {
          throw new ManageError('bad-params', 'That is too much to send at once.');
        }
        deps.writeTerminal(sessionId, data);
      },
      ...attachMethods(deps.attach),
      ...gitMethods(deps.git),
      ...statusMethods(deps.status),
      ...dashboardMethods(deps.dashboard),
      ...vaultMethods(deps.vault),
      ...deployMethods(deps.deploy),
      ...trafficMethods(deps.traffic),
      ...sshGuardMethods(deps.sshGuard),
      ...processEvidenceMethods(deps.processWatch),
      ...cloudflareMethods(deps.cloudflare),
      ...cloudflareOriginMethods(deps.cloudflareOrigin),
      ...secureAccessMethods(deps.secureAccess),
      ...opsMethods(deps.monitoring, deps.pipelines, deps.errorTracking),
      ...studioMethods(deps.studio),
      ...downloads.calls,
      ...agentMethods(deps.agents),
      ...cliMethods(deps.clis),
      ...taskMethods(deps.tasks),
      ...teamMethods(deps.teams),
    },
    streams: {
      'terminals.follow': async (params, sink) => {
        const sessionId = sessionIdOf(params);
        const snapshot = await deps.attachTerminal(sessionId, deps.terminalShell(sessionId));
        if (!snapshot) throw new ManageError('bad-params', 'That terminal has ended.');
        sink.event({ snapshot });
        // Only now: output from before this point is already in the snapshot.
        const encoder = new TextEncoder();
        const stopOutput = deps.onTerminalOutput(sessionId, (data) =>
          sink.binary(encoder.encode(data)),
        );
        const stopExit = deps.onTerminalExit(sessionId, () => sink.end());
        return () => {
          stopOutput();
          stopExit();
        };
      },
      ...chatStreams(deps.chat),
      ...downloads.streams,
    },
  };
}
