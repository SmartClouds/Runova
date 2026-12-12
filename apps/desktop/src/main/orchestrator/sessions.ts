import {
  buildAgentLaunchCommand,
  type CliLaunchDefault,
  describePick,
  type EffortLevel,
  getCliDefinition,
  launchPickArgs,
  type RelayAfterPlanMode,
  type ShellKind,
  shellKindFor,
  type TeamSeat,
} from '@runova/core';
import { clipboard } from 'electron';
import type { OrchestratorTabEvent } from '../../shared/orchestratorTypes';
import { claudeRelaySettingsPath } from '../agents/claudeHooks';
import { agentStatus } from '../agents/statusTracker';
import {
  attachForTracking,
  createTerminalSession,
  defaultTerminalShell,
  endTerminalSession,
  subscribeTerminalOutput,
  writeToShell,
} from '../ipc/terminal';
import { showOsNotification } from '../notifications/osNotification';
import { autoFixModeArgs } from '../pipelines/autoFix/launch';
import { bracketedPaste, deliverWhenReady } from '../relay/delivery';
import { relaySettings } from '../relay/store';
import { store } from '../store';
import type { SessionRequest } from './driver';
import { teamMcpLaunchArgs } from './mcp';

/** The terminal sessions of a team's agents (E149), started the way a Relay leg is. */

/** Gives the CLI a moment to take a paste in before Enter submits it. */
const SUBMIT_DELAY_MS = 150;

export interface WorkerCommandInput {
  seat: Pick<TeamSeat, 'cliId' | 'model' | 'effort'>;
  shellKind: ShellKind;
  mode: RelayAfterPlanMode;
  hookSettingsPath: string | null;
  mcpArgs: string[];
  prompt: string;
  launchDefaults?: CliLaunchDefault;
}

/**
 * The line a worker's terminal types. Claude Code takes the prompt as its last argument. Every
 * other CLI starts in the mode that lets it work without asking, where it has one, and gets its
 * prompt pasted once it is ready.
 */
export function buildWorkerCommand(input: WorkerCommandInput): {
  command: string | null;
  promptInCommand: boolean;
} {
  const { seat, shellKind, mcpArgs, prompt } = input;
  const pick = launchPickArgs(seat.cliId, {
    model: seat.model ?? undefined,
    effort: (seat.effort ?? undefined) as EffortLevel | undefined,
  });
  if (seat.cliId === 'claude-code') {
    return {
      command: buildAgentLaunchCommand({
        cliId: seat.cliId,
        shellKind,
        hookSettingsPath: input.hookSettingsPath,
        skipLaunchDefaults: true,
        // The MCP flags take lists and would swallow the prompt, so they come first.
        runArgs: [...mcpArgs, '--permission-mode', input.mode, ...pick, prompt],
      }),
      promptInCommand: true,
    };
  }
  return {
    command: buildAgentLaunchCommand({
      cliId: seat.cliId,
      shellKind,
      launchDefaults: input.launchDefaults,
      runArgs: [...autoFixModeArgs(seat.cliId), ...pick, ...mcpArgs],
    }),
    promptInCommand: false,
  };
}

function pin(request: Omit<SessionRequest, 'prompt'>): void {
  const { tabId, projectId, seat, title } = request;
  agentStatus.pin({ sessionId: tabId, projectId, cliId: seat.cliId, title });
}

export function sessionTab(
  runId: string,
  request: Omit<SessionRequest, 'prompt'>,
): OrchestratorTabEvent {
  const { tabId, projectId, seat, title, runLabel, cwd } = request;
  return {
    runId,
    projectId,
    tabId,
    cliId: seat.cliId,
    title,
    runLabel: [runLabel, describePick(seat)].join(' · '),
    cwd,
  };
}

/** Starts an agent in a terminal of its own. `exact`: its hooks say when a turn ends. */
export async function startWorkerSession(request: SessionRequest): Promise<{ exact: boolean }> {
  const { tabId, projectId, cwd, seat, prompt } = request;
  const cli = getCliDefinition(seat.cliId);
  if (!cli) throw new Error(`Runova does not know the CLI "${seat.cliId}".`);
  const shell = defaultTerminalShell();
  const isClaude = seat.cliId === 'claude-code';
  const [hookSettingsPath, mcpArgs, settings, relay] = await Promise.all([
    isClaude ? claudeRelaySettingsPath() : Promise.resolve(null),
    teamMcpLaunchArgs(seat.cliId),
    store.getSettings(),
    relaySettings(projectId),
  ]);
  const { command, promptInCommand } = buildWorkerCommand({
    seat,
    shellKind: shellKindFor(shell, process.platform),
    mode: relay.options.afterPlanMode,
    hookSettingsPath,
    mcpArgs,
    prompt: prompt.replace(/\s*\n+\s*/g, ' ').trim(),
    launchDefaults: settings.cliLaunchDefaults?.[seat.cliId],
  });
  if (!command) throw new Error(`${cli.name} has no launch command.`);

  pin(request);
  const created = await createTerminalSession(
    {
      sessionId: tabId,
      shell,
      cwd,
      initialInput: `${command}\r`,
      projectId,
      cliId: seat.cliId,
      surface: 'workspace',
    },
    null,
  ).catch((error: unknown) => {
    agentStatus.unpin(tabId);
    throw error;
  });
  if (!created) {
    agentStatus.unpin(tabId);
    throw new Error('The terminal could not start.');
  }

  if (!promptInCommand) {
    void deliverWhenReady(prompt, {
      subscribe: (listener) => subscribeTerminalOutput(tabId, listener),
      write: (data) => writeToShell(tabId, data),
    }).then(async (delivered) => {
      if (delivered) return;
      await clipboard.writeText(prompt);
      showOsNotification({
        title: `${cli.name} did not come up for ${request.title}`,
        body: 'The prompt is on your clipboard. Paste it in the tab once the CLI is running.',
        route: `/workspace/${projectId}?session=${encodeURIComponent(tabId)}`,
      });
    });
  }
  return { exact: isClaude && hookSettingsPath !== null };
}

/** Follows a session that kept running while the app was closed. */
export async function adoptWorkerSession(request: Omit<SessionRequest, 'prompt'>): Promise<void> {
  pin(request);
  await attachForTracking({
    sessionId: request.tabId,
    projectId: request.projectId,
    cliId: request.seat.cliId,
    title: request.title,
  });
}

export function sendToWorker(tabId: string, text: string): void {
  writeToShell(tabId, bracketedPaste(text));
  setTimeout(() => writeToShell(tabId, '\r'), SUBMIT_DELAY_MS);
}

/** Lets a session go. Without its tab the shell ends too, or it would hold its worktree open. */
export function endWorkerSession(tabId: string, keepTab: boolean): void {
  agentStatus.unpin(tabId);
  if (!keepTab) endTerminalSession(tabId);
}
