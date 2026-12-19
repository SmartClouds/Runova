// @vitest-environment jsdom
import type { RunAssessment } from '@runova/core';
import {
  defaultEffortFor,
  recommendationFromAssessment,
  runChoiceArgs,
  runProfileForTargetAI,
} from '@runova/core';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePromptJobsStore } from '@/stores/promptJobsStore';
import {
  renderHookWithProviders,
  renderWithProviders,
} from '../../../../test/renderer/renderWithProviders';
import {
  RunRecommendationChip,
  RunRecommendationPanel,
  type RunRecommendationState,
  shouldSizeOnOpen,
  useRunRecommendation,
} from './RunRecommendation';

/**
 * The Recommended run chip sizes a prompt when it is opened, but only while the Build Prompt
 * sizing switch is off (`sizeOnOpen`). These tests pin down when that happens, what the chip and
 * its panel say about it, and that a translation is sized without a prompt type.
 */

const TARGET = 'Claude Code';
const profile = runProfileForTargetAI(TARGET);
const assessment: RunAssessment = {
  score: 35,
  complexity: 'light',
  signals: [],
  summary: 'A short, clear request.',
  modelId: profile.models[0]?.id ?? '',
  effort: undefined,
};
const recommendation = recommendationFromAssessment(TARGET, assessment);

/** A state the chip can render, with the analyze spy the assertions read. */
function stateWith(overrides: Partial<RunRecommendationState> = {}): RunRecommendationState {
  return {
    status: 'idle',
    targetAI: TARGET,
    profile,
    recommendation: null,
    recommended: null,
    choice: null,
    isCustom: false,
    isStale: false,
    error: null,
    cliName: null,
    canAnalyze: true,
    analyze: vi.fn(),
    cancel: vi.fn(),
    selectModel: vi.fn(),
    selectEffort: vi.fn(),
    reset: vi.fn(),
    args: [],
    ...overrides,
  };
}

/** The fields of a state that holds a sizing for the current prompt. */
const sized = {
  recommendation,
  recommended: recommendation.recommended,
  choice: recommendation.recommended,
};

describe('shouldSizeOnOpen', () => {
  it.each([
    ['a prompt that has never been sized', stateWith(), true],
    ['a prompt whose last sizing failed', stateWith({ status: 'error', error: 'no CLI' }), true],
    [
      'a sizing made for an older prompt or target',
      stateWith({ status: 'ready', ...sized, isStale: true }),
      true,
    ],
    ['a sizing that is still running', stateWith({ status: 'analyzing' }), false],
    ['a current sizing', stateWith({ status: 'ready', ...sized }), false],
    [
      'a current sizing whose refresh failed',
      stateWith({ status: 'error', error: 'no CLI', ...sized }),
      false,
    ],
    ['no prompt to size yet', stateWith({ canAnalyze: false }), false],
    [
      'a model the user picked by hand',
      stateWith({ choice: { model: profile.models[1]!, effort: 'medium' }, isCustom: true }),
      false,
    ],
  ])('for %s', (_label, state, expected) => {
    expect(shouldSizeOnOpen(state)).toBe(expected);
  });
});

describe('Recommended run chip opened with the switch off', () => {
  it('starts sizing the first time it opens', async () => {
    const state = stateWith();
    const { user } = renderWithProviders(<RunRecommendationChip state={state} sizeOnOpen />);

    await user.click(screen.getByRole('button'));

    expect(state.analyze).toHaveBeenCalledTimes(1);
  });

  it('starts sizing again when the prompt changed since the last result', async () => {
    const state = stateWith({ status: 'ready', ...sized, isStale: true });
    const { user } = renderWithProviders(<RunRecommendationChip state={state} sizeOnOpen />);

    await user.click(screen.getByRole('button'));

    expect(state.analyze).toHaveBeenCalledTimes(1);
  });

  it('tries again when the last sizing failed', async () => {
    const state = stateWith({ status: 'error', error: 'no CLI' });
    const { user } = renderWithProviders(<RunRecommendationChip state={state} sizeOnOpen />);

    await user.click(screen.getByRole('button'));

    expect(state.analyze).toHaveBeenCalledTimes(1);
  });

  it('keeps a current result and does not size it again', async () => {
    const state = stateWith({ status: 'ready', ...sized });
    const { user } = renderWithProviders(<RunRecommendationChip state={state} sizeOnOpen />);

    await user.click(screen.getByRole('button'));

    expect(state.analyze).not.toHaveBeenCalled();
  });

  it('does not start a second sizing while one is running', async () => {
    const state = stateWith({ status: 'analyzing' });
    const { user } = renderWithProviders(<RunRecommendationChip state={state} sizeOnOpen />);

    await user.click(screen.getByRole('button'));

    expect(state.analyze).not.toHaveBeenCalled();
  });

  it('does not size when there is no prompt yet', async () => {
    const state = stateWith({ canAnalyze: false });
    const { user } = renderWithProviders(<RunRecommendationChip state={state} sizeOnOpen />);

    await user.click(screen.getByRole('button'));

    expect(state.analyze).not.toHaveBeenCalled();
    expect(screen.getByText(/Then your default AI CLI sizes it when you open this/)).toBeVisible();
  });

  it('says on hover that opening the chip is what sizes the prompt', async () => {
    const state = stateWith({ canAnalyze: false });
    const { user } = renderWithProviders(<RunRecommendationChip state={state} sizeOnOpen />);

    await user.hover(screen.getByRole('button'));

    expect(
      await screen.findByText('Generate or translate a prompt, then open this to size it'),
    ).toBeInTheDocument();
  });
});

describe('Recommended run chip with the switch on (the default)', () => {
  it('leaves an unsized prompt for the user to size from the panel', async () => {
    const state = stateWith();
    const { user } = renderWithProviders(<RunRecommendationChip state={state} />);

    await user.click(screen.getByRole('button'));

    expect(state.analyze).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Suggest for this prompt/ })).toBeInTheDocument();
  });

  it('keeps the original empty-state copy when there is no prompt yet', async () => {
    const state = stateWith({ canAnalyze: false });
    const { user } = renderWithProviders(<RunRecommendationChip state={state} />);

    await user.click(screen.getByRole('button'));

    expect(screen.getByText(/then sizes it and suggests a model and effort/)).toBeVisible();
    expect(state.analyze).not.toHaveBeenCalled();
  });
});

describe('useRunRecommendation sizing a translation', () => {
  it('sizes a translation without a prompt type', () => {
    const assessRun = vi.fn(async (_input: { prompt: string; promptType?: string }) => ({
      ok: false,
      error: 'no CLI',
    }));
    const { result } = renderHookWithProviders(
      () =>
        useRunRecommendation({
          jobKey: 'project:p1',
          generated: 'Translated request',
          promptType: 'Full Stack',
          targetAI: TARGET,
          isTranslation: true,
        }),
      { bridge: { 'ai.assessRun': assessRun } },
    );

    act(() => result.current.analyze());

    expect(assessRun).toHaveBeenCalledTimes(1);
    const input = assessRun.mock.calls[0]?.[0];
    expect(input?.prompt).toBe('Translated request');
    expect(input?.promptType).toBeUndefined();
  });

  it('sizes a generated prompt with its prompt type', () => {
    const assessRun = vi.fn(async (_input: { prompt: string; promptType?: string }) => ({
      ok: false,
      error: 'no CLI',
    }));
    const { result } = renderHookWithProviders(
      () =>
        useRunRecommendation({
          jobKey: 'project:p1',
          generated: 'Build the login form.',
          promptType: 'Frontend',
          targetAI: TARGET,
        }),
      { bridge: { 'ai.assessRun': assessRun } },
    );

    act(() => result.current.analyze());

    expect(assessRun.mock.calls[0]?.[0].promptType).toBe('Frontend');
  });

  it('lets a single analysis override what the hook was told about the text', () => {
    const assessRun = vi.fn(async (_input: { prompt: string; promptType?: string }) => ({
      ok: false,
      error: 'no CLI',
    }));
    const { result } = renderHookWithProviders(
      () =>
        useRunRecommendation({
          jobKey: 'project:p1',
          generated: 'Build the login form.',
          promptType: 'Frontend',
          targetAI: TARGET,
          isTranslation: true,
        }),
      { bridge: { 'ai.assessRun': assessRun } },
    );

    act(() => result.current.analyze({ isTranslation: false }));

    expect(assessRun.mock.calls[0]?.[0].promptType).toBe('Frontend');
  });
});

describe('Recommended run panel effort and reset', () => {
  const sonnetModel = profile.models.find((m) => m.id === 'sonnet')!;
  const haikuModel = profile.models.find((m) => m.id === 'haiku')!;
  const sonnetRecommendation = recommendationFromAssessment(TARGET, {
    ...assessment,
    score: 45,
    complexity: 'moderate',
    modelId: 'sonnet',
    effort: 'medium',
  });

  it('offers the effort levels for Haiku like the other Claude models', () => {
    const state = stateWith({
      status: 'ready',
      recommendation: sonnetRecommendation,
      recommended: sonnetRecommendation.recommended,
      choice: { model: haikuModel, effort: 'low' },
      isCustom: true,
    });
    renderWithProviders(<RunRecommendationPanel state={state} />);

    const efforts = screen.getByRole('radiogroup', { name: 'Effort' });
    expect(within(efforts).getAllByRole('radio')).toHaveLength(5);
    expect(screen.queryByText(/has no effort setting/)).toBeNull();
  });

  it('puts Use recommended beside Effort when only the effort was changed', () => {
    const state = stateWith({
      status: 'ready',
      recommendation: sonnetRecommendation,
      recommended: sonnetRecommendation.recommended,
      choice: { model: sonnetModel, effort: 'high' },
      isCustom: true,
    });
    renderWithProviders(<RunRecommendationPanel state={state} />);

    const effortHeader = screen.getByText('Effort').parentElement!;
    const modelHeader = screen.getByText('Model').parentElement!;
    expect(within(effortHeader).getByRole('button', { name: /Use recommended/ })).toBeVisible();
    expect(within(modelHeader).queryByRole('button', { name: /Use recommended/ })).toBeNull();
  });

  it('resets the model and the effort when Use recommended is pressed', async () => {
    const state = stateWith({
      status: 'ready',
      recommendation: sonnetRecommendation,
      recommended: sonnetRecommendation.recommended,
      choice: { model: haikuModel, effort: 'low' },
      isCustom: true,
    });
    const { user } = renderWithProviders(<RunRecommendationPanel state={state} />);

    const effortHeader = screen.getByText('Effort').parentElement!;
    await user.click(within(effortHeader).getByRole('button', { name: /Use recommended/ }));

    expect(state.reset).toHaveBeenCalledTimes(1);
  });

  it('marks only the recommended model with a Best fit tab, even when another is picked', async () => {
    const state = stateWith({
      status: 'ready',
      recommendation: sonnetRecommendation,
      recommended: sonnetRecommendation.recommended,
      choice: { model: haikuModel, effort: 'low' },
      isCustom: true,
    });
    const { user } = renderWithProviders(<RunRecommendationPanel state={state} />);

    const models = screen.getByRole('radiogroup', { name: 'Model' });
    const sonnet = within(models).getByRole('radio', { name: /Sonnet/ });
    const tab = within(sonnet).getByText('Best fit');
    expect(tab).toBeVisible();
    for (const other of within(models).getAllByRole('radio')) {
      if (other !== sonnet) expect(within(other).queryByText('Best fit')).toBeNull();
    }

    await user.hover(tab);
    expect(
      await screen.findByText('Recommended for this prompt', {}, { timeout: 2000 }),
    ).toBeInTheDocument();
  });

  it('offers no reset while the choice matches the recommendation', () => {
    const state = stateWith({
      status: 'ready',
      recommendation: sonnetRecommendation,
      recommended: sonnetRecommendation.recommended,
      choice: sonnetRecommendation.recommended,
    });
    renderWithProviders(<RunRecommendationPanel state={state} />);

    expect(screen.queryByRole('button', { name: /Use recommended/ })).toBeNull();
  });
});

const sonnet = profile.models.find((m) => m.id === 'sonnet')!;
const haiku = profile.models.find((m) => m.id === 'haiku')!;
const opus = profile.models.find((m) => m.id === 'opus')!;

/** A sizing answer the test releases by hand, so a pick can land while the CLI is still working. */
function deferredAssessRun() {
  type Answer = { ok: true; assessment: RunAssessment; cliName: string };
  const releases: ((answer: Answer) => void)[] = [];
  const assessRun = vi.fn(
    () =>
      new Promise<Answer>((resolve) => {
        releases.push(resolve);
      }),
  );
  return {
    assessRun,
    finish: (modelId: string) =>
      releases.at(-1)?.({
        ok: true,
        cliName: 'Claude Code',
        assessment: { ...assessment, score: 80, complexity: 'complex', modelId, effort: 'high' },
      }),
  };
}

function renderRun(bridge: Record<string, unknown> = {}) {
  return renderHookWithProviders(
    () =>
      useRunRecommendation({
        jobKey: 'project:pick',
        generated: 'Build the login form.',
        promptType: 'Frontend',
        targetAI: TARGET,
      }),
    { bridge: { 'ai.cancelAssessRun': vi.fn(async () => undefined), ...bridge } },
  );
}

describe('picking a model and effort without waiting for the AI', () => {
  beforeEach(() => {
    usePromptJobsStore.setState({ tasks: {}, runs: {}, visible: {} });
  });

  it('lets the user pick before anything has been sized', () => {
    const { result } = renderRun();
    expect(result.current.choice).toBeNull();
    expect(result.current.args).toEqual([]);

    act(() => result.current.selectModel('sonnet'));

    const effort = defaultEffortFor(sonnet);
    expect(result.current.choice).toEqual({ model: sonnet, effort });
    expect(result.current.isCustom).toBe(true);
    expect(result.current.recommended).toBeNull();
    expect(result.current.args).toEqual(runChoiceArgs(profile, { model: sonnet, effort }));
    expect(result.current.args.length).toBeGreaterThan(0);
  });

  it('lets the user change the effort of that pick', () => {
    const { result } = renderRun();
    act(() => result.current.selectModel('sonnet'));

    act(() => result.current.selectEffort('high'));

    expect(result.current.choice).toEqual({ model: sonnet, effort: 'high' });
    expect(result.current.args).toEqual(runChoiceArgs(profile, { model: sonnet, effort: 'high' }));
  });

  it('puts the pick back to the CLI default on reset', () => {
    const { result } = renderRun();
    act(() => result.current.selectModel('sonnet'));

    act(() => result.current.reset());

    expect(result.current.choice).toBeNull();
    expect(result.current.args).toEqual([]);
  });

  it('keeps a pick made while the AI is still sizing, and still offers its suggestion', async () => {
    const { assessRun, finish } = deferredAssessRun();
    const { result } = renderRun({ 'ai.assessRun': assessRun });
    act(() => result.current.analyze());
    expect(result.current.status).toBe('analyzing');

    act(() => result.current.selectModel('haiku'));
    expect(result.current.choice?.model).toEqual(haiku);

    await act(async () => finish('opus'));

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.recommended?.model).toEqual(opus);
    expect(result.current.choice?.model).toEqual(haiku);
    expect(result.current.isCustom).toBe(true);

    act(() => result.current.reset());
    expect(result.current.choice?.model).toEqual(opus);
  });

  it('adopts the suggestion when nothing was picked while it ran', async () => {
    const { assessRun, finish } = deferredAssessRun();
    const { result } = renderRun({ 'ai.assessRun': assessRun });
    act(() => result.current.analyze());

    await act(async () => finish('opus'));

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.choice?.model).toEqual(opus);
    expect(result.current.isCustom).toBe(false);
  });

  it('replaces an older pick when the user asks for a fresh suggestion', async () => {
    const { assessRun, finish } = deferredAssessRun();
    const { result } = renderRun({ 'ai.assessRun': assessRun });
    act(() => result.current.selectModel('haiku'));

    act(() => result.current.analyze());
    await act(async () => finish('opus'));

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.choice?.model).toEqual(opus);
  });

  it('keeps using a hand-picked model after the prompt changed, but not a stale suggestion', async () => {
    const { assessRun, finish } = deferredAssessRun();
    let prompt = 'Build the login form.';
    const { result, rerender } = renderHookWithProviders(
      () =>
        useRunRecommendation({
          jobKey: 'project:pick',
          generated: prompt,
          promptType: 'Frontend',
          targetAI: TARGET,
        }),
      { bridge: { 'ai.assessRun': assessRun, 'ai.cancelAssessRun': vi.fn(async () => undefined) } },
    );
    act(() => result.current.analyze());
    await act(async () => finish('opus'));
    await waitFor(() => expect(result.current.status).toBe('ready'));

    prompt = 'A different prompt.';
    rerender();
    expect(result.current.isStale).toBe(true);
    expect(result.current.args).toEqual([]);

    act(() => result.current.selectModel('haiku'));
    expect(result.current.args.length).toBeGreaterThan(0);
  });
});

describe('Recommended run panel while the AI works', () => {
  it('keeps the model and effort pickable while sizing runs', async () => {
    const state = stateWith({ status: 'analyzing', choice: { model: sonnet, effort: 'medium' } });
    const { user } = renderWithProviders(<RunRecommendationPanel state={state} />);

    const models = screen.getByRole('radiogroup', { name: 'Model' });
    expect(within(models).getAllByRole('radio')).toHaveLength(profile.models.length);
    await user.click(within(models).getByRole('radio', { name: /Haiku/ }));
    expect(state.selectModel).toHaveBeenCalledWith('haiku');

    const efforts = screen.getByRole('radiogroup', { name: 'Effort' });
    await user.click(within(efforts).getByRole('radio', { name: 'High' }));
    expect(state.selectEffort).toHaveBeenCalledWith('high');

    expect(screen.getByRole('button', { name: /Stop/ })).toBeInTheDocument();
    expect(screen.getByText(/Sizing the prompt with/)).toBeVisible();
  });

  it('shows the models before anything is sized, with a way to ask the AI', async () => {
    const state = stateWith();
    const { user } = renderWithProviders(<RunRecommendationPanel state={state} />);

    expect(
      within(screen.getByRole('radiogroup', { name: 'Model' })).getAllByRole('radio'),
    ).toHaveLength(profile.models.length);
    expect(screen.getByText(/Pick a model to set its effort/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: /Suggest for this prompt/ }));
    expect(state.analyze).toHaveBeenCalledTimes(1);
  });

  it('keeps the models when sizing failed', () => {
    const state = stateWith({ status: 'error', error: 'No AI CLI found' });
    renderWithProviders(<RunRecommendationPanel state={state} />);

    expect(screen.getByText('No AI CLI found')).toBeVisible();
    expect(screen.getByRole('radiogroup', { name: 'Model' })).toBeVisible();
  });

  it('cannot ask for a suggestion without a prompt, but can still pick', () => {
    const state = stateWith({ canAnalyze: false });
    renderWithProviders(<RunRecommendationPanel state={state} />);

    expect(screen.getByRole('button', { name: /Suggest for this prompt/ })).toBeDisabled();
    expect(screen.getByRole('radiogroup', { name: 'Model' })).toBeVisible();
  });

  it('offers the CLI default back when a pick has no suggestion to return to', async () => {
    const state = stateWith({
      choice: { model: sonnet, effort: 'medium' },
      isCustom: true,
    });
    const { user } = renderWithProviders(<RunRecommendationPanel state={state} />);

    await user.click(screen.getByRole('button', { name: /Use CLI default/ }));

    expect(state.reset).toHaveBeenCalledTimes(1);
  });

  it('marks the suggested model once the AI answers, whatever the user picked', () => {
    const state = stateWith({
      status: 'ready',
      recommendation: sonnetRecommendation(),
      recommended: sonnetRecommendation().recommended,
      choice: { model: haiku, effort: 'low' },
      isCustom: true,
    });
    renderWithProviders(<RunRecommendationPanel state={state} />);

    expect(screen.getAllByRole('button', { name: /Use recommended/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Use CLI default/ })).toBeNull();
  });
});

describe('Recommended run chip with a pick', () => {
  it('shows the picked model before anything is sized', () => {
    const state = stateWith({ choice: { model: sonnet, effort: 'medium' }, isCustom: true });
    renderWithProviders(<RunRecommendationChip state={state} />);

    expect(screen.getByRole('button', { name: new RegExp(sonnet.label) })).toBeInTheDocument();
  });

  it('shows the picked model while sizing runs instead of hiding it', () => {
    const state = stateWith({
      status: 'analyzing',
      choice: { model: sonnet, effort: 'medium' },
      isCustom: true,
    });
    renderWithProviders(<RunRecommendationChip state={state} />);

    expect(screen.getByRole('button', { name: new RegExp(sonnet.label) })).toBeInTheDocument();
  });

  it('invites a pick when nothing is chosen', () => {
    renderWithProviders(<RunRecommendationChip state={stateWith()} />);

    expect(screen.getByRole('button', { name: 'Model & effort' })).toBeInTheDocument();
  });
});

function sonnetRecommendation() {
  return recommendationFromAssessment(TARGET, {
    ...assessment,
    score: 45,
    complexity: 'moderate',
    modelId: 'sonnet',
    effort: 'medium',
  });
}
