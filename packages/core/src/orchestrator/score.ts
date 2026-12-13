import { type ActivityEntry, entryNo } from './activity.js';
import { describePick, findSeat, teamSeats } from './team.js';
import { type AgentTeam, HEAD_SEAT } from './types.js';

/**
 * A run laid out like a conductor's score (E150): a row for everyone who took part, time from
 * left to right, and a bar for every stretch somebody worked. It is drawn from the activity log
 * alone, so a run from last month looks the same as the one that is going on.
 */

export type ScoreStage = 'tests' | 'build' | 'review';

export interface ScoreBar {
  id: string;
  taskId: string;
  stage: ScoreStage;
  start: number;
  /** Null: still at it. */
  end: number | null;
  result: string | null;
}

export type ScoreMarkKind =
  /** The new tests were seen failing, which is where work should start. */
  | 'red'
  | 'green'
  /** Finished code that failed its tests, or clashed with what was merged before it. */
  | 'setback'
  | 'question'
  | 'answer'
  | 'merged'
  | 'plan'
  | 'message'
  | 'problem';

export interface ScoreMark {
  id: string;
  at: number;
  taskId: string | null;
  kind: ScoreMarkKind;
  label: string;
  /** How many of the same kind came at that moment. */
  count: number;
}

export interface ScoreRow {
  /** A seat id, `head`, or `you`. */
  id: string;
  name: string;
  role: string | null;
  pick: string | null;
  cliId: string | null;
  bars: ScoreBar[];
  marks: ScoreMark[];
}

export interface RunScore {
  start: number;
  end: number;
  rows: ScoreRow[];
}

export const USER_ROW = 'you';

const STAGES: readonly string[] = ['tests', 'build', 'review'] satisfies ScoreStage[];

function markKind(entry: ActivityEntry): ScoreMarkKind | null {
  switch (entry.kind) {
    case 'test':
      if (!entry.taskId) return null;
      if (entry.result === 'broken') return 'problem';
      if (entry.stage === 'tests') return entry.result === 'failed' ? 'red' : 'setback';
      return entry.result === 'passed' ? 'green' : 'setback';
    case 'review':
      return entry.result === 'changes' ? 'setback' : null;
    case 'merge':
      return entry.result === 'done' ? 'merged' : 'setback';
    case 'question':
      return 'question';
    case 'answer':
    case 'correction':
      return 'answer';
    case 'plan':
    case 'assignment':
    case 'parallel':
    case 'decision':
      return 'plan';
    case 'message':
      return 'message';
    case 'problem':
      return entry.taskId || entry.actor.seatId ? 'problem' : null;
    default:
      return null;
  }
}

export function runScore(
  entries: readonly ActivityEntry[],
  team: AgentTeam,
  time: { start: number; now: number; over: boolean },
): RunScore {
  const rows = new Map<string, ScoreRow>();
  const addRow = (id: string, row: Omit<ScoreRow, 'id' | 'bars' | 'marks'>): ScoreRow => {
    const full: ScoreRow = { id, ...row, bars: [], marks: [] };
    rows.set(id, full);
    return full;
  };
  const ordered = [...entries].sort((a, b) => a.at - b.at || entryNo(a.id) - entryNo(b.id));
  if (ordered.some((entry) => entry.actor.kind === 'user' && markKind(entry))) {
    addRow(USER_ROW, { name: 'You', role: null, pick: null, cliId: null });
  }
  for (const seat of [findSeat(team, HEAD_SEAT), ...teamSeats(team)]) {
    if (!seat) continue;
    addRow(seat.id, {
      name: seat.name,
      role: seat.role,
      pick: describePick(seat),
      cliId: seat.cliId,
    });
  }

  const rowOf = ({ actor }: ActivityEntry): ScoreRow | null => {
    if (actor.kind === 'user') return rows.get(USER_ROW) ?? null;
    if (!actor.seatId) return null;
    const { cliId, model, effort } = actor;
    return (
      rows.get(actor.seatId) ??
      addRow(actor.seatId, {
        name: actor.name,
        role: actor.role,
        cliId,
        pick: cliId ? describePick({ cliId, model, effort }) : null,
      })
    );
  };

  /** Per task: what is open, and who worked on it last. */
  const open = new Map<string, ScoreBar>();
  const worker = new Map<string, ScoreRow>();
  /** The last sign of life before the app was closed. */
  let closedAt: number | null = null;
  let last = time.start;

  const close = (taskId: string, at: number, result: string | null) => {
    const bar = open.get(taskId);
    if (!bar) return;
    bar.end = Math.max(bar.start, at);
    bar.result = result;
    open.delete(taskId);
  };

  for (const entry of ordered) {
    const { taskId, at } = entry;
    if (entry.kind === 'problem' && !taskId && entry.result === 'restart') closedAt = last;
    last = at;
    const row = rowOf(entry);

    if (taskId && row && (entry.kind === 'work' || entry.kind === 'review')) {
      if (entry.result === 'started' || entry.result === 'resumed') {
        const before = open.get(taskId);
        if (before) close(taskId, closedAt && closedAt >= before.start ? closedAt : at, null);
        const stage = STAGES.includes(entry.stage ?? '') ? (entry.stage as ScoreStage) : 'build';
        const bar = { id: entry.id, taskId, stage, start: at, end: null, result: null };
        row.bars.push(bar);
        open.set(taskId, bar);
        if (entry.kind === 'work') worker.set(taskId, row);
      } else {
        close(taskId, at, entry.result);
      }
    }
    if (taskId && (entry.kind === 'question' || entry.kind === 'problem')) {
      close(taskId, at, entry.kind);
    }

    const kind = markKind(entry);
    const onRow = row ?? (taskId ? (worker.get(taskId) ?? null) : null);
    if (!kind || !onRow) continue;
    const same = onRow.marks.at(-1);
    if (same && same.kind === kind && same.at === at) same.count += 1;
    else {
      onRow.marks.push({ id: entry.id, at, taskId, kind, label: entry.summary, count: 1 });
    }
  }

  const end = Math.max(time.now, last);
  if (time.over) for (const taskId of [...open.keys()]) close(taskId, end, null);
  return { start: time.start, end, rows: [...rows.values()] };
}

export interface ScoreScale {
  /** Where a moment is, from 0 to 1. */
  at: (time: number) => number;
  /** Long stretches in which nobody worked, drawn folded. */
  rests: { start: number; end: number }[];
}

/** A wait is folded when it is this long, and also this much of the time somebody did work. */
const REST_MS = 5 * 60_000;
const REST_SHARE = 0.25;
/** How wide a folded wait is drawn. */
const FOLD = 0.04;

export function scoreScale(score: RunScore): ScoreScale {
  const { start, end } = score;
  const busy = score.rows
    .flatMap((row) => [
      ...row.bars.map((bar) => ({ from: bar.start, to: bar.end ?? end })),
      ...row.marks.map((mark) => ({ from: mark.at, to: mark.at })),
    ])
    .sort((a, b) => a.from - b.from);
  const gaps: { start: number; end: number }[] = [];
  let until = start;
  for (const span of [...busy, { from: end, to: end }]) {
    if (span.from > until) gaps.push({ start: until, end: span.from });
    until = Math.max(until, span.to);
  }
  const length = (item: { start: number; end: number }) => item.end - item.start;
  const worked = end - start - gaps.reduce((sum, gap) => sum + length(gap), 0);
  const rests = gaps.filter((gap) => length(gap) >= Math.max(REST_MS, worked * REST_SHARE));
  const shown = end - start - rests.reduce((sum, rest) => sum + length(rest), 0);
  const folds = rests.length * FOLD;
  // With many waits the folds would leave no room for the work.
  const fold = folds > 0.5 ? 0.5 / rests.length : FOLD;
  const room = shown > 0 ? 1 - rests.length * fold : 0;

  return {
    rests,
    at: (time) => {
      if (end <= start) return 0;
      const moment = Math.min(end, Math.max(start, time));
      let plain = moment - start;
      let folded = 0;
      for (const rest of rests) {
        if (moment <= rest.start) break;
        const inside = Math.min(moment, rest.end) - rest.start;
        plain -= inside;
        folded += fold * (inside / length(rest));
      }
      return Math.min(1, (shown > 0 ? (plain / shown) * room : 0) + folded);
    },
  };
}

/** Minutes between two times on the axis. The smallest that leaves at most six is used. */
const TICKS = [1, 2, 5, 10, 15, 30, 60, 120, 240, 480, 1440];
/** Closer together than this, in parts of the width, two times would touch. */
const TICK_GAP = 0.09;

/** Times to write under a score, round ones after the first. */
export function scoreTimes(
  score: Pick<RunScore, 'start' | 'end'>,
  at: (time: number) => number,
): number[] {
  const worked = Math.max(1, (score.end - score.start) / 60_000);
  const step = (TICKS.find((minutes) => worked / minutes <= 6) ?? 1440) * 60_000;
  const offset = new Date(score.start).getTimezoneOffset() * 60_000;
  const times = [score.start];
  for (
    let time = Math.ceil((score.start - offset) / step) * step + offset, count = 0;
    time < score.end && count < 500;
    time += step, count += 1
  ) {
    const last = times.at(-1) as number;
    if (at(time) - at(last) >= TICK_GAP && at(time) <= 1 - TICK_GAP / 2) times.push(time);
  }
  return times;
}

export const MARK_LABELS: Record<ScoreMarkKind, string> = {
  red: 'New tests fail, as they should',
  green: 'Tests pass',
  setback: 'Sent back',
  question: 'Asked something',
  answer: 'Answered',
  merged: 'Merged',
  plan: 'Decided',
  message: 'Message',
  problem: 'Problem',
};
