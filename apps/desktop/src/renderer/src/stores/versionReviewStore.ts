import { create } from 'zustand';
import type { VersionDiskState, VersionDiskStates, VersionReviews } from '@/lib/versionReview';

/**
 * The Keep and Revert picks for each "Update version in files" run, by requestId, plus what has
 * been written to disk for it and whether it was committed.
 *
 * Kept out of the dialog for the same reason as the run's log: the dialog is unmounted all the
 * time (switching Workspace projects, following the run's toast, "Back to tag" and back), and a
 * review that started over on every remount lost the user's picks and, worse, forgot which files
 * it had already rewritten.
 */
export interface RunReview {
  reviews: VersionReviews;
  disk: VersionDiskStates;
  /** The kept files went into a commit, so the review is over. */
  committed: boolean;
}

export const EMPTY_RUN_REVIEW: RunReview = { reviews: {}, disk: {}, committed: false };

/** Runs whose review is kept, newest first. Older ones are long since committed or dropped. */
const KEPT_RUNS = 8;

interface VersionReviewState {
  runs: Record<string, RunReview>;
  setReviews: (requestId: string, update: (prev: VersionReviews) => VersionReviews) => void;
  setDisk: (requestId: string, path: string, state: VersionDiskState) => void;
  markCommitted: (requestId: string) => void;
}

function updateRun(
  runs: Record<string, RunReview>,
  requestId: string,
  update: (run: RunReview) => RunReview,
): Record<string, RunReview> {
  const run = runs[requestId];
  // A new run goes to the end, so the oldest are the first ones dropped.
  const others = Object.entries(runs).filter(([id]) => id !== requestId);
  const kept = run ? Object.entries(runs) : others.slice(-(KEPT_RUNS - 1));
  return {
    ...Object.fromEntries(kept),
    [requestId]: update(run ?? EMPTY_RUN_REVIEW),
  };
}

export const useVersionReviewStore = create<VersionReviewState>((set) => ({
  runs: {},
  setReviews: (requestId, update) =>
    set((state) => ({
      runs: updateRun(state.runs, requestId, (run) => ({ ...run, reviews: update(run.reviews) })),
    })),
  setDisk: (requestId, path, disk) =>
    set((state) => ({
      runs: updateRun(state.runs, requestId, (run) => ({
        ...run,
        disk: { ...run.disk, [path]: disk },
      })),
    })),
  markCommitted: (requestId) =>
    set((state) => ({
      runs: updateRun(state.runs, requestId, (run) => ({ ...run, committed: true })),
    })),
}));
