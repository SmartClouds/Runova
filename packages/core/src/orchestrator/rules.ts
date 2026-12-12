import type { HeadDecision } from './decision.js';
import { isTaskActive, type OrchestrationState, type OrchestratorTask } from './state.js';
import { teamSeats } from './team.js';
import { type AgentTeam, HEAD_SEAT, type TeamMember } from './types.js';

/**
 * What holds whatever an agent says. The head's answer is checked against these before anything in
 * it is done, and the scheduler asks them again each time it starts work.
 */

/** The part of an area before its first wildcard, as lower-cased path segments. */
function areaPath(area: string): string[] {
  const path = area
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.?\/+/, '')
    .toLowerCase();
  const segments: string[] = [];
  for (const segment of path.split('/')) {
    if (!segment || segment === '.') continue;
    // `src/api/*.ts` may be any file in src/api, so it counts as the folder.
    if (/[*?[{]/.test(segment)) break;
    segments.push(segment);
  }
  return segments;
}

/** True when a file could be in both. An area with no fixed part covers the whole project. */
export function areasOverlap(a: readonly string[], b: readonly string[]): boolean {
  // Nobody said what the task touches, so it may touch anything.
  if (a.length === 0 || b.length === 0) return true;
  return a.some((left) => {
    const one = areaPath(left);
    return b.some((right) => {
      const two = areaPath(right);
      const shared = Math.min(one.length, two.length);
      return one.slice(0, shared).every((segment, index) => segment === two[index]);
    });
  });
}

/** How many tasks may be under way at once: the user's limit, then the head's, then one. */
export function parallelLimit(state: OrchestrationState): number {
  if (!state.lanes || !state.options.headDecidesParallel) return 1;
  return Math.max(1, Math.min(state.options.maxParallel, state.parallel?.max ?? 1));
}

/** A question only the user can answer holds the task, so it takes no place among the others. */
export function waitsOnUser(state: OrchestrationState, task: OrchestratorTask): boolean {
  return state.questions.some(
    (question) => question.taskId === task.id && question.to === 'user' && !question.answer,
  );
}

function slotsTaken(state: OrchestrationState): number {
  return state.tasks.filter(
    // Without worktrees everyone shares one folder, so a waiting task still keeps the others out.
    (task) => isTaskActive(task) && !(state.lanes && waitsOnUser(state, task)),
  ).length;
}

/** Why a queued task can not start now, or null when it can. */
export function startBlocker(state: OrchestrationState, task: OrchestratorTask): string | null {
  if (task.stage !== 'queued') return 'It has already started.';
  if (!task.assignment) return 'The head has not given it to anyone yet.';
  if (task.stuck) return 'It waits on a decision.';
  const waiting = task.depends.filter(
    (id) => state.tasks.find((other) => other.id === id)?.stage !== 'done',
  );
  if (waiting.length > 0) return `Waits for ${waiting.join(', ')}.`;
  const limit = parallelLimit(state);
  if (slotsTaken(state) >= limit) {
    return limit === 1 ? 'One task runs at a time.' : `${limit} tasks are already under way.`;
  }
  const areas = task.assignment.areas;
  const clash = state.tasks.find(
    (other) => isTaskActive(other) && areasOverlap(areas, other.assignment?.areas ?? []),
  );
  return clash ? `Touches the same files as ${clash.id}.` : null;
}

export function memberByRef(team: AgentTeam, ref: string): TeamMember | null {
  const word = ref.trim().toLowerCase();
  return (
    team.members.find((member) => member.id.toLowerCase() === word) ??
    team.members.find((member) => member.name.toLowerCase() === word) ??
    null
  );
}

/** The seat ids that may review a task: not the ones that wrote its tests or its code. */
export function reviewSeats(state: OrchestrationState, task: OrchestratorTask): string[] {
  const review = task.assignment?.review;
  if (!review) return [];
  if (review === HEAD_SEAT) return [HEAD_SEAT];
  return teamSeats(state.team)
    .filter((seat) => seat.memberId === review)
    .map((seat) => seat.id)
    .filter((id) => id !== task.testedBy && !task.builtBy.includes(id));
}

/**
 * Can someone of this member review the task without having written it? One copy writes: a task
 * stays with the same copy for its tests and its code.
 */
function canReview(team: AgentTeam, review: string, writers: (string | null)[]): boolean {
  const member = team.members.find((item) => item.id === review);
  return !!member && member.copies > (writers.includes(review) ? 1 : 0);
}

const NEEDS_NOTE = new Set(['skip-tests', 'accept', 'block', 'reopen']);

/**
 * What is wrong with an answer, in words the head can act on. `agenda` lists what the turn was
 * about, all of which has to be dealt with. Empty when the answer can be followed.
 */
export function decisionProblems(
  state: OrchestrationState,
  decision: HeadDecision,
  agenda: { tasks: string[]; questions: string[]; stuck: string[]; messages: number },
): string[] {
  const problems: string[] = [];
  const byId = new Map(state.tasks.map((task) => [task.id, task]));
  const { team, options } = state;

  for (const item of decision.tasks) {
    const task = byId.get(item.id);
    if (!task) {
      problems.push(`${item.id} is not a task of this run.`);
      continue;
    }
    if (task.stage !== 'queued' && !task.stuck) {
      problems.push(`${item.id} is already under way, so it can not be given to someone else now.`);
      continue;
    }
    const role = (ref: string | null, duty: 'tests' | 'build' | 'review'): string | null => {
      if (!ref) {
        problems.push(`${item.id} has nobody for ${duty}.`);
        return null;
      }
      if (duty === 'review' && ref.toLowerCase() === HEAD_SEAT) return HEAD_SEAT;
      const member = memberByRef(team, ref);
      if (!member) {
        problems.push(`${item.id} names ${ref} for ${duty}, who is not on the team.`);
        return null;
      }
      if (!member.duties.includes(duty)) {
        problems.push(`${member.id} does not do ${duty}, so ${item.id} needs someone else for it.`);
        return null;
      }
      return member.id;
    };
    const needsTests = options.testFirst && item.testFirst;
    const tests = needsTests ? role(item.tests, 'tests') : null;
    const build = role(item.build, 'build');
    const review = role(item.review, 'review');
    if (options.testFirst && !item.testFirst && !item.why) {
      problems.push(`${item.id} leaves the tests out without saying why.`);
    }
    if (build && review && review !== HEAD_SEAT && !canReview(team, review, [tests, build])) {
      problems.push(
        `${item.id} would be reviewed by ${review}, who also writes it. Pick another reviewer, or head.`,
      );
    }
  }

  const given = new Set(decision.tasks.map((item) => item.id));
  const missing = agenda.tasks.filter((id) => !given.has(id));
  // A head that has to ask first may leave the plan for the turn after the answer.
  if (missing.length > 0 && decision.ask.length === 0) {
    problems.push(`These tasks are not given to anyone: ${missing.join(', ')}.`);
  }
  if (agenda.tasks.length > 0 && options.headDecidesParallel && state.lanes) {
    const max = decision.parallel?.max ?? 1;
    if (max > 1) {
      const unclear = decision.tasks.filter((item) => item.areas.length === 0);
      if (unclear.length > 0) {
        problems.push(
          `Tasks can only run side by side when you name the files they touch. Add areas to ${unclear.map((item) => item.id).join(', ')}.`,
        );
      }
    }
  }

  const answered = new Set([
    ...decision.answers.map((item) => item.question),
    ...decision.escalate.map((item) => item.question),
  ]);
  for (const id of answered) {
    if (!state.questions.some((question) => question.id === id)) {
      problems.push(`There is no question ${id}.`);
    }
  }
  const open = agenda.questions.filter((id) => !answered.has(id));
  if (open.length > 0) {
    problems.push(`Answer or escalate ${open.join(', ')}.`);
  }

  // Giving a stuck task to someone is a decision about it too.
  const acted = new Set<string>(given);
  for (const item of decision.actions) {
    const task = byId.get(item.task);
    if (!task) {
      problems.push(`${item.task} is not a task of this run.`);
      continue;
    }
    acted.add(item.task);
    if (NEEDS_NOTE.has(item.type) && !item.note) {
      problems.push(`Say why you chose ${item.type} for ${item.task}.`);
    }
    if (item.type === 'reopen') {
      if (task.stage !== 'done' && task.stage !== 'blocked') {
        problems.push(`${item.task} is not finished, so there is nothing to reopen.`);
      }
    } else if (item.type !== 'block' && !task.stuck) {
      problems.push(`${item.task} is not waiting on you, so ${item.type} does not apply.`);
    } else if (item.type === 'accept' && !ACCEPTABLE.has(task.stuck?.reason ?? '')) {
      problems.push(
        `${item.task} can not be accepted: only work whose tests pass and that is stuck in review can.`,
      );
    } else if (item.type === 'skip-tests' && task.stuck?.reason !== 'tests-not-red') {
      problems.push(`${item.task} is not stuck on its tests, so they can not be skipped.`);
    }
  }
  const asked = new Set(decision.ask.map((item) => item.task));
  const left = agenda.stuck.filter((id) => !acted.has(id) && !asked.has(id));
  if (left.length > 0) {
    problems.push(`Decide what happens with ${left.join(', ')}: an action, or ask the user.`);
  }
  if (agenda.messages > 0 && !decision.reply) problems.push('Reply to the user.');
  return problems;
}

const ACCEPTABLE = new Set<string>(['review-rounds', 'review-failed']);
