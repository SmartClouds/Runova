import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ActivityEntry, type AgentTeam, RUNOVA_ACTOR, TEAM_PRESETS } from '@runova/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IPC } from '../../shared/ipcChannels';
import type {
  ActivityPage,
  OrchestratorPreparation,
  OrchestratorProjectSettings,
  RunRecord,
  TaskHistory,
} from '../../shared/orchestratorTypes';
import { queueDialog } from '../../test/main/electronMock';
import { hasGit, initGitRepo, writeTree } from '../../test/main/fixtures';
import {
  expectChannelsCovered,
  invoke,
  loadIpc,
  useTempUserData,
} from '../../test/main/ipcHarness';
import type { ActivityDb } from '../orchestrator/activityDb';
import type { OrchestratorRuntime } from '../orchestrator/runtime';

/** The orchestrator channels: what the window may ask, checked before it reaches a run. */

const userData = useTempUserData();
const channels = IPC.orchestrator;
expectChannelsCovered(
  channels,
  Object.entries(channels)
    .filter(([key]) => key.startsWith('on'))
    .map(([, channel]) => channel),
);

const team: AgentTeam = { ...TEAM_PRESETS[0]!, id: 'mine', name: 'Mine' };
const driver = {
  runs: vi.fn(() => []),
  run: vi.fn(() => null),
  start: vi.fn(async () => ({ ok: false, error: 'no' })),
  send: vi.fn(),
  discard: vi.fn(async () => undefined),
  feed: vi.fn(() => []),
  forget: vi.fn(async () => undefined),
};
let activity: ActivityDb;

const entry = (no: number, patch: Partial<ActivityEntry> = {}): ActivityEntry => ({
  id: `run1:${no}`,
  runId: 'run1',
  projectId: 'p1',
  at: no,
  taskId: 'T001',
  actor: { ...RUNOVA_ACTOR, kind: 'agent', name: 'Builder', cliId: 'claude-code' },
  kind: 'work',
  summary: `Step ${no}`,
  detail: '',
  stage: 'build',
  result: 'finished',
  questionId: null,
  ...patch,
});

beforeEach(async () => {
  vi.clearAllMocks();
  const { openActivityDb } = await import('../orchestrator/activityDb');
  activity = openActivityDb(join(userData.dir, 'data', 'activity.db'));
  const { setOrchestratorRuntime } = await import('../orchestrator/runtime');
  setOrchestratorRuntime({
    driver,
    activity,
    tabs: () => [],
    gate: () => null,
    mcp: () => null,
  } as unknown as OrchestratorRuntime);
  await loadIpc(
    () => import('./orchestrator'),
    (module) => module.registerOrchestratorHandlers(),
  );
  return () => activity.close();
});

describe('the orchestrator channels', () => {
  it('pass on what a user does to a run, and nothing an agent does', async () => {
    const action = { type: 'userAnswered', questionId: 'Q1', text: ' A map. ' };
    await invoke(channels.act, 'run1', action);
    expect(driver.send).toHaveBeenCalledWith('run1', { ...action, text: 'A map.' });
    driver.send.mockClear();
    const refused = [
      { type: 'reported', sessionId: 's1', report: {} },
      { type: 'merged', jobId: 'j1', commit: 'abc' },
      { type: 'userAnswered', questionId: 'Q1', text: '   ' },
      { type: 'userRetried', taskId: '../T001', note: '' },
      { type: 'optionsChanged', patch: { maxParallel: 99 } },
      { type: 'land', force: true },
    ];
    for (const bad of refused) await expect(invoke(channels.act, 'run1', bad)).rejects.toThrow();
    await expect(invoke(channels.act, '../run', { type: 'stop' })).rejects.toThrow();
    expect(driver.send).not.toHaveBeenCalled();
  });

  it('check a start before it reaches the driver', async () => {
    const input = { projectId: 'p1', goal: 'Build it', team, worktrees: true };
    expect(await invoke(channels.start, input)).toEqual({ ok: false, error: 'no' });
    expect(driver.start).toHaveBeenCalledWith(input);
    const bad = { ...team, members: [{ ...team.members[0], duties: ['deploy'] }] };
    await expect(invoke(channels.start, { ...input, team: bad })).rejects.toThrow();
    await expect(invoke(channels.start, { ...input, taskIds: ['nope'] })).rejects.toThrow();
  });

  it('read the runs, the feed and the tabs', async () => {
    await invoke(channels.runs, null);
    expect(driver.runs).toHaveBeenCalledWith(null);
    expect(await invoke(channels.run, 'run1')).toBeNull();
    expect(await invoke(channels.feed, 'run1')).toEqual([]);
    expect(await invoke(channels.tabs)).toEqual([]);
    await invoke(channels.discard, 'run1');
    expect(driver.discard).toHaveBeenCalledWith('run1');
  });

  it('save teams and the choices of a project', async () => {
    expect(await invoke(channels.saveTeam, team)).toEqual([team]);
    expect(await invoke(channels.teams)).toEqual([team]);
    expect(await invoke(channels.removeTeam, 'mine')).toEqual([]);
    const patch = { teamId: 'mine', options: { testCommand: 'npm test' } };
    await invoke(channels.saveSettings, 'p1', patch);
    const settings = await invoke<OrchestratorProjectSettings>(channels.settings, 'p1');
    expect(settings).toMatchObject({ teamId: 'mine', commandsChosen: true });
    await expect(invoke(channels.saveSettings, 'p1', { folder: '/' })).rejects.toThrow();
  });

  it('search the log, tell the story of a task, and delete a run for good', async () => {
    const run: RunRecord = {
      id: 'run1',
      projectId: 'p1',
      title: 'Shop: part 1',
      goal: null,
      team,
      phase: 'complete',
      tasks: [{ id: 'T001', title: 'Parser', stage: 'done' }],
      tokens: 5,
      createdAt: 1,
      endedAt: 9,
    };
    activity.saveRun(run);
    activity.add([entry(1), entry(2, { kind: 'review', result: 'accept', summary: 'Good 100%' })]);
    const found = await invoke<ActivityPage>(channels.activity, { projectId: 'p1', text: '100%' });
    expect(found.entries.map((item) => item.summary)).toEqual(['Good 100%']);
    await expect(invoke(channels.activity, { orderBy: 'x' })).rejects.toThrow();
    expect(await invoke(channels.people, { runId: 'run1' })).toEqual([
      { name: 'Builder', kind: 'agent', entries: 2 },
    ]);
    const { story, entries } = await invoke<TaskHistory>(channels.taskHistory, 'p1', 'T001');
    expect(story.builtBy.map((by) => by.name)).toEqual(['Builder']);
    expect(entries).toHaveLength(2);

    const path = join(userData.dir, 'run.md');
    queueDialog('showSaveDialog', { canceled: false, filePath: path });
    expect(await invoke(channels.exportRun, 'run1', 'markdown')).toBe(path);
    expect(readFileSync(path, 'utf8')).toContain('# Shop: part 1');
    queueDialog('showSaveDialog', { canceled: true, filePath: undefined });
    expect(await invoke(channels.exportRun, 'run1', 'json')).toBeNull();

    await invoke(channels.removeRun, 'run1');
    expect(driver.forget).toHaveBeenCalledWith('run1');
    expect(await invoke(channels.history, 'p1')).toEqual([]);
  });

  it.runIf(hasGit())('say what a run would start from', async () => {
    const repo = initGitRepo({
      'package.json': JSON.stringify({ scripts: { test: 'node --test' } }),
      'a.txt': 'a\n',
    });
    userData.writeData('projects.json', [
      { id: 'p1', name: 'Demo', folderPath: repo.dir, createdAt: '2026-01-01T00:00:00Z' },
    ]);
    writeTree(repo.dir, { 'a.txt': 'mine\n', 'docs/tasks/T001-a.md': 'x' });
    const { docsFolder } = await (await import('../relay/store')).relaySettings('p1');
    writeTree(repo.dir, { [`${docsFolder}/tasks/T002-b.md`]: 'x' });
    const ready = await invoke<OrchestratorPreparation>(channels.prepare, 'p1');
    expect(ready).toMatchObject({
      worktreesBlocker: null,
      branch: 'main',
      commands: { test: 'npm test', setup: 'npm install' },
    });
    expect(ready.uncommitted).toContain('a.txt');
  });

  it.runIf(hasGit())('copy the local files into a new worktree and set it up', async () => {
    const repo = initGitRepo({ '.gitignore': '.env\n' });
    writeTree(repo.dir, { '.env': 'KEY=1\n' });
    userData.writeData('projects.json', [
      { id: 'p1', name: 'Demo', folderPath: repo.dir, createdAt: '2026-01-01T00:00:00Z' },
    ]);
    const { setUpWorktree } = await import('../orchestrator/prepare');
    const cwd = join(userData.dir, 'lane');
    writeTree(cwd, { 'x.txt': 'x' });
    const { signal } = new AbortController();
    const make = `node -e "require('fs').writeFileSync('made.txt','1')"`;
    await setUpWorktree('p1', cwd, make, signal);
    expect(readFileSync(join(cwd, '.env'), 'utf8')).toBe('KEY=1\n');
    expect(existsSync(join(cwd, 'made.txt'))).toBe(true);
    const broken = `node -e "console.log('no network');process.exit(3)"`;
    await expect(setUpWorktree('p1', cwd, broken, signal)).rejects.toThrow('no network');
  });
});
