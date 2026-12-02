import { create } from 'zustand';

/**
 * The domain and tab the Cloudflare page had open last, so coming back to it (from another
 * Deploy item or another page) opens them again. Kept in memory only: a fresh start of the app
 * opens the page on its intro, with no domain picked.
 */

interface CloudflareSelectionState {
  zoneId: string | null;
  tab: string | null;
  remember: (zoneId: string, tab: string) => void;
  forget: () => void;
}

export const useCloudflareSelectionStore = create<CloudflareSelectionState>()((set) => ({
  zoneId: null,
  tab: null,
  remember: (zoneId, tab) => set({ zoneId, tab }),
  forget: () => set({ zoneId: null, tab: null }),
}));
