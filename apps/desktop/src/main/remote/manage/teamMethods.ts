import {
  ACTIVITY_FILTERS,
  type ActivityFilter,
  type AgentTeam,
  decisionKey,
  filterKinds,
  type OrchestrationState,
  PARALLEL_LIMIT,
  TEAM_PRESETS,
} from '@runova/core';
import { z } from 'zod';
import { mergeRuns, type RunInfo, runInfo } from '../../../shared/orchestratorRuns';
import { startNotes, startOptions } from '../../../shared/orchestratorStart';
import type {
  OrchestratorAction,
  OrchestratorFeedEvent,
  OrchestratorPreparation,
  OrchestratorProjectSettings,
  OrchestratorRunView,
  OrchestratorStartInput,
  OrchestratorStartResult,
} from '../../../shared/orchestratorTypes';
import type { ActivityDb } from '../../orchestrator/activityDb';
import {
  actionSchema,
  activitySchema,
  projectIdSchema,
  runIdSchema,
  scopeSchema,
  taskIdSchema,
} from '../../orchestrator/input';
import { ManageError, type ManageMethods } from './session';
import { logEntry, runRow, runView, taskView } from './teamViews';

/**
 * Teams of agents on the phone (E169). The runs stay on this computer. The phone reads views made
 * here and asks for what the window's own buttons do, through the same checks. It never sends a
 * command, a path or a team of its own: those come from what was saved here.
 */
export interface ManageTeamDeps {
  now(): number;
  projects(): Promise<{ id: string; name: string }[]>;
  live(): OrchestratorRunView[];
  feed(runId: string): OrchestratorFeedEvent[];
  send(runId: string, action: OrchestratorAction): void;
  start(input: OrchestratorStartInput): Promise<OrchestratorStartResult>;
  activity: Pick<ActivityDb, 'runs' | 'run' | 'forRun' | 'query' | 'people'>;
  teams(): Promise<AgentTeam[]>;
  settings(projectId: string): Promise<OrchestratorProjectSettings>;
  prepare(projectId: string): Promise<OrchestratorPreparation>;
  tasks(
    projectId: string,
  ): Promise<{ id: string; title: string; status: string; depends: string[] }[]>;
}

const HISTORY = 50;
const PAGE = 50;

const runParams = z.object({ runId: runIdSchema });
const taskParams = runParams.extend({ taskId: taskIdSchema });
const keyParams = runParams.extend({ key: z.string().regex(/^[a-z0-9]{1,32}$/) });
const projectParams = z.object({ projectId: projectIdSchema });
const FILTERS = Object.keys(ACTIVITY_FILTERS) as [ActivityFilter, ...ActivityFilter[]];
const logParams = activitySchema
  .pick({ projectId: true, runId: true, taskId: true, actor: true, text: true, before: true })
  .extend({ filter: z.enum(FILTERS).nullish() });

/** What a phone chooses when it starts a team. The commands are not among it on purpose. */
const startParams = z
  .object({
    projectId: projectIdSchema,
    goal: z.string().trim().max(20_000).nullish(),
    taskIds: z.array(taskIdSchema).max(200).nullish(),
    teamId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    options: z
      .object({
        headDecidesParallel: z.boolean(),
        maxParallel: z.number().int().min(1).max(PARALLEL_LIMIT),
        approvePlan: z.boolean(),
        testFirst: z.boolean(),
        autoLand: z.boolean(),
      })
      .strict(),
  })
  .strict();

function read<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const parsed = schema.safeParse(value ?? {});
  if (!parsed.success) throw new ManageError('bad-params', `That is not ${what}.`);
  return parsed.data;
}

const ok = (message: string, extra: Record<string, unknown> = {}) => ({
  ok: true,
  message,
  ...extra,
});
const no = (message: string) => ({ ok: false, message });

async function run<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ManageError) throw error;
    throw new ManageError('failed', error instanceof Error ? error.message : String(error));
  }
}

export function teamMethods(deps: ManageTeamDeps): ManageMethods['calls'] {
  const names = async () => {
    const byId = new Map((await deps.projects()).map((project) => [project.id, project.name]));
    return (id: string) => byId.get(id) ?? 'A removed project';
  };

  function find(runId: string): RunInfo {
    const view = deps.live().find((one) => one.state.id === runId);
    const record = view ? null : deps.activity.run(runId);
    if (!view && !record) throw new ManageError('failed', 'That run is gone.');
    return runInfo((view ?? record) as OrchestratorRunView);
  }

  /**
   * Tells a run something, if that is possible right now. Nothing else runs between the look and
   * the telling, so a second tap never reaches a run that has moved on.
   */
  function act(
    runId: string,
    action: unknown,
    done: string,
    possible: (state: OrchestrationState) => boolean = () => true,
  ) {
    const checked = read(actionSchema, action, 'something a run can be told');
    const info = find(runId);
    if (!info.view || info.over) return no('That run is over.');
    if (!possible(info.view.state)) {
      return no('The run has moved on, so that is not possible now.');
    }
    deps.send(runId, checked);
    return ok(done);
  }

  const canDo = (runId: string, taskId: string) => taskView(find(runId), taskId, [])?.can;

  /** A yes to something that was read on the phone a moment ago. */
  function decide(
    params: unknown,
    phase: 'approval' | 'ready',
    action: OrchestratorAction,
    words: { gone: string; changed: string; done: string },
  ) {
    const { runId, key } = read(keyParams, params, 'a decision');
    const state = find(runId).view?.state;
    if (!state || state.phase !== phase) return no(words.gone);
    if (decisionKey(state) !== key) return no(words.changed);
    return act(runId, action, words.done);
  }

  async function project(params: unknown): Promise<string> {
    const { projectId } = read(projectParams, params, 'a project');
    const known = (await deps.projects()).some((one) => one.id === projectId);
    if (!known) throw new ManageError('failed', 'That project is no longer in Runova.');
    return projectId;
  }

  const teams = async (): Promise<AgentTeam[]> => [...(await deps.teams()), ...TEAM_PRESETS];

  return {
    'teams.runs': () =>
      run(async () => {
        const nameOf = await names();
        const runs = mergeRuns(deps.live(), deps.activity.runs(null, HISTORY)).map((info) =>
          runRow(info, nameOf(info.projectId)),
        );
        // What waits for the user comes first. The rest keeps its order.
        return { runs: runs.sort((a, b) => Number(b.waiting > 0) - Number(a.waiting > 0)) };
      }),

    'teams.run': (params) =>
      run(async () => {
        const { runId } = read(runParams, params, 'a run');
        const info = find(runId);
        return runView({
          info,
          projectName: (await names())(info.projectId),
          entries: deps.activity.forRun(runId),
          feed: info.view && !info.over ? deps.feed(runId) : [],
          now: deps.now(),
        });
      }),

    'teams.task': (params) =>
      run(async () => {
        const { runId, taskId } = read(taskParams, params, 'a task');
        const task = taskView(find(runId), taskId, deps.activity.forRun(runId));
        if (!task) throw new ManageError('failed', `${taskId} is not part of that run.`);
        return task;
      }),

    'teams.log': (params) =>
      run(async () => {
        const { filter, ...query } = read(logParams, params, 'a search');
        const nameOf = await names();
        const kinds = filterKinds(filter ?? 'all');
        const page = deps.activity.query({
          ...query,
          ...(kinds.length > 0 ? { kinds } : {}),
          limit: PAGE,
        });
        return {
          entries: page.entries.map((entry) => logEntry(entry, nameOf(entry.projectId))),
          next: page.next,
        };
      }),

    'teams.people': (params) =>
      run(async () =>
        deps.activity
          .people(read(scopeSchema, params, 'a search'))
          .map(({ name, kind }) => ({ name, kind })),
      ),

    'teams.answer': (params) => {
      const { runId } = read(runParams, params, 'a run');
      const { questionId, text } = params as Record<string, unknown>;
      return act(
        runId,
        { type: 'userAnswered', questionId, text },
        'Your answer is on its way.',
        (state) => state.questions.some((question) => question.id === questionId),
      );
    },
    'teams.message': (params) => {
      const { runId } = read(runParams, params, 'a run');
      const { text } = params as Record<string, unknown>;
      return act(runId, { type: 'userMessage', text }, 'Sent.');
    },
    'teams.rejectPlan': (params) => {
      const { runId } = read(runParams, params, 'a run');
      const { note } = params as Record<string, unknown>;
      if (typeof note !== 'string' || !note.trim()) {
        throw new ManageError('bad-params', 'Say what should change.');
      }
      return act(
        runId,
        { type: 'planRejected', note },
        'The plan is being changed.',
        (state) => state.phase === 'approval',
      );
    },
    'teams.pause': (params) => {
      const { runId } = read(runParams, params, 'a run');
      return act(
        runId,
        { type: 'pause' },
        'The team starts nothing new until you go on.',
        (state) => state.paused === null,
      );
    },
    'teams.skip': (params) => {
      const { runId, taskId } = read(taskParams, params, 'a task');
      return act(
        runId,
        { type: 'userSkipped', taskId },
        `${taskId} is set aside.`,
        () => canDo(runId, taskId)?.skip === true,
      );
    },
    'teams.resume': (params) => {
      const { runId } = read(runParams, params, 'a run');
      const withoutTests = (params as Record<string, unknown>).withoutTests === true;
      const action = { type: 'resume', ...(withoutTests ? { withoutTests } : {}) };
      return act(runId, action, 'The team goes on.', (state) => state.paused !== null);
    },
    'teams.retry': (params) => {
      const { runId, taskId } = read(taskParams, params, 'a task');
      const { note } = params as Record<string, unknown>;
      return act(
        runId,
        { type: 'userRetried', taskId, note: note ?? '' },
        `${taskId} is tried again.`,
        () => {
          const can = canDo(runId, taskId);
          return can?.retry === true || can?.reopen === true;
        },
      );
    },
    'teams.stop': (params) => {
      const { runId } = read(runParams, params, 'a run');
      return act(runId, { type: 'stop' }, 'The run is stopped.');
    },
    'teams.approve': (params) =>
      decide(
        params,
        'approval',
        { type: 'planApproved' },
        {
          gone: 'The plan is not waiting for you any more.',
          changed: 'The plan changed since you opened it. Look at it again.',
          done: 'The team starts working.',
        },
      ),
    'teams.land': (params) =>
      decide(
        params,
        'ready',
        { type: 'land' },
        {
          gone: 'There is nothing to land right now.',
          changed: 'The work changed since you opened it. Look at it again.',
          done: 'The work is being landed.',
        },
      ),

    'teams.setup': (params) =>
      run(async () => {
        const projectId = await project(params);
        const [all, settings, preparation, tasks] = await Promise.all([
          teams(),
          deps.settings(projectId),
          deps.prepare(projectId),
          deps.tasks(projectId),
        ]);
        const options = startOptions(settings, preparation);
        const lanes = settings.worktrees && preparation.worktreesBlocker === null;
        return {
          teamId: all.some((team) => team.id === settings.teamId) ? settings.teamId : all[0]?.id,
          teams: all.map((team) => ({
            id: team.id,
            name: team.name,
            description: team.description,
            members: `${team.head.name} leads ${team.members
              .map(({ name, copies }) => (copies > 1 ? `${name} ×${copies}` : name))
              .join(', ')}`,
            notes: startNotes(preparation, team, lanes),
          })),
          tasks: tasks
            .filter((task) => task.status !== 'done')
            .map(({ id, title, depends }) => ({ id, title, depends })),
          testCommand: options.testCommand,
          parallelBlocker:
            preparation.worktreesBlocker ??
            (settings.worktrees ? null : 'Folders for each task are switched off on the computer.'),
          options: {
            headDecidesParallel: options.headDecidesParallel,
            maxParallel: options.maxParallel,
            approvePlan: options.approvePlan,
            testFirst: options.testFirst,
            autoLand: options.autoLand,
          },
        };
      }),

    'teams.start': (params) =>
      run(async () => {
        const input = read(startParams, params, 'a team to start');
        const goal = input.goal || null;
        const taskIds = input.taskIds?.length ? input.taskIds : null;
        if (!goal && !taskIds) {
          throw new ManageError('bad-params', 'Say what to do, or choose tasks.');
        }
        const team = (await teams()).find((one) => one.id === input.teamId);
        if (!team) throw new ManageError('bad-params', 'That team is gone. Pick another one.');
        const projectId = await project({ projectId: input.projectId });
        const [settings, preparation] = await Promise.all([
          deps.settings(projectId),
          deps.prepare(projectId),
        ]);
        const result = await deps.start({
          projectId,
          goal,
          taskIds: goal ? null : taskIds,
          team,
          worktrees: settings.worktrees && preparation.worktreesBlocker === null,
          options: { ...startOptions(settings, preparation), ...input.options },
        });
        return result.ok
          ? ok('The team started.', { runId: result.run.state.id })
          : no(result.error);
      }),
  };
}
