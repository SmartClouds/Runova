/**
 * What calling a web API by hand has in common (Sentry, GitLab): reading a body without trusting
 * its size, and turning a request that never got an answer into a sentence. It understands both
 * Electron's `net.fetch` errors and Node's, which the tests use.
 */

const NODE_TLS_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

/** The answer was bigger than the caller is willing to hold. */
export class BodyTooLargeError extends Error {}

/** The body as text, giving up as soon as it passes `maxBytes`. */
export async function readCapped(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new BodyTooLargeError();
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new BodyTooLargeError();
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString('utf-8');
}

/** Every `code` and message along an error's `cause` chain, since fetch nests the useful one. */
function describeError(error: unknown): { codes: string[]; text: string; name: string } {
  const codes: string[] = [];
  const messages: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth++) {
    if (typeof current === 'object') {
      const { code, message } = current as { code?: unknown; message?: unknown };
      if (typeof code === 'string') codes.push(code);
      if (typeof message === 'string') messages.push(message);
      current = (current as { cause?: unknown }).cause;
    } else {
      messages.push(String(current));
      current = null;
    }
  }
  const name = (error as { name?: unknown } | null)?.name;
  return { codes, text: messages.join(' '), name: typeof name === 'string' ? name : '' };
}

export type NetworkFailureKind = 'timeout' | 'redirect' | 'network';

/**
 * Why a request got no answer, as a sentence for the user. `redirect` has no sentence of its own
 * here, since what to do about one depends on the service.
 */
export function networkFailure(
  error: unknown,
  { service, host, timeoutMs }: { service: string; host: string; timeoutMs: number },
): { kind: NetworkFailureKind; message: string } {
  const { codes, text, name } = describeError(error);
  const has = (...wanted: string[]) =>
    wanted.some((code) => codes.includes(code) || text.includes(code));
  const fail = (kind: NetworkFailureKind, message: string) => ({ kind, message });

  if (name === 'TimeoutError' || name === 'AbortError') {
    return fail('timeout', `${service} did not answer within ${timeoutMs / 1000} s.`);
  }
  if (/redirect/i.test(text)) return fail('redirect', `${service} answered with a redirect.`);
  if (/ERR_CERT_|ERR_SSL_/.test(text) || codes.some((code) => NODE_TLS_CODES.has(code))) {
    const code = text.match(/net::(ERR_[A-Z_]+)/)?.[1] ?? codes.find((c) => NODE_TLS_CODES.has(c));
    return fail(
      'network',
      `This computer does not trust the TLS certificate of ${host}${code ? ` (${code})` : ''}.`,
    );
  }
  if (has('ECONNREFUSED', 'ERR_CONNECTION_REFUSED')) {
    return fail('network', `The connection to ${host} was refused. Check the host.`);
  }
  if (has('ENOTFOUND', 'EAI_AGAIN', 'ERR_NAME_NOT_RESOLVED')) {
    return fail(
      'network',
      `The host name of ${host} could not be resolved. Check the address and this computer's DNS.`,
    );
  }
  if (has('ECONNRESET', 'ERR_CONNECTION_RESET', 'ERR_CONNECTION_CLOSED', 'UND_ERR_SOCKET')) {
    return fail('network', `The connection to ${host} was reset before it answered.`);
  }
  if (has('ETIMEDOUT', 'ERR_CONNECTION_TIMED_OUT', 'ERR_TIMED_OUT', 'UND_ERR_CONNECT_TIMEOUT')) {
    return fail('network', `The connection to ${host} timed out.`);
  }
  const detail = text.match(/net::(ERR_[A-Z_]+)/)?.[1] ?? codes[0] ?? text;
  return fail('network', `Could not reach ${host}${detail ? ` (${detail})` : ''}.`);
}
