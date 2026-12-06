import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/**
 * How the GitHub view was last left: at its normal size or filling the window. Kept between
 * visits, so someone who works in it maximized gets it that way every time.
 */
interface GithubHubState {
  maximized: boolean;
  setMaximized: (maximized: boolean) => void;
}

export const useGithubHubStore = create<GithubHubState>()(
  persist(
    (set) => ({
      maximized: false,
      setMaximized: (maximized) => set({ maximized }),
    }),
    {
      name: 'runova-github-hub',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ maximized: state.maximized }),
    },
  ),
);
