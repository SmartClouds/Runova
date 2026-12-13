import { existsSync, readFileSync, rmSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  type ActivityEntry,
  type BoardFile,
  DIFF_FILE,
  type HeadPromptInput,
  type OrchestratorTask,
  parseHeadDecision,
  parseTaskFile,
  REPORT_FILE,
  TEAM_PRESETS,
} from '@runova/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrchestratorStartInput } from '../../shared/orchestratorTypes';
import { hasGit, initGitRepo, tempDir, writeTree } from '../../test/main/fixtures';
import {
  createOrchestratorDriver,
  type OrchestratorDeps,
  type OrchestratorDriver,
  type SavedRun,
  type SessionRequest,
} from './driver';
import { lanesBlocker } from './lanes';
import { TeamWorkspace } from './workspace';

/**
 * Whole runs through the real reducer, with real worktrees where git is part of what is tested.
 * Only the agents and the test command are played by the test: an agent is a function that
 * changes files and reports.
 */

/** A folder for each task and nothing to merge, for what does not depend on git. */
class PlainWorkspace extends TeamWorkspace {
  constructor(folder: string) {
    const spot = { branch: 'none', root: folder, cwd: folder };
    const lanes = { runId: 'plain', folder, baseDir: null, prefix: '', baseBranch: 'main' };
    super(
      {
        folder,
        lanes: { ...lanes, baseCommit: '', integration: spot, lanes: {}, takingIn: null },
        ready: [],
        snapshots: {},
      },
      { setUp: async () => undefined, save: async () => undefined },
    );
  }
  override async readyTask(taskId: string): Promise<string> {
    const lanes = this.record.lanes?.lanes ?? {};
    const cwd = lanes[taskId]?.cwd ?? tempDir(`runova-${taskId}-`);
    lanes[taskId] = { branch: 'none', root: cwd, cwd };
    return cwd;
  }
  override commit = async () => undefined;
  override diff = async () => '';
  override merge = async () => ({ ok: true as const, commit: null });
  override clean = async () => [];
}

const taskFile = (id: string, depends: string[] = [], status = 'todo') => {
  const list = depends.length > 0 ? `[${depends.join(', ')}]` : '[]';
  const content = `---\nid: ${id}\ntitle: Do ${id}\nstatus: ${status}\ndepends: ${list}\n---\n\n## Goal\n\nMake ${id}.\n`;
  const file = `${id}-do.md`;
  return { file, content, task: parseTaskFile(file, content) } as BoardFile;
};

type Report = { outcome: string; summary?: string; body?: string };

interface Agent {
  request: SessionRequest;
  messages: string[];
  exit: () => void;
}

function report(cwd: string, { outcome, summary = 'Did it.', body = '' }: Report): Promise<void> {
  const path = join(cwd, REPORT_FILE);
  return mkdir(dirname(path), { recursive: true }).then(() =>
    writeFile(path, `---\noutcome: ${outcome}\nsummary: ${summary}\n---\n\n${body}\n`),
  );
}

class World {
  readonly repo: ReturnType<typeof initGitRepo>;
  readonly saved = new Map<string, SavedRun>();
  readonly log: ActivityEntry[] = [];
  readonly agents = new Map<string, Agent>();
  readonly alive = new Set<string>();
  readonly statuses: string[] = [];
  readonly notices: string[] = [];
  board: BoardFile[] = [taskFile('T001'), taskFile('T002')];
  now = 1_000;
  busy: string | null = null;
  /** What the head says. The default gives every task to the builder, two at a time. */
  head = (input: HeadPromptInput): object => ({
    summary: 'Split it.',
    parallel: { max: 2, why: 'They touch different files.' },
    tasks: input.agenda.tasks.map((id) => ({
      id,
      tests: 'tester',
      build: 'builder',
      review: 'reviewer',
      areas: [`src/${id}`],
      testFirst: true,
      why: 'It fits.',
    })),
    answers: input.agenda.questions.map((question) => ({ question, answer: 'Use a map.' })),
  });
  review = (_task: OrchestratorTask): object => ({ accepted: true, summary: 'Good.', notes: [] });
  tests = (cwd: string): number => (existsSync(join(cwd, 'fails')) ? 1 : 0);
  driver: OrchestratorDriver;
  /** A commit of the task files that is under way. */
  planCommit: Promise<void> = Promise.resolve();

  private readonly baseDir = tempDir('runova-driver-');
  /** Kept across a restart, the way folders on disk are. */
  private plain: PlainWorkspace | null = null;

  constructor(private readonly real = false) {
    this.repo = real
      ? initGitRepo({ 'README.md': '# test\n' })
      : { dir: tempDir('runova-project-'), git: () => '', commitAll: () => undefined };
    if (real) this.repo.git('config', 'core.autocrlf', 'false');
    this.driver = this.open();
  }

  private openPlain(): TeamWorkspace {
    this.plain ??= new PlainWorkspace(this.repo.dir);
    return this.plain;
  }

  openWorkspace: OrchestratorDeps['openWorkspace'] = async (project, state) =>
    this.real
      ? TeamWorkspace.open(
          {
            folder: project.folderPath,
            runId: state.id,
            useLanes: state.lanes,
            baseDir: this.baseDir,
          },
          { setUp: async () => undefined, save: async () => undefined },
        )
      : this.openPlain();

  open(): OrchestratorDriver {
    const deps: OrchestratorDeps = {
      now: () => this.now,
      newId: () => `run${this.saved.size + 1}`,
      loadRuns: async () => structuredClone([...this.saved.values()]),
      saveRun: async (run) => {
        this.saved.set(run.state.id, structuredClone(run));
      },
      project: async (id) => (id === 'p1' ? { id, name: 'App', folderPath: this.repo.dir } : null),
      busy: async () => this.busy,
      holdPlanCommits: (_project, work) => this.planCommit.then(work),
      cliProblem: async () => null,
      docsFolder: async () => 'docs',
      taskBudget: async () => 100_000,
      boardFiles: async () => this.board,
      setTaskStatus: async (_project, _docs, taskId, status) => {
        this.statuses.push(`${taskId} ${status}`);
      },
      applyPlan: async () => {
        this.board = [...this.board, taskFile('T003')];
        return ['T003-do.md'];
      },
      taskSpecs: async () => [],
      nextTaskId: () => 'T003',
      lanesBlocker: this.real ? lanesBlocker : async () => null,
      openWorkspace: (project, state) => this.openWorkspace(project, state),
      restoreWorkspace: (record) =>
        this.real
          ? new TeamWorkspace(record, { setUp: async () => undefined, save: async () => undefined })
          : this.openPlain(),
      headTurn: async (context, input) => {
        context.onTokens?.(1_000);
        const parsed = parseHeadDecision(JSON.stringify(this.head(input)));
        return parsed.ok
          ? { ok: true, value: parsed.decision }
          : { ok: false, error: parsed.error };
      },
      reviewTurn: async (context, input) => {
        context.onTokens?.(1_000);
        return { ok: true, value: this.review(input.task) as never };
      },
      breakDownTurn: async (_options, input) =>
        input.answers.length === 0
          ? { ok: true, value: { questions: [{ question: 'Which database?', options: ['a'] }] } }
          : { ok: true, value: { proposal: { summary: 'One task.' } as never } },
      runCommand: async (_command, cwd) => ({
        code: this.tests(cwd),
        output: 'ran',
        timedOut: false,
        cancelled: false,
      }),
      startSession: async (request) => {
        this.alive.add(request.tabId);
        this.agents.set(request.title.split(' ')[0] ?? '', {
          request,
          messages: [],
          exit: () => undefined,
        });
        // The CLI comes up a moment later and says that it took its prompt.
        setTimeout(() => this.driver.onAgentEvent(request.tabId, 'UserPromptSubmit'), 0);
        return { exact: true };
      },
      adoptSession: async () => undefined,
      sendToSession: (tabId, message) => {
        const agent = [...this.agents.values()].find((item) => item.request.tabId === tabId);
        agent?.messages.push(message);
      },
      endSession: (_project, tabId) => {
        this.alive.delete(tabId);
      },
      liveSessions: async () => [...this.alive],
      watchExit: (tabId, listener) => {
        queueMicrotask(() => {
          const agent = [...this.agents.values()].find((item) => item.request.tabId === tabId);
          if (agent) agent.exit = listener;
        });
        return () => undefined;
      },
      readContext: async () => null,
      readTokens: async () => null,
      contextLimit: async () => null,
      armGuard: async () => undefined,
      hasMcp: () => false,
      activity: {
        add: (entries) => {
          this.log.push(...entries);
        },
        saveRun: () => undefined,
        forTask: (_project, taskId) =>
          this.log
            .filter((entry) => entry.taskId === taskId)
            .map((entry, seq) => ({ ...entry, seq })),
        forRun: (runId) =>
          this.log
            .filter((entry) => entry.runId === runId)
            .map((entry, seq) => ({ ...entry, seq })),
      },
      record: () => undefined,
      notify: (_state, notice) => {
        this.notices.push(notice.title);
      },
      emitRun: () => undefined,
      emitActivity: () => undefined,
      emitFeed: () => undefined,
      emitFilesChanged: () => undefined,
    };
    return createOrchestratorDriver(deps);
  }

  async start(patch: Partial<OrchestratorStartInput> = {}) {
    const result = await this.driver.start({
      projectId: 'p1',
      taskIds: ['T001', 'T002'],
      team: TEAM_PRESETS[2] as OrchestratorStartInput['team'],
      worktrees: true,
      options: { approvePlan: false, testCommand: 'run tests' },
      ...patch,
    });
    if (!result.ok) throw new Error(result.error);
    return result.run.state.id;
  }

  get state() {
    const run = this.driver.runs()[0];
    if (!run) throw new Error('No run.');
    return run.state;
  }

  stage(id: string) {
    return this.state.tasks.find((task) => task.id === id)?.stage;
  }

  async until(check: () => boolean, what: string): Promise<void> {
    await vi
      .waitFor(() => expect(check()).toBe(true), { timeout: 40_000, interval: 20 })
      .catch(() => {
        const stages = this.state.tasks.map((task) => `${task.id} ${task.stage}`).join(', ');
        const last = this.log.slice(-6).map((entry) => `${entry.summary} ${entry.detail}`);
        throw new Error(`Waited for ${what}. ${this.state.phase}: ${stages}\n${last.join('\n')}`);
      });
  }

  /** The agent on a task changes files, writes its report and stops. */
  async turn(id: string, change: Record<string, string>, result: Report): Promise<void> {
    const agent = this.agents.get(id);
    if (!agent) throw new Error(`Nobody works on ${id}.`);
    const { cwd, tabId } = agent.request;
    writeTree(cwd, change);
    await report(cwd, result);
    this.driver.onAgentStatus(tabId, 'working');
    this.driver.onAgentStatus(tabId, 'done');
  }

  session(id: string) {
    return this.state.tasks.find((task) => task.id === id)?.session;
  }

  /** Waits until an agent is at work on a task in this stage. */
  working(id: string, stage: 'tests' | 'build') {
    return this.until(() => {
      const session = this.session(id);
      return (
        this.stage(id) === stage &&
        session?.phase === 'working' &&
        session.started &&
        session.tabId === this.agents.get(id)?.request.tabId
      );
    }, `${id} to be in ${stage}`);
  }

  /** Writes failing tests for a task, then the code that makes them pass. */
  async build(id: string): Promise<void> {
    await this.working(id, 'tests');
    await this.turn(id, { fails: 'x', [`src/${id}/a.test`]: 't\n' }, { outcome: 'tests-ready' });
    await this.working(id, 'build');
    rmSync(join(this.agents.get(id)?.request.cwd ?? '', 'fails'), { force: true });
    await this.turn(id, { [`src/${id}/a.txt`]: `${id}\n` }, { outcome: 'done' });
  }
}

let world: World;

afterEach(async () => {
  await world?.driver.settled();
});

describe.runIf(hasGit())('a run', { timeout: 120_000 }, () => {
  it('goes from tasks to landed work, two agents at once, tests first', async () => {
    world = new World(true);
    await world.start();
    await Promise.all([world.working('T001', 'tests'), world.working('T002', 'tests')]);
    // Both are under way at the same time, each in a folder of its own.
    const folders = ['T001', 'T002'].map((id) => world.agents.get(id)?.request.cwd);
    expect(new Set([...folders, world.repo.dir]).size).toBe(3);
    const brief = readFileSync(join(folders[0] ?? '', '.runova/orchestrator/brief.md'), 'utf8');
    expect(brief).toContain('Make T001.');

    await Promise.all([world.build('T001'), world.build('T002')]);
    await world.until(() => world.state.phase === 'ready', 'the run to be ready');
    expect(existsSync(join(world.repo.dir, 'src'))).toBe(false);
    expect(world.statuses.filter((item) => item.startsWith('T001'))).toEqual([
      'T001 in-progress',
      'T001 testing',
      'T001 done',
    ]);

    world.driver.send(world.state.id, { type: 'land' });
    await world.until(() => world.state.phase === 'complete', 'it to land');
    expect(existsSync(join(world.repo.dir, 'src/T001/a.txt'))).toBe(true);
    expect(existsSync(join(world.repo.dir, 'src/T002/a.txt'))).toBe(true);
    await world.until(
      () => world.repo.git('branch', '--format=%(refname:short)').trim() === 'main',
      'the branches to be gone',
    );
    const story = world.log.filter((entry) => entry.taskId === 'T001').map((entry) => entry.kind);
    for (const kind of ['assignment', 'work', 'test', 'review', 'merge'])
      expect(story).toContain(kind);
  });

  it('lands although the task files are committed at the same moment', async () => {
    world = new World(true);
    await world.start();
    await Promise.all([world.build('T001'), world.build('T002')]);
    await world.until(() => world.state.phase === 'ready', 'the run to be ready');
    const { repo } = world;
    let tries = 0;
    const land = TeamWorkspace.prototype.land;
    const spy = vi.spyOn(TeamWorkspace.prototype, 'land').mockImplementation(function (
      this: TeamWorkspace,
    ) {
      tries += 1;
      if (tries < 3) {
        writeTree(repo.dir, { 'docs/tasks/PLAN.md': `try ${tries}` });
        repo.git('add', '-A');
        repo.git('commit', '-m', 'plan');
      }
      return land.call(this);
    });
    try {
      world.driver.send(world.state.id, { type: 'land' });
      await world.until(() => world.state.phase === 'complete', 'it to land');
    } finally {
      spy.mockRestore();
    }
    expect(tries).toBe(3);
    expect(existsSync(join(repo.dir, 'src/T001/a.txt'))).toBe(true);
    expect(readFileSync(join(repo.dir, 'docs/tasks/PLAN.md'), 'utf8')).toBe('try 2');
  });

  it('waits for a commit of the task files that is under way before it looks at the branch', async () => {
    world = new World(true);
    const { repo } = world;
    await world.start({ taskIds: ['T001'] });
    await world.build('T001');
    await world.until(() => world.state.phase === 'ready', 'the run to be ready');
    // Staged and not committed yet, the way Runova's own commit has it for a moment.
    writeTree(repo.dir, { 'docs/tasks/PLAN.md': 'new' });
    repo.git('add', '-A');
    world.planCommit = new Promise((done) =>
      setTimeout(() => {
        repo.git('commit', '-m', 'plan');
        done();
      }, 300),
    );
    world.driver.send(world.state.id, { type: 'land' });
    await world.until(() => world.state.phase === 'complete', 'it to land');
    expect(world.state.landError).toBeNull();
  });

  it('counts what the head and the reviewers use', async () => {
    world = new World();
    await world.start({ taskIds: ['T001'] });
    await world.build('T001');
    await world.until(() => world.state.phase === 'ready', 'the run to be ready');
    // One turn of the head and one review, each of 1,000.
    expect(world.state.tokens).toBe(2_000);
    expect(world.state.tasks[0]?.tokens).toBe(1_000);
  });

  it('starts over when the agent was closed and only its shell is left', async () => {
    world = new World();
    await world.start({ taskIds: ['T001'] });
    await world.working('T001', 'tests');
    const first = world.agents.get('T001');
    const tabId = first?.request.tabId ?? '';
    world.driver.onAgentEvent(tabId, 'SessionEnd');
    world.driver.onAgentStatus(tabId, 'idle');
    await world.until(() => world.agents.get('T001') !== first, 'a new session');
    expect(first?.messages).toEqual([]);
    expect(world.log.some((entry) => entry.kind === 'problem')).toBe(true);
    await world.working('T001', 'tests');

    // Clearing the conversation ends one and starts the next in the same terminal.
    const second = world.agents.get('T001');
    world.driver.onAgentEvent(second?.request.tabId ?? '', 'SessionEnd');
    world.driver.onAgentEvent(second?.request.tabId ?? '', 'SessionStart');
    await new Promise((done) => setTimeout(done, 1_500));
    expect(world.agents.get('T001')).toBe(second);
  });

  it('tells an agent to carry on when its turn was cut off', async () => {
    world = new World();
    await world.start({ taskIds: ['T001'] });
    await world.working('T001', 'tests');
    const agent = world.agents.get('T001');
    const tabId = agent?.request.tabId ?? '';
    // An API error ends a turn without a Stop. A minute later the CLI says it waits for input.
    world.driver.onAgentEvent(tabId, 'Notification', 'permission_prompt');
    world.driver.onAgentEvent(tabId, 'Notification', 'idle_prompt');
    await world.until(() => {
      world.now += 1_000;
      void world.driver.tick();
      return (agent?.messages.length ?? 0) > 0;
    }, 'the message');
    expect(agent?.messages[0]).toContain('carry on');
    await world.turn('T001', { fails: 'x', 't.test': 't' }, { outcome: 'tests-ready' });
    await world.working('T001', 'build');
  });

  it('types the answer of the head into the session that asked', async () => {
    world = new World();
    await world.start({ taskIds: ['T001'] });
    await world.working('T001', 'tests');
    const body = '## Question\n\nA map or a list?\n\nOptions:\n- map\n- list';
    await world.turn('T001', {}, { outcome: 'question', body });
    await world.until(() => world.agents.get('T001')?.messages.length === 1, 'the answer');
    expect(world.agents.get('T001')?.messages[0]).toContain('Use a map.');
    expect(existsSync(join(world.agents.get('T001')?.request.cwd ?? '', REPORT_FILE))).toBe(false);
    expect(world.state.questions[0]).toMatchObject({
      answer: { by: 'head' },
      options: ['map', 'list'],
    });
  });

  it('sends a review back to the agent, with the change in a file for the reviewer', async () => {
    world = new World(true);
    let rounds = 0;
    let diff = '';
    world.review = (task) => {
      rounds += 1;
      const cwd = world.agents.get(task.id)?.request.cwd ?? '';
      diff = readFileSync(join(cwd, DIFF_FILE), 'utf8');
      return rounds === 1
        ? {
            accepted: false,
            summary: 'Not yet.',
            notes: [{ file: 'a.txt', line: 1, note: 'Wrong.' }],
          }
        : { accepted: true, summary: 'Good.', notes: [] };
    };
    await world.start({ taskIds: ['T001'] });
    await world.build('T001');
    await world.until(
      () => world.agents.get('T001')?.messages.some((text) => text.includes('Wrong.')) ?? false,
      'the notes',
    );
    expect(diff).toContain('src/T001/a.txt');
    await world.turn('T001', { 'src/T001/a.txt': 'better\n' }, { outcome: 'done' });
    await world.until(() => world.state.phase === 'ready', 'the run to be ready');
    expect(rounds).toBe(2);
  });

  it('picks up live sessions after a restart and starts lost ones over', async () => {
    world = new World();
    const runId = await world.start();
    await Promise.all([world.working('T001', 'tests'), world.working('T002', 'tests')]);
    await world.driver.settled();
    const kept = world.session('T001')?.id;
    const lost = world.session('T002');
    world.alive.delete(lost?.tabId ?? '');

    world.driver = world.open();
    await world.driver.startup();
    expect(world.state.paused?.reason).toBe('restart');
    expect(world.session('T001')?.id).toBe(kept);
    expect(world.session('T002')).toBeNull();
    // Numbers are never used twice, or the log would drop what came after the restart.
    const ids = world.log.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);

    world.driver.send(runId, { type: 'resume' });
    await world.working('T002', 'tests');
    expect(world.session('T002')?.id).not.toBe(lost?.id);
    await Promise.all([world.build('T001'), world.build('T002')]);
    await world.until(() => world.state.phase === 'ready', 'the run to be ready');
  });

  it('turns a goal into tasks on the board, asking the user first', async () => {
    world = new World();
    const runId = await world.start({ taskIds: null, goal: 'Build a shop' });
    await world.until(() => world.state.questions.length === 1, 'the question');
    world.driver.send(runId, { type: 'userAnswered', questionId: 'Q1', text: 'Postgres' });
    await world.working('T003', 'tests');
    expect(world.state.tasks.map((task) => task.id)).toEqual(['T003']);
  });

  it('stops for good, keeps unfinished work, and throws it away when told to', async () => {
    world = new World(true);
    const runId = await world.start({ taskIds: ['T001'] });
    await world.working('T001', 'tests');
    const cwd = world.agents.get('T001')?.request.cwd ?? '';
    writeTree(cwd, { 'half.txt': 'half\n' });
    await expect(world.driver.discard(runId)).rejects.toThrow('Stop the run first');
    world.driver.send(runId, { type: 'stop' });
    await world.until(() => (world.driver.run(runId)?.kept.length ?? 0) > 0, 'the kept work');
    expect(world.driver.run(runId)?.kept).toEqual(['T001']);
    await expect(world.driver.forget(runId)).rejects.toThrow('work in them');
    await world.driver.discard(runId);
    expect(existsSync(cwd)).toBe(false);
    await world.driver.forget(runId);
    expect(world.driver.runs()).toEqual([]);
  });

  it('pauses with the reason when its folders can not be made, and goes on after that', async () => {
    world = new World();
    const { openWorkspace } = world;
    world.openWorkspace = async () => {
      throw new Error('The disk is full.');
    };
    const runId = await world.start({ taskIds: ['T001'] });
    await world.until(() => world.state.paused !== null, 'the pause');
    expect(world.state.paused).toMatchObject({ reason: 'setup-failed' });
    expect(world.state.paused?.detail).toContain('The disk is full.');
    world.openWorkspace = openWorkspace;
    world.driver.send(runId, { type: 'resume' });
    await world.working('T001', 'tests');
  });
});

describe('starting', () => {
  it('refuses what can not work, and says why', async () => {
    world = new World();
    const start = (patch: Partial<OrchestratorStartInput>) =>
      world.start(patch).then(
        () => 'started',
        (error: Error) => error.message,
      );
    world.board = [taskFile('T001'), taskFile('T002', ['T001'])];
    world.board.push(taskFile('T004', ['T005']), taskFile('T005', ['T004']));
    expect(await start({ taskIds: ['T002'] })).toContain('T002 needs T001 first');
    expect(await start({ taskIds: ['T009'] })).toContain('no T009');
    expect(await start({ taskIds: ['T004', 'T005'] })).toContain('loop');
    expect(await start({ taskIds: [] })).toContain('Say what to do');
    expect(await start({ projectId: 'p9' })).toContain('no longer');
    world.busy = 'A relay is running on this project.';
    expect(await start({})).toBe('A relay is running on this project.');
    expect(world.driver.runs()).toEqual([]);
  });

  it('runs one team per project', async () => {
    world = new World();
    const results = await Promise.allSettled([world.start(), world.start()]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    world.driver.send(world.state.id, { type: 'stop' });
  });
});
