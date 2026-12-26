import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { AgentHookEvent, NotificationHookKind } from '@runova/core';
import { NOTIFICATION_HOOK_KINDS } from '@runova/core';
import { app } from 'electron';
import type { ConfirmationForwardedPayload } from '../../shared/apiTypes';
import { IPC } from '../../shared/ipcChannels';
import { agentStatus } from '../agents/statusTracker';
import { broadcastToWindows } from '../ipc/send';
import { findSessionIdForProject, SESSION_ID_PATTERN, writeToSession } from '../ipc/terminal';
import { handleRunCommandsRequest } from '../runProposals/service';
import { store } from '../store';
import { refreshNotificationHookScripts } from './hookInstaller';
import { speakOnPet } from './petNotifier';
import { pollTelegramUpdates, sendTelegramMessage } from './telegramApi';

let server: Server | null = null;
let pollOffset = 0;
/** Bumped by stopHookServer, so a hook or poll loop still waiting on a request stops when it wakes. */
let pollGeneration = 0;
/** The generation whose poll loop is running, or null when none is. */
let activePoll: number | null = null;

const pendingConfirmations = new Map<string, { since: number }>();
const PENDING_TTL_MS = 20 * 60 * 1000;

function dataDir(): string {
  return join(app.getPath('userData'), 'data');
}

export function portFilePath(): string {
  return join(dataDir(), 'hook-server.json');
}

function renderMessage(template: string, projectName: string): string {
  return template.replaceAll('{{project}}', projectName);
}

async function handleHookRequest(projectId: string, kind: NotificationHookKind): Promise<void> {
  const generation = pollGeneration;
  const [settings, projects] = await Promise.all([store.getSettings(), store.getProjects()]);
  if (generation !== pollGeneration) return;
  const project = projects.find((p) => p.id === projectId);
  if (!project) return;

  const hook = project.notifications[kind];
  if (!hook.enabled) return;

  if (kind === 'pet') {
    speakOnPet(settings, project.name, renderMessage(hook.message, project.name));
    return;
  }

  if (!settings.telegramBotToken || !settings.telegramChatId) return;

  const text = renderMessage(hook.message, project.name);
  const result = await sendTelegramMessage(
    settings.telegramBotToken,
    settings.telegramChatId,
    text,
  );
  // The server may have stopped while the message was on its way, and then nobody waits for a reply.
  if (!result.ok || generation !== pollGeneration) return;

  if (kind === 'confirmation') {
    pendingConfirmations.set(projectId, { since: Date.now() });
    void runPollLoop();
  }
}

/**
 * The oldest pending project that has an agent session waiting for input, and that session.
 * A project that asked but has nothing waiting any more is skipped, so it cannot take a reply
 * meant for another project.
 */
function replyTarget(): { projectId: string; sessionId: string } | null {
  for (const projectId of pendingConfirmations.keys()) {
    const waiting = agentStatus.sessionAwaitingInput(projectId);
    // findSessionIdForProject answers with the waiting session only while it is still open.
    if (waiting && findSessionIdForProject(projectId) === waiting) {
      return { projectId, sessionId: waiting };
    }
  }
  return null;
}

function notifyRenderer(payload: ConfirmationForwardedPayload): void {
  broadcastToWindows(IPC.notifications.onConfirmationForwarded, payload);
}

async function runPollLoop(): Promise<void> {
  const generation = pollGeneration;
  if (activePoll === generation) return;
  activePoll = generation;
  const stopped = () => generation !== pollGeneration;
  try {
    while (pendingConfirmations.size > 0 && !stopped()) {
      const now = Date.now();
      for (const [projectId, entry] of pendingConfirmations) {
        if (now - entry.since > PENDING_TTL_MS) pendingConfirmations.delete(projectId);
      }
      if (pendingConfirmations.size === 0) break;

      const settings = await store.getSettings();
      if (stopped() || !settings.telegramBotToken || !settings.telegramChatId) break;

      let messages: { chatId: string; text: string }[];
      try {
        const result = await pollTelegramUpdates(settings.telegramBotToken, pollOffset);
        messages = result.messages;
        if (stopped()) break;
        pollOffset = result.nextOffset;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        continue;
      }

      for (const message of messages) {
        if (message.chatId !== settings.telegramChatId) continue;
        const target = replyTarget();
        // With no agent waiting on a question, the reply is dropped rather than typed into
        // whatever terminal the project opened last, which may be a plain shell.
        if (!target) continue;
        pendingConfirmations.delete(target.projectId);

        writeToSession(target.sessionId, `${message.text}\r`);
        notifyRenderer({ ...target, text: message.text });
      }
    }
  } finally {
    if (activePoll === generation) activePoll = null;
  }
}

/** Hook payloads are a few hundred bytes; anything far bigger is not from our script. */
const MAX_BODY_BYTES = 64 * 1024;

/**
 * Written next to the port so only scripts Runova generated (which read the file) can
 * move a tab's status. Other local processes can reach the port, but not the file.
 */
const agentEventToken = randomBytes(24).toString('hex');

function tokenMatches(candidate: unknown): boolean {
  if (typeof candidate !== 'string') return false;
  const expected = Buffer.from(agentEventToken);
  const given = Buffer.from(candidate);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Maps a Claude Code hook event to what it means for the tab's status, or null to ignore it. */
function agentHookEvent(payload: {
  event?: unknown;
  notificationType?: unknown;
  message?: unknown;
}): AgentHookEvent | null {
  switch (payload.event) {
    case 'UserPromptSubmit':
      return 'prompt';
    case 'Stop':
      return 'stop';
    case 'SessionEnd':
      return 'session-end';
    case 'Notification': {
      // "Still waiting" reminders after a minute idle are not a new question.
      if (payload.notificationType === 'idle_prompt') return null;
      if (
        payload.notificationType === 'permission_prompt' ||
        payload.notificationType === 'elicitation_dialog' ||
        payload.notificationType === 'elicitation_url_dialog' ||
        payload.notificationType === 'agent_needs_input'
      ) {
        return 'needs-input';
      }
      const message = typeof payload.message === 'string' ? payload.message : '';
      return /permission|approv|needs your|waiting for your/i.test(message) ? 'needs-input' : null;
    }
    default:
      return null;
  }
}

function handleAgentEvent(body: string): void {
  const parsed = JSON.parse(body) as {
    token?: unknown;
    sessionId?: unknown;
    event?: unknown;
    notificationType?: unknown;
    message?: unknown;
    model?: unknown;
    effort?: unknown;
    transcriptPath?: unknown;
    permissionMode?: unknown;
  };
  if (!tokenMatches(parsed.token)) return;
  if (typeof parsed.sessionId !== 'string' || !SESSION_ID_PATTERN.test(parsed.sessionId)) return;
  if (typeof parsed.event === 'string') {
    relayHandlers?.agentEvent(
      parsed.sessionId,
      parsed.event,
      typeof parsed.permissionMode === 'string' ? parsed.permissionMode : undefined,
      typeof parsed.notificationType === 'string' ? parsed.notificationType : undefined,
    );
  }
  void agentStatus.runInfo(parsed.sessionId, {
    model: typeof parsed.model === 'string' ? parsed.model.slice(0, 100) : undefined,
    effort: typeof parsed.effort === 'string' ? parsed.effort.slice(0, 20) : undefined,
    transcriptPath: typeof parsed.transcriptPath === 'string' ? parsed.transcriptPath : undefined,
  });
  const event = agentHookEvent(parsed);
  if (!event) return;
  const message =
    event === 'needs-input' && typeof parsed.message === 'string'
      ? parsed.message.slice(0, 200)
      : undefined;
  agentStatus.hook(parsed.sessionId, event, message);
}

/**
 * Resolves with the request body, or null when it grows past the limit or the connection fails.
 * The caller answers 413 and drops the socket, the same as the hook routes do.
 */
function readBodyUpTo(req: IncomingMessage, limit: number): Promise<string | null> {
  return new Promise((resolve) => {
    let body = '';
    let tooLarge = false;
    req.on('data', (chunk: Buffer) => {
      if (tooLarge) return;
      body += chunk.toString('utf-8');
      if (body.length > limit) {
        tooLarge = true;
        resolve(null);
      }
    });
    req.on('end', () => {
      if (!tooLarge) resolve(body);
    });
    req.on('error', () => resolve(null));
  });
}

/**
 * The bridge in a project's `.runova` folder asks here about run commands. A request that does
 * not carry the secret from the port file is refused before anything is read from the project.
 */
async function handleRunCommandsHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readBodyUpTo(req, MAX_BODY_BYTES);
  if (body === null) {
    res.writeHead(413).end();
    req.destroy();
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    res.writeHead(400).end();
    return;
  }
  const token =
    parsed && typeof parsed === 'object' ? (parsed as { token?: unknown }).token : undefined;
  if (!tokenMatches(token)) {
    res.writeHead(401).end();
    return;
  }
  try {
    const { status, payload } = await handleRunCommandsRequest(parsed);
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(payload));
  } catch {
    res.writeHead(500).end();
  }
}

/**
 * What answers the Relay routes (E26). The relay module registers itself here at startup, so
 * this server does not depend on it.
 */
export interface RelayHttpHandlers {
  /** A gate hook's question. Resolves to the JSON the hook prints, or null for none. */
  gate(body: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  /** A Relay MCP tool call. */
  mcp(body: Record<string, unknown>): Promise<{ status: number; payload: unknown }>;
  /** Every status hook event, for the Relay leg it may belong to. */
  agentEvent(
    sessionId: string,
    event: string,
    permissionMode: string | undefined,
    notificationType: string | undefined,
  ): void;
}

let relayHandlers: RelayHttpHandlers | null = null;

export function setRelayHttpHandlers(handlers: RelayHttpHandlers | null): void {
  relayHandlers = handlers;
}

/** A gate hook waits on this answer, so after this long it gets no decision rather than a late one. */
export const RELAY_GATE_DEADLINE_MS = 1500;

async function handleRelayHttp(
  req: IncomingMessage,
  res: ServerResponse,
  route: '/relay-gate' | '/relay',
): Promise<void> {
  const body = await readBodyUpTo(req, MAX_BODY_BYTES);
  if (body === null) {
    res.writeHead(413).end();
    req.destroy();
    return;
  }
  let parsed: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(body);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('shape');
    parsed = value as Record<string, unknown>;
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (!tokenMatches(parsed.token)) {
    res.writeHead(401).end();
    return;
  }
  const handlers = relayHandlers;
  if (!handlers) {
    res.writeHead(route === '/relay' ? 503 : 204).end();
    return;
  }
  try {
    if (route === '/relay') {
      const { status, payload } = await handlers.mcp(parsed);
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(payload));
      return;
    }
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), RELAY_GATE_DEADLINE_MS);
    });
    const output = await Promise.race([handlers.gate(parsed), deadline]).finally(() =>
      clearTimeout(timer),
    );
    if (!output) {
      res.writeHead(204).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(output));
  } catch {
    res.writeHead(route === '/relay' ? 500 : 204).end();
  }
}

/**
 * AI access (E46) routes, attached by the AI access module so this server does not import it. The
 * bridge script reads the secret from the port file like every other generated script.
 */
export type AiAccessRoute = 'tools' | 'call' | 'decide';

export interface AiAccessHttpHandlers {
  handle(route: AiAccessRoute, body: Record<string, unknown>): Promise<unknown>;
}

let aiAccessHandlers: AiAccessHttpHandlers | null = null;

export function setAiAccessHttpHandlers(handlers: AiAccessHttpHandlers | null): void {
  aiAccessHandlers = handlers;
}

/** An agent may hand over a whole env file or request body, so these routes take more. */
const AI_ACCESS_MAX_BODY_BYTES = 4 * 1024 * 1024;

const AI_ACCESS_ROUTES: Record<string, AiAccessRoute> = {
  '/app-mcp/tools': 'tools',
  '/app-mcp/call': 'call',
  '/app-mcp/decide': 'decide',
};

async function handleAiAccessHttp(
  req: IncomingMessage,
  res: ServerResponse,
  route: AiAccessRoute,
): Promise<void> {
  const body = await readBodyUpTo(req, AI_ACCESS_MAX_BODY_BYTES);
  if (body === null) {
    res.writeHead(413).end();
    req.destroy();
    return;
  }
  let parsed: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(body);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('shape');
    parsed = value as Record<string, unknown>;
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (!tokenMatches(parsed.token)) {
    res.writeHead(401).end();
    return;
  }
  const handlers = aiAccessHandlers;
  if (!handlers) {
    res.writeHead(503).end();
    return;
  }
  try {
    const answer = await handlers.handle(route, parsed);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
  } catch {
    res.writeHead(500).end();
  }
}

export async function startHookServer(): Promise<void> {
  if (server) return;

  server = createServer((req, res) => {
    const route = req.method === 'POST' ? req.url : null;
    if (route === '/run-commands') {
      void handleRunCommandsHttp(req, res);
      return;
    }
    if (route === '/relay-gate' || route === '/relay') {
      void handleRelayHttp(req, res, route);
      return;
    }
    const aiAccessRoute = route ? AI_ACCESS_ROUTES[route] : undefined;
    if (aiAccessRoute) {
      void handleAiAccessHttp(req, res, aiAccessRoute);
      return;
    }
    if (route !== '/hook' && route !== '/agent-event') {
      res.writeHead(404).end();
      return;
    }
    let body = '';
    let tooLarge = false;
    req.on('data', (chunk: Buffer) => {
      if (tooLarge) return;
      body += chunk.toString('utf-8');
      if (body.length > MAX_BODY_BYTES) {
        tooLarge = true;
        res.writeHead(413).end();
        req.destroy();
      }
    });
    req.on('end', () => {
      if (tooLarge) return;
      res.writeHead(204).end();
      if (route === '/agent-event') {
        try {
          handleAgentEvent(body);
        } catch {
          // A malformed event from a stale script; the heuristic still covers the tab.
        }
        return;
      }
      try {
        const parsed = JSON.parse(body) as { projectId?: unknown; kind?: unknown; token?: unknown };
        // Like /agent-event, only a script that could read the port file may fire a hook. A
        // confirmation opens the Telegram reply path, so an unknown caller must not reach it.
        if (!tokenMatches(parsed.token)) return;
        const kind = NOTIFICATION_HOOK_KINDS.find((candidate) => candidate === parsed.kind);
        if (typeof parsed.projectId === 'string' && parsed.projectId && kind) {
          void handleHookRequest(parsed.projectId, kind).catch(() => {
            // Nothing to report back: the hook script has already exited.
          });
        }
      } catch {
        // Malformed payload from a stale/hand-edited hook script; ignore.
      }
    });
  });

  await new Promise<void>((resolve) => {
    server!.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await mkdir(dataDir(), { recursive: true });
  // Older generated scripts only read `port`, so adding the token keeps them working.
  await writeFile(portFilePath(), JSON.stringify({ port, token: agentEventToken }), 'utf-8');
  // Notification scripts written before /hook asked for the token send none, so bring them
  // up to date now rather than waiting for the user to save each project's hooks again.
  void store
    .getProjects()
    .then(refreshNotificationHookScripts)
    .catch(() => undefined);

  // Establish a baseline offset (short timeout) so the poll loop only reacts
  // to messages sent after startup, not the bot's entire history.
  const settings = await store.getSettings();
  if (settings.telegramBotToken) {
    try {
      const { nextOffset } = await pollTelegramUpdates(settings.telegramBotToken, 0, 0);
      pollOffset = nextOffset;
    } catch {
      // best-effort baseline; falls back to offset 0
    }
  }
}

export function stopHookServer(): void {
  server?.close();
  server = null;
  pollGeneration += 1;
  pendingConfirmations.clear();
}
