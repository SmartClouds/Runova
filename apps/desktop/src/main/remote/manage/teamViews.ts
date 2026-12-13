import {
  ACTIVITY_KIND_LABELS,
  type ActivityEntry,
  type AgentTeam,
  barText,
  decisionKey,
  HEAD_SEAT,
  headConversation,
  type InboxCard,
  inboxCard,
  isRunOver,
  MARK_LABELS,
  memberName,
  neverStarted,
  type OrchestrationState,
  runScore,
  runSeatStatus,
  runTaskStatus,
  type StatusText,
  scoreScale,
  scoreTimes,
  stageProgress,
  taskStory,
  tasksInOrder,
  teamSize,
  tokensText,
} from '@runova/core';
import type { RunInfo } from '../../../shared/orchestratorRuns';
import type { OrchestratorFeedEvent, StoredActivity } from '../../../shared/orchestratorTypes';

/**
 * A team as the phone draws it (E169): finished words and places, so the phone knows nothing of
 * how a run works. The words are the window's own. Times go along as they are, for the phone to
 * write in its own clock.
 */

/** A log can hold a whole test run. Nobody reads more than this on a phone. */
const TEXT_MAX = 4_000;
const LINE_MAX = 300;
const TALK_MAX = 60;
const FEED_MAX = 6;
/** The timeline is this wide. Whole numbers, so both sides have the same ones. */
const WIDTH = 10_000;

export function cut(text: string, max = TEXT_MAX): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n\nThere is more on the computer.`;
}

const line = (text: string): string =>
  text.length <= LINE_MAX ? text : `${text.slice(0, LINE_MAX - 3)}...`;

const status = ({ label, tone, live }: StatusText) => ({ label, tone, live: live === true });

export function runRow(info: RunInfo, projectName: string) {
  return {
    id: info.id,
    projectId: info.projectId,
    projectName,
    title: info.title,
    team: teamSize(info.team),
    status: status(info.status),
    over: info.over,
    waiting: info.view?.inbox.length ?? 0,
    done: info.done,
    total: info.tasks.length,
    tokens: tokensText(info.tokens),
    createdAt: info.createdAt,
    endedAt: info.endedAt,
  };
}

const card = (one: InboxCard) => ({ ...one, detail: one.detail === null ? null : cut(one.detail) });

const place = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * WIDTH);

export function timelineView(
  entries: readonly ActivityEntry[],
  team: AgentTeam,
  time: { start: number; now: number; over: boolean },
  run: OrchestrationState | null,
) {
  const score = runScore(entries, team, time);
  const scale = scoreScale(score);
  return {
    live: !time.over,
    rests: scale.rests.map((rest) => ({
      from: place(scale.at(rest.start)),
      to: place(scale.at(rest.end)),
    })),
    times: scoreTimes(score, scale.at).map((at) => ({ at: place(scale.at(at)), time: at })),
    rows: score.rows.map((row) => {
      const now = run ? runSeatStatus(run, row.id) : null;
      return {
        id: row.id,
        name: row.name,
        pick: row.pick,
        status: now?.text
          ? status({ label: now.text, tone: now.tone, live: now.live })
          : status({ label: row.role ?? '', tone: 'neutral' }),
        tabId: now?.tabId ?? null,
        bars: row.bars.map((bar) => ({
          taskId: bar.taskId,
          stage: bar.stage,
          from: place(scale.at(bar.start)),
          to: place(scale.at(bar.end ?? score.end)),
          live: bar.end === null,
          label: barText(row, bar, score.end),
        })),
        marks: row.marks.map((mark) => ({
          at: place(scale.at(mark.at)),
          kind: mark.kind,
          taskId: mark.taskId,
          time: mark.at,
          label: line(mark.label || MARK_LABELS[mark.kind]),
        })),
      };
    }),
  };
}

/** A run that is only in the history: how far its tasks were says all there is to say. */
function pastStatus(stage: string): StatusText {
  if (stage === 'done') return { label: 'Done', tone: 'success' };
  return { label: stage === 'blocked' ? 'Set aside' : 'Not finished', tone: 'neutral' };
}

function taskRows(info: RunInfo, run: OrchestrationState | null) {
  if (!run) {
    return info.tasks.map((task) => ({
      id: task.id,
      title: task.title,
      who: '',
      status: status(pastStatus(task.stage)),
      steps: [] as string[],
    }));
  }
  return tasksInOrder(run.tasks).map((task) => ({
    id: task.id,
    title: task.title,
    who: task.assignment
      ? `${memberName(run, task.assignment.build)} builds, ${memberName(run, task.assignment.review)} reviews`
      : 'Nobody has it yet',
    status: status(runTaskStatus(run, task)),
    steps: stageProgress(task).map((step) => step.state),
  }));
}

function feedSource(run: OrchestrationState, source: string): string {
  if (source === HEAD_SEAT) return run.team.head.name;
  return source === 'tests' ? 'Tests' : source;
}

export function runView(input: {
  info: RunInfo;
  projectName: string;
  entries: readonly ActivityEntry[];
  feed: readonly OrchestratorFeedEvent[];
  now: number;
}) {
  const { info, entries, feed, now } = input;
  const run = info.view?.state ?? null;
  const active = run !== null && !isRunOver(run);
  const end = info.endedAt ?? entries.at(-1)?.at ?? info.createdAt;
  const head = run ? runSeatStatus(run, HEAD_SEAT) : null;
  return {
    run: runRow(info, input.projectName),
    goal: info.goal ? cut(info.goal) : null,
    key: active ? decisionKey(run) : null,
    cards: active ? (info.view?.inbox ?? []).map((item) => card(inboxCard(run, item))) : [],
    tasks: taskRows(info, run),
    timeline: timelineView(
      entries,
      info.team,
      { start: info.createdAt, now: active ? now : end, over: !active },
      active ? run : null,
    ),
    head: {
      name: info.team.head.name,
      status: active ? (head?.text ?? '') : 'The run is over',
      live: head?.live === true,
      summary: run?.head.summary ? cut(run.head.summary) : null,
      talk: run
        ? headConversation(run)
            .slice(-TALK_MAX)
            .map((one) => ({ ...one, text: cut(one.text) }))
        : [],
    },
    feed: active
      ? feed
          .slice(-FEED_MAX)
          .map((one) => ({ source: feedSource(run, one.source), line: line(one.line) }))
      : [],
    can: {
      pause: active && run.paused === null,
      resume: active && run.paused !== null,
      stop: active,
      write: active,
    },
  };
}

export function taskView(info: RunInfo, taskId: string, entries: readonly ActivityEntry[]) {
  const known = info.tasks.find((task) => task.id === taskId);
  if (!known) return null;
  const run = info.view?.state ?? null;
  const task = run?.tasks.find((one) => one.id === taskId) ?? null;
  const active = run !== null && task !== null && !isRunOver(run);
  const story = taskStory(entries, taskId);
  const ended = task?.stage === 'done' || task?.stage === 'blocked';
  return {
    id: known.id,
    title: known.title,
    status: status(run && task ? runTaskStatus(run, task) : pastStatus(known.stage)),
    why: task?.assignment?.why ?? null,
    stuck: active && task.stuck ? cut(task.stuck.detail) : null,
    noTests: task?.assignment ? !task.assignment.testFirst : false,
    plannedBy: story.plannedBy ? { name: story.plannedBy.name, pick: story.plannedBy.pick } : null,
    testsBy: story.testsBy.map(({ name, pick }) => ({ name, pick })),
    builtBy: story.builtBy.map(({ name, pick }) => ({ name, pick })),
    reviews: story.reviews.map((review) => ({
      by: review.by.name,
      pick: review.by.pick,
      accepted: review.result === 'accept',
      summary: cut(review.summary),
      at: review.at,
    })),
    mergedAt: story.mergedAt,
    questions: story.questions.map((question) => ({
      id: question.id,
      by: question.by.name,
      text: cut(question.text),
      answers: question.answers.map((answer) => ({
        by: answer.by.name,
        text: cut(answer.text),
        correction: answer.correction,
      })),
    })),
    decisions: story.decisions
      .filter((decision) => decision.text)
      .map((decision) => ({
        by: decision.by.name,
        text: cut(decision.text),
        why: cut(decision.why),
      })),
    tabId: active ? (task.session?.tabId ?? null) : null,
    can: {
      retry: active && !ended && (task.stuck !== null || neverStarted(task)),
      reopen: active && ended,
      skip: active && !ended,
      correct: active,
    },
  };
}

export function logEntry(entry: StoredActivity, projectName: string) {
  return {
    id: entry.id,
    runId: entry.runId,
    projectName,
    taskId: entry.taskId,
    at: entry.at,
    by: entry.actor.name,
    kind: ACTIVITY_KIND_LABELS[entry.kind],
    summary: line(entry.summary),
    detail: entry.detail && entry.detail !== entry.summary ? cut(entry.detail) : null,
  };
}
