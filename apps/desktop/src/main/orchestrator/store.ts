import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type AgentTeam,
  DEFAULT_ORCHESTRATOR_OPTIONS,
  EFFORT_LABELS,
  type EffortLevel,
  isRunOver,
  MAX_COPIES,
  MAX_MEMBERS,
  normalizeTeam,
  type OrchestratorOptions,
  PARALLEL_LIMIT,
  TEAM_DUTIES,
} from '@runova/core';
import { app } from 'electron';
import { z } from 'zod';
import type { OrchestratorProjectSettings } from '../../shared/orchestratorTypes';
import { writeAtomic } from '../relay/taskFiles';
import type { SavedRun } from './driver';

/**
 * The orchestrator on disk (E149): `data/orchestrator/` holds the user's teams and each project's
 * last choices in `teams.json`, and every run in a file of its own, so one busy run does not
 * rewrite the others. What happened in a run is in the activity log, not here.
 */

const RUN_ID = /^[A-Za-z0-9-]{1,64}$/;
/** Runs that are over and stay loaded, per project. Older ones are in the activity log only. */
const MAX_FINISHED = 10;

const pickSchema = {
  cliId: z.string().min(1).max(64),
  model: z.string().max(200).nullable(),
  effort: z.enum(Object.keys(EFFORT_LABELS) as [EffortLevel, ...EffortLevel[]]).nullable(),
};

export const teamSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  name: z.string().max(80),
  description: z.string().max(300),
  head: z.object({
    ...pickSchema,
    name: z.string().max(60),
    instructions: z.string().max(4_000),
  }),
  members: z
    .array(
      z.object({
        ...pickSchema,
        id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
        name: z.string().max(60),
        role: z.string().max(80),
        duties: z.array(z.enum(TEAM_DUTIES)).max(TEAM_DUTIES.length),
        instructions: z.string().max(4_000),
        copies: z.number().int().min(1).max(MAX_COPIES),
      }),
    )
    .max(MAX_MEMBERS),
}) satisfies z.ZodType<AgentTeam>;

const command = z.string().trim().max(1_000).nullable();

export const optionsPatchSchema = z
  .object({
    maxParallel: z.number().int().min(1).max(PARALLEL_LIMIT),
    headDecidesParallel: z.boolean(),
    approvePlan: z.boolean(),
    testFirst: z.boolean(),
    testCommand: command,
    setupCommand: command,
    maxReviewRounds: z.number().int().min(1).max(10),
    maxSessionsPerTask: z.number().int().min(1).max(30),
    tokenLimit: z.number().int().min(10_000).max(10_000_000_000).nullable(),
    autoLand: z.boolean(),
    closeFinishedTabs: z.boolean(),
  })
  .partial()
  .strict() satisfies z.ZodType<Partial<OrchestratorOptions>>;

const settingsSchema = z.object({
  teamId: z.string().max(64).nullable().default(null),
  worktrees: z.boolean().default(true),
  options: optionsPatchSchema.default({}),
});

export const settingsPatchSchema = z
  .object({
    teamId: z.string().max(64).nullable(),
    worktrees: z.boolean(),
    options: optionsPatchSchema,
  })
  .partial()
  .strict();

interface TeamsFile {
  teams: AgentTeam[];
  projects: Record<string, z.infer<typeof settingsSchema>>;
}

function folder(): string {
  return join(app.getPath('userData'), 'data', 'orchestrator');
}

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return null;
  }
}

async function readTeamsFile(): Promise<TeamsFile> {
  const value = (await readJson(join(folder(), 'teams.json'))) as {
    teams?: unknown;
    projects?: unknown;
  } | null;
  const teams = (Array.isArray(value?.teams) ? value.teams : []).flatMap((item) => {
    const team = teamSchema.safeParse(item);
    return team.success ? [team.data as AgentTeam] : [];
  });
  const projects: TeamsFile['projects'] = {};
  if (value?.projects && typeof value.projects === 'object') {
    for (const [id, item] of Object.entries(value.projects)) {
      const settings = settingsSchema.safeParse(item);
      if (settings.success) projects[id] = settings.data;
    }
  }
  return { teams, projects };
}

/** Changes run one after another, so two saves at once keep both. */
let queue: Promise<unknown> = Promise.resolve();

function change<T>(work: (file: TeamsFile) => T): Promise<T> {
  const next = queue.then(async () => {
    const file = await readTeamsFile();
    const value = work(file);
    await mkdir(folder(), { recursive: true });
    await writeAtomic(join(folder(), 'teams.json'), `${JSON.stringify(file, null, 2)}\n`);
    return value;
  });
  queue = next.catch(() => undefined);
  return next;
}

async function teamsFile(): Promise<TeamsFile> {
  await queue;
  return readTeamsFile();
}

export async function listTeams(): Promise<AgentTeam[]> {
  return (await teamsFile()).teams;
}

/** Saves a team over the one with its id, or as a new one at the end. */
export function saveTeam(team: AgentTeam): Promise<AgentTeam[]> {
  const clean = normalizeTeam(team);
  return change((file) => {
    const at = file.teams.findIndex((item) => item.id === clean.id);
    if (at === -1) file.teams.push(clean);
    else file.teams[at] = clean;
    return file.teams;
  });
}

export function removeTeam(teamId: string): Promise<AgentTeam[]> {
  return change((file) => {
    file.teams = file.teams.filter((team) => team.id !== teamId);
    return file.teams;
  });
}

function withDefaults(
  saved: TeamsFile['projects'][string] | undefined,
): OrchestratorProjectSettings {
  return {
    teamId: saved?.teamId ?? null,
    worktrees: saved?.worktrees ?? true,
    options: { ...DEFAULT_ORCHESTRATOR_OPTIONS, ...saved?.options },
    // Until the user said which commands to use, the suggestion is shown instead.
    commandsChosen: saved?.options.testCommand !== undefined,
  };
}

export async function projectSettings(projectId: string): Promise<OrchestratorProjectSettings> {
  return withDefaults((await teamsFile()).projects[projectId]);
}

export function saveProjectSettings(
  projectId: string,
  patch: z.infer<typeof settingsPatchSchema>,
): Promise<OrchestratorProjectSettings> {
  return change((file) => {
    const before = file.projects[projectId];
    const next = {
      teamId: patch.teamId === undefined ? (before?.teamId ?? null) : patch.teamId,
      worktrees: patch.worktrees ?? before?.worktrees ?? true,
      options: { ...before?.options, ...patch.options },
    };
    file.projects[projectId] = next;
    return withDefaults(next);
  });
}

function runPath(runId: string): string {
  if (!RUN_ID.test(runId)) throw new Error('That is not a run.');
  return join(folder(), `run-${runId}.json`);
}

export async function saveRunFile(run: SavedRun): Promise<void> {
  await mkdir(folder(), { recursive: true });
  await writeAtomic(runPath(run.state.id), JSON.stringify(run));
}

export async function removeRunFile(runId: string): Promise<void> {
  await rm(runPath(runId), { force: true });
}

/** Our own writes, so only the shape is checked. A file that does not read is left out. */
function asRun(value: unknown): SavedRun | null {
  const run = value as Partial<SavedRun> | null;
  const state = run?.state;
  if (!state || typeof state.id !== 'string' || !RUN_ID.test(state.id)) return null;
  if (typeof state.projectId !== 'string' || !Array.isArray(state.tasks) || !state.team)
    return null;
  return {
    state: {
      ...state,
      options: { ...DEFAULT_ORCHESTRATOR_OPTIONS, ...state.options },
    },
    workspace: run.workspace ?? null,
    kept: Array.isArray(run.kept) ? run.kept : [],
  };
}

/** Every run that is still going, and the newest of the others. Drops the rest from disk. */
export async function loadRunFiles(projectIds: ReadonlySet<string>): Promise<SavedRun[]> {
  const names = await readdir(folder()).catch(() => [] as string[]);
  const runs: SavedRun[] = [];
  for (const name of names) {
    if (!/^run-[A-Za-z0-9-]+\.json$/.test(name)) continue;
    const run = asRun(await readJson(join(folder(), name)));
    if (run) runs.push(run);
  }
  runs.sort((a, b) => b.state.createdAt - a.state.createdAt);
  const finished = new Map<string, number>();
  const keep: SavedRun[] = [];
  for (const run of runs) {
    const { projectId } = run.state;
    const count = finished.get(projectId) ?? 0;
    const over = isRunOver(run.state);
    // A run with work left in its worktrees stays until that is landed or thrown away.
    const drop =
      !projectIds.has(projectId) || (over && run.kept.length === 0 && count >= MAX_FINISHED);
    if (drop) {
      await removeRunFile(run.state.id).catch(() => undefined);
      continue;
    }
    if (over) finished.set(projectId, count + 1);
    keep.push(run);
  }
  return keep;
}

/** Forgets the choices of projects that are gone. */
export async function pruneOrchestratorProjects(projectIds: ReadonlySet<string>): Promise<void> {
  const file = await teamsFile();
  if (Object.keys(file.projects).every((id) => projectIds.has(id))) return;
  await change((current) => {
    for (const id of Object.keys(current.projects)) {
      if (!projectIds.has(id)) delete current.projects[id];
    }
  });
}
