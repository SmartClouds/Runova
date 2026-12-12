import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createOrchestration, TEAM_PRESETS } from '@runova/core';
import { describe, expect, it } from 'vitest';
import { useTempUserData } from '../../test/main/ipcHarness';
import type { SavedRun } from './driver';

const userData = useTempUserData();
const store = () => import('./store');
const team = { ...TEAM_PRESETS[0]!, id: 'mine', name: ' Mine ' };

function run(id: string, projectId: string, at: number, over: boolean, kept: string[] = []) {
  const state = createOrchestration({
    id,
    projectId,
    title: id,
    goal: null,
    docsFolder: 'docs',
    team,
    lanes: true,
    tasks: [{ id: 'T001', title: 'A', file: 'T001-a.md', depends: [] }],
    now: at,
  });
  if (over) state.phase = 'complete';
  return { state, workspace: null, kept } satisfies SavedRun;
}

describe('the orchestrator on disk', () => {
  it('saves teams by id, two at once as well, and removes them', async () => {
    const { listTeams, removeTeam, saveTeam } = await store();
    await Promise.all([saveTeam(team), saveTeam({ ...team, id: 'other', name: 'Other' })]);
    await saveTeam({ ...team, name: 'Renamed' });
    expect((await listTeams()).map((item) => item.name)).toEqual(['Renamed', 'Other']);
    expect((await removeTeam('mine')).map((item) => item.id)).toEqual(['other']);
  });

  it('keeps the choices of a project, and says when the commands are still a suggestion', async () => {
    const { projectSettings, saveProjectSettings } = await store();
    const fresh = await projectSettings('p1');
    expect(fresh).toMatchObject({ teamId: null, worktrees: true, commandsChosen: false });
    await saveProjectSettings('p1', { teamId: 'mine', options: { maxParallel: 5 } });
    const after = await saveProjectSettings('p1', { options: { testCommand: null } });
    expect(after).toMatchObject({ teamId: 'mine', commandsChosen: true });
    expect(after.options).toMatchObject({ maxParallel: 5, testCommand: null, approvePlan: true });
  });

  it('reads a damaged file as nothing, and leaves out a team that is not one', async () => {
    const { listTeams } = await store();
    userData.writeData('orchestrator', {});
    expect(await listTeams()).toEqual([]);
  });

  it('loads live runs and the newest finished ones, and drops the rest', async () => {
    const { loadRunFiles, saveRunFile } = await store();
    for (let index = 0; index < 13; index += 1) {
      await saveRunFile(run(`done-${index}`, 'p1', index, true));
    }
    await saveRunFile(run('old-kept', 'p1', -1, true, ['T001']));
    await saveRunFile(run('live', 'p1', -2, false));
    await saveRunFile(run('orphan', 'gone', 50, false));
    const folder = join(userData.dir, 'data', 'orchestrator');
    writeFileSync(join(folder, 'run-broken.json'), '{');
    const ids = (await loadRunFiles(new Set(['p1']))).map((item) => item.state.id);
    expect(ids).toHaveLength(12);
    expect(ids[0]).toBe('done-12');
    expect(ids).toContain('old-kept');
    expect(ids).toContain('live');
    expect(existsSync(join(folder, 'run-done-0.json'))).toBe(false);
    expect(existsSync(join(folder, 'run-orphan.json'))).toBe(false);
  });

  it('never builds a path from an id that is not one', async () => {
    const { removeRunFile } = await store();
    await expect(removeRunFile('../../settings')).rejects.toThrow('not a run');
  });
});
