import { useSyncExternalStore } from 'react';

/** How the webmail behaves on this computer. Nothing in here is worth a place on the server. */
export interface Preferences {
  /** How long a message can be taken back after Send. */
  undoSeconds: number;
  /** Pictures from the internet, which tell their sender that and when a letter was read. */
  images: 'ask' | 'always';
  /** Senders whose pictures may always load. */
  imagesFrom: string[];
  notifications: boolean;
}

const KEY = 'runova-mail-preferences';
const MAX_SENDERS = 500;
const USUAL: Preferences = { undoSeconds: 10, images: 'ask', imagesFrom: [], notifications: false };

let kept: { text: string | null; value: Preferences } = { text: null, value: USUAL };
const listeners = new Set<() => void>();

export function preferences(): Preferences {
  const text = localStorage.getItem(KEY);
  if (text === kept.text) return kept.value;
  let value = USUAL;
  try {
    value = { ...USUAL, ...(JSON.parse(text ?? '{}') as Partial<Preferences>) };
  } catch {
    // Not ours, so the usual ones.
  }
  kept = { text, value };
  return value;
}

export function setPreferences(change: Partial<Preferences>): void {
  const next = { ...preferences(), ...change };
  next.imagesFrom = next.imagesFrom.slice(-MAX_SENDERS);
  localStorage.setItem(KEY, JSON.stringify(next));
  for (const listener of listeners) listener();
}

export const usePreferences = (): Preferences =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    window.addEventListener('storage', listener);
    return () => {
      listeners.delete(listener);
      window.removeEventListener('storage', listener);
    };
  }, preferences);

/** Pictures of this sender are always loaded. */
export const isWelcome = ({ imagesFrom }: Preferences, sender: string): boolean =>
  imagesFrom.includes(sender.toLowerCase());
