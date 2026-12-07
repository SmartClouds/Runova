import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * Which Blueprint step each project had open last. A blueprint gets filled in over days, a step
 * at a time, so the tab opens where the user left off instead of on Idea. Kept between starts, on
 * this computer only. Steps are plain strings here; the tab checks one still exists before using
 * it.
 */

interface BlueprintStepState {
  steps: Record<string, string>;
  setStep: (projectId: string, step: string) => void;
}

const STORE_NAME = 'runova-blueprint-step';

export const useBlueprintStepStore = create<BlueprintStepState>()(
  persist(
    (set) => ({
      steps: {},
      setStep: (projectId, step) =>
        set((state) =>
          state.steps[projectId] === step
            ? state
            : { steps: { ...state.steps, [projectId]: step } },
        ),
    }),
    { name: STORE_NAME },
  ),
);

// Another window writing the same localStorage key would otherwise leave this one's copy stale,
// and its next write would put back the steps the other window just changed.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === STORE_NAME) void useBlueprintStepStore.persist.rehydrate();
  });
}
