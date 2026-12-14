import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/** What a screen was asked for, kept in the address bar, so reload and back work. */
export function useAddressBar(): [
  (name: string) => string,
  (change: Record<string, string>) => void,
] {
  const [params, setParams] = useSearchParams();
  const read = useCallback((name: string) => params.get(name) ?? '', [params]);
  const write = useCallback(
    (change: Record<string, string>) =>
      setParams(
        (now) => {
          const next = new URLSearchParams(now);
          for (const [name, value] of Object.entries(change)) {
            if (value) next.set(name, value);
            else next.delete(name);
          }
          return next;
        },
        // Every letter of a search would be a step back otherwise.
        { replace: true },
      ),
    [setParams],
  );
  return [read, write];
}
