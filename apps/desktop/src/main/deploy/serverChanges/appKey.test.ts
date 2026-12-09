import { utils } from 'ssh2';
import { describe, expect, it } from 'vitest';
import { FINGERPRINT } from '../../../shared/deploy/serverChangesValidation';
import { fingerprintOfBlob, fingerprintOfPrivateKey } from './appKey';

/**
 * The fingerprint of the key the app signs in with (T037) is OpenSSH's: the SHA-256 of the public
 * key blob in unpadded base64, the same the core computes for each authorized_keys line.
 */

describe('app key fingerprint', () => {
  it('is the unpadded base64 SHA-256 of the blob', () => {
    expect(fingerprintOfBlob(Buffer.from('abc'))).toBe(
      'SHA256:ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0',
    );
  });

  it('matches the public line of a private key, with or without a passphrase', () => {
    const plain = utils.generateKeyPairSync('ed25519');
    const locked = utils.generateKeyPairSync('ed25519', {
      passphrase: 'hunter2',
      cipher: 'aes256-ctr',
      rounds: 4,
    });

    for (const [pair, passphrase] of [
      [plain, undefined],
      [locked, 'hunter2'],
    ] as const) {
      const blob = Buffer.from(pair.public.split(' ')[1] ?? '', 'base64');
      const fingerprint = fingerprintOfPrivateKey(Buffer.from(pair.private), passphrase);
      expect(fingerprint).toBe(fingerprintOfBlob(blob));
      expect(fingerprint).toMatch(FINGERPRINT);
    }
  });

  it('gives nothing for a file that is not a key or a wrong passphrase', () => {
    const locked = utils.generateKeyPairSync('ed25519', {
      passphrase: 'hunter2',
      cipher: 'aes256-ctr',
      rounds: 4,
    });

    expect(fingerprintOfPrivateKey(Buffer.from('not a key'))).toBeUndefined();
    expect(fingerprintOfPrivateKey(Buffer.from(locked.private), 'wrong')).toBeUndefined();
  });
});
