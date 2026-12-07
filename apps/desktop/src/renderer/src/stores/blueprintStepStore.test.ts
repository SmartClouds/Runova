// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { useBlueprintStepStore } from './blueprintStepStore';

const STORE_NAME = 'runova-blueprint-step';

beforeEach(() => {
  localStorage.clear();
  useBlueprintStepStore.setState(useBlueprintStepStore.getInitialState(), true);
});

describe('blueprintStepStore', () => {
  it('starts with no step remembered for any project', () => {
    expect(useBlueprintStepStore.getState().steps).toEqual({});
  });

  it('remembers the open step for each project on its own', () => {
    const { setStep } = useBlueprintStepStore.getState();
    setStep('p1', 'backend');
    setStep('p2', 'review');
    setStep('p1', 'frontend');

    expect(useBlueprintStepStore.getState().steps).toEqual({ p1: 'frontend', p2: 'review' });
  });

  it('keeps the steps in localStorage so a restart gets them back', () => {
    useBlueprintStepStore.getState().setStep('p1', 'cicd');

    const saved = JSON.parse(localStorage.getItem(STORE_NAME) ?? '{}');
    expect(saved.state.steps).toEqual({ p1: 'cicd' });
  });

  it('picks up what another window saved', async () => {
    localStorage.setItem(
      STORE_NAME,
      JSON.stringify({ state: { steps: { p9: 'quality' } }, version: 0 }),
    );
    window.dispatchEvent(new StorageEvent('storage', { key: STORE_NAME }));
    await Promise.resolve();

    expect(useBlueprintStepStore.getState().steps).toEqual({ p9: 'quality' });
  });
});
