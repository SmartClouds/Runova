import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  groupOtpCode,
  hotpCode,
  isOtpMigration,
  keepHigherOtpCounter,
  OTP_LIMITS,
  type OtpAlgorithm,
  type OtpParams,
  otpCode,
  otpErrorText,
  readOtp,
  readOtpMigration,
  writeOtpLink,
} from './otp.js';

const here = dirname(fileURLToPath(import.meta.url));
const vectors = JSON.parse(
  readFileSync(join(here, '..', '..', '..', 'protocol', 'test-vectors', 'otp-v1.json'), 'utf8'),
) as {
  limits: typeof OTP_LIMITS;
  totp: {
    secret: string;
    algorithm: OtpAlgorithm;
    digits: number;
    period: number;
    nowMs: number;
    code: string;
    next: string;
    validUntilMs: number;
  }[];
  hotp: {
    secret: string;
    algorithm: OtpAlgorithm;
    digits: number;
    counter: string;
    code: string;
  }[];
  parse: { input: string; note: string; otp?: OtpParams; error?: string }[];
  build: { otp: OtpParams; uri: string }[];
  group: { code: string; shown: string }[];
  migration: {
    input: string;
    note: string;
    entries?: OtpParams[];
    skipped?: number;
    error?: string;
  }[];
};

const totp = (fields: Partial<OtpParams>): OtpParams => ({
  type: 'totp',
  issuer: '',
  account: '',
  secret: 'JBSWY3DPEHPK3PXP',
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
  counter: '0',
  ...fields,
});

describe('otp vectors (otp-v1.json, shared with the phone core)', () => {
  it('uses the same limits as the file', () => {
    expect(OTP_LIMITS).toEqual(vectors.limits);
  });

  it.each(vectors.totp)('TOTP $algorithm $digits digits every $period s at $nowMs', async (v) => {
    const shown = await otpCode(
      totp({ secret: v.secret, algorithm: v.algorithm, digits: v.digits, period: v.period }),
      v.nowMs,
    );
    expect(shown).toEqual({
      code: v.code,
      next: v.next,
      period: v.period,
      validUntil: v.validUntilMs,
    });
  });

  it.each(vectors.hotp)('HOTP $algorithm counter $counter', async (v) => {
    const shown = await otpCode(
      totp({
        type: 'hotp',
        secret: v.secret,
        algorithm: v.algorithm,
        digits: v.digits,
        counter: v.counter,
      }),
      0,
    );
    expect(shown.code).toBe(v.code);
    expect(shown.validUntil).toBeNull();
  });

  it.each(vectors.parse)('reads "$note"', (v) => {
    const read = readOtp(v.input);
    if (v.error) expect(read).toEqual({ ok: false, error: v.error });
    else expect(read).toEqual({ ok: true, otp: v.otp });
  });

  it.each(vectors.build)('writes $uri', (v) => {
    expect(writeOtpLink(v.otp)).toBe(v.uri);
    expect(readOtp(v.uri)).toEqual({ ok: true, otp: v.otp });
  });

  it.each(vectors.group)('shows $code as "$shown"', (v) => {
    expect(groupOtpCode(v.code)).toBe(v.shown);
  });

  it.each(vectors.migration)('reads the export "$note"', (v) => {
    expect(isOtpMigration(v.input)).toBe(true);
    const read = readOtpMigration(v.input);
    if (v.error) expect(read).toEqual({ ok: false, error: v.error });
    else expect(read).toEqual({ ok: true, entries: v.entries, skipped: v.skipped });
  });
});

describe('otp codes', () => {
  it('gives the next HOTP code, and none past the last counter', async () => {
    const first = await otpCode(totp({ type: 'hotp', counter: '41' }), 0);
    const second = await otpCode(totp({ type: 'hotp', counter: '42' }), 0);
    expect(first.next).toBe(second.code);
    const last = await otpCode(totp({ type: 'hotp', counter: '18446744073709551615' }), 0);
    expect(last.next).toBeNull();
  });

  it('treats a clock before 1970 as 1970', async () => {
    expect(await otpCode(totp({}), -5_000)).toEqual(await otpCode(totp({}), 0));
  });

  it('agrees with node:crypto for random keys, times and settings', async () => {
    const algorithms: OtpAlgorithm[] = ['SHA1', 'SHA256', 'SHA512'];
    let seed = 7;
    const next = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed;
    };
    for (let i = 0; i < 200; i++) {
      const key = Buffer.from(Array.from({ length: 10 + (next() % 119) }, () => next() % 256));
      const algorithm = algorithms[next() % 3] as OtpAlgorithm;
      const digits = 6 + (next() % 3);
      const counter = BigInt(next()) * BigInt(next());
      const message = Buffer.alloc(8);
      message.writeBigUInt64BE(counter);
      const mac = createHmac(algorithm.toLowerCase(), key).update(message).digest();
      const offset = (mac[mac.length - 1] as number) & 15;
      const value = mac.readUInt32BE(offset) & 0x7fffffff;
      const want = String(value % 10 ** digits).padStart(digits, '0');
      expect(await hotpCode(new Uint8Array(key), counter, algorithm, digits)).toBe(want);
    }
  });
});

describe('otp links', () => {
  it('reads back every link it writes, whatever the names hold', () => {
    const names = [
      '',
      'a',
      'Big Bank',
      'a:b',
      'x/y?z&w=v#f',
      'Café ☕',
      '100% sure',
      "it's (fine)*!",
    ];
    for (const issuer of names) {
      for (const account of names) {
        for (const type of ['totp', 'hotp'] as const) {
          const otp = totp({
            type,
            issuer,
            account,
            algorithm: 'SHA256',
            digits: 8,
            period: type === 'totp' ? 45 : 30,
            counter: type === 'hotp' ? '9007199254740993' : '0',
          });
          expect(readOtp(writeOtpLink(otp))).toEqual({ ok: true, otp });
        }
      }
    }
  });

  it('never throws on junk, and never takes too long', () => {
    let seed = 3;
    const next = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed;
    };
    const pieces = [
      'otpauth://',
      'totp',
      'hotp',
      '/',
      '?',
      '&',
      '=',
      '%',
      '%E2',
      ':',
      'secret',
      'JBSW',
      '#',
      '+',
      ' ',
      '\u202e',
      'digits',
      '9',
      'counter',
    ];
    const started = Date.now();
    for (let i = 0; i < 3000; i++) {
      const text = Array.from({ length: next() % 30 }, () => pieces[next() % pieces.length]).join(
        '',
      );
      expect(() => readOtp(text)).not.toThrow();
      expect(() => readOtpMigration(`otpauth-migration://offline?data=${text}`)).not.toThrow();
    }
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('keeps the higher HOTP counter when two copies meet', () => {
    const merge = (
      vectors as unknown as {
        merge: { note: string; local: string; incoming: string; result: string }[];
      }
    ).merge;
    expect(merge.length).toBeGreaterThan(0);
    for (const c of merge) expect(keepHigherOtpCounter(c.local, c.incoming), c.note).toBe(c.result);
  });

  it('tells a migration export apart from a link', () => {
    expect(isOtpMigration('otpauth-migration://offline?data=AA')).toBe(true);
    expect(isOtpMigration('  OTPAUTH-MIGRATION://offline?data=AA')).toBe(true);
    expect(isOtpMigration('otpauth://totp/x?secret=JBSWY3DPEHPK3PXP')).toBe(false);
  });

  it('has plain words for every refusal', () => {
    const errors = new Set(
      [...vectors.parse, ...vectors.migration].flatMap((v) => (v.error ? [v.error] : [])),
    );
    for (const error of errors) {
      const text = otpErrorText(error as Parameters<typeof otpErrorText>[0]);
      expect(text).toMatch(/^[A-Z].*\.$/);
      expect(text).not.toMatch(/otpauth|base32|protobuf|\u2014/);
    }
  });
});
