/** Twice the size the lists draw them at, so they stay sharp on a dense screen. */
const AVATAR_PIXELS = '64';
const MAX_AVATAR_BYTES = 512 * 1024;
/** Generous, since nothing waits on a picture and a first connection can take ten seconds. */
const REQUEST_TIMEOUT_MS = 30_000;

const AVATAR_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export type AvatarFetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Where GitHub said each account's picture is, by lower-cased login. */
const addresses = new Map<string, string>();

/** Keeps the address GitHub gave for an account's picture, for `readGithubAvatar` to fetch. */
export function rememberGithubAvatar(login: string, url: string | null | undefined): void {
  if (url) addresses.set(login.toLowerCase(), url);
  else addresses.delete(login.toLowerCase());
}

/** The address of a small copy of the picture, or null when it is not on GitHub's picture host. */
function smallAvatarUrl(address: string): string | null {
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.githubusercontent.com')) return null;
  url.searchParams.set('s', AVATAR_PIXELS);
  return url.toString();
}

/**
 * An account's picture as a data URL, or null when there is none to show. The window's content
 * policy blocks pictures from the web, so main fetches them. The window only names the account:
 * the address is the one GitHub gave when the account was listed.
 */
export async function readGithubAvatar(login: unknown, fetch: AvatarFetch): Promise<string | null> {
  const address = typeof login === 'string' ? addresses.get(login.toLowerCase()) : undefined;
  const url = address ? smallAvatarUrl(address) : null;
  if (!url) return null;
  try {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!response.ok || !AVATAR_TYPES.has(type)) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_AVATAR_BYTES) return null;
    return `data:${type};base64,${bytes.toString('base64')}`;
  } catch {
    // Offline or timed out: the list shows its default icon instead.
    return null;
  }
}
