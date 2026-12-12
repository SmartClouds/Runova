import type { RelayTaskStatus } from '../relay/types.js';
import {
  type ActivityActor,
  type ActivityEntry,
  type ActivityKind,
  RUNOVA_ACTOR,
  USER_ACTOR,
} from './activity.js';
import type { OrchestratorEffect, RunNoticeKind } from './events.js';
import type {
  OrchestrationState,
  OrchestratorTask,
  PauseReason,
  RunQuestion,
  StuckReason,
} from './state.js';
import { findSeat } from './team.js';
import { HEAD_SEAT } from './types.js';

const STUCK_TEXT: Record<StuckReason, string> = {
  'tests-not-red': 'Its new tests pass before anything is built, so they prove nothing.',
  'tests-failing': 'Its tests still fail.',
  'review-rounds': 'The review keeps sending it back.',
  'review-failed': 'The review gave no usable answer.',
  blocked: 'Its agent can not go on.',
  'no-report': 'Its agent stopped without saying how it went.',
  'session-lost': 'Its session keeps ending.',
  'too-many-sessions': 'It has used all of its sessions.',
  'merge-failed': 'Its work could not be merged.',
};

export function firstLine(text: string): string {
  const line = text.trim().split(/\r?\n/)[0] ?? '';
  return line.length > 200 ? `${line.slice(0, 197)}...` : line;
}

/** The task file's column for a stage. Queued keeps whatever the file says. */
function boardStatus(stage: OrchestratorTask['stage']): RelayTaskStatus | null {
  switch (stage) {
    case 'queued':
      return null;
    case 'tests':
    case 'check-red':
    case 'build':
      return 'in-progress';
    case 'check-green':
    case 'review':
    case 'merge':
      return 'testing';
    case 'done':
      return 'done';
    case 'blocked':
      return 'blocked';
  }
}

/** One event's work: a draft of the state that may be changed, and the effects so far. */
export class Step {
  readonly effects: OrchestratorEffect[] = [];

  constructor(
    readonly s: OrchestrationState,
    readonly now: number,
  ) {}

  nextId(prefix: string): string {
    this.s.seq += 1;
    return `${this.s.id}:${prefix}${this.s.seq}`;
  }

  emit(effect: OrchestratorEffect): void {
    this.effects.push(effect);
  }

  log(
    kind: ActivityKind,
    actor: ActivityActor,
    summary: string,
    extra: Partial<
      Pick<ActivityEntry, 'taskId' | 'detail' | 'stage' | 'result' | 'questionId'>
    > = {},
  ): void {
    this.emit({
      type: 'log',
      entry: {
        id: this.nextId(''),
        runId: this.s.id,
        projectId: this.s.projectId,
        at: this.now,
        taskId: null,
        detail: '',
        stage: null,
        result: null,
        questionId: null,
        ...extra,
        kind,
        actor,
        summary,
      },
    });
  }

  actor(seatId: string): ActivityActor {
    const seat = findSeat(this.s.team, seatId);
    if (!seat) return RUNOVA_ACTOR;
    return {
      kind: seatId === HEAD_SEAT ? 'head' : 'agent',
      seatId,
      name: seat.name,
      role: seat.role,
      cliId: seat.cliId,
      model: seat.model,
      effort: seat.effort,
    };
  }

  get head(): ActivityActor {
    return this.actor(HEAD_SEAT);
  }

  task(id: string | null): OrchestratorTask | null {
    return this.s.tasks.find((task) => task.id === id) ?? null;
  }

  question(id: string): RunQuestion | null {
    return this.s.questions.find((question) => question.id === id) ?? null;
  }

  notify(kind: RunNoticeKind, title: string, body: string, taskId: string | null = null): void {
    this.emit({ type: 'notify', kind, title, body, taskId });
  }

  pause(reason: PauseReason, detail: string): void {
    // The first problem is the one to show. It replaces a pause the user asked for.
    if (this.s.paused && (reason === 'user' || this.s.paused.reason !== 'user')) return;
    this.s.paused = { reason, detail, at: this.now };
    if (reason === 'user') {
      this.log('run', USER_ACTOR, 'Paused the run.', { result: 'paused' });
      return;
    }
    this.log('problem', RUNOVA_ACTOR, 'The run is paused.', { detail, result: reason });
    this.notify('paused', `${this.s.title} is paused`, detail);
  }

  setStage(task: OrchestratorTask, stage: OrchestratorTask['stage']): void {
    const before = boardStatus(task.stage);
    task.stage = stage;
    const after = boardStatus(stage);
    if (after && after !== before) {
      this.emit({ type: 'setTaskStatus', taskId: task.id, status: after });
    }
  }

  stick(task: OrchestratorTask, reason: StuckReason, detail = ''): void {
    task.stuck = { reason, detail: detail || STUCK_TEXT[reason] };
    this.log('problem', RUNOVA_ACTOR, STUCK_TEXT[reason], { taskId: task.id, detail });
  }

  closeSession(task: OrchestratorTask, keepTab = !this.s.options.closeFinishedTabs): void {
    if (!task.session) return;
    this.emit({
      type: 'closeSession',
      sessionId: task.session.id,
      tabId: task.session.tabId,
      keepTab,
    });
    task.session = null;
  }

  cancelJob(task: OrchestratorTask): void {
    if (!task.job) return;
    this.emit({ type: 'cancelJob', jobId: task.job.id });
    task.job = null;
  }

  /** Adds to what the task's agent is told next, in this session or the next one. */
  tell(task: OrchestratorTask, text: string): void {
    task.message = task.message ? `${task.message}\n\n${text}` : text;
  }

  ask(question: Omit<RunQuestion, 'id' | 'askedAt' | 'answer' | 'seen'>): void {
    const full: RunQuestion = {
      ...question,
      id: `Q${this.s.questions.length + 1}`,
      askedAt: this.now,
      answer: null,
      seen: false,
    };
    this.s.questions.push(full);
    const options = full.options.map((option) => `- ${option}`).join('\n');
    this.log('question', this.actor(question.from), firstLine(question.text), {
      taskId: question.taskId,
      detail: options ? `${question.text}\n\nOptions:\n${options}` : question.text,
      questionId: full.id,
    });
    if (full.to === 'user') this.tellUserAbout(full);
  }

  tellUserAbout(question: RunQuestion): void {
    this.notify(
      'question',
      `${question.fromName} has a question`,
      firstLine(question.text),
      question.taskId,
    );
  }
}
