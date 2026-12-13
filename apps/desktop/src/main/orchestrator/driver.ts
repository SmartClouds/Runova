import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  type ActivityEntry,
  type AgentStatus,
  type AgentTeam,
  type BoardFile,
  BRIEF_FILE,
  buildWorkerBrief,
  buildWorkerPrompt,
  createOrchestration,
  entryNo,
  findSeat,
  HEAD_SEAT,
  type HeadDecision,
  type HeadPromptInput,
  isRunOver,
  normalizeTeam,
  type OrchestrationState,
  type OrchestratorEffect,
  type OrchestratorEvent,
  type OrchestratorOptions,
  type OrchestratorTask,
  orderTasks,
  parseReport,
  REPORT_FILE,
  REPORT_LIMIT,
  type RelayProposal,
  type RelayTaskStatus,
  type ReviewPromptInput,
  type ReviewVerdict,
  type RunTaskInput,
  type RunTestKind,
  readTestRun,
  reduceOrchestration,
  runInbox,
  type TeamSeat,
  type TestOutcome,
  tasksFolderRelPath,
  teamProblems,
} from '@runova/core';
import type {
  OrchestratorFeedEvent,
  OrchestratorRunView,
  OrchestratorStartInput,
  OrchestratorStartResult,
} from '../../shared/orchestratorTypes';
import type { ActivityDb } from './activityDb';
import { BranchMoved, LandRefused } from './lanes';
import type { CommandRun, RunCommandOptions } from './runCommand';
import type { BreakDownAnswer, BreakDownInput, TurnResult } from './turns';
import type { TeamWorkspace, WorkspaceRecord } from './workspace';

/**
 * The orchestrator driver (E149). It owns the runs: every event goes through the pure core
 * reducer, and what comes out is carried out here. The state changes at once; the work (a turn of
 * the head, a test run, an agent's session) goes on beside it and reports back with an event, which
 * is how several agents can be at it at the same time.
 *
 * Everything outside the runs comes in through `OrchestratorDeps`, so a whole run can be driven in
 * a test.
 */

export interface SavedRun {
  state: OrchestrationState;
  workspace: WorkspaceRecord | null;
  /** Worktrees still there because they hold work that is nowhere else. */
  kept: string[];
}

export interface RunProject {
  id: string;
  name: string;
  folderPath: string;
}

export interface SessionRequest {
  /** Chosen before the start, so a hook that fires at once finds its session. */
  tabId: string;
  projectId: string;
  cwd: string;
  seat: TeamSeat;
  title: string;
  runLabel: string;
  prompt: string;
}

export interface TurnOptions {
  cwd: string;
  onTokens?: (tokens: number) => void;
  signal: AbortSignal;
  onLine: (line: string) => void;
}

export interface OrchestratorDeps {
  now(): number;
  newId(): string;
  loadRuns(): Promise<SavedRun[]>;
  saveRun(run: SavedRun): Promise<void>;
  project(projectId: string): Promise<RunProject | null>;
  /** Keeps the task files from being committed while `work` has the user's branch. */
  holdPlanCommits<T>(projectId: string, work: () => Promise<T>): Promise<T>;
  /** Why a team can not start on this project now, such as a relay that is running. */
  busy(projectId: string): Promise<string | null>;
  /** Why this CLI can not do this part, or null. */
  cliProblem(cliId: string, part: 'session' | 'turn'): Promise<string | null>;
  docsFolder(projectId: string): Promise<string>;
  taskBudget(projectId: string): Promise<number>;
  boardFiles(projectId: string, docsFolder: string): Promise<BoardFile[]>;
  setTaskStatus(
    projectId: string,
    docsFolder: string,
    taskId: string,
    status: RelayTaskStatus,
  ): Promise<void>;
  /** Writes the head's plan to the board and answers with the file names it wrote. */
  applyPlan(projectId: string, docsFolder: string, proposal: RelayProposal): Promise<string[]>;
  /** Docs a task builds on, as paths inside `cwd` that exist there. */
  taskSpecs(cwd: string, docsFolder: string, file: BoardFile): Promise<string[]>;
  nextTaskId(files: readonly BoardFile[]): string;
  lanesBlocker(folder: string): Promise<string | null>;
  openWorkspace(project: RunProject, state: OrchestrationState): Promise<TeamWorkspace>;
  restoreWorkspace(record: WorkspaceRecord, state: OrchestrationState): TeamWorkspace;
  headTurn(
    options: TurnOptions,
    input: HeadPromptInput,
    turnId: string,
  ): Promise<TurnResult<HeadDecision>>;
  reviewTurn(options: TurnOptions, input: ReviewPromptInput): Promise<TurnResult<ReviewVerdict>>;
  breakDownTurn(options: TurnOptions, input: BreakDownInput): Promise<TurnResult<BreakDownAnswer>>;
  runCommand(command: string, cwd: string, options: RunCommandOptions): Promise<CommandRun>;
  /** Starts a worker's terminal. `exact`: its CLI says itself when a turn ends. */
  startSession(request: SessionRequest): Promise<{ exact: boolean }>;
  /** Picks a session up again after a restart. */
  adoptSession(request: Omit<SessionRequest, 'prompt'>): Promise<void>;
  /** Types a message and submits it. */
  sendToSession(tabId: string, text: string): void;
  endSession(projectId: string, tabId: string, keepTab: boolean): void;
  liveSessions(): Promise<string[]>;
  watchExit(tabId: string, listener: () => void): () => void;
  /** The fill of a session's context, and all the tokens it has used. Null where unknown. */
  readContext(tabId: string): Promise<number | null>;
  readTokens(tabId: string, cliId: string): Promise<number | null>;
  /** From here on a session with hooks is told to hand over. Null: no limit is known. */
  contextLimit(projectId: string, tabId: string): Promise<number | null>;
  armGuard(tabId: string, armed: boolean): Promise<void>;
  hasMcp(cliId: string): boolean;
  activity: Pick<ActivityDb, 'add' | 'saveRun' | 'forTask' | 'forRun'>;
  /** The plan's own records, written next to the tasks. */
  record(state: OrchestrationState, entry: ActivityEntry): void;
  notify(state: OrchestrationState, notice: Extract<OrchestratorEffect, { type: 'notify' }>): void;
  emitRun(view: OrchestratorRunView): void;
  emitActivity(entry: ActivityEntry): void;
  emitFeed(event: OrchestratorFeedEvent): void;
  emitFilesChanged(projectId: string): void;
}

const TEST_TIMEOUT_MS = 45 * 60_000;
/** How often landing starts over because the user's branch got a commit in the middle of it. */
const LAND_ATTEMPTS = 5;
/** Test output that goes into the state and to an agent. The log keeps its own, longer tail. */
const DETAIL_LIMIT = 12_000;
const FEED_LINES = 200;
/** How long after a conversation ended a new one in the same terminal still counts as its sequel. */
const AGENT_CLOSED_MS = 1_000;

/** A run that is loaded: its state, its folders, and the work that is going on. */
interface LiveRun {
  state: OrchestrationState;
  workspace: Promise<TeamWorkspace> | null;
  record: WorkspaceRecord | null;
  kept: string[];
  /** What can be stopped, by job, turn or session id. */
  jobs: Map<string, AbortController>;
  /** Writes to the task files, in order. */
  files: Promise<unknown>;
  saving: Promise<unknown>;
  dirty: boolean;
  feed: OrchestratorFeedEvent[];
}

interface LiveTab {
  runId: string;
  sessionId: string;
  taskId: string;
  cliId: string;
  stopWatching: () => void;
  tokens: number;
  guard: 'off' | 'armed' | 'sent';
  /** Runs out when its conversation ended and no other one took its place. */
  closing?: NodeJS.Timeout;
}

function text(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createOrchestratorDriver(deps: OrchestratorDeps) {
  const runs = new Map<string, LiveRun>();
  const tabs = new Map<string, LiveTab>();
  /** Every tab a run opened, open or not, so cleaning up can end what still sits in a worktree. */
  const opened = new Map<string, Set<string>>();

  function view(run: LiveRun): OrchestratorRunView {
    return { state: run.state, inbox: runInbox(run.state), kept: run.kept };
  }

  /** Saves the newest state. Changes that come in while it writes go into one more write. */
  function save(run: LiveRun): void {
    if (run.dirty) return;
    run.dirty = true;
    run.saving = run.saving
      .catch(() => undefined)
      .then(() => {
        run.dirty = false;
        return deps.saveRun({ state: run.state, workspace: run.record, kept: run.kept });
      });
  }

  function saveSummary({ state }: LiveRun): void {
    deps.activity.saveRun({
      id: state.id,
      projectId: state.projectId,
      title: state.title,
      goal: state.goal,
      team: state.team,
      phase: state.phase,
      tasks: state.tasks.map(({ id, title, stage }) => ({ id, title, stage })),
      tokens: state.tokens,
      createdAt: state.createdAt,
      endedAt: state.endedAt,
    });
  }

  function dispatch(runId: string, event: OrchestratorEvent): void {
    const run = runs.get(runId);
    if (!run) return;
    const { state, effects } = reduceOrchestration(run.state, event, deps.now());
    const changed = JSON.stringify(state) !== JSON.stringify(run.state);
    run.state = state;
    const entries = effects.flatMap((effect) => (effect.type === 'log' ? [effect.entry] : []));
    if (entries.length > 0) {
      deps.activity.add(entries);
      for (const entry of entries) {
        deps.emitActivity(entry);
        deps.record(state, entry);
      }
    }
    if (changed) {
      saveSummary(run);
      save(run);
      deps.emitRun(view(run));
    }
    for (const effect of effects) perform(run, effect);
    if (event.type === 'landed' || event.type === 'stop') void tidy(run);
  }

  /** The run's folders, made on first use. A failure is told once and tried again on a resume. */
  function workspaceOf(run: LiveRun): Promise<TeamWorkspace> {
    if (!run.workspace) {
      const { state } = run;
      const opening = (async () => {
        if (run.record) return deps.restoreWorkspace(run.record, state);
        const project = await deps.project(state.projectId);
        if (!project) throw new Error('The project is no longer in Runova.');
        const workspace = await deps.openWorkspace(project, state);
        run.record = workspace.record;
        save(run);
        return workspace;
      })();
      run.workspace = opening;
      opening.catch(() => {
        if (run.workspace === opening) run.workspace = null;
      });
    }
    return run.workspace;
  }

  /** Runs work that can be stopped, and drops its answer when it was. */
  async function job(
    run: LiveRun,
    id: string,
    work: (signal: AbortSignal) => Promise<OrchestratorEvent | null>,
    failed: (error: string) => OrchestratorEvent,
  ): Promise<void> {
    const controller = new AbortController();
    run.jobs.set(id, controller);
    let event: OrchestratorEvent | null;
    try {
      event = await work(controller.signal);
    } catch (error) {
      event = failed(text(error));
    } finally {
      run.jobs.delete(id);
    }
    if (event && !controller.signal.aborted) dispatch(run.state.id, event);
  }

  function follow(run: LiveRun, source: string): (line: string) => void {
    return (line) => {
      const event: OrchestratorFeedEvent = { runId: run.state.id, source, line, at: deps.now() };
      run.feed.push(event);
      if (run.feed.length > FEED_LINES) run.feed.splice(0, run.feed.length - FEED_LINES);
      deps.emitFeed(event);
    };
  }

  async function taskFiles(state: OrchestrationState): Promise<Map<string, BoardFile>> {
    const files = await deps.boardFiles(state.projectId, state.docsFolder);
    return new Map(files.map((file) => [file.task.id, file]));
  }

  async function projectName(state: OrchestrationState): Promise<string> {
    return (await deps.project(state.projectId))?.name ?? 'this project';
  }

  // -------------------------------------------------------------------------------------------
  // What a run asks for
  // -------------------------------------------------------------------------------------------

  function perform(run: LiveRun, effect: OrchestratorEffect): void {
    const { state } = run;
    switch (effect.type) {
      case 'log':
        return;
      case 'notify':
        deps.notify(state, effect);
        return;
      case 'breakDown':
        void job(
          run,
          effect.jobId,
          (signal) => breakDown(run, effect.jobId, signal),
          (error) => ({ type: 'breakDownFailed', jobId: effect.jobId, error }),
        );
        return;
      case 'runHead':
        void job(
          run,
          effect.turnId,
          (signal) => runHead(run, effect, signal),
          (error) => ({ type: 'setupFailed', error }),
        );
        return;
      case 'startSession':
        void job(
          run,
          effect.sessionId,
          (signal) => startSession(run, effect.taskId, effect.sessionId, signal),
          (error) => ({ type: 'launchFailed', sessionId: effect.sessionId, error }),
        );
        return;
      case 'sendMessage':
        void sendMessage(run, effect);
        return;
      case 'readReport':
        void readReport(run, effect);
        return;
      case 'closeSession':
        closeSession(run, effect);
        return;
      case 'runTests':
        void job(
          run,
          effect.jobId,
          (signal) => runTests(run, effect, signal),
          (error) =>
            effect.taskId
              ? { type: 'testsRan', jobId: effect.jobId, outcome: 'broken', detail: error }
              : { type: 'setupFailed', error },
        );
        return;
      case 'runReview':
        void job(
          run,
          effect.jobId,
          (signal) => runReview(run, effect, signal),
          (error) => ({ type: 'reviewFailed', jobId: effect.jobId, error }),
        );
        return;
      case 'merge':
        void job(
          run,
          effect.jobId,
          () => merge(run, effect),
          (error) => ({ type: 'mergeFailed', jobId: effect.jobId, error }),
        );
        return;
      case 'land':
        void job(
          run,
          'land',
          (signal) => land(run, signal),
          (error) => ({ type: 'landFailed', error }),
        );
        return;
      case 'cancelJob':
        run.jobs.get(effect.jobId)?.abort();
        return;
      case 'setTaskStatus':
        run.files = run.files
          .then(() =>
            deps.setTaskStatus(state.projectId, state.docsFolder, effect.taskId, effect.status),
          )
          .then(() => deps.emitFilesChanged(state.projectId))
          .catch(() => undefined);
        return;
    }
  }

  /** A turn without a terminal: the head's, or a review of `taskId`. */
  function turn(run: LiveRun, cwd: string, signal: AbortSignal, taskId: string | null) {
    return {
      cwd,
      signal,
      onLine: follow(run, taskId ?? HEAD_SEAT),
      onTokens: (tokens: number) => dispatch(run.state.id, { type: 'tokensUsed', taskId, tokens }),
    };
  }

  async function breakDown(
    run: LiveRun,
    jobId: string,
    signal: AbortSignal,
  ): Promise<OrchestratorEvent | null> {
    const { state } = run;
    const workspace = await workspaceOf(run);
    const before = await deps.boardFiles(state.projectId, state.docsFolder);
    const answer = await deps.breakDownTurn(turn(run, workspace.runCwd, signal, null), {
      state,
      projectName: await projectName(state),
      budget: await deps.taskBudget(state.projectId),
      firstId: deps.nextTaskId(before),
      existing: before.map(({ task }) => ({
        id: task.id,
        title: task.title,
        status: task.status,
      })),
      answers: state.questions.flatMap((question) =>
        question.answer ? [{ question: question.text, answer: question.answer.text }] : [],
      ),
    });
    if (!answer.ok) {
      return answer.cancelled ? null : { type: 'breakDownFailed', jobId, error: answer.error };
    }
    if ('questions' in answer.value) {
      return { type: 'breakDownAsked', jobId, questions: answer.value.questions };
    }
    const { proposal } = answer.value;
    // A goal only adds work. What is on the board already is the user's.
    const added = { ...proposal, change: [], split: [], remove: [] } as RelayProposal;
    const written = new Set(await deps.applyPlan(state.projectId, state.docsFolder, added));
    deps.emitFilesChanged(state.projectId);
    const files = await deps.boardFiles(state.projectId, state.docsFolder);
    const tasks = files.filter((file) => written.has(file.file)).map(toRunTask);
    if (tasks.length === 0) {
      return { type: 'breakDownFailed', jobId, error: 'The plan had no tasks in it.' };
    }
    return { type: 'brokenDown', jobId, summary: proposal.summary ?? '', tasks };
  }

  async function runHead(
    run: LiveRun,
    effect: Extract<OrchestratorEffect, { type: 'runHead' }>,
    signal: AbortSignal,
  ): Promise<OrchestratorEvent | null> {
    const { state } = run;
    const { turnId, agenda } = effect;
    const workspace = await workspaceOf(run);
    const answer = await deps.headTurn(
      turn(run, workspace.runCwd, signal, null),
      {
        state,
        agenda,
        projectName: await projectName(state),
        taskText: Object.fromEntries(
          [...(await taskFiles(state))].map(([id, file]) => [id, file.content]),
        ),
      },
      turnId,
    );
    if (answer.ok) return { type: 'headAnswered', turnId, decision: answer.value };
    return answer.cancelled ? null : { type: 'headFailed', turnId, error: answer.error };
  }

  function taskOf(run: LiveRun, taskId: string): OrchestratorTask | null {
    return run.state.tasks.find((task) => task.id === taskId) ?? null;
  }

  async function startSession(
    run: LiveRun,
    taskId: string,
    sessionId: string,
    signal: AbortSignal,
  ): Promise<OrchestratorEvent | null> {
    const runId = run.state.id;
    const workspace = await workspaceOf(run);
    const conflict = taskOf(run, taskId)?.conflict ?? false;
    const cwd = await workspace.readyTask(taskId, conflict, signal);

    // Making a folder ready can take minutes, and the run may have moved on since.
    const { state } = run;
    const task = taskOf(run, taskId);
    const seat = task?.session ? findSeat(state.team, task.session.seatId) : null;
    if (signal.aborted || !task || task.session?.id !== sessionId || !seat) return null;
    const member = seat as TeamSeat;

    const file = (await taskFiles(state)).get(taskId);
    if (!file) throw new Error(`The file of ${taskId} is gone.`);
    const brief = buildWorkerBrief({
      state,
      task,
      seat: member,
      projectName: await projectName(state),
      taskText: file.content,
      specs: await deps.taskSpecs(cwd, state.docsFolder, file),
      mcp: deps.hasMcp(member.cliId),
    });
    await mkdir(dirname(join(cwd, BRIEF_FILE)), { recursive: true });
    await writeFile(join(cwd, BRIEF_FILE), brief, 'utf8');
    await rm(join(cwd, REPORT_FILE), { force: true });
    if (signal.aborted) return null;

    const tabId = randomUUID();
    dispatch(runId, { type: 'launching', sessionId });
    track(run, tabId, { sessionId, taskId, cliId: member.cliId });
    try {
      const { exact } = await deps.startSession({
        tabId,
        projectId: state.projectId,
        cwd,
        ...labels(task, member),
        seat: member,
        prompt: buildWorkerPrompt({ task, seat: member }),
      });
      // Not returned as this job's answer: the reducer has to hear of it even when the session was
      // given up on meanwhile, because that is what closes the terminal again.
      dispatch(runId, { type: 'launched', sessionId, tabId, exact });
      return null;
    } catch (error) {
      untrack(tabId);
      throw error;
    }
  }

  function labels(task: OrchestratorTask, seat: TeamSeat): { title: string; runLabel: string } {
    return {
      title: `${task.id} · ${seat.name}`,
      runLabel: `${task.stage === 'tests' ? 'Tests' : 'Build'} · session ${task.session?.no ?? 1}`,
    };
  }

  function track(
    run: LiveRun,
    tabId: string,
    info: Pick<LiveTab, 'sessionId' | 'taskId' | 'cliId'>,
  ): void {
    const runId = run.state.id;
    tabs.set(tabId, {
      ...info,
      runId,
      tokens: 0,
      guard: 'off',
      stopWatching: deps.watchExit(tabId, () => {
        void countTokens(tabId).finally(() => {
          untrack(tabId);
          dispatch(runId, { type: 'sessionEnded', sessionId: info.sessionId });
        });
      }),
    });
    const set = opened.get(runId) ?? new Set<string>();
    opened.set(runId, set.add(tabId));
  }

  /** The agent is gone and its shell is still there. Whatever is typed now, the shell would run. */
  function agentClosed(tabId: string): void {
    const tab = tabs.get(tabId);
    if (!tab) return;
    void countTokens(tabId).finally(() => {
      if (!tabs.has(tabId)) return;
      untrack(tabId);
      dispatch(tab.runId, { type: 'sessionEnded', sessionId: tab.sessionId });
    });
  }

  function untrack(tabId: string): void {
    const tab = tabs.get(tabId);
    if (!tab) return;
    clearTimeout(tab.closing);
    tab.stopWatching();
    tabs.delete(tabId);
    if (tab.guard === 'armed') void deps.armGuard(tabId, false).catch(() => undefined);
  }

  function tabOf(sessionId: string): string | null {
    for (const [tabId, tab] of tabs) if (tab.sessionId === sessionId) return tabId;
    return null;
  }

  function closeSession(
    run: LiveRun,
    effect: Extract<OrchestratorEffect, { type: 'closeSession' }>,
  ): void {
    run.jobs.get(effect.sessionId)?.abort();
    const tabId = effect.tabId ?? tabOf(effect.sessionId);
    if (!tabId) return;
    const { projectId } = run.state;
    void countTokens(tabId).finally(() => {
      untrack(tabId);
      deps.endSession(projectId, tabId, effect.keepTab);
      if (!effect.keepTab) opened.get(run.state.id)?.delete(tabId);
    });
  }

  function reportPath(run: LiveRun, taskId: string): string | null {
    const { record } = run;
    if (!record) return null;
    const cwd = record.lanes ? record.lanes.lanes[taskId]?.cwd : record.folder;
    return cwd ? join(cwd, REPORT_FILE) : null;
  }

  async function sendMessage(
    run: LiveRun,
    effect: Extract<OrchestratorEffect, { type: 'sendMessage' }>,
  ): Promise<void> {
    const tabId = tabOf(effect.sessionId);
    const path = reportPath(run, effect.taskId);
    // The report of the turn before would pass for the answer to this message.
    if (path) await rm(path, { force: true }).catch(() => undefined);
    if (tabId) deps.sendToSession(tabId, effect.text);
    else {
      dispatch(run.state.id, { type: 'sessionEnded', sessionId: effect.sessionId });
    }
  }

  async function readReport(
    run: LiveRun,
    effect: Extract<OrchestratorEffect, { type: 'readReport' }>,
  ): Promise<void> {
    const { sessionId, taskId } = effect;
    const path = reportPath(run, taskId);
    const content = path ? await readFile(path, 'utf8').catch(() => null) : null;
    const report = content === null ? null : parseReport(content.slice(0, REPORT_LIMIT * 2));
    if (!report || !path) {
      dispatch(run.state.id, { type: 'noReport', sessionId });
      return;
    }
    // Read once: when the user types into the session later, it has to write a new one.
    await rm(path, { force: true }).catch(() => undefined);
    const tabId = tabOf(sessionId);
    if (tabId) await countTokens(tabId);
    dispatch(run.state.id, { type: 'reported', sessionId, report });
  }

  async function testIn(
    run: LiveRun,
    cwd: string,
    signal: AbortSignal,
    source: string,
  ): Promise<{ outcome: TestOutcome; detail: string }> {
    const command = run.state.options.testCommand;
    if (!command) return { outcome: 'passed', detail: '' };
    const onLine = follow(run, source);
    const result = await deps.runCommand(command, cwd, {
      timeoutMs: TEST_TIMEOUT_MS,
      signal,
      onOutput: (chunk) => {
        for (const line of chunk.split('\n')) if (line.trim()) onLine(line.trimEnd());
      },
    });
    const ended = result.timedOut
      ? `It was still running after ${TEST_TIMEOUT_MS / 60_000} minutes and was stopped.`
      : `Exit code ${result.code ?? 'unknown'}.`;
    const output = result.output.trim().slice(-DETAIL_LIMIT);
    return {
      outcome: readTestRun(result),
      detail: [`$ ${command}`, output, ended].filter(Boolean).join('\n'),
    };
  }

  async function runTests(
    run: LiveRun,
    effect: { jobId: string; taskId: string | null; kind: RunTestKind },
    signal: AbortSignal,
  ): Promise<OrchestratorEvent> {
    const { jobId, taskId, kind } = effect;
    const workspace = await workspaceOf(run);
    if (!taskId) {
      const cwd = await workspace.readyRun(signal);
      return { type: 'testsRan', jobId, ...(await testIn(run, cwd, signal, 'tests')) };
    }
    const title = taskOf(run, taskId)?.title ?? taskId;
    try {
      const what = kind === 'red' ? 'the tests' : 'the work';
      await workspace.commit(taskId, `${taskId}: ${what} for ${title}`);
    } catch (error) {
      // The project's own checks said no, which the agent can do something about.
      const detail = `Your work could not be committed.\n${text(error)}`.slice(0, DETAIL_LIMIT);
      return { type: 'testsRan', jobId, outcome: kind === 'red' ? 'broken' : 'failed', detail };
    }
    const cwd = workspace.taskCwd(taskId);
    if (!cwd) throw new Error(`The folder of ${taskId} is gone.`);
    return { type: 'testsRan', jobId, ...(await testIn(run, cwd, signal, taskId)) };
  }

  async function runReview(
    run: LiveRun,
    effect: Extract<OrchestratorEffect, { type: 'runReview' }>,
    signal: AbortSignal,
  ): Promise<OrchestratorEvent | null> {
    const { jobId, taskId, seatId } = effect;
    const workspace = await workspaceOf(run);
    const diff = await workspace.diff(taskId);
    const { state } = run;
    const task = taskOf(run, taskId);
    const cwd = workspace.taskCwd(taskId);
    if (!task || !cwd) throw new Error(`The folder of ${taskId} is gone.`);
    const story = deps.activity
      .forTask(state.projectId, taskId)
      .filter((entry) => entry.runId === state.id);
    const report = story.filter((entry) => entry.kind === 'work' && entry.result === 'finished');
    const answer = await deps.reviewTurn(turn(run, cwd, signal, taskId), {
      state,
      task,
      seatId,
      projectName: await projectName(state),
      taskText: (await taskFiles(state)).get(taskId)?.content ?? '',
      diff,
      report: report[report.length - 1]?.detail ?? '',
      earlier: story
        .filter((entry) => entry.kind === 'review' && entry.result === 'changes')
        .map((entry) => [entry.summary, entry.detail].filter(Boolean).join('\n')),
    });
    if (answer.ok) return { type: 'reviewed', jobId, verdict: answer.value };
    return answer.cancelled ? null : { type: 'reviewFailed', jobId, error: answer.error };
  }

  async function merge(
    run: LiveRun,
    effect: { jobId: string; taskId: string },
  ): Promise<OrchestratorEvent> {
    const { jobId, taskId } = effect;
    const workspace = await workspaceOf(run);
    const result = await workspace.merge(taskId, taskOf(run, taskId)?.title ?? taskId);
    return result.ok
      ? { type: 'merged', jobId, commit: result.commit }
      : { type: 'conflicted', jobId, files: result.conflicts };
  }

  async function land(run: LiveRun, signal: AbortSignal): Promise<OrchestratorEvent | null> {
    const workspace = await workspaceOf(run);
    // Runova commits the task files to the same branch, and the user may commit at any moment.
    const alone = <T>(work: () => Promise<T>) => deps.holdPlanCommits(run.state.projectId, work);
    for (let attempt = 1; ; attempt += 1) {
      try {
        const plan = tasksFolderRelPath(run.state.docsFolder);
        const ready = await alone(() => workspace.prepareLanding(plan));
        if (!ready.ok) return { type: 'landConflicted', files: ready.conflicts };
        if (ready.moved) {
          const { outcome, detail } = await testIn(run, workspace.runCwd, signal, 'tests');
          if (signal.aborted) return null;
          if (outcome !== 'passed') {
            return {
              type: 'landFailed',
              error: `You committed to your branch meanwhile, and together with that the tests do not pass.\n${detail}`,
            };
          }
        }
        return { type: 'landed', ...(await alone(() => workspace.land())) };
      } catch (error) {
        if (signal.aborted) return null;
        if (error instanceof BranchMoved && attempt < LAND_ATTEMPTS) continue;
        if (error instanceof LandRefused) return { type: 'landFailed', error: error.message };
        throw error;
      }
    }
  }

  /** Removes what a run that is over left behind, except work that is nowhere else. */
  async function tidy(run: LiveRun, options: { everything?: boolean } = {}): Promise<void> {
    if (!run.record?.lanes && !run.workspace) return;
    const { id, projectId } = run.state;
    if (options.everything || run.state.phase === 'complete') {
      // A shell that sits in a worktree keeps Windows from removing it.
      for (const tabId of opened.get(id) ?? []) {
        untrack(tabId);
        deps.endSession(projectId, tabId, false);
      }
      opened.delete(id);
    }
    try {
      const workspace = await workspaceOf(run);
      run.kept = await workspace.clean(!options.everything);
    } catch {
      // Something still has a file open in there. The user can clean up later.
      run.kept = Object.keys(run.record?.lanes?.lanes ?? {});
    }
    save(run);
    deps.emitRun(view(run));
  }

  // -------------------------------------------------------------------------------------------
  // What sessions tell
  // -------------------------------------------------------------------------------------------

  async function countTokens(tabId: string): Promise<void> {
    const tab = tabs.get(tabId);
    if (!tab) return;
    const tokens = await deps.readTokens(tabId, tab.cliId).catch(() => null);
    if (tokens === null || tokens <= tab.tokens) return;
    const more = tokens - tab.tokens;
    tab.tokens = tokens;
    dispatch(tab.runId, { type: 'tokensUsed', taskId: tab.taskId, tokens: more });
  }

  async function measure(tabId: string): Promise<void> {
    const tab = tabs.get(tabId);
    const run = tab && runs.get(tab.runId);
    if (!tab || !run) return;
    const session = taskOf(run, tab.taskId)?.session;
    if (session?.id !== tab.sessionId || session.phase !== 'working') return;
    const used = await deps.readContext(tabId).catch(() => null);
    if (used === null) return;
    if (used !== session.contextTokens) {
      dispatch(tab.runId, {
        type: 'contextUsed',
        sessionId: tab.sessionId,
        contextTokens: used,
      });
    }
    if (tab.guard !== 'off') return;
    const limit = await deps.contextLimit(run.state.projectId, tabId).catch(() => null);
    if (limit === null || used < limit || !tabs.has(tabId)) return;
    tab.guard = 'armed';
    await deps.armGuard(tabId, true).catch(() => undefined);
  }

  function liveRunOf(projectId: string): LiveRun | null {
    for (const run of runs.values()) {
      if (run.state.projectId === projectId && !isRunOver(run.state)) return run;
    }
    return null;
  }

  function find(runId: string): LiveRun {
    const run = runs.get(runId);
    if (!run) throw new Error('That run no longer exists.');
    return run;
  }

  async function chooseTasks(
    projectId: string,
    docsFolder: string,
    ids: string[],
  ): Promise<RunTaskInput[] | string> {
    const files = await deps.boardFiles(projectId, docsFolder);
    const byId = new Map(files.map((file) => [file.task.id, file]));
    const wanted = new Set(ids);
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length > 0) return `There is no ${missing.join(', ')} on the board.`;
    const order = orderTasks(files.map((file) => file.task));
    const looped = new Set([...order.cycles.flat(), ...order.stuck]);
    const inLoop = ids.filter((id) => looped.has(id));
    if (inLoop.length > 0) {
      return `${inLoop.join(', ')} depend on each other in a loop. Fix their depends first.`;
    }
    for (const id of ids) {
      const open = (byId.get(id)?.task.depends ?? []).filter(
        (other) => !wanted.has(other) && byId.get(other)?.task.status !== 'done',
      );
      if (open.length > 0) {
        return `${id} needs ${open.join(', ')} first. Add ${open.length > 1 ? 'them' : 'it'} to the run, or finish ${open.length > 1 ? 'them' : 'it'} before.`;
      }
    }
    return files
      .filter((file) => wanted.has(file.task.id))
      .sort((a, b) => order.ordered.indexOf(a.task.id) - order.ordered.indexOf(b.task.id))
      .map(toRunTask);
  }

  async function teamCliProblem(team: AgentTeam): Promise<string | null> {
    const checks: [string, 'session' | 'turn'][] = [[team.head.cliId, 'turn']];
    for (const member of team.members) {
      if (member.duties.includes('review')) checks.push([member.cliId, 'turn']);
      if (member.duties.some((duty) => duty !== 'review')) checks.push([member.cliId, 'session']);
    }
    const seen = new Set<string>();
    for (const [cliId, part] of checks) {
      if (seen.has(`${cliId}:${part}`)) continue;
      seen.add(`${cliId}:${part}`);
      const problem = await deps.cliProblem(cliId, part);
      if (problem) return problem;
    }
    return null;
  }

  /** Projects whose run is being set up, so two clicks do not start two. */
  const starting = new Set<string>();

  async function start(input: OrchestratorStartInput): Promise<OrchestratorStartResult> {
    const refuse = (error: string): OrchestratorStartResult => ({ ok: false, error });
    const { projectId } = input;
    if (starting.has(projectId) || liveRunOf(projectId)) {
      return refuse('A team is already working on this project.');
    }
    starting.add(projectId);
    try {
      const project = await deps.project(projectId);
      if (!project) return refuse('That project is no longer in Runova.');
      const team = normalizeTeam(input.team);
      const problems = teamProblems(team);
      if (problems[0]) return refuse(problems[0]);
      const goal = input.goal?.trim() || null;
      const ids = [...new Set(input.taskIds ?? [])];
      if (!goal && ids.length === 0) return refuse('Say what to do, or choose tasks.');
      const busy = (await deps.busy(projectId)) ?? (await teamCliProblem(team));
      if (busy) return refuse(busy);
      const docsFolder = await deps.docsFolder(projectId);
      const tasks = goal ? [] : await chooseTasks(projectId, docsFolder, ids);
      if (typeof tasks === 'string') return refuse(tasks);

      const lanes = input.worktrees && (await deps.lanesBlocker(project.folderPath)) === null;
      const options: Partial<OrchestratorOptions> = { ...input.options };
      const first = goal ? goal.split('\n')[0]?.trim() : tasks[0]?.title;
      const more = tasks.length > 1 ? ` and ${tasks.length - 1} more` : '';
      const title = input.title?.trim() || `${first?.slice(0, 80) || 'Team run'}${more}`;
      const state = createOrchestration({
        id: deps.newId(),
        projectId,
        title,
        goal,
        docsFolder,
        team,
        options,
        lanes,
        tasks,
        now: deps.now(),
      });
      const run = load({ state, workspace: null, kept: [] });
      dispatch(state.id, { type: 'start' });
      return { ok: true, run: view(run) };
    } catch (error) {
      return refuse(text(error));
    } finally {
      starting.delete(projectId);
    }
  }

  function load(saved: SavedRun): LiveRun {
    const run: LiveRun = {
      state: saved.state,
      workspace: null,
      record: saved.workspace,
      kept: saved.kept,
      jobs: new Map(),
      files: Promise.resolve(),
      saving: Promise.resolve(),
      dirty: false,
      feed: [],
    };
    runs.set(saved.state.id, run);
    return run;
  }

  return {
    /** Loads the saved runs and picks up the sessions that are still there. Starts nothing. */
    async startup(): Promise<void> {
      const saved = await deps.loadRuns();
      const live = new Set(await deps.liveSessions().catch(() => [] as string[]));
      for (const item of saved) {
        const run = load(item);
        if (isRunOver(run.state)) continue;
        // The state is saved a moment after the log. Numbers already used are not used again.
        const last = deps.activity.forRun(run.state.id).at(-1);
        if (last) run.state.seq = Math.max(run.state.seq, entryNo(last.id));
        const alive: string[] = [];
        for (const task of run.state.tasks) {
          const { session } = task;
          const seat = session ? findSeat(run.state.team, session.seatId) : null;
          const cwd = run.record?.lanes ? run.record.lanes.lanes[task.id]?.cwd : run.record?.folder;
          if (!session?.tabId || !live.has(session.tabId) || !seat || !cwd) continue;
          const member = seat as TeamSeat;
          track(run, session.tabId, {
            sessionId: session.id,
            taskId: task.id,
            cliId: member.cliId,
          });
          await deps
            .adoptSession({
              tabId: session.tabId,
              projectId: run.state.projectId,
              cwd,
              ...labels(task, member),
              seat: member,
            })
            .catch(() => undefined);
          alive.push(session.id);
        }
        dispatch(run.state.id, { type: 'appRestarted', alive });
      }
    },

    async tick(): Promise<void> {
      for (const run of runs.values()) {
        if (isRunOver(run.state) || run.state.paused) continue;
        dispatch(run.state.id, { type: 'tick' });
      }
      for (const tabId of [...tabs.keys()]) {
        await measure(tabId);
        await countTokens(tabId);
      }
    },

    start,

    send(runId: string, event: OrchestratorEvent): void {
      find(runId);
      dispatch(runId, event);
    },

    /** Throws away a run's worktrees and all work in them that was not landed. */
    async discard(runId: string): Promise<void> {
      const run = find(runId);
      if (!isRunOver(run.state)) throw new Error('Stop the run first.');
      await tidy(run, { everything: true });
      if (run.kept.length > 0) {
        throw new Error('Something still has files open in a worktree. Close it and try again.');
      }
    },

    /** Forgets a run that is over. Its history is the activity log's to keep or delete. */
    async forget(runId: string): Promise<void> {
      const run = runs.get(runId);
      if (!run) return;
      if (!isRunOver(run.state)) throw new Error('Stop the run first.');
      if (run.kept.length > 0) {
        throw new Error('This run still has worktrees with work in them. Clean those up first.');
      }
      await run.saving;
      runs.delete(runId);
    },

    runs(projectId?: string | null): OrchestratorRunView[] {
      return [...runs.values()]
        .filter((run) => !projectId || run.state.projectId === projectId)
        .sort((a, b) => b.state.createdAt - a.state.createdAt)
        .map(view);
    },

    run(runId: string): OrchestratorRunView | null {
      const run = runs.get(runId);
      return run ? view(run) : null;
    },

    active(projectId: string): OrchestratorRunView | null {
      const run = liveRunOf(projectId);
      return run ? view(run) : null;
    },

    feed(runId: string): OrchestratorFeedEvent[] {
      return runs.get(runId)?.feed ?? [];
    },

    /** The session a terminal belongs to, or null when it is not a team's. */
    sessionFor(tabId: string): { run: OrchestrationState; task: OrchestratorTask } | null {
      const tab = tabs.get(tabId);
      const run = tab && runs.get(tab.runId);
      const task = run && taskOf(run, tab.taskId);
      return run && task?.session?.id === tab.sessionId ? { run: run.state, task } : null;
    },

    reportPath(tabId: string): string | null {
      const tab = tabs.get(tabId);
      const run = tab && runs.get(tab.runId);
      return run ? reportPath(run, tab.taskId) : null;
    },

    logDecision(tabId: string, title: string, why: string): void {
      const tab = tabs.get(tabId);
      if (!tab) return;
      dispatch(tab.runId, { type: 'decisionLogged', sessionId: tab.sessionId, title, why });
    },

    onAgentStatus(tabId: string, status: AgentStatus): void {
      const tab = tabs.get(tabId);
      if (tab) {
        dispatch(tab.runId, { type: 'agentStatus', sessionId: tab.sessionId, status });
      }
    },

    /** True when the hook came from a session of a team, so nothing else has to look at it. */
    onAgentEvent(tabId: string, event: string, notificationType?: string): boolean {
      const tab = tabs.get(tabId);
      if (!tab) return false;
      clearTimeout(tab.closing);
      // Clearing the conversation ends one too, and the next one starts right after it.
      if (event === 'SessionEnd') {
        tab.closing = setTimeout(() => agentClosed(tabId), AGENT_CLOSED_MS);
      }
      // It sits at its prompt. After an API error no Stop comes, and this is all there is to hear.
      if (event === 'Notification' && notificationType === 'idle_prompt') {
        dispatch(tab.runId, { type: 'agentStatus', sessionId: tab.sessionId, status: 'done' });
      }
      if (event === 'UserPromptSubmit') {
        dispatch(tab.runId, { type: 'promptSubmitted', sessionId: tab.sessionId });
      }
      return true;
    },

    /** True once, when an agent's context is nearly full and it has not been told yet. */
    takeGuard(tabId: string): boolean {
      const tab = tabs.get(tabId);
      if (tab?.guard !== 'armed') return false;
      tab.guard = 'sent';
      void deps.armGuard(tabId, false).catch(() => undefined);
      return true;
    },

    owns(tabId: string): boolean {
      return tabs.has(tabId);
    },

    /** Waits for what is being written. For tests and for quitting. */
    async settled(): Promise<void> {
      await Promise.allSettled([...runs.values()].flatMap((run) => [run.saving, run.files]));
    },
  };
}

export type OrchestratorDriver = ReturnType<typeof createOrchestratorDriver>;

function toRunTask(file: BoardFile): RunTaskInput {
  return {
    id: file.task.id,
    title: file.task.title,
    file: file.file,
    depends: file.task.depends,
  };
}
