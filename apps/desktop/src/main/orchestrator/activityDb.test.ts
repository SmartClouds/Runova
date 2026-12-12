import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ActivityActor, type ActivityEntry, TEAM_PRESETS, USER_ACTOR } from '@runova/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RunRecord } from '../../shared/orchestratorTypes';
import { ALWAYS_TRUE, dropTable, hostileSqlValues } from '../../test/main/hostileSqlInput';
import { type ActivityDb, openActivityDb } from './activityDb';

const agent: ActivityActor = {
  kind: 'agent',
  seatId: 'builder#1',
  name: 'Sonnet 1',
  role: 'Builder',
  cliId: 'claude-code',
  model: 'sonnet',
  effort: 'high',
};

let dir: string;
let db: ActivityDb;
let no = 0;

beforeEach(() => {
  no = 0;
  dir = mkdtempSync(join(tmpdir(), 'runova-activity-'));
  db = openActivityDb(join(dir, 'data', 'activity.db'));
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function entry(patch: Partial<ActivityEntry> = {}): ActivityEntry {
  no += 1;
  return {
    id: `r1:${no}`,
    runId: 'r1',
    projectId: 'p1',
    at: 1000 + no,
    taskId: 'T001',
    actor: agent,
    kind: 'work',
    summary: `Entry ${no}`,
    detail: '',
    stage: 'build',
    result: 'finished',
    questionId: null,
    ...patch,
  };
}

function run(patch: Partial<RunRecord> = {}): RunRecord {
  return {
    id: 'r1',
    projectId: 'p1',
    title: 'Add the parser',
    goal: null,
    team: TEAM_PRESETS[0] as RunRecord['team'],
    phase: 'running',
    tasks: [{ id: 'T001', title: 'One', stage: 'build' }],
    tokens: 0,
    createdAt: 1,
    endedAt: null,
    ...patch,
  };
}

const summaries = (query: Parameters<ActivityDb['query']>[0]) =>
  db.query(query).entries.map((item) => item.summary);

describe('the log', () => {
  it('gives back what was written, and ignores an entry it already has', () => {
    const first = entry({ kind: 'question', questionId: 'Q1', detail: 'Which port?' });
    db.add([first]);
    db.add([{ ...first, summary: 'Changed later' }]);
    expect(db.forRun('r1')).toEqual([{ ...first, seq: 1 }]);
  });

  it('keeps everything across a restart', () => {
    db.add([entry()]);
    db.saveRun(run());
    db.close();
    db = openActivityDb(join(dir, 'data', 'activity.db'));
    expect(db.forTask('p1', 'T001')).toHaveLength(1);
    expect(db.run('r1')?.title).toBe('Add the parser');
  });

  it('pages from newest to oldest', () => {
    db.add([1, 2, 3, 4, 5].map(() => entry()));
    const first = db.query({ limit: 2 });
    expect(first.entries.map((item) => item.summary)).toEqual(['Entry 5', 'Entry 4']);
    const second = db.query({ limit: 2, before: first.next });
    expect(second.entries.map((item) => item.summary)).toEqual(['Entry 3', 'Entry 2']);
    const last = db.query({ limit: 2, before: second.next });
    expect(last).toMatchObject({ entries: [{ summary: 'Entry 1' }], next: null });
  });

  it('filters by project, run, task, agent and kind, and all of them together', () => {
    db.add([
      entry({ summary: 'a' }),
      entry({ summary: 'b', taskId: 'T002', kind: 'review' }),
      entry({ summary: 'c', actor: USER_ACTOR, kind: 'answer' }),
      entry({ summary: 'd', projectId: 'p2', runId: 'r2' }),
    ]);
    expect(summaries({ projectId: 'p1' })).toEqual(['c', 'b', 'a']);
    expect(summaries({ runId: 'r2' })).toEqual(['d']);
    expect(summaries({ taskId: 'T002' })).toEqual(['b']);
    expect(summaries({ actor: 'You' })).toEqual(['c']);
    expect(summaries({ kinds: ['review', 'answer'] })).toEqual(['c', 'b']);
    expect(summaries({ projectId: 'p1', kinds: ['work'], actor: 'Sonnet 1' })).toEqual(['a']);
    expect(summaries({ kinds: [] })).toHaveLength(4);
  });

  it('finds text in the summary, the detail, the name and the task', () => {
    db.add([
      entry({ summary: 'Used SQLite' }),
      entry({ summary: 'x', detail: 'because sqlite is enough' }),
      entry({ summary: 'y', actor: USER_ACTOR, taskId: 'T042' }),
    ]);
    expect(summaries({ text: ' sqlite ' })).toEqual(['x', 'Used SQLite']);
    expect(summaries({ text: 'You' })).toEqual(['y']);
    expect(summaries({ text: 'T042' })).toEqual(['y']);
  });

  it('lists who appears, the busiest first', () => {
    db.add([entry(), entry(), entry({ actor: USER_ACTOR }), entry({ runId: 'r2' })]);
    expect(db.people({ runId: 'r1' })).toEqual([
      { name: 'Sonnet 1', kind: 'agent', entries: 2 },
      { name: 'You', kind: 'user', entries: 1 },
    ]);
  });

  it('keeps the end of long output and takes secrets out', () => {
    const key = `sk-ant-api03-${'a1B2'.repeat(12)}`;
    db.add([entry({ detail: `start ${'x'.repeat(60_000)} 3 failed, key ${key}` })]);
    const detail = db.forRun('r1')[0]?.detail ?? '';
    expect(detail.length).toBeLessThan(25_000);
    expect(detail).toContain('3 failed');
    expect(detail).not.toContain(key);
  });
});

describe('runs', () => {
  it('are updated in place and listed newest first', () => {
    db.saveRun(run());
    db.saveRun(run({ id: 'r2', createdAt: 5, projectId: 'p2' }));
    db.saveRun(run({ phase: 'complete', endedAt: 9, tokens: 12 }));
    expect(db.runs().map((item) => item.id)).toEqual(['r2', 'r1']);
    expect(db.runs('p1')).toMatchObject([{ phase: 'complete', tokens: 12, endedAt: 9 }]);
    expect(db.run('r1')?.team.name).toBe(TEAM_PRESETS[0]?.name);
    expect(db.run('nope')).toBeNull();
  });

  it('take their history with them when the user deletes one', () => {
    db.saveRun(run());
    db.saveRun(run({ id: 'r2' }));
    db.add([entry(), entry({ runId: 'r2' })]);
    db.removeRun('r1');
    expect(db.runs().map((item) => item.id)).toEqual(['r2']);
    expect(db.query({}).entries).toHaveLength(1);
  });
});

describe('hostile input is data, never SQL', () => {
  const hostile = [...hostileSqlValues('activity'), dropTable('runs')];

  it('is stored in every column and read back verbatim', () => {
    const bystander = entry({ summary: 'bystander' });
    const rows = hostile.map((text, index) =>
      entry({
        id: `${text}:${index}`,
        runId: text,
        projectId: text,
        taskId: text,
        summary: text,
        detail: text,
        stage: text,
        result: text,
        questionId: text,
        actor: { ...agent, seatId: text, name: text, role: text, cliId: text, model: text },
      }),
    );
    db.add([bystander, ...rows]);
    for (const [index, row] of rows.entries()) {
      expect(db.forRun(hostile[index] as string)).toEqual([{ ...row, seq: index + 2 }]);
      expect(db.forTask(row.projectId, row.taskId as string)).toHaveLength(1);
    }
    expect(db.forRun('r1')).toEqual([{ ...bystander, seq: 1 }]);
  });

  it('matches only what literally holds it, in every filter', () => {
    const holder = entry({ summary: `before ${ALWAYS_TRUE} after` });
    db.add([entry({ summary: 'plain' }), holder]);
    expect(db.query({ text: ALWAYS_TRUE }).entries.map((item) => item.id)).toEqual([holder.id]);
    for (const text of hostile) {
      expect(db.query({ projectId: text }).entries).toEqual([]);
      expect(db.query({ runId: text }).entries).toEqual([]);
      expect(db.query({ taskId: text }).entries).toEqual([]);
      expect(db.query({ actor: text }).entries).toEqual([]);
      expect(db.query({ projectId: 'p1', kinds: [text as never] }).entries).toHaveLength(2);
      expect(db.people({ projectId: text })).toEqual([]);
      expect(db.people({ runId: text })).toEqual([]);
      expect(db.runs(text)).toEqual([]);
      expect(db.run(text)).toBeNull();
      db.removeRun(text);
    }
    expect(db.query({}).entries).toHaveLength(2);
  });

  it('takes % and _ in a search as the characters themselves', () => {
    db.add([
      entry({ summary: 'coverage at 100% now' }),
      entry({ summary: 'coverage at 1000 now' }),
      entry({ summary: 'named snake_case' }),
      entry({ summary: 'named snakeXcase' }),
      entry({ summary: 'in C:\\temp' }),
    ]);
    expect(summaries({ text: '100%' })).toEqual(['coverage at 100% now']);
    expect(summaries({ text: 'snake_case' })).toEqual(['named snake_case']);
    expect(summaries({ text: '\\' })).toEqual(['in C:\\temp']);
  });

  it('saves and deletes only the run it names', () => {
    db.saveRun(run());
    for (const [index, text] of hostile.entries()) {
      db.saveRun(run({ id: text, projectId: text, title: text, goal: text, createdAt: index + 2 }));
      expect(db.run(text)).toMatchObject({ id: text, title: text, goal: text });
      expect(db.runs(text)).toHaveLength(1);
      db.removeRun(text);
    }
    expect(db.runs().map((item) => item.id)).toEqual(['r1']);
  });
});
