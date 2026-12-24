import { type SshErrorCode, sshErrorCode } from '../../shared/sshErrors';
import { AUTHENTICATION_FAILED, type SshEndpoint } from './connectConfig';

/**
 * SSH behind Cloudflare has a second way in: when the server cannot be reached through Cloudflare
 * for a while, the core opens its own SSH port again. So a saved server whose route (the tunnel or
 * Mesh) does not open is tried once at its own address, with the same login and the same trusted
 * host key. An answer from the server itself (a refused login, another host key) is final: the
 * login is never sent a second way after one.
 */

const FINAL: ReadonlySet<SshErrorCode> = new Set<SshErrorCode>([
  'host-key-changed',
  'host-key-unknown',
  'vault-locked',
]);

function answered(error: unknown): boolean {
  const code = sshErrorCode(error);
  return (
    (code !== null && FINAL.has(code)) ||
    (error instanceof Error && error.message === AUTHENTICATION_FAILED)
  );
}

export async function openWithFallback<T, E extends SshEndpoint>(
  endpoint: E,
  open: (endpoint: E) => Promise<T>,
): Promise<T> {
  try {
    return await open(endpoint);
  } catch (error) {
    if (!endpoint.directHost || answered(error)) throw error;
    const { via: _via, directHost, ...rest } = endpoint;
    try {
      return await open({ ...rest, host: directHost } as E);
    } catch (direct) {
      throw answered(direct) ? direct : error;
    }
  }
}
