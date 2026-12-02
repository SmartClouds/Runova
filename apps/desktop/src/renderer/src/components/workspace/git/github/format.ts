/** Small formatting helpers for the GitHub view. */

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

/** 1234 as "1.2k", the way GitHub shows star counts. */
export function formatCompact(value: number): string {
  return compact.format(value).toLowerCase();
}

/** A file size as "5.0 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

const HEX = /^#?([0-9a-f]{6})$/i;

/**
 * A colour GitHub sent (a label's "d73a4a", a language's "#3178c6") as an rgb triple, or null
 * when it is anything else, so a value that is not a colour never reaches a style attribute.
 */
export function parseHexColor(value: string | null | undefined): [number, number, number] | null {
  const match = value ? HEX.exec(value.trim()) : null;
  if (!match) return null;
  const hex = match[1];
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ];
}

export function rgb(color: [number, number, number], alpha = 1): string {
  return alpha === 1 ? `rgb(${color.join(', ')})` : `rgba(${color.join(', ')}, ${alpha})`;
}

/** Two letters for an avatar, since the app cannot load pictures from GitHub. */
export function initials(login: string): string {
  const letters = login.replace(/\[bot\]$/i, '').replace(/[^a-z0-9]/gi, '');
  return (letters.slice(0, 2) || '?').toUpperCase();
}

/** A steady hue per login, so the same person gets the same colour everywhere. */
export function loginHue(login: string): number {
  let hash = 0;
  for (const char of login) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}
