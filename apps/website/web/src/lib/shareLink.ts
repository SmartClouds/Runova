/** Sent with the page of a board's share link (E142), whose address is the key to the board. */
export const SHARE_HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow',
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
} as const;

/** Whether an address has the key of a share link in it: the page itself, or what it reads. */
export const hasShareKey = (url: string | undefined): boolean =>
  url !== undefined && /\/(?:b|shared-boards)\/[^/?#]/.test(url);
