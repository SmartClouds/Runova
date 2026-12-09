import type { BlocklistDrop } from '../deployBlocklistsTypes';

/**
 * Shared blocklists (T039): the checks this computer makes before the core makes them again, and
 * the words for what the core reports. Shared by the card, the main-process service and the fake.
 */

/** A source id as the core names them (spamhaus-drop, firehol-level1, abuseipdb). */
export const SOURCE_ID = /^[a-z0-9-]{1,64}$/;

/** An API key: letters, digits, dashes and underscores, as the core takes them. */
export const API_KEY = /^[A-Za-z0-9_-]{16,256}$/;

/** The longest text the address box sends. */
export const MAX_ADDRESS = 100;

/** Why a key will not do, or null; an empty key means "remove it". */
export function checkApiKey(key: string): string | null {
  const trimmed = key.trim();
  if (trimmed === '') return null;
  return API_KEY.test(trimmed)
    ? null
    : 'That does not look like an API key: it should be 16 to 256 letters, digits, dashes or underscores.';
}

/** Why the core kept a list's entries out of nginx, in a few words. */
export const DROP_LABELS: Record<BlocklistDrop, string> = {
  unreadable: 'not readable',
  tooWide: 'too wide to block',
  reserved: 'private or reserved',
  cloudflare: "Cloudflare's",
  allowlisted: 'on your allowlist',
  appAddress: 'where you connect from',
};
