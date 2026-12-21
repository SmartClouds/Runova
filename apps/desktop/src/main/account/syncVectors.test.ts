import { createCipheriv, hkdfSync } from 'node:crypto';
import { VaultEntrySchema } from '@runova/core';
import { describe, expect, it } from 'vitest';
import { decodeRecord } from '../sync/wire';
import { deriveVaultKey, isKdfWithinBounds, type VaultKdfParams } from '../vault/kdf';
import {
  formatRecoveryKey,
  type KeyEnvelope,
  openRecord,
  type RecordPlace,
  unwrapWithPassphrase,
  unwrapWithRecoveryKey,
} from './keyring';

/**
 * `packages/protocol/test-vectors/sync-record-v1.json`, which the phone core replays (E182) so a
 * phone opens what a computer sealed and seals what a computer opens. Everything here is made
 * with fixed salts and IVs, and each one is first opened by the desktop's own key ring, so the
 * file can only hold what this app really accepts. Run with `-u` after a change to the format.
 */
const VECTORS = '../../../../../packages/protocol/test-vectors/sync-record-v1.json';

const b64 = (bytes: Buffer) => bytes.toString('base64');

/** A recovery key as written before E107: Crockford base32 in eight groups of seven, by dashes. */
function legacyRecoveryKey(key: Buffer): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let bits = '';
  for (const byte of key) bits += byte.toString(2).padStart(8, '0');
  bits = bits.padEnd(8 * 7 * 5, '0');
  let text = '';
  for (let i = 0; i < bits.length; i += 5)
    text += alphabet[Number.parseInt(bits.slice(i, i + 5), 2)];
  return (text.match(/.{7}/g) ?? []).join('-');
}
const bytes = (length: number, start: number) =>
  Buffer.from(Array.from({ length }, (_, i) => (start + i * 7) & 255));

function gcm(key: Buffer, iv: Buffer, plaintext: Buffer, aad: string) {
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf-8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { iv: b64(iv), authTag: b64(cipher.getAuthTag()), ciphertext: b64(ciphertext) };
}

const SCOPE = 7;
const VERSION = 2;
const DATA_KEY = bytes(32, 1);
const RECOVERY = bytes(32, 101);
const PASSPHRASE = 'violet lantern orbit 42';
const KDF: VaultKdfParams = { name: 'scrypt', N: 1024, r: 8, p: 1, salt: b64(bytes(32, 33)) };

async function envelopeFor(passphrase: string, scopeId: number): Promise<KeyEnvelope> {
  const kek = await deriveVaultKey(passphrase, KDF);
  const recoverySalt = bytes(32, 201);
  const recoveryKek = Buffer.from(
    hkdfSync('sha256', RECOVERY, recoverySalt, 'runova-sync-key', 32),
  );
  return {
    version: VERSION,
    passphrase: {
      kdf: KDF,
      ...gcm(kek, bytes(12, 11), DATA_KEY, `runova-sync-key|${scopeId}|${VERSION}|passphrase`),
    },
    recovery: {
      salt: b64(recoverySalt),
      ...gcm(
        recoveryKek,
        bytes(12, 21),
        DATA_KEY,
        `runova-sync-key|${scopeId}|${VERSION}|recovery`,
      ),
    },
  };
}

function seal(place: RecordPlace, plaintext: string, iv: Buffer): string {
  const aad = `runova-sync|${place.scopeId}|${place.collection}|${place.itemId}|${place.keyVersion}`;
  const sealed = gcm(DATA_KEY, iv, Buffer.from(plaintext, 'utf-8'), aad);
  return ['v1', sealed.iv, sealed.authTag, sealed.ciphertext].join('.');
}

/** A code made on a phone: a login with only an authenticator link, as E183 writes it. */
const PHONE_ENTRY = {
  id: 'p-2f8c1a9e0b7d4c3a',
  type: 'login',
  title: 'GitHub',
  tags: [],
  favorite: false,
  notes: '',
  createdAt: 1_766_300_000_000,
  updatedAt: 1_766_300_000_000,
  username: 'octocat',
  password: '',
  urls: [],
  totpSecret:
    'otpauth://totp/GitHub:octocat?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA1&digits=6&period=30',
  passwordUpdatedAt: null,
};

/** A computer's login with a password, a key, a site icon and a custom field the phone keeps whole. */
const DESKTOP_ENTRY = {
  id: 'd-9a1b',
  type: 'login',
  title: 'Bank “Main” ☕',
  tags: ['money'],
  favorite: true,
  notes: 'line one\nline two',
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_500_000,
  icon: 'data:image/png;base64,iVBORw0KGgo=',
  username: 'erin',
  password: 'S3ntinel-pass',
  urls: ['https://bank.example'],
  totpSecret: 'JBSW Y3DP EHPK 3PXP',
  passwordUpdatedAt: 1_700_000_100_000,
  autoSubmit: true,
};

describe('sync vectors for the phone (E182)', () => {
  it('writes only what the desktop key ring and wire format accept', async () => {
    const envelope = await envelopeFor(PASSPHRASE, SCOPE);
    expect(await unwrapWithPassphrase(envelope, PASSPHRASE, SCOPE)).toEqual(DATA_KEY);
    const phrase = formatRecoveryKey(RECOVERY);
    expect(await unwrapWithRecoveryKey(envelope, phrase, SCOPE)).toEqual(DATA_KEY);
    // The phrase is read whatever its case and spacing.
    const sloppy = `  ${phrase.toUpperCase().split(' ').join('   ')} `;
    // A key from before phrases, typed with the letters people mix up (o for 0, l for 1).
    const legacy = legacyRecoveryKey(RECOVERY);
    const legacyTyped = legacy
      .toLowerCase()
      .replace(/0/g, 'o')
      .replace(/1/g, 'l')
      .replace(/-/g, ' ');
    expect(await unwrapWithRecoveryKey(envelope, legacy, SCOPE)).toEqual(DATA_KEY);
    expect(await unwrapWithRecoveryKey(envelope, legacyTyped, SCOPE)).toEqual(DATA_KEY);
    expect(await unwrapWithRecoveryKey(envelope, sloppy, SCOPE)).toEqual(DATA_KEY);
    await expect(unwrapWithPassphrase(envelope, 'wrong', SCOPE)).rejects.toThrow();
    await expect(unwrapWithPassphrase(envelope, PASSPHRASE, SCOPE + 1)).rejects.toThrow();

    // A recovery phrase used as the passphrase itself is read in its canonical form (E107).
    const phraseEnvelope = await envelopeFor(phrase, SCOPE);
    expect(await unwrapWithPassphrase(phraseEnvelope, sloppy, SCOPE)).toEqual(DATA_KEY);

    const records = [
      { note: 'made on a phone', entry: PHONE_ENTRY, iv: bytes(12, 41) },
      { note: 'made on a computer, whole', entry: DESKTOP_ENTRY, iv: bytes(12, 51) },
    ].map(({ note, entry, iv }) => {
      const place = {
        scopeId: SCOPE,
        collection: 'vault-entries',
        itemId: entry.id,
        keyVersion: VERSION,
      };
      const plaintext = JSON.stringify({ shared: {}, secret: entry });
      const sealed = seal(place, plaintext, iv);
      expect(openRecord(DATA_KEY, place, sealed)).toEqual({ shared: {}, secret: entry });
      const payload = JSON.stringify({ v: 1, shared: null, sealed });
      const decoded = decodeRecord({
        place: { scopeId: SCOPE, collection: 'vault-entries', itemId: entry.id },
        encryption: 'e2ee',
        keyVersion: VERSION,
        payload,
        keyFor: (v) => (v === VERSION ? { version: VERSION, key: DATA_KEY } : null),
      });
      expect(decoded).toEqual({ shared: {}, secret: entry });
      // What the Vault stores once the sync adds this computer's own last use.
      expect(VaultEntrySchema.safeParse({ ...entry, lastUsedAt: null }).success).toBe(true);
      return { note, place, iv: b64(iv), plaintext, sealed, payload };
    });

    const [first] = records;
    const flip = (text: string) => {
      const parts = text.split('.');
      const ct = Buffer.from(parts[3] as string, 'base64');
      ct[0] = (ct[0] as number) ^ 1;
      parts[3] = b64(ct);
      return parts.join('.');
    };
    const refused = [
      { note: 'one bit changed', place: first?.place, sealed: flip(first?.sealed ?? '') },
      {
        note: 'moved to another item',
        place: { ...first?.place, itemId: 'other' },
        sealed: first?.sealed,
      },
      {
        note: 'moved to another scope',
        place: { ...first?.place, scopeId: SCOPE + 1 },
        sealed: first?.sealed,
      },
      {
        note: 'moved to another collection',
        place: { ...first?.place, collection: 'projects' },
        sealed: first?.sealed,
      },
      {
        note: 'an older key version',
        place: { ...first?.place, keyVersion: VERSION - 1 },
        sealed: first?.sealed,
      },
      { note: 'not a sealed record', place: first?.place, sealed: 'v2.AAAA.BBBB.CCCC' },
      { note: 'missing parts', place: first?.place, sealed: 'v1.AAAA' },
    ];
    for (const bad of refused) {
      expect(() => openRecord(DATA_KEY, bad.place as RecordPlace, bad.sealed as string)).toThrow();
    }

    const kdf = [
      { kdf: KDF, ok: true },
      { kdf: { ...KDF, N: 2 ** 16 }, ok: true },
      { kdf: { ...KDF, N: 2 ** 20, r: 1 }, ok: true },
      { kdf: { ...KDF, N: 2 ** 21 }, ok: false },
      { kdf: { ...KDF, N: 2 ** 20, r: 2 }, ok: false },
      { kdf: { ...KDF, N: 1000 }, ok: false },
      { kdf: { ...KDF, N: 512 }, ok: false },
      { kdf: { ...KDF, r: 0 }, ok: false },
      { kdf: { ...KDF, r: 33 }, ok: false },
      { kdf: { ...KDF, p: 17 }, ok: false },
      { kdf: { ...KDF, p: 1.5 }, ok: false },
      { kdf: { ...KDF, salt: 'short' }, ok: false },
      { kdf: { ...KDF, salt: 'x'.repeat(129) }, ok: false },
      { kdf: { ...KDF, name: 'pbkdf2' }, ok: false },
    ];
    for (const c of kdf) expect(isKdfWithinBounds(c.kdf as VaultKdfParams)).toBe(c.ok);

    const examples = {
      description:
        'End-to-end sealed sync (E48) as the phone core reads and writes it (E182). Written by apps/desktop/src/main/account/syncVectors.test.ts from fixed salts and IVs, each opened by the desktop key ring first.',
      scopeId: SCOPE,
      keyVersion: VERSION,
      dataKey: b64(DATA_KEY),
      passphrase: PASSPHRASE,
      recoveryPhrase: phrase,
      sloppyRecoveryPhrase: sloppy,
      legacyRecoveryKey: legacy,
      legacyRecoveryKeyTyped: legacyTyped,
      envelope,
      phraseEnvelope,
      records,
      refused,
      kdf,
    };
    await expect(`${JSON.stringify(examples, null, 1)}\n`).toMatchFileSnapshot(VECTORS);
  });
});
