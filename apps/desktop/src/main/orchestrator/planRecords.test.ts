import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type ActivityEntry,
  createOrchestration,
  RUNOVA_ACTOR,
  TEAM_PRESETS,
  USER_ACTOR,
} from '@runova/core';
import { describe, expect, it, vi } from 'vitest';
import { tempDir } from '../../test/main/fixtures';
import { readItems, readJournal } from '../relay/planFiles';
import { relayFolder } from '../relay/taskFiles';
import { createPlanRecorder } from './planRecords';

const AT = Date.UTC(2026, 11, 13, 10);

function setup() {
  const folder = relayFolder(tempDir('runova-records-'), 'docs');
  const state = createOrchestration({
    id: 'r1',
    projectId: 'p1',
    title: 'Run',
    goal: null,
    docsFolder: 'docs',
    team: TEAM_PRESETS[0]!,
    lanes: true,
    tasks: [{ id: 'T001', title: 'Parser', file: 'T001-a.md', depends: [] }],
    now: AT,
  });
  state.questions.push({
    id: 'Q1',
    taskId: 'T001',
    from: 'builder#1',
    fromName: 'Sonnet 1',
    to: 'head',
    text: 'Map or list?',
    options: ['Map', 'List'],
    why: '',
    askedAt: AT,
    answer: { by: 'head', text: 'A map.', at: AT },
    seen: true,
  });
  const changed = vi.fn();
  const recorder = createPlanRecorder({ folder: async () => folder, changed });
  let no = 0;
  const entry = (patch: Partial<ActivityEntry>): ActivityEntry => {
    no += 1;
    return {
      id: `r1:${no}`,
      runId: 'r1',
      projectId: 'p1',
      at: AT,
      taskId: 'T001',
      actor: { ...RUNOVA_ACTOR, kind: 'head', name: 'Opus', cliId: 'claude-code', model: 'opus' },
      kind: 'decision',
      summary: 'Use a map',
      detail: 'Lookups are by key.',
      stage: null,
      result: null,
      questionId: null,
      ...patch,
    };
  };
  return { folder, state, recorder, entry, changed };
}

describe('plan records', () => {
  it('writes decisions with numbers of their own', async () => {
    const { folder, state, recorder, entry, changed } = setup();
    recorder.record(state, entry({}));
    recorder.record(state, entry({ summary: 'Keep it small' }));
    recorder.record(state, entry({ kind: 'review' }));
    await recorder.settled();
    const items = await readItems(folder, 'decision');
    expect(items.map((item) => [item.id, item.title, item.status, item.owner])).toEqual([
      ['D001', 'Use a map', 'accepted', 'Opus'],
      ['D002', 'Keep it small', 'accepted', 'Opus'],
    ]);
    expect(items[0]?.body).toContain('Lookups are by key.');
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('writes an answered question, and the correction over it', async () => {
    const { folder, state, recorder, entry } = setup();
    recorder.record(state, entry({ kind: 'answer', questionId: 'Q1' }));
    await recorder.settled();
    state.questions[0]!.answer = { by: 'user', text: 'No, a list.', at: AT };
    recorder.record(state, entry({ kind: 'correction', questionId: 'Q1', actor: USER_ACTOR }));
    await recorder.settled();
    const names = readdirSync(join(folder.tasksDir, 'questions'));
    expect(names).toHaveLength(1);
    const text = readFileSync(join(folder.tasksDir, 'questions', names[0] ?? ''), 'utf8');
    expect(text).toContain('- Map');
    expect(text).toContain('No, a list.');
    expect(text).toContain('Answered by You.');
    expect(text).not.toContain('A map.');
  });

  it('adds a finished session to the journal of its task', async () => {
    const { folder, state, recorder, entry } = setup();
    recorder.record(state, entry({ kind: 'work', stage: 'build', result: 'started' }));
    recorder.record(state, entry({ kind: 'work', stage: 'build', result: 'finished' }));
    await recorder.settled();
    const journal = (await readJournal(folder, 'T001')) ?? '';
    expect(journal.match(/^## /gm)).toHaveLength(1);
    expect(journal).toContain('- Agent: claude-code, opus');
    expect(journal).toContain('- Result: done');
  });
});
