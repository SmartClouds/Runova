import type { AgentStatus } from '@runova/core';
import type { CodexTurnQuery } from './sessionHistory';

/**
 * Finds out which conversation each Codex tab is in, so the tab can pick it back up after
 * Runova was closed. Claude Code reports its conversation through hooks. Codex does not, so
 * every turn a tab starts is matched to the conversation that recorded a turn at that moment.
 */

/** When to look, counted from the turn. Codex writes the file shortly after it starts. */
export const LOOK_AFTER_MS = [1_500, 4_000, 10_000] as const;

export interface CodexTab {
  /** The folder the tab's shell was opened in. */
  cwd: string;
  /** The conversation it was last known to be in. */
  conversationId?: string;
}

export interface CodexConversationDeps {
  /** The tab, or null when it is gone or runs something else. */
  tab(sessionId: string): CodexTab | null;
  /** Conversations every tab but this one is in. */
  taken(sessionId: string): ReadonlySet<string>;
  find(query: CodexTurnQuery): Promise<string | null>;
  found(sessionId: string, conversationId: string): void;
  now?(): number;
}

export function createCodexConversations(deps: CodexConversationDeps) {
  const now = deps.now ?? Date.now;
  const last = new Map<string, AgentStatus>();
  const timers = new Map<string, NodeJS.Timeout>();

  function cancel(sessionId: string): void {
    clearTimeout(timers.get(sessionId));
    timers.delete(sessionId);
  }

  function look(sessionId: string, at: number, attempt: number): void {
    const wait = Math.max(0, at + LOOK_AFTER_MS[attempt] - now());
    const timer = setTimeout(async () => {
      const tab = deps.tab(sessionId);
      if (!tab) return cancel(sessionId);
      const final = attempt === LOOK_AFTER_MS.length - 1;
      const id = await deps
        .find({
          folder: tab.cwd,
          at,
          known: tab.conversationId,
          taken: deps.taken(sessionId),
          thorough: final,
        })
        .catch(() => null);
      // A newer turn started its own search, or the tab closed meanwhile.
      if (timers.get(sessionId) !== timer) return;
      timers.delete(sessionId);
      // Two tabs can search at once, and the other one may have claimed it first.
      if (id && !deps.taken(sessionId).has(id)) deps.found(sessionId, id);
      else if (!final) look(sessionId, at, attempt + 1);
    }, wait);
    timer.unref?.();
    timers.set(sessionId, timer);
  }

  return {
    onStatus(sessionId: string, status: AgentStatus): void {
      const before = last.get(sessionId);
      if (status === 'exited') {
        last.delete(sessionId);
        cancel(sessionId);
        return;
      }
      last.set(sessionId, status);
      // Working again after a question is the same turn going on, not a new one.
      if (status !== 'working' || before === 'needs-input' || !deps.tab(sessionId)) return;
      cancel(sessionId);
      look(sessionId, now(), 0);
    },

    dispose(): void {
      for (const id of [...timers.keys()]) cancel(id);
      last.clear();
    },
  };
}
