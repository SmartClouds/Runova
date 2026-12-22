/**
 * What a failed connection is called in the interface. `fetch` rejects with a code meant for
 * developers ("net::ERR_NETWORK_CHANGED" through Chromium, "fetch failed" through Node), and none
 * of those belong on screen.
 */

export const OFFLINE_MESSAGE =
  'Can not reach Runova right now. Check your internet connection and try again.';
export const UNTRUSTED_MESSAGE =
  'Could not open a secure connection to Runova. Check the date and time of this computer, and whether a VPN, proxy or antivirus is in the way.';

const CERTIFICATE = /net::ERR_(?:CERT_|SSL_)/;
const CHROMIUM = /net::ERR_[A-Z0-9_]+/;
const NODE = /\bfetch failed$|^TimeoutError\b|aborted due to timeout/;

/** Whether an error's text says the connection failed, and how. Null for any other error. */
export function connectionFailure(text: string): 'offline' | 'untrusted' | null {
  if (CERTIFICATE.test(text)) return 'untrusted';
  return CHROMIUM.test(text) || NODE.test(text) ? 'offline' : null;
}

/** The sentence to show in place of a connection error's text, or null when it is not one. */
export function connectionMessage(text: string): string | null {
  const failure = connectionFailure(text);
  if (!failure) return null;
  return failure === 'untrusted' ? UNTRUSTED_MESSAGE : OFFLINE_MESSAGE;
}
