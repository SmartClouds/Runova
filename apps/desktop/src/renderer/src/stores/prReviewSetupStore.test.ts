import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

async function freshStore(): Promise<typeof import('./prReviewSetupStore')> {
  vi.resetModules();
  return import('./prReviewSetupStore');
}

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('prReviewSetupStore', () => {
  it('starts with no CLI picked and the review running in the dialog', async () => {
    const { usePrReviewSetupStore } = await freshStore();
    const { cliId, model, effort, mode } = usePrReviewSetupStore.getState();
    expect({ cliId, model, effort, mode }).toEqual({
      cliId: null,
      model: undefined,
      effort: undefined,
      mode: 'here',
    });
  });

  it('keeps the last setup across a restart', async () => {
    const first = await freshStore();
    first.usePrReviewSetupStore.getState().remember({
      cliId: 'codex-cli',
      model: 'gpt-5.5',
      effort: 'high',
      mode: 'workspace',
    });

    const second = await freshStore();
    expect(second.usePrReviewSetupStore.getState()).toMatchObject({
      cliId: 'codex-cli',
      model: 'gpt-5.5',
      effort: 'high',
      mode: 'workspace',
    });
  });
});
