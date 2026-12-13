import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrchestratorRuntime } from '../../orchestrator/runtime';

/** The phone's teams are the app's own (E169): the same runs, the same log, the same saved teams. */

const board = vi.hoisted(() => vi.fn());
vi.mock('../../relay/board', () => ({ buildRelayBoard: board }));
vi.mock('../../store', () => ({ store: { getProjects: vi.fn(async () => [project]) } }));
vi.mock('../../orchestrator/store', () => ({
  listTeams: vi.fn(async () => []),
  projectSettings: vi.fn(async () => ({ teamId: null })),
}));
vi.mock('../../orchestrator/prepare', () => ({ prepareRun: vi.fn(async () => ({})) }));

const project = { id: 'p1', name: 'Shop', folderPath: 'C:/secret/shop' };

const { setOrchestratorRuntime } = await import('../../orchestrator/runtime');
const { liveTeams } = await import('./liveTeams');

const driver = {
  runs: vi.fn(() => ['live']),
  feed: vi.fn(() => []),
  send: vi.fn(),
  start: vi.fn(async () => ({ ok: false, error: 'no' })),
};
const activity = { runs: vi.fn(() => []), run: vi.fn(() => null) };

beforeEach(() => {
  setOrchestratorRuntime({ driver, activity } as unknown as OrchestratorRuntime);
});
afterEach(() => setOrchestratorRuntime(null));

describe('liveTeams', () => {
  it('asks the runs that are going now, over every project', () => {
    expect(liveTeams.live()).toEqual(['live']);
    expect(driver.runs).toHaveBeenCalledWith(null);
    liveTeams.send('r1', { type: 'pause' });
    expect(driver.send).toHaveBeenCalledWith('r1', { type: 'pause' });
    expect(liveTeams.activity.run('r1')).toBeNull();
    expect(activity.run).toHaveBeenCalledWith('r1');
  });

  it('says that it is still starting rather than that there is nothing', () => {
    setOrchestratorRuntime(null);
    expect(() => liveTeams.live()).toThrow('Teams are still starting on the computer.');
    expect(() => liveTeams.activity.runs(null)).toThrow('still starting');
  });

  it('hands on a name and an id of a project, and never its folder', async () => {
    expect(await liveTeams.projects()).toEqual([{ id: 'p1', name: 'Shop' }]);
  });

  it('reads the tasks off the board of the project', async () => {
    const task = { id: 'T001', title: 'One', status: 'todo', depends: [], body: 'long' };
    board.mockResolvedValue({ tasks: [task] });
    expect(await liveTeams.tasks('p1')).toEqual([
      { id: 'T001', title: 'One', status: 'todo', depends: [] },
    ]);
    expect(board).toHaveBeenCalledWith('p1');
  });
});
