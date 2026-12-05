import type { EffortLevel } from '@runova/core';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Where an AI review of a pull request runs. */
export type PrReviewMode = 'here' | 'workspace';

export interface PrReviewSetup {
  cliId: string | null;
  model?: string;
  effort?: EffortLevel;
  mode: PrReviewMode;
}

interface PrReviewSetupState extends PrReviewSetup {
  remember: (setup: PrReviewSetup) => void;
}

/**
 * The CLI, model, effort and mode of the last "Review with AI" run, so the next review starts
 * from the same picks and the user only steps through to check them.
 */
export const usePrReviewSetupStore = create<PrReviewSetupState>()(
  persist(
    (set) => ({
      cliId: null,
      model: undefined,
      effort: undefined,
      mode: 'here',
      remember: ({ cliId, model, effort, mode }) => set({ cliId, model, effort, mode }),
    }),
    {
      name: 'runova-pr-review-setup',
      partialize: ({ cliId, model, effort, mode }) => ({ cliId, model, effort, mode }),
    },
  ),
);
