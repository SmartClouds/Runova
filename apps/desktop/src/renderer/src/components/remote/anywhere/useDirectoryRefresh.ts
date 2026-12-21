import { useEffect, useRef } from 'react';

/** The least time between two reads the page asks for, however often the window gets focus. */
export const DIRECTORY_REFRESH_EVERY_MS = 15_000;

/**
 * Reads the Anywhere directory again when a page that lists computers opens, and when its window
 * comes back to the front: a teammate may have shown a computer, or someone joined a team, while
 * nobody was looking. Main folds reads that overlap into one, and this asks at most every 15
 * seconds, so the website never sees a flood.
 */
export function useDirectoryRefresh(active: boolean): void {
  const lastAsked = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    if (!active) return;
    const ask = (): void => {
      const now = Date.now();
      if (now - lastAsked.current < DIRECTORY_REFRESH_EVERY_MS) return;
      lastAsked.current = now;
      void window.runova.anywhere.refresh().catch(() => undefined);
    };
    ask();
    window.addEventListener('focus', ask);
    return () => window.removeEventListener('focus', ask);
  }, [active]);
}
