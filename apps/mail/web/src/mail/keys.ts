import { useEffect, useRef } from 'react';

/** How long the first key of a pair waits for the second. */
const PAIR_MS = 1_500;

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches('input, textarea, select, [contenteditable=true]'));

/**
 * Keys that do something everywhere on the page, such as `e`, `#` or the pair `g i`. They rest while
 * somebody types and while a menu or a question is open.
 */
export function useKeys(keys: Record<string, (event: KeyboardEvent) => void>): void {
  const now = useRef(keys);
  useEffect(() => {
    now.current = keys;
  });
  useEffect(() => {
    let first = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    function hear(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
      if (isTyping(event.target)) return;
      if (
        document.querySelector(
          '[role=dialog][aria-modal], [role=dialog][data-state=open], [role=menu]',
        )
      )
        return;
      const pair = first && `${first} ${event.key}`;
      first = '';
      clearTimeout(timer);
      const run = now.current[pair] ?? now.current[event.key];
      if (run) {
        event.preventDefault();
        run(event);
        return;
      }
      if (Object.keys(now.current).some((key) => key.startsWith(`${event.key} `))) {
        first = event.key;
        timer = setTimeout(() => {
          first = '';
        }, PAIR_MS);
      }
    }
    window.addEventListener('keydown', hear);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', hear);
    };
  }, []);
}
