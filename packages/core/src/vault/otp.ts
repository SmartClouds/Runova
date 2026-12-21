/**
 * One-time codes (E181): RFC 4226 (HOTP) and RFC 6238 (TOTP), `otpauth://` links, and Google
 * Authenticator's export. A vault login keeps a code as an `otpauth://` link in `totpSecret`; a bare
 * base32 key means the usual SHA-1, 6 digits and 30 seconds.
 *
 * `packages/protocol/test-vectors/otp-v1.json` pins every rule here, and the phone core
 * (`apps/mobile/core/crates/otp`) replays the same file. Reading is strict and bounded, because a
 * link comes from a QR code anyone can print: anything outside the limits is refused with a reason,
 * never thrown and never cut down to fit.
 *
 * Codes use Web Crypto, so this runs in Node and in a renderer alike.
 */

export type OtpType = 'totp' | 'hotp';
export type OtpAlgorithm = 'SHA1' | 'SHA256' | 'SHA512';

export interface OtpParams {
  type: OtpType;
  issuer: string;
  account: string;
  /** Base32, upper case, no padding: the decoded key written again. */
  secret: string;
  algorithm: OtpAlgorithm;
  digits: number;
  /** Seconds a TOTP code lasts. 30 for HOTP, where it means nothing. */
  period: number;
  /** HOTP's counter as decimal text: it is 64 bits, more than a number holds. "0" for TOTP. */
  counter: string;
}

export type OtpError =
  | 'not-otpauth'
  | 'too-long'
  | 'bad-type'
  | 'bad-link'
  | 'bad-secret'
  | 'secret-too-short'
  | 'secret-too-long'
  | 'bad-algorithm'
  | 'bad-digits'
  | 'bad-period'
  | 'bad-counter'
  | 'label-too-long'
  | 'bad-migration';

export type OtpRead = { ok: true; otp: OtpParams } | { ok: false; error: OtpError };

export type OtpMigrationRead =
  | { ok: true; entries: OtpParams[]; skipped: number }
  | { ok: false; error: OtpError };

export interface OtpShown {
  code: string;
  /** The code after this one, or null after HOTP's last counter. */
  next: string | null;
  period: number;
  /** When a TOTP code stops being good, in ms since 1970. Null for HOTP. */
  validUntil: number | null;
}

export const OTP_LIMITS = {
  linkChars: 4096,
  migrationChars: 131_072,
  migrationBytes: 65_536,
  migrationEntries: 500,
  labelChars: 200,
  keyBytesMin: 10,
  keyBytesMax: 128,
  periodMax: 300,
} as const;

const MAX_COUNTER = 2n ** 64n - 1n;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ALGORITHMS: readonly OtpAlgorithm[] = ['SHA1', 'SHA256', 'SHA512'];
const LINK_PREFIX = 'otpauth://';
const MIGRATION_PREFIX = 'otpauth-migration://';

const DEFAULTS: Omit<OtpParams, 'type' | 'issuer' | 'account' | 'secret'> = {
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
  counter: '0',
};

class Refused extends Error {
  constructor(readonly reason: OtpError) {
    super(reason);
  }
}

// --- base32 -----------------------------------------------------------------------------------

function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let text = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      text += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) text += BASE32[(value << (5 - bits)) & 31];
  return text;
}

/**
 * Spaces and dashes are taken out, case is ignored, and padding may only end the key. The key is
 * checked before it is upper-cased: Unicode upper-casing turns `ı` into `I` and `ß` into `SS`,
 * which the phone core (ASCII only) would refuse.
 */
function decodeKey(raw: string): Uint8Array {
  const stripped = raw.replace(/[ \t-]/g, '').replace(/=+$/, '');
  if (!stripped || !/^[A-Za-z2-7]+$/.test(stripped)) throw new Refused('bad-secret');
  const clean = stripped.toUpperCase();
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of clean) {
    value = (value << 5) | BASE32.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  if (bytes.length < OTP_LIMITS.keyBytesMin) throw new Refused('secret-too-short');
  if (bytes.length > OTP_LIMITS.keyBytesMax) throw new Refused('secret-too-long');
  return Uint8Array.from(bytes);
}

/** The key's bytes, for computing codes. Throws on a key `readOtp` would refuse. */
export function otpKeyBytes(secret: string): Uint8Array {
  return decodeKey(secret);
}

// --- names ------------------------------------------------------------------------------------

/**
 * Characters that draw nothing, or change the direction of what follows, are taken out of names:
 * control characters, soft hyphens, joiners and zero-width marks, direction marks and overrides,
 * line and paragraph separators, invisible operators, blank fillers and tag characters. A QR code
 * could otherwise show one site's name while holding another's, or hide characters. The phone
 * core (crates/otp) takes out exactly the same list.
 */
const HIDDEN =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it takes out.
  // biome-ignore lint/suspicious/noMisleadingCharacterClass: each mark is taken out on its own.
  /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}]/gu;

function cleanName(name: string): string {
  const clean = name.replace(HIDDEN, '').trim();
  if ([...clean].length > OTP_LIMITS.labelChars) throw new Refused('label-too-long');
  return clean;
}

/** Who issued the code and for which account, from a label (`Issuer:account`) and an issuer. */
function names(label: string, issuer: string): { issuer: string; account: string } {
  let account = label;
  let fromLabel = '';
  if (issuer && label.startsWith(`${issuer}:`)) {
    account = label.slice(issuer.length + 1);
  } else {
    const colon = label.indexOf(':');
    if (colon >= 0) {
      fromLabel = label.slice(0, colon);
      account = label.slice(colon + 1);
    }
  }
  return { issuer: cleanName(issuer || fromLabel), account: cleanName(account) };
}

// --- links ------------------------------------------------------------------------------------

function percentDecode(text: string, plusIsSpace: boolean): string {
  try {
    return decodeURIComponent(plusIsSpace ? text.replace(/\+/g, ' ') : text);
  } catch {
    throw new Refused('bad-link');
  }
}

function percentEncode(text: string): string {
  return encodeURIComponent(text).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function codePoints(text: string): number {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

function startsWithFold(text: string, prefix: string): boolean {
  return text.slice(0, prefix.length).toLowerCase() === prefix;
}

/** The part before `?` and the decoded parameters after it; the first of a repeated name wins. */
function splitLink(rest: string): { head: string; params: Map<string, string> } {
  const hash = rest.indexOf('#');
  const body = hash >= 0 ? rest.slice(0, hash) : rest;
  const question = body.indexOf('?');
  const head = question >= 0 ? body.slice(0, question) : body;
  const params = new Map<string, string>();
  if (question >= 0) {
    for (const piece of body.slice(question + 1).split('&')) {
      if (!piece) continue;
      const equals = piece.indexOf('=');
      const name = percentDecode(equals >= 0 ? piece.slice(0, equals) : piece, true).toLowerCase();
      const value = percentDecode(equals >= 0 ? piece.slice(equals + 1) : '', true);
      if (!params.has(name)) params.set(name, value);
    }
  }
  return { head, params };
}

function readAlgorithm(value: string | undefined): OtpAlgorithm {
  if (value === undefined) return DEFAULTS.algorithm;
  const upper = value.toUpperCase();
  const found = ALGORITHMS.find((a) => a === upper);
  if (!found) throw new Refused('bad-algorithm');
  return found;
}

function readWhole(value: string, maxDigits: number, min: number, max: number, error: OtpError) {
  if (!new RegExp(`^[0-9]{1,${maxDigits}}$`).test(value)) throw new Refused(error);
  const number = Number(value);
  if (number < min || number > max) throw new Refused(error);
  return number;
}

function readCounter(value: string | undefined): string {
  if (value === undefined) return '0';
  if (!/^[0-9]{1,20}$/.test(value)) throw new Refused('bad-counter');
  const counter = BigInt(value);
  if (counter > MAX_COUNTER) throw new Refused('bad-counter');
  return counter.toString();
}

function readLink(text: string): OtpParams {
  if (codePoints(text) > OTP_LIMITS.linkChars) throw new Refused('too-long');
  const { head, params } = splitLink(text.slice(LINK_PREFIX.length));
  const slash = head.indexOf('/');
  const type = (slash >= 0 ? head.slice(0, slash) : head).toLowerCase();
  if (type !== 'totp' && type !== 'hotp') throw new Refused('bad-type');
  const label = percentDecode(slash >= 0 ? head.slice(slash + 1) : '', false);
  const secret = params.get('secret');
  if (secret === undefined) throw new Refused('bad-secret');
  const key = decodeKey(secret);
  const algorithm = readAlgorithm(params.get('algorithm'));
  const digitsText = params.get('digits');
  const digits =
    digitsText === undefined ? DEFAULTS.digits : readWhole(digitsText, 2, 6, 8, 'bad-digits');
  const periodText = params.get('period');
  const period =
    type === 'totp' && periodText !== undefined
      ? readWhole(periodText, 3, 1, OTP_LIMITS.periodMax, 'bad-period')
      : DEFAULTS.period;
  const counter = type === 'hotp' ? readCounter(params.get('counter')) : '0';
  return {
    type,
    ...names(label, params.get('issuer') ?? ''),
    secret: encodeBase32(key),
    algorithm,
    digits,
    period,
    counter,
  };
}

/**
 * An `otpauth://` link, or a bare base32 key (spaces and dashes allowed) with the usual settings.
 * Anything else, a web link included, is `not-otpauth` and is never opened.
 */
export function readOtp(text: string): OtpRead {
  try {
    const trimmed = text.trim();
    if (startsWithFold(trimmed, LINK_PREFIX)) return { ok: true, otp: readLink(trimmed) };
    const compact = trimmed.replace(/[ \t-]/g, '');
    if (!/^[A-Za-z2-7]+=*$/.test(compact)) return { ok: false, error: 'not-otpauth' };
    if (compact.length > OTP_LIMITS.linkChars) return { ok: false, error: 'too-long' };
    return {
      ok: true,
      otp: {
        type: 'totp',
        issuer: '',
        account: '',
        secret: encodeBase32(decodeKey(compact)),
        ...DEFAULTS,
      },
    };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, error: error.reason };
    throw error;
  }
}

/** The canonical link: every setting written out, so any authenticator reads it the same. */
export function writeOtpLink(otp: OtpParams): string {
  // With no issuer, an account holding a colon gets an empty issuer before it, or it would be
  // read back as `issuer:account`.
  const label =
    otp.issuer || otp.account.includes(':')
      ? `${percentEncode(otp.issuer)}:${percentEncode(otp.account)}`
      : percentEncode(otp.account);
  const query = [`secret=${otp.secret}`];
  if (otp.issuer) query.push(`issuer=${percentEncode(otp.issuer)}`);
  query.push(`algorithm=${otp.algorithm}`, `digits=${otp.digits}`);
  query.push(otp.type === 'totp' ? `period=${otp.period}` : `counter=${otp.counter}`);
  return `${LINK_PREFIX}${otp.type}/${label}?${query.join('&')}`;
}

// --- Google Authenticator's export ------------------------------------------------------------

export function isOtpMigration(text: string): boolean {
  return startsWithFold(text.trim(), MIGRATION_PREFIX);
}

class Reader {
  private at = 0;
  constructor(private readonly bytes: Uint8Array) {}

  get done(): boolean {
    return this.at >= this.bytes.length;
  }

  varint(): bigint {
    let value = 0n;
    for (let i = 0; i < 10; i++) {
      if (this.at >= this.bytes.length) throw new Refused('bad-migration');
      const byte = this.bytes[this.at++] as number;
      value |= BigInt(byte & 0x7f) << BigInt(7 * i);
      if (!(byte & 0x80)) {
        if (value > MAX_COUNTER) throw new Refused('bad-migration');
        return value;
      }
    }
    throw new Refused('bad-migration');
  }

  take(length: bigint): Uint8Array {
    if (length > BigInt(this.bytes.length - this.at)) throw new Refused('bad-migration');
    const start = this.at;
    this.at += Number(length);
    return this.bytes.subarray(start, this.at);
  }

  /** The next field: its number, wire type, and its value (a number or bytes). */
  field(): { number: bigint; wire: number; value: bigint | Uint8Array | null } {
    const tag = this.varint();
    const number = tag >> 3n;
    const wire = Number(tag & 7n);
    if (number === 0n) throw new Refused('bad-migration');
    switch (wire) {
      case 0:
        return { number, wire, value: this.varint() };
      case 1:
        this.take(8n);
        return { number, wire, value: null };
      case 2:
        return { number, wire, value: this.take(this.varint()) };
      case 5:
        this.take(4n);
        return { number, wire, value: null };
      default:
        throw new Refused('bad-migration');
    }
  }
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** One code of the export, or null for one Runova can't use (it is counted as skipped). */
function migrationEntry(bytes: Uint8Array): OtpParams | null {
  try {
    const reader = new Reader(bytes);
    let secret: Uint8Array | null = null;
    let name = '';
    let issuer = '';
    let algorithm = 0n;
    let digits = 0n;
    let type = 0n;
    let counter = 0n;
    while (!reader.done) {
      const { number, value } = reader.field();
      const bytesValue = value instanceof Uint8Array ? value : null;
      const intValue = typeof value === 'bigint' ? value : null;
      if (number === 1n && bytesValue) secret = bytesValue;
      else if (number === 2n && bytesValue) name = utf8.decode(bytesValue);
      else if (number === 3n && bytesValue) issuer = utf8.decode(bytesValue);
      else if (number === 4n && intValue !== null) algorithm = intValue;
      else if (number === 5n && intValue !== null) digits = intValue;
      else if (number === 6n && intValue !== null) type = intValue;
      else if (number === 7n && intValue !== null) counter = intValue;
      else if (number <= 7n) return null;
    }
    if (!secret) return null;
    if (secret.length < OTP_LIMITS.keyBytesMin || secret.length > OTP_LIMITS.keyBytesMax)
      return null;
    const algorithmName = (
      { 0: 'SHA1', 1: 'SHA1', 2: 'SHA256', 3: 'SHA512' } as Record<string, OtpAlgorithm>
    )[algorithm.toString()];
    const digitCount = ({ 0: 6, 1: 6, 2: 8 } as Record<string, number>)[digits.toString()];
    const otpType = ({ 0: 'totp', 1: 'hotp', 2: 'totp' } as Record<string, OtpType>)[
      type.toString()
    ];
    if (!algorithmName || !digitCount || !otpType) return null;
    return {
      type: otpType,
      ...names(name, issuer),
      secret: encodeBase32(secret),
      algorithm: algorithmName,
      digits: digitCount,
      period: DEFAULTS.period,
      counter: otpType === 'hotp' ? counter.toString() : '0',
    };
  } catch {
    return null;
  }
}

function decodeBase64(text: string): Uint8Array {
  const clean = text.replace(/ /g, '+').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]*$/.test(clean) || clean.length % 4 === 1) throw new Refused('bad-migration');
  if (Math.floor((clean.length * 3) / 4) > OTP_LIMITS.migrationBytes) throw new Refused('too-long');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

/** Google Authenticator's "Transfer accounts" code. Codes Runova can't use are counted as skipped. */
export function readOtpMigration(text: string): OtpMigrationRead {
  try {
    const trimmed = text.trim();
    if (!startsWithFold(trimmed, MIGRATION_PREFIX)) return { ok: false, error: 'bad-migration' };
    if (codePoints(trimmed) > OTP_LIMITS.migrationChars) return { ok: false, error: 'too-long' };
    let link: ReturnType<typeof splitLink>;
    try {
      link = splitLink(trimmed.slice(MIGRATION_PREFIX.length));
    } catch {
      return { ok: false, error: 'bad-migration' };
    }
    if (link.head.toLowerCase() !== 'offline') return { ok: false, error: 'bad-migration' };
    const data = link.params.get('data');
    if (!data) return { ok: false, error: 'bad-migration' };
    const reader = new Reader(decodeBase64(data));
    const entries: OtpParams[] = [];
    let found = 0;
    let skipped = 0;
    while (!reader.done) {
      const { number, value } = reader.field();
      if (number !== 1n || !(value instanceof Uint8Array)) continue;
      found++;
      if (found > OTP_LIMITS.migrationEntries) return { ok: false, error: 'bad-migration' };
      const entry = migrationEntry(value);
      if (entry) entries.push(entry);
      else skipped++;
    }
    return { ok: true, entries, skipped };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, error: error.reason };
    throw error;
  }
}

// --- codes ------------------------------------------------------------------------------------

const HASHES: Record<OtpAlgorithm, string> = {
  SHA1: 'SHA-1',
  SHA256: 'SHA-256',
  SHA512: 'SHA-512',
};

/** RFC 4226: HMAC of the 64-bit counter, cut down to `digits` digits. */
export async function hotpCode(
  key: Uint8Array,
  counter: bigint,
  algorithm: OtpAlgorithm,
  digits: number,
): Promise<string> {
  const subtle = globalThis.crypto.subtle;
  const hmacKey = await subtle.importKey(
    'raw',
    key.slice(),
    { name: 'HMAC', hash: HASHES[algorithm] },
    false,
    ['sign'],
  );
  const message = new DataView(new ArrayBuffer(8));
  message.setBigUint64(0, counter);
  const mac = new Uint8Array(await subtle.sign('HMAC', hmacKey, message.buffer));
  const offset = (mac[mac.length - 1] as number) & 15;
  const value =
    (((mac[offset] as number) & 0x7f) << 24) |
    ((mac[offset + 1] as number) << 16) |
    ((mac[offset + 2] as number) << 8) |
    (mac[offset + 3] as number);
  return String(value % 10 ** digits).padStart(digits, '0');
}

/** The code to show now, the next one, and when this one stops being good. */
export async function otpCode(otp: OtpParams, nowMs: number): Promise<OtpShown> {
  const key = otpKeyBytes(otp.secret);
  if (otp.type === 'hotp') {
    const counter = BigInt(otp.counter);
    return {
      code: await hotpCode(key, counter, otp.algorithm, otp.digits),
      next:
        counter < MAX_COUNTER ? await hotpCode(key, counter + 1n, otp.algorithm, otp.digits) : null,
      period: otp.period,
      validUntil: null,
    };
  }
  // A period below 1 never comes out of readOtp; the phone core treats it as 1 as well.
  const period = Math.max(1, otp.period);
  const step = Math.floor(Math.floor(Math.max(0, nowMs) / 1000) / period);
  return {
    code: await hotpCode(key, BigInt(step), otp.algorithm, otp.digits),
    next: await hotpCode(key, BigInt(step + 1), otp.algorithm, otp.digits),
    period: otp.period,
    validUntil: (step + 1) * period * 1000,
  };
}

/**
 * What to keep when a synced copy of an entry arrives (E181). An HOTP counter only ever goes up,
 * or codes already used would work again, so when both copies hold the same key and settings the
 * higher counter is kept. Anything else (a new key, a time-based code, nothing readable) is taken
 * as it arrived. The phone core does the same, pinned by the `merge` vectors.
 */
export function keepHigherOtpCounter(local: string, incoming: string): string {
  const here = readOtp(local);
  const there = readOtp(incoming);
  if (!here.ok || !there.ok) return incoming;
  const a = here.otp;
  const b = there.otp;
  const same =
    a.type === 'hotp' &&
    b.type === 'hotp' &&
    a.secret === b.secret &&
    a.algorithm === b.algorithm &&
    a.digits === b.digits;
  if (!same || BigInt(a.counter) <= BigInt(b.counter)) return incoming;
  return writeOtpLink({ ...b, counter: a.counter });
}

/** `123 456`, `123 4567`, `1234 5678`: easier to read out and type. */
export function groupOtpCode(code: string): string {
  if (code.length === 6 || code.length === 7) return `${code.slice(0, 3)} ${code.slice(3)}`;
  if (code.length === 8) return `${code.slice(0, 4)} ${code.slice(4)}`;
  return code;
}

const ERROR_TEXT: Record<OtpError, string> = {
  'not-otpauth': "That isn't an authenticator code or key.",
  'too-long': "That's too long to be an authenticator code.",
  'bad-type': 'Runova reads time-based and counter-based codes only.',
  'bad-link': 'The link is damaged.',
  'bad-secret': "The key is missing or has characters a key can't have.",
  'secret-too-short': 'The key is too short to be safe.',
  'secret-too-long': 'The key is too long.',
  'bad-algorithm': 'Runova reads SHA-1, SHA-256 and SHA-512 codes only.',
  'bad-digits': 'A code has 6 to 8 digits.',
  'bad-period': 'A code lasts from 1 to 300 seconds.',
  'bad-counter': "The counter isn't a number Runova can use.",
  'label-too-long': 'The name is longer than 200 characters.',
  'bad-migration': 'That export code is damaged or from another app.',
};

export function otpErrorText(error: OtpError): string {
  return ERROR_TEXT[error];
}
