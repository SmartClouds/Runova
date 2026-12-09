import { DROP_LABELS } from '@shared/deploy/blocklistValidation';
import { compactNumber } from '@shared/deploy/trafficFormat';
import type {
  BlocklistDropCount,
  BlocklistSourceInfo,
  BlocklistState,
} from '@shared/deployBlocklistsTypes';

/** The words of the Blocklists card (T039), kept together so tests and the card agree. */
export const BLOCKLIST_TEXT = {
  title: 'Shared blocklists',
  description:
    'Well-known lists of attackers and hijacked networks. The server downloads them itself, once a day, and nginx answers every listed address with nothing, on every website.',
  cloudflare:
    'Behind Cloudflare, nginx sees the visitor only while the origin lock or the tunnel is on. Without them, the lists never match.',
  waitsForApply:
    'nginx starts reading the lists after the next apply of your websites. Until then nothing on them is refused.',
  ownerOnly: "Only the Owner turns a list on, since it means accepting the provider's terms.",
  checkTitle: 'Check an address',
  checkHint: 'See whether any list you use holds an address, and whether nginx refuses it.',
  notListed: (address: string) => `No list you use holds ${address}.`,
  enableTitle: (name: string) => `Turn on ${name}?`,
  enableBody: (source: BlocklistSourceInfo) =>
    `The server will download it once a day, and nginx will refuse every address on it, on every website. Turning it on means you accept the terms of use of ${source.name}, linked on its row.`,
  enableConfirm: 'Accept the terms and turn on',
  enableStepUp: (name: string) => `Accepting the terms of ${name} and using it`,
  keyStepUp: (name: string) => `Saving the ${name} API key`,
  removeKeyStepUp: (name: string) => `Removing the ${name} API key`,
  turnedOn: (name: string) => `${name} is on. The server downloads it now.`,
  turnedOff: (name: string) => `${name} is off and its addresses are no longer refused.`,
  keySaved: 'The API key is saved on the server. It is never shown again.',
  keyRemoved: 'The API key is removed and the list is off.',
  keyNeeded: 'Save an API key first. AbuseIPDB gives one with a free account.',
  updated: 'The server is checking every list you use.',
} as const;

export const STATE_LABEL: Record<BlocklistState, string> = {
  off: 'Off',
  waiting: 'Downloading',
  ok: 'In use',
  failing: 'Not updating',
};

/** "3,212 blocked", "12 of 14 blocked". */
export function inUseText(source: Pick<BlocklistSourceInfo, 'entries' | 'inUse'>): string {
  return source.inUse === source.entries
    ? `${compactNumber(source.inUse)} blocked`
    : `${compactNumber(source.inUse)} of ${compactNumber(source.entries)} blocked`;
}

/** "Left out: 7 private or reserved, 1 too wide to block". */
export function leftOutText(leftOut: readonly BlocklistDropCount[]): string | null {
  const parts = leftOut
    .filter((drop) => drop.count > 0)
    .map((drop) => `${compactNumber(drop.count)} ${DROP_LABELS[drop.reason]}`);
  return parts.length > 0 ? `Left out: ${parts.join(', ')}` : null;
}
