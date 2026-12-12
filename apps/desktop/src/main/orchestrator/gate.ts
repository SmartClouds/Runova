import { REPORT_FILE } from '@runova/core';
import type { OrchestratorDriver } from './driver';

/**
 * What the gate hook of a team's Claude Code session answers (E149). The hooks are Relay's own;
 * the rules are the team's: a question goes into the report, where the head sees it, instead of a
 * dialog nobody is sitting in front of.
 */

const ASK_IN_REPORT = `Nobody is at this terminal. Write your question under Question in ${REPORT_FILE} with outcome: question, list the options you see, and stop. The answer comes as your next message.`;

const CONTEXT_LOW = `Your context is nearly full. Finish the step you are on, then write ${REPORT_FILE} with outcome: continue, put exactly where to go on under Next step, and stop. A fresh session takes over from there. If the work is finished, report that instead.`;

export interface TeamGateDeps {
  driver: Pick<OrchestratorDriver, 'owns' | 'takeGuard'>;
  /** The relay hooks replace the status hook on Stop, so it is passed on from here. */
  forwardStop(tabId: string): void;
}

/** Answers a hook of a team's session. `handled: false`: it belongs to something else. */
export function teamGate(
  deps: TeamGateDeps,
  body: Record<string, unknown>,
): { handled: boolean; output: Record<string, unknown> | null } {
  const tabId = typeof body.sessionId === 'string' ? body.sessionId : '';
  if (!deps.driver.owns(tabId)) return { handled: false, output: null };
  const { event, tool } = body;
  if (event === 'Stop') {
    deps.forwardStop(tabId);
    return { handled: true, output: null };
  }
  if (event === 'PreToolUse' && tool === 'AskUserQuestion') {
    return {
      handled: true,
      output: {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: ASK_IN_REPORT,
        },
      },
    };
  }
  if (event === 'PostToolUse' && deps.driver.takeGuard(tabId)) {
    return {
      handled: true,
      output: {
        hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: CONTEXT_LOW },
      },
    };
  }
  return { handled: true, output: null };
}
