import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createOrchestration, type HeadAgenda, TEAM_PRESETS } from '@runova/core';
import { describe, expect, it } from 'vitest';
import { tempDir } from '../../test/main/fixtures';
import type { StreamPromptOptions } from '../cli/headlessStream';
import { runBreakDownTurn, runHeadTurn, runReviewTurn, type TurnContext } from './turns';

/** The headless turns: who is asked, with what, and what happens to the answer. */

const state = createOrchestration({
  id: 'r1',
  projectId: 'p1',
  title: 'Run',
  goal: 'Build a shop',
  docsFolder: 'docs',
  team: TEAM_PRESETS[1]!,
  lanes: true,
  tasks: [{ id: 'T001', title: 'Parser', file: 'T001-a.md', depends: [] }],
  now: 1,
});
const agenda: HeadAgenda = {
  tasks: ['T001'],
  questions: [],
  stuck: [],
  messages: [],
  answered: [],
};

function setup(answer: string | { ok: false; error?: string; cancelled?: boolean }) {
  const cwd = tempDir('runova-turns-');
  const asked: { prompt: string; options: StreamPromptOptions; file: string }[] = [];
  const context: TurnContext = {
    cwd,
    signal: new AbortController().signal,
    onLine: () => undefined,
    stream: async (prompt, _cwd, options) => {
      const file = /Read the file (\S+) /.exec(options.pointerPrompt ?? '')?.[1] ?? '';
      asked.push({ prompt, options, file: readFileSync(join(cwd, file), 'utf8') });
      return typeof answer === 'string'
        ? { ok: true, text: answer, cliName: 'Claude Code' }
        : { text: '', cliName: 'Claude Code', ...answer };
    },
  };
  return { context, asked, cwd };
}

const head = (context: TurnContext) =>
  runHeadTurn(
    context,
    { state, agenda, projectName: 'App', taskText: { T001: 'Make it.' } },
    'run1-h1',
  );

describe('turns', () => {
  it('asks the CLI, model and effort of the head, and leaves no file behind', async () => {
    const { context, asked, cwd } = setup('{"summary":"Fine.","tasks":[]}');
    expect(await head(context)).toMatchObject({ ok: true, value: { summary: 'Fine.' } });
    expect(asked[0]?.options).toMatchObject({ preferredCliId: 'claude-code', strictCli: true });
    expect(asked[0]?.options.runArgs?.join(' ')).toContain('opus');
    expect(asked[0]?.file).toBe(asked[0]?.prompt);
    expect(asked[0]?.prompt).toContain('Make it.');
    expect(existsSync(join(cwd, '.runova/orchestrator/head-run1-h1.md'))).toBe(false);
  });

  it('tells an answer that is not one, a failure and a cancel apart', async () => {
    expect(await head(setup('I would start with T001.').context)).toMatchObject({ ok: false });
    expect(await head(setup({ ok: false, error: 'No quota.' }).context)).toEqual({
      ok: false,
      error: 'No quota.',
    });
    expect(await head(setup({ ok: false, cancelled: true }).context)).toMatchObject({
      cancelled: true,
    });
  });

  it('has the reviewer review with its own pick', async () => {
    const { context, asked } = setup('{"verdict":"accept","summary":"Good."}');
    const input = {
      state,
      task: state.tasks[0]!,
      projectName: 'App',
      taskText: 'Make it.',
      diff: '+one',
      report: '',
      earlier: [],
    };
    expect(await runReviewTurn(context, { ...input, seatId: 'reviewer#1' })).toMatchObject({
      ok: true,
      value: { accepted: true },
    });
    expect(asked[0]?.prompt).toContain('You are Reviewer');
    expect(await runReviewTurn(context, { ...input, seatId: 'gone#1' })).toMatchObject({
      ok: false,
    });
  });

  it('breaks a goal down, and asks its questions only once', async () => {
    const input = { state, projectName: 'App', budget: 100_000, firstId: 'T001', existing: [] };
    const questions = setup('{"clarify":[{"question":"Which database?","options":["a","b"]}]}');
    expect(await runBreakDownTurn(questions.context, { ...input, answers: [] })).toMatchObject({
      ok: true,
      value: { questions: [{ question: 'Which database?' }] },
    });
    const again = setup('nothing');
    await runBreakDownTurn(again.context, {
      ...input,
      answers: [{ question: 'Which database?', answer: 'Postgres' }],
    });
    expect(again.asked[0]?.prompt).toContain('Postgres');
  });
});
