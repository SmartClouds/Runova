import { TEAM_PRESETS, USER_ACTOR } from '@runova/core';
import { describe, expect, it } from 'vitest';
import type { RunRecord, StoredActivity } from '../../shared/orchestratorTypes';
import { exportRun } from './exportRun';

const run: RunRecord = {
  id: 'r1',
  projectId: 'p1',
  title: 'Add "the" parser: ../../etc',
  goal: 'Parse it',
  team: TEAM_PRESETS[0] as RunRecord['team'],
  phase: 'complete',
  tasks: [{ id: 'T001', title: 'Read the format', stage: 'done' }],
  tokens: 5,
  createdAt: Date.UTC(2026, 11, 13),
  endedAt: 2,
};
const entry: StoredActivity = {
  seq: 1,
  id: 'r1:1',
  runId: 'r1',
  projectId: 'p1',
  at: run.createdAt,
  taskId: 'T001',
  actor: USER_ACTOR,
  kind: 'decision',
  summary: 'Use a map',
  detail: 'It is fast',
  stage: null,
  result: null,
  questionId: null,
};
const db = {
  run: (id: string) => (id === 'r1' ? run : null),
  forRun: () => [entry],
};

describe('exportRun', () => {
  it('writes Markdown with the task titles, under a plain file name', () => {
    const file = exportRun(db, 'r1', 'markdown');
    expect(file?.fileName).toBe('2026-12-13-add-the-parser-etc.md');
    expect(file?.content).toContain('## T001 Read the format');
    expect(file?.content).toContain('Use a map');
  });

  it('writes JSON that reads back whole', () => {
    const file = exportRun(db, 'r1', 'json');
    expect(JSON.parse(file?.content ?? '')).toEqual({ run, entries: [entry] });
  });

  it('is null for a run that is not there', () => {
    expect(exportRun(db, 'r2', 'json')).toBeNull();
  });
});
