import { existsSync } from 'node:fs';

/**
 * The LANG a new terminal needs on a Mac, or null when it has a locale already. An app opened from
 * Finder or the Dock gets none, and a shell in the plain C locale takes every letter outside ASCII
 * apart. Terminal.app sets it the same way, from the language and region of the Mac.
 */
export function macTerminalLang(
  env: Record<string, string | undefined>,
  systemLocale: string,
  exists: (locale: string) => boolean = (locale) => existsSync(`/usr/share/locale/${locale}`),
): string | null {
  if (env.LC_ALL || env.LC_CTYPE || env.LANG) return null;
  const match = /^([a-z]{2,3})(?:[-_][A-Za-z]{4})?[-_]([A-Z]{2})\b/.exec(systemLocale);
  const own = match ? `${match[1]}_${match[2]}.UTF-8` : null;
  return own && exists(own) ? own : 'en_US.UTF-8';
}
