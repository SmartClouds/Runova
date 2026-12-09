import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { utils } from 'ssh2';
import { savedServerEndpoint } from '../../ssh/savedServers';

/**
 * The SHA256 fingerprint (as OpenSSH prints it) of the SSH key this computer signs in to a saved
 * server with, so the core can refuse to remove it from authorized_keys (T037). Undefined for a
 * password login, a key that is gone or one that cannot be read.
 */

/** OpenSSH's form: "SHA256:" and the unpadded base64 of the SHA-256 of the public key blob. */
export function fingerprintOfBlob(blob: Buffer): string {
  return `SHA256:${createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`;
}

/** The fingerprint of a private key file's public half; undefined when it cannot be parsed. */
export function fingerprintOfPrivateKey(key: Buffer, passphrase?: string): string | undefined {
  const parsed = utils.parseKey(key, passphrase);
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!first || first instanceof Error) return undefined;
  return fingerprintOfBlob(first.getPublicSSH());
}

export async function savedServerKeyFingerprint(serverId: string): Promise<string | undefined> {
  const endpoint = await savedServerEndpoint(serverId);
  if (endpoint.authMethod !== 'privateKey' || !endpoint.privateKeyPath) return undefined;
  return fingerprintOfPrivateKey(await readFile(endpoint.privateKeyPath), endpoint.passphrase);
}
