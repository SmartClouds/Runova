import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  type AgentPick,
  buildDecomposeRequest,
  buildHeadPrompt,
  buildReviewPrompt,
  type EffortLevel,
  findSeat,
  goalWithTeam,
  HEAD_SEAT,
  type HeadDecision,
  type HeadPromptInput,
  launchPickArgs,
  type OrchestrationState,
  parseHeadDecision,
  parsePlannerAnswer,
  parseReviewVerdict,
  type RelayProposal,
  type ReviewPromptInput,
  type ReviewVerdict,
  TEAM_FOLDER,
} from '@runova/core';
import type { HeadlessPromptResult } from '../cli/headlessPrompt';
import type { StreamPromptOptions } from '../cli/headlessStream';

/**
 * The turns that are not a terminal session (E149): the head breaking a goal down and deciding,
 * and an agent reviewing. Each one is a headless run that may read the project and not change it,
 * and that answers with JSON. Nothing is kept between turns, so a restart loses at most one.
 */

/** Reading a big project on a high effort takes its time. The user can stop it at any moment. */
const TURN_TIMEOUT_MS = 60 * 60_000;

export interface TurnContext {
  /** The CLI runner, see cli/headlessStream.ts. */
  stream: (
    prompt: string,
    cwd: string,
    options: StreamPromptOptions,
  ) => Promise<HeadlessPromptResult>;
  cwd: string;
  signal: AbortSignal;
  /** What the agent says it is doing, as it goes. */
  onLine: (line: string) => void;
  /** What the turn used, when its CLI says so. Called for a turn that failed too. */
  onTokens?: (tokens: number) => void;
}

export type TurnResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; cancelled?: boolean };

/**
 * Asks an agent for one answer. A CLI that takes its prompt as an argument can not take one this
 * long, so it is pointed at a file that holds it.
 */
async function ask(
  context: TurnContext,
  pick: AgentPick,
  name: string,
  prompt: string,
): Promise<TurnResult<string>> {
  const file = `${TEAM_FOLDER}/${name}.md`;
  const path = join(context.cwd, file);
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, prompt, 'utf8');
    const result = await context.stream(prompt, context.cwd, {
      signal: context.signal,
      onLine: context.onLine,
      timeoutMs: TURN_TIMEOUT_MS,
      preferredCliId: pick.cliId,
      // The user chose who does this, so nobody else steps in.
      strictCli: true,
      runArgs: launchPickArgs(pick.cliId, {
        model: pick.model ?? undefined,
        effort: (pick.effort ?? undefined) as EffortLevel | undefined,
      }),
      pointerPrompt: `Read the file ${file} and do exactly what it says. Answer with only the JSON it asks for.`,
      readableProgress: true,
    });
    if (result.tokens) context.onTokens?.(result.tokens);
    if (!result.ok) {
      return {
        ok: false,
        error: result.error ?? 'The agent did not answer.',
        ...(result.cancelled ? { cancelled: true } : {}),
      };
    }
    return { ok: true, value: result.text };
  } finally {
    await rm(path, { force: true }).catch(() => undefined);
  }
}

export async function runHeadTurn(
  context: TurnContext,
  input: HeadPromptInput,
  turnId: string,
): Promise<TurnResult<HeadDecision>> {
  const name = `head-${turnId.replace(/[^\w-]/g, '-')}`;
  const answer = await ask(context, input.state.team.head, name, buildHeadPrompt(input));
  if (!answer.ok) return answer;
  const parsed = parseHeadDecision(answer.value);
  return parsed.ok ? { ok: true, value: parsed.decision } : { ok: false, error: parsed.error };
}

export async function runReviewTurn(
  context: TurnContext,
  input: ReviewPromptInput,
): Promise<TurnResult<ReviewVerdict>> {
  const { team } = input.state;
  const pick = input.seatId === HEAD_SEAT ? team.head : findSeat(team, input.seatId);
  if (!pick) return { ok: false, error: 'The reviewer is no longer on the team.' };
  const answer = await ask(context, pick, `review-${input.task.id}`, buildReviewPrompt(input));
  if (!answer.ok) return answer;
  const parsed = parseReviewVerdict(answer.value);
  return parsed.ok ? { ok: true, value: parsed.verdict } : { ok: false, error: parsed.error };
}

export interface BreakDownInput {
  state: OrchestrationState;
  projectName: string;
  budget: number;
  firstId: string;
  existing: { id: string; title: string; status: string }[];
  /** What the head asked before, and what the user said. */
  answers: { question: string; answer: string }[];
}

export type BreakDownAnswer =
  | { proposal: RelayProposal }
  | { questions: { question: string; options: string[] }[] };

export async function runBreakDownTurn(
  context: TurnContext,
  input: BreakDownInput,
): Promise<TurnResult<BreakDownAnswer>> {
  const { state, projectName, budget, firstId, existing, answers } = input;
  const prompt = buildDecomposeRequest({
    projectName,
    request: goalWithTeam(state),
    docsFolder: state.docsFolder,
    budget,
    keepRolling: false,
    firstId,
    existing: existing as Parameters<typeof buildDecomposeRequest>[0]['existing'],
    ...(answers.length > 0 ? { answers } : {}),
    // Asked once. After that the head plans with what it knows.
    noQuestions: answers.length > 0,
  });
  const answer = await ask(context, state.team.head, 'head-plan', prompt);
  if (!answer.ok) return answer;
  const parsed = parsePlannerAnswer(answer.value);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  if ('questions' in parsed) return { ok: true, value: { questions: parsed.questions } };
  return { ok: true, value: { proposal: parsed.proposal } };
}
