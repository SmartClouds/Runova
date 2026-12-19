import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Whether the project page's column of projects is folded down to icons, kept between visits. */
interface ProjectColumnState {
  folded: boolean;
  toggleFolded: () => void;
}

export const useProjectColumnStore = create<ProjectColumnState>()(
  persist(
    (set) => ({
      folded: false,
      toggleFolded: () => set((state) => ({ folded: !state.folded })),
    }),
    { name: 'runova-project-column' },
  ),
);
