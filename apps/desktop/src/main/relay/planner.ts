import {
  buildCatchUpRequest,
  buildDecomposeRequest,
  buildPlanRequest,
  buildReviseRequest,
  diffProposal,
  type EffortLevel,
  nextTaskId,
  parsePlannerAnswer,
  parsePlanProposal,
  runArgsFor,
} from '@runova/core';
import type {
  RelayCatchUpInput,
  RelayDecomposeInput,
  RelayDecomposeResult,
  RelayPlannerInput,
  RelayPlannerResult,
  RelayReviseInput,
} from '../../shared/relayTypes';
import { cancelHeadlessPrompt, runHeadlessCliPrompt } from '../cli/headlessPrompt';
import { findProjectScope } from '../worktrees/resolve';
import { readItems } from './planFiles';
import { relaySettings } from './store';
import { readBoardFiles, relayFolder } from './taskFiles';

/**
 * Planning with AI (E26): a headless run of the user's CLI inside the project, so it can read the
 * code and the docs, asked to answer with a JSON proposal. It gets no write flags, and nothing is
 * written until the user applies the proposal.
 */

/**
 * Reading a repository and its docs before answering can take well over ten minutes on a high
 * effort. The run goes on in the background and the user can cancel it, so this is only a guard
 * against a CLI that hangs.
 */
export const PLANNER_TIMEOUT_MS = 60 * 60_000;
/** Catching up reads the whole project and its history, not just the docs. */
export const CATCH_UP_TIMEOUT_MS = 90 * 60_000;

async function context(projectId: string) {
  const project = await findProjectScope(projectId);
  if (!project) throw new Error('That project no longer exists.');
  const settings = await relaySettings(projectId);
  const folder = relayFolder(project.folderPath, settings.docsFolder);
  const board = await readBoardFiles(folder);
  return { project, settings, folder, board };
}

/** "X answered, but the answer had no JSON plan in it." */
function answeredBut(cliName: string | null | undefined, error: string): string {
  return `${cliName ?? 'The CLI'} answered, but ${error.charAt(0).toLowerCase()}${error.slice(1)}`;
}

type Board = Awaited<ReturnType<typeof readBoardFiles>>;

async function runPlanner(
  input: RelayPlannerInput,
  prompt: string,
  cwd: string,
  timeoutMs: number,
) {
  const cliId = input.cliId ?? null;
  // The planner picker sends the run profile's model id, the same as Build Prompt's run choice.
  const runArgs = runArgsFor(cliId, input.model, (input.effort ?? null) as EffortLevel | null);
  return runHeadlessCliPrompt(prompt, cwd, {
    requestId: input.requestId,
    preferredCliId: cliId,
    strictCli: Boolean(cliId),
    runArgs,
    timeoutMs,
  });
}

async function plan(
  input: RelayPlannerInput,
  prompt: string,
  board: Board,
  cwd: string,
  timeoutMs = PLANNER_TIMEOUT_MS,
): Promise<RelayPlannerResult> {
  const result = await runPlanner(input, prompt, cwd, timeoutMs);
  if (!result.ok) {
    return {
      ok: false,
      error: result.error ?? 'The planner did not answer.',
      cancelled: result.cancelled,
    };
  }
  const parsed = parsePlanProposal(result.text);
  if (!parsed.ok) return { ok: false, error: answeredBut(result.cliName, parsed.error) };
  return {
    ok: true,
    proposal: parsed.proposal,
    entries: diffProposal(board.files, parsed.proposal),
    cliName: result.cliName,
  };
}

/**
 * A split may ask before it plans: the planner answers with questions when the request leaves
 * something open that would change the plan, and the user's answers go into the next run.
 */
async function planOrAsk(
  input: RelayDecomposeInput,
  prompt: string,
  board: Board,
  cwd: string,
): Promise<RelayDecomposeResult> {
  const result = await runPlanner(input, prompt, cwd, PLANNER_TIMEOUT_MS);
  if (!result.ok) {
    return {
      ok: false,
      error: result.error ?? 'The planner did not answer.',
      cancelled: result.cancelled,
    };
  }
  const parsed = parsePlannerAnswer(result.text);
  if (!parsed.ok) return { ok: false, error: answeredBut(result.cliName, parsed.error) };
  const cliName = result.cliName ?? null;
  if ('questions' in parsed) {
    // Skipping the questions means the plan is wanted now: prose is not a question then.
    if (input.noQuestions) {
      return { ok: false, error: answeredBut(cliName, 'The answer had no JSON plan in it.') };
    }
    return { ok: true, questions: parsed.questions, cliName };
  }
  return {
    ok: true,
    proposal: parsed.proposal,
    entries: diffProposal(board.files, parsed.proposal),
    cliName,
  };
}

function boardTasks(board: Awaited<ReturnType<typeof readBoardFiles>>) {
  return board.files.map((file) => ({
    id: file.task.id,
    title: file.task.title,
    status: file.task.status,
    depends: file.task.depends,
    estimate: file.task.estimate,
  }));
}

/** Breaks a request into context-sized tasks that continue the board's numbering. */
export async function decomposeRequest(input: RelayDecomposeInput): Promise<RelayDecomposeResult> {
  const { project, settings, folder, board } = await context(input.projectId);
  const existing = board.files.map((file) => ({
    id: file.task.id,
    title: file.task.title,
    status: file.task.status,
  }));
  if (input.mode === 'plan') {
    const milestones = await readItems(folder, 'milestone');
    const prompt = buildPlanRequest({
      projectName: project.name,
      request: input.request,
      docsFolder: settings.docsFolder,
      firstId: nextTaskId(board.files.map((file) => file.task.id)),
      existing,
      milestones: milestones.map((milestone) => ({ id: milestone.id, title: milestone.title })),
      answers: input.answers,
      noQuestions: input.noQuestions,
    });
    return planOrAsk(input, prompt, board, project.folderPath);
  }
  const prompt = buildDecomposeRequest({
    projectName: project.name,
    request: input.request,
    docsFolder: settings.docsFolder,
    budget: input.budget ?? settings.options.defaultBudget,
    keepRolling: input.keepRolling ?? settings.options.keepRolling,
    firstId: nextTaskId(board.files.map((file) => file.task.id)),
    existing,
    answers: input.answers,
    noQuestions: input.noQuestions,
  });
  return planOrAsk(input, prompt, board, project.folderPath);
}

/** Compares the board with the docs and proposes what should change. */
export async function reviseBoard(input: RelayReviseInput): Promise<RelayPlannerResult> {
  const { project, settings, board } = await context(input.projectId);
  const prompt = buildReviseRequest({
    projectName: project.name,
    docsFolder: settings.docsFolder,
    budget: input.budget ?? settings.options.defaultBudget,
    keepRolling: input.keepRolling ?? settings.options.keepRolling,
    firstId: nextTaskId(board.files.map((file) => file.task.id)),
    tasks: boardTasks(board),
    note: input.note,
  });
  return plan(input, prompt, board, project.folderPath);
}

/** Works out where a project already under way stands and plans what is left. */
export async function catchUpBoard(input: RelayCatchUpInput): Promise<RelayPlannerResult> {
  const { project, settings, board } = await context(input.projectId);
  const prompt = buildCatchUpRequest({
    projectName: project.name,
    docsFolder: settings.docsFolder,
    budget: input.budget ?? settings.options.defaultBudget,
    keepRolling: input.keepRolling ?? settings.options.keepRolling,
    firstId: nextTaskId(board.files.map((file) => file.task.id)),
    tasks: boardTasks(board),
    recordDone: input.recordDone,
    note: input.note,
  });
  return plan(input, prompt, board, project.folderPath, CATCH_UP_TIMEOUT_MS);
}

export function cancelPlanner(requestId: string): void {
  cancelHeadlessPrompt(requestId);
}
