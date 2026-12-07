import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { GithubHubTab } from '@/components/workspace/git/github/useGithubHub';

/**
 * How the GitHub view was last left: at its normal size or filling the window, and which section
 * each project had open. Kept between visits, so it comes back the way it was.
 */
interface GithubHubState {
  maximized: boolean;
  /** Keyed by project id. A project without an entry has not had the view open yet. */
  lastTabs: Record<string, GithubHubTab>;
  setMaximized: (maximized: boolean) => void;
  setLastTab: (projectId: string, tab: GithubHubTab) => void;
}

/** Typed as a record so a section added to the view cannot be left out here. */
const SECTIONS: Record<GithubHubTab, true> = {
  changes: true,
  branches: true,
  worktrees: true,
  stashes: true,
  commits: true,
  overview: true,
  pullRequests: true,
  reviews: true,
  issues: true,
  actions: true,
  releases: true,
  notifications: true,
};

/** Drops saved sections this version does not have, which would open the view on nothing. */
function knownTabs(saved: Record<string, string> | undefined): Record<string, GithubHubTab> {
  return Object.fromEntries(
    Object.entries(saved ?? {}).filter((entry): entry is [string, GithubHubTab] =>
      Object.hasOwn(SECTIONS, entry[1]),
    ),
  );
}

export const useGithubHubStore = create<GithubHubState>()(
  persist(
    (set) => ({
      maximized: false,
      lastTabs: {},
      setMaximized: (maximized) => set({ maximized }),
      setLastTab: (projectId, tab) =>
        set((state) => ({ lastTabs: { ...state.lastTabs, [projectId]: tab } })),
    }),
    {
      name: 'runova-github-hub',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ maximized: state.maximized, lastTabs: state.lastTabs }),
      merge: (persisted, current) => {
        const saved = persisted as Partial<GithubHubState> | undefined;
        return { ...current, ...saved, lastTabs: knownTabs(saved?.lastTabs) };
      },
    },
  ),
);
