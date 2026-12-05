import { useCallback, useState } from 'react';

const HIDDEN_KEY = 'runova:github-spend-hidden';

/** The logins the user hid from the spend card, as saved last time. Junk in storage reads as none. */
export function readHiddenAccounts(): string[] {
  try {
    const raw = localStorage.getItem(HIDDEN_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((login): login is string => typeof login === 'string'))];
  } catch {
    return [];
  }
}

function writeHiddenAccounts(logins: readonly string[]): void {
  try {
    if (logins.length === 0) localStorage.removeItem(HIDDEN_KEY);
    else localStorage.setItem(HIDDEN_KEY, JSON.stringify(logins));
  } catch {
    // Storage blocked: the choice holds for this session and resets next launch.
  }
}

export interface HiddenAccounts {
  hidden: ReadonlySet<string>;
  isHidden: (login: string) => boolean;
  setHidden: (login: string, hidden: boolean) => void;
  showAll: () => void;
}

/**
 * Which GitHub accounts the user took off the spend card. Kept by login, so the choice holds
 * across months and survives an org dropping out of the list for a while.
 */
export function useHiddenAccounts(): HiddenAccounts {
  const [logins, setLogins] = useState<string[]>(readHiddenAccounts);

  const update = useCallback((next: (current: string[]) => string[]) => {
    setLogins((current) => {
      const value = next(current);
      writeHiddenAccounts(value);
      return value;
    });
  }, []);

  const setHidden = useCallback(
    (login: string, hide: boolean) =>
      update((current) => {
        const without = current.filter((item) => item !== login);
        return hide ? [...without, login] : without;
      }),
    [update],
  );

  const showAll = useCallback(() => update(() => []), [update]);

  const hidden = new Set(logins);
  return { hidden, isHidden: (login) => hidden.has(login), setHidden, showAll };
}
