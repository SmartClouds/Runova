import type { AgentContextUsage } from '../../shared/apiTypes';
import { contextWindowFor, readCodexContext, readContextTokens } from '../relay/contextMeter';
import { codexRolloutPath, localHistoryFs } from './sessionHistory';
import { agentStatus } from './statusTracker';

const STANDARD_WINDOW = 200_000;
const LARGE_WINDOW = 1_000_000;

/**
 * Puts a token count against the window of the model that produced it. Transcripts record the
 * model id without its `[1m]` suffix, so a context already past the standard window can only
 * be a 1M session, and is measured as one rather than shown over 100%.
 */
export function contextUsageFor(tokens: number, model: string | undefined): AgentContextUsage {
  const window = contextWindowFor(model) ?? STANDARD_WINDOW;
  return { tokens, window: tokens > window ? LARGE_WINDOW : window };
}

/** Rollout files already found, by conversation id: they never move once Codex wrote them. */
const rolloutPaths = new Map<string, string>();

/** How full a Codex tab's conversation is, once the tab knows it and Codex has replied in it. */
async function readCodexContextUsage(conversationId: string): Promise<AgentContextUsage | null> {
  let path = rolloutPaths.get(conversationId) ?? null;
  if (!path) {
    path = await codexRolloutPath(localHistoryFs, conversationId).catch(() => null);
    if (!path) return null;
    rolloutPaths.set(conversationId, path);
  }
  return readCodexContext(path);
}

/**
 * How full a workspace tab's agent session is right now. Claude Code reports its transcript
 * through hooks; a Codex tab is measured through the conversation it was matched to. Null until
 * the session has a transcript and the agent has replied at least once.
 */
export async function readSessionContextUsage(
  sessionId: string,
): Promise<AgentContextUsage | null> {
  const path = agentStatus.transcriptPath(sessionId);
  if (!path) {
    const tab = agentStatus.conversationTab(sessionId);
    return tab?.cliId === 'codex-cli' && tab.conversationId
      ? readCodexContextUsage(tab.conversationId)
      : null;
  }
  const tokens = await readContextTokens(path);
  if (tokens === null) return null;
  return contextUsageFor(tokens, agentStatus.model(sessionId));
}
