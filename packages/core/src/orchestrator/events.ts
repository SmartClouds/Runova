import type { RelayTaskStatus } from '../relay/types.js';
import type { AgentStatus } from '../workspace/agentStatus.js';
import type { ActivityEntry } from './activity.js';
import type { HeadDecision, ReviewVerdict } from './decision.js';
import type { WorkerReport } from './report.js';
import type { HeadAgenda, OrchestrationState, OrchestratorOptions } from './state.js';

/** What can happen to a run, and what a run asks to be done. */

export interface RunTaskInput {
  id: string;
  title: string;
  file: string;
  depends: string[];
}

/** `broken`: the command itself could not run, which says nothing about the work. */
export type TestOutcome = 'passed' | 'failed' | 'broken';

export type OrchestratorEvent =
  | { type: 'start' }
  | { type: 'tick' }
  // Breaking the goal down
  | { type: 'brokenDown'; jobId: string; summary: string; tasks: RunTaskInput[] }
  | { type: 'breakDownAsked'; jobId: string; questions: { question: string; options: string[] }[] }
  | { type: 'breakDownFailed'; jobId: string; error: string }
  // The head
  | { type: 'headAnswered'; turnId: string; decision: HeadDecision }
  | { type: 'headFailed'; turnId: string; error: string }
  // Sessions
  /** The folder is ready and the CLI is being started now. */
  | { type: 'launching'; sessionId: string }
  | { type: 'launched'; sessionId: string; tabId: string; exact: boolean }
  | { type: 'launchFailed'; sessionId: string; error: string }
  | { type: 'agentStatus'; sessionId: string; status: AgentStatus }
  /** Something was submitted at the session's prompt. Runova's own messages count too. */
  | { type: 'promptSubmitted'; sessionId: string }
  | { type: 'reported'; sessionId: string; report: WorkerReport }
  | { type: 'noReport'; sessionId: string }
  | { type: 'sessionEnded'; sessionId: string }
  | { type: 'contextUsed'; sessionId: string; contextTokens: number }
  | { type: 'decisionLogged'; sessionId: string; title: string; why: string }
  // Jobs
  | { type: 'testsRan'; jobId: string; outcome: TestOutcome; detail: string }
  | { type: 'reviewed'; jobId: string; verdict: ReviewVerdict }
  | { type: 'reviewFailed'; jobId: string; error: string }
  | { type: 'merged'; jobId: string; commit: string | null }
  | { type: 'conflicted'; jobId: string; files: string[] }
  | { type: 'mergeFailed'; jobId: string; error: string }
  /** The run's own worktree could not be made ready. */
  | { type: 'setupFailed'; error: string }
  | { type: 'landed'; commit: string | null; branch: string | null }
  | { type: 'landFailed'; error: string }
  /** The user's branch moved on and the two touch the same lines. */
  | { type: 'landConflicted'; files: string[] }
  | { type: 'tokensUsed'; taskId: string | null; tokens: number }
  // The user
  | { type: 'planApproved' }
  | { type: 'planRejected'; note: string }
  | { type: 'userAnswered'; questionId: string; text: string }
  | { type: 'userMessage'; text: string }
  | { type: 'userRetried'; taskId: string; note: string }
  | { type: 'userSkipped'; taskId: string }
  | { type: 'optionsChanged'; patch: Partial<OrchestratorOptions> }
  | { type: 'pause' }
  | { type: 'resume'; withoutTests?: boolean }
  | { type: 'stop' }
  | { type: 'land' }
  | { type: 'appRestarted'; alive: string[] };

export type RunTestKind = 'baseline' | 'red' | 'green' | 'final';

export type RunNoticeKind = 'plan' | 'question' | 'needs-you' | 'paused' | 'ready' | 'finished';

export type OrchestratorEffect =
  | { type: 'breakDown'; jobId: string }
  | { type: 'runHead'; turnId: string; agenda: HeadAgenda }
  | { type: 'startSession'; taskId: string; sessionId: string }
  | { type: 'sendMessage'; taskId: string; sessionId: string; text: string }
  | { type: 'readReport'; taskId: string; sessionId: string }
  | { type: 'closeSession'; sessionId: string; tabId: string | null; keepTab: boolean }
  /** Without a test command this only commits the work, and answers `passed`. */
  | { type: 'runTests'; jobId: string; taskId: string | null; kind: RunTestKind }
  | { type: 'runReview'; jobId: string; taskId: string; seatId: string }
  | { type: 'merge'; jobId: string; taskId: string }
  | { type: 'cancelJob'; jobId: string }
  | { type: 'land' }
  | { type: 'setTaskStatus'; taskId: string; status: RelayTaskStatus }
  | { type: 'log'; entry: ActivityEntry }
  | { type: 'notify'; kind: RunNoticeKind; title: string; body: string; taskId: string | null };

export interface OrchestratorTransition {
  state: OrchestrationState;
  effects: OrchestratorEffect[];
}
