// Writes packages/protocol/test-vectors/otp-v1.json:
//   node packages/protocol/scripts/otp-vectors.mjs packages/protocol/test-vectors/otp-v1.json
// Codes come from node:crypto's HMAC and are
// checked against the RFC 4226 and RFC 6238 tables before anything is written.
import { createHmac } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const out = process.argv[2];
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function b32(bytes) {
  let bits = 0;
  let value = 0;
  let text = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      text += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) text += ALPHABET[(value << (5 - bits)) & 31];
  return text;
}

const hashName = { SHA1: 'sha1', SHA256: 'sha256', SHA512: 'sha512' };
const code = (key, counter, alg, digits) =>
  (() => {
    const msg = Buffer.alloc(8);
    msg.writeBigUInt64BE(BigInt(counter));
    const mac = createHmac(hashName[alg], key).update(msg).digest();
    const offset = mac[mac.length - 1] & 15;
    const bin =
      ((mac[offset] & 0x7f) << 24) |
      (mac[offset + 1] << 16) |
      (mac[offset + 2] << 8) |
      mac[offset + 3];
    return String(bin % 10 ** digits).padStart(digits, '0');
  })();

const seeds = {
  SHA1: Buffer.from('12345678901234567890'),
  SHA256: Buffer.from('12345678901234567890123456789012'),
  SHA512: Buffer.from('1234567890123456789012345678901234567890123456789012345678901234'),
};

// RFC 4226, appendix D.
const rfc4226 = [
  '755224',
  '287082',
  '359152',
  '969429',
  '338314',
  '254676',
  '287922',
  '162583',
  '399871',
  '520489',
];
rfc4226.forEach((want, counter) => {
  const got = code(seeds.SHA1, counter, 'SHA1', 6);
  if (got !== want) throw new Error(`RFC 4226 counter ${counter}: ${got} != ${want}`);
});

// RFC 6238, appendix B.
const rfc6238 = [
  [59, '94287082', '46119246', '90693936'],
  [1111111109, '07081804', '68084774', '25091201'],
  [1111111111, '14050471', '67062674', '99943326'],
  [1234567890, '89005924', '91819424', '93441116'],
  [2000000000, '69279037', '90698825', '38618901'],
  [20000000000, '65353130', '77737706', '47863826'],
];
for (const [time, ...wants] of rfc6238) {
  ['SHA1', 'SHA256', 'SHA512'].forEach((alg, i) => {
    const got = code(seeds[alg], Math.floor(time / 30), alg, 8);
    if (got !== wants[i]) throw new Error(`RFC 6238 ${alg} at ${time}: ${got} != ${wants[i]}`);
  });
}

const totp = [];
for (const [time] of rfc6238) {
  for (const alg of ['SHA1', 'SHA256', 'SHA512']) {
    for (const digits of [6, 7, 8]) {
      for (const period of [30, 60]) {
        const counter = Math.floor(time / period);
        totp.push({
          secret: b32(seeds[alg]),
          algorithm: alg,
          digits,
          period,
          nowMs: time * 1000 + 250,
          code: code(seeds[alg], counter, alg, digits),
          next: code(seeds[alg], counter + 1, alg, digits),
          validUntilMs: (counter + 1) * period * 1000,
        });
      }
    }
  }
}
// A short period and a key that is not a whole number of base32 characters.
const odd = Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07]);
totp.push({
  secret: b32(odd),
  algorithm: 'SHA1',
  digits: 6,
  period: 1,
  nowMs: 1766300000999,
  code: code(odd, 1766300000, 'SHA1', 6),
  next: code(odd, 1766300001, 'SHA1', 6),
  validUntilMs: 1766300001000,
});

const hotpCases = rfc4226.map((want, counter) => ({
  secret: b32(seeds.SHA1),
  algorithm: 'SHA1',
  digits: 6,
  counter: String(counter),
  code: want,
}));
// The counter is 64 bits; the top one must not be lost (a JavaScript number would lose it).
for (const counter of ['9007199254740993', '18446744073709551615']) {
  for (const alg of ['SHA1', 'SHA256']) {
    hotpCases.push({
      secret: b32(seeds[alg]),
      algorithm: alg,
      digits: 8,
      counter,
      code: code(seeds[alg], counter, alg, 8),
    });
  }
}

const S = 'JBSWY3DPEHPK3PXP'; // "Hello!\xde\xad\xbe\xef", 10 bytes
const base = {
  type: 'totp',
  issuer: '',
  account: '',
  secret: S,
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
  counter: '0',
};
const ok = (input, fields, note) => ({ input, note, otp: { ...base, ...fields } });
const bad = (input, error, note) => ({ input, note, error });

const long = (n, ch = 'a') => ch.repeat(n);
const parse = [
  ok(
    `otpauth://totp/Example:alice@example.com?secret=${S}&issuer=Example`,
    { issuer: 'Example', account: 'alice@example.com' },
    'the usual link',
  ),
  ok(
    `otpauth://totp/alice@example.com?secret=${S}`,
    { account: 'alice@example.com' },
    'no issuer anywhere',
  ),
  ok(
    `otpauth://totp/ACME%20Co:john.doe@email.com?secret=${S}&issuer=ACME%20Co&algorithm=SHA1&digits=6&period=30`,
    { issuer: 'ACME Co', account: 'john.doe@email.com' },
    'Google key URI example',
  ),
  ok(
    `otpauth://totp/ACME%20Co%3Ajohn?secret=${S}`,
    { issuer: 'ACME Co', account: 'john' },
    'encoded colon in the label',
  ),
  ok(
    `otpauth://totp/Example:%20alice?secret=${S}`,
    { issuer: 'Example', account: 'alice' },
    'space after the colon is trimmed',
  ),
  ok(
    `otpauth://totp/Old:alice?secret=${S}&issuer=New`,
    { issuer: 'New', account: 'alice' },
    'the issuer parameter wins over the label',
  ),
  ok(
    `otpauth://totp/a%3Ab:carol?secret=${S}&issuer=a%3Ab`,
    { issuer: 'a:b', account: 'carol' },
    'an issuer with a colon in it',
  ),
  ok(
    `otpauth://totp/Big+Bank:dave?secret=${S}&issuer=Big+Bank`,
    { issuer: 'Big Bank', account: 'dave' },
    'plus is a space in the query, kept in the path',
  ),
  ok(
    `OTPAUTH://TOTP/x?SECRET=${S.toLowerCase()}`,
    { account: 'x' },
    'scheme, type, names and key in any case',
  ),
  ok(
    `otpauth://totp/x?secret=JBSW%20Y3DP-EHPK3PXP====`,
    { account: 'x' },
    'spaces, dashes and padding in the key',
  ),
  ok(`  otpauth://totp/x?secret=${S}#fragment  `, { account: 'x' }, 'outer spaces and a fragment'),
  ok(
    `otpauth://totp/x?secret=${S}&secret=AAAAAAAAAAAAAAAA`,
    { account: 'x' },
    'the first of a repeated parameter wins',
  ),
  ok(
    `otpauth://totp/x?secret=${S}&image=https%3A%2F%2Fexample.com%2Fa.png&color=red`,
    { account: 'x' },
    'unknown parameters are ignored',
  ),
  ok(
    `otpauth://totp/x?secret=${S}&algorithm=sha256&digits=8&period=60`,
    { account: 'x', algorithm: 'SHA256', digits: 8, period: 60 },
    'other settings',
  ),
  ok(
    `otpauth://totp/x?secret=${S}&algorithm=SHA512&digits=7&period=1`,
    { account: 'x', algorithm: 'SHA512', digits: 7, period: 1 },
    'the smallest period',
  ),
  ok(
    `otpauth://totp/x?secret=${S}&period=300`,
    { account: 'x', period: 300 },
    'the largest period',
  ),
  ok(
    `otpauth://hotp/Bank:erin?secret=${S}&issuer=Bank&counter=42`,
    { type: 'hotp', issuer: 'Bank', account: 'erin', counter: '42' },
    'an HOTP link',
  ),
  ok(
    `otpauth://hotp/x?secret=${S}`,
    { type: 'hotp', account: 'x' },
    'an HOTP link with no counter starts at 0',
  ),
  ok(
    `otpauth://hotp/x?secret=${S}&counter=18446744073709551615`,
    { type: 'hotp', account: 'x', counter: '18446744073709551615' },
    'the largest counter',
  ),
  ok(`otpauth://totp?secret=${S}&issuer=Solo`, { issuer: 'Solo' }, 'no label at all'),
  ok(
    `otpauth://totp/Ex%E2%80%AEample%00:al%07ice?secret=${S}`,
    { issuer: 'Example', account: 'alice' },
    'control and direction characters are taken out',
  ),
  ok(
    `otpauth://totp/${['%C2%AD', '%CD%8F', '%D8%9C', '%E1%85%9F', '%E1%A0%8E', '%E2%80%A8', '%E2%81%A0', '%E2%81%A4', '%E3%85%A4', '%EF%BE%A0', '%EF%BF%B9', '%F3%A0%80%81', '%F3%A0%81%BF'].join('E')}x:bob?secret=${S}`,
    { issuer: 'EEEEEEEEEEEEx', account: 'bob' },
    'soft hyphens, joiners, fillers, separators, invisible operators and tag characters are taken out',
  ),
  ok(
    `otpauth://totp/Caf%C3%A9:z%C3%BC?secret=${S}`,
    { issuer: 'Café', account: 'zü' },
    'UTF-8 in the label',
  ),
  ok(
    `otpauth://totp/${long(200)}?secret=${S}`,
    { account: long(200) },
    'a label of 200 characters',
  ),
  ok(
    `otpauth://totp/x?secret=${b32(Buffer.alloc(128, 7))}`,
    { account: 'x', secret: b32(Buffer.alloc(128, 7)) },
    'the largest key',
  ),
  ok(
    `otpauth://totp/x?secret=${b32(Buffer.alloc(10, 1))}`,
    { account: 'x', secret: b32(Buffer.alloc(10, 1)) },
    'the smallest key',
  ),
  ok(S, {}, 'a bare key'),
  ok('jbsw y3dp ehpk 3pxp', {}, 'a bare key typed in groups'),

  bad('https://example.com/?secret=JBSWY3DPEHPK3PXP', 'not-otpauth', 'a web link'),
  bad('javascript:alert(1)', 'not-otpauth', 'script'),
  bad('hello world!', 'not-otpauth', 'words'),
  bad('', 'not-otpauth', 'nothing'),
  bad(`otpauth://steam/x?secret=${S}`, 'bad-type', 'an unknown type'),
  bad(`otpauth://totp.evil/x?secret=${S}`, 'bad-type', 'a type with more after it'),
  bad('otpauth://totp/x?issuer=Example', 'bad-secret', 'no key'),
  bad('otpauth://totp/x?secret=', 'bad-secret', 'an empty key'),
  bad('otpauth://totp/x?secret=JBSWY3DPEHPK3PX1', 'bad-secret', 'a 1 is not base32'),
  bad('otpauth://totp/x?secret=JBSW=Y3DPEHPK3PXP', 'bad-secret', 'padding in the middle'),
  bad('otpauth://totp/x?secret=JBSWY3DPEHPK3PX%C4%B1', 'bad-secret', 'a dotless i is not an I'),
  bad('otpauth://totp/x?secret=JBSWY3DPEHPK3PX%C5%BF', 'bad-secret', 'a long s is not an S'),
  bad('otpauth://totp/x?secret=JBSWY3DPEHPK3P%C3%9F', 'bad-secret', 'a sharp s is not SS'),
  bad(`otpauth://totp/x?secret=${b32(Buffer.alloc(9, 1))}`, 'secret-too-short', 'a 9 byte key'),
  bad(`otpauth://totp/x?secret=${b32(Buffer.alloc(129, 1))}`, 'secret-too-long', 'a 129 byte key'),
  bad(`otpauth://totp/x?secret=${S}&algorithm=MD5`, 'bad-algorithm', 'MD5'),
  bad(`otpauth://totp/x?secret=${S}&algorithm=`, 'bad-algorithm', 'an empty algorithm'),
  bad(`otpauth://totp/x?secret=${S}&digits=5`, 'bad-digits', 'too few digits'),
  bad(`otpauth://totp/x?secret=${S}&digits=9`, 'bad-digits', 'too many digits'),
  bad(
    `otpauth://totp/x?secret=${S}&digits=99999999999999999999999`,
    'bad-digits',
    'a huge number of digits',
  ),
  bad(`otpauth://totp/x?secret=${S}&digits=6.0`, 'bad-digits', 'not a whole number'),
  bad(`otpauth://totp/x?secret=${S}&digits=-6`, 'bad-digits', 'a negative number'),
  bad(`otpauth://totp/x?secret=${S}&period=0`, 'bad-period', 'a period of 0'),
  bad(`otpauth://totp/x?secret=${S}&period=301`, 'bad-period', 'a period over 300'),
  bad(`otpauth://totp/x?secret=${S}&period=1e3`, 'bad-period', 'not a plain number'),
  bad(
    `otpauth://hotp/x?secret=${S}&counter=18446744073709551616`,
    'bad-counter',
    'a counter over 64 bits',
  ),
  bad(`otpauth://hotp/x?secret=${S}&counter=-1`, 'bad-counter', 'a negative counter'),
  bad(`otpauth://hotp/x?secret=${S}&counter=0x10`, 'bad-counter', 'a hex counter'),
  bad(`otpauth://totp/x?secret=${S}&issuer=%ZZ`, 'bad-link', 'broken percent escape'),
  bad(`otpauth://totp/%C3%28?secret=${S}`, 'bad-link', 'broken UTF-8'),
  bad(`otpauth://totp/${long(201)}?secret=${S}`, 'label-too-long', 'a label over 200 characters'),
  bad(
    `otpauth://totp/x?secret=${S}&issuer=${long(201)}`,
    'label-too-long',
    'an issuer over 200 characters',
  ),
  bad(`otpauth://totp/x?secret=${S}&pad=${long(4100)}`, 'too-long', 'a link over 4096 characters'),
];

// Canonical links, written by build and read back the same by parse.
const build = [
  {
    otp: { ...base, issuer: 'Example', account: 'alice@example.com' },
    uri: `otpauth://totp/Example:alice%40example.com?secret=${S}&issuer=Example&algorithm=SHA1&digits=6&period=30`,
  },
  {
    otp: { ...base, account: 'bob' },
    uri: `otpauth://totp/bob?secret=${S}&algorithm=SHA1&digits=6&period=30`,
  },
  {
    otp: { ...base, issuer: 'Solo' },
    uri: `otpauth://totp/Solo:?secret=${S}&issuer=Solo&algorithm=SHA1&digits=6&period=30`,
  },
  {
    otp: {
      ...base,
      issuer: 'ACME Co',
      account: 'a b+c/d',
      algorithm: 'SHA512',
      digits: 8,
      period: 60,
    },
    uri: `otpauth://totp/ACME%20Co:a%20b%2Bc%2Fd?secret=${S}&issuer=ACME%20Co&algorithm=SHA512&digits=8&period=60`,
  },
  {
    otp: { ...base, account: 'a:b' },
    uri: `otpauth://totp/:a%3Ab?secret=${S}&algorithm=SHA1&digits=6&period=30`,
  },
  {
    otp: { ...base, issuer: 'a:b', account: 'carol' },
    uri: `otpauth://totp/a%3Ab:carol?secret=${S}&issuer=a%3Ab&algorithm=SHA1&digits=6&period=30`,
  },
  {
    otp: { ...base, type: 'hotp', issuer: 'Café', account: 'zü', counter: '42' },
    uri: `otpauth://hotp/Caf%C3%A9:z%C3%BC?secret=${S}&issuer=Caf%C3%A9&algorithm=SHA1&digits=6&counter=42`,
  },
];

const group = [
  { code: '287082', shown: '287 082' },
  { code: '1234567', shown: '123 4567' },
  { code: '94287082', shown: '9428 7082' },
];

// Google Authenticator's export: a protobuf MigrationPayload, base64 in `data`.
function varint(n) {
  let v = BigInt(n);
  const bytes = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) b |= 0x80;
    bytes.push(b);
  } while (v > 0n);
  return Buffer.from(bytes);
}
const field = (num, wire, body) => Buffer.concat([varint((num << 3) | wire), body]);
const lenField = (num, bytes) => field(num, 2, Buffer.concat([varint(bytes.length), bytes]));
const intField = (num, n) => field(num, 0, varint(n));
function otpParams({ secret, name, issuer, algorithm = 1, digits = 1, type = 2, counter }) {
  const parts = [lenField(1, secret)];
  if (name !== undefined) parts.push(lenField(2, Buffer.from(name)));
  if (issuer !== undefined) parts.push(lenField(3, Buffer.from(issuer)));
  parts.push(intField(4, algorithm), intField(5, digits), intField(6, type));
  if (counter !== undefined) parts.push(intField(7, counter));
  return Buffer.concat(parts);
}
const payload = (entries, extra = Buffer.alloc(0)) =>
  Buffer.concat([
    ...entries.map((e) => lenField(1, otpParams(e))),
    intField(2, 1),
    intField(3, 1),
    intField(4, 0),
    intField(5, 12345),
    extra,
  ]);
const link = (bytes, encode = true) => {
  const b64 = bytes.toString('base64');
  return `otpauth-migration://offline?data=${encode ? encodeURIComponent(b64) : b64}`;
};

const key10 = Buffer.from('Hello!\xde\xad\xbe\xef', 'latin1');
const key20 = seeds.SHA1;
if (b32(key10) !== S) throw new Error('key10 is not S');
const migration = [
  {
    note: 'two codes, one with the issuer in its name',
    input: link(
      payload([
        { secret: key10, name: 'Example:alice@example.com', issuer: 'Example' },
        { secret: key20, name: 'bob', issuer: 'Bank', algorithm: 2, digits: 2 },
      ]),
    ),
    entries: [
      { ...base, issuer: 'Example', account: 'alice@example.com' },
      {
        ...base,
        issuer: 'Bank',
        account: 'bob',
        secret: b32(key20),
        algorithm: 'SHA256',
        digits: 8,
      },
    ],
    skipped: 0,
  },
  {
    note: 'HOTP with a counter, unspecified settings use the defaults, issuer only in the name',
    input: link(
      payload([
        { secret: key20, name: 'Shop:carl', algorithm: 0, digits: 0, type: 1, counter: 7 },
        { secret: key10, name: 'dana', algorithm: 3, type: 0 },
      ]),
    ),
    entries: [
      { ...base, type: 'hotp', issuer: 'Shop', account: 'carl', secret: b32(key20), counter: '7' },
      { ...base, account: 'dana', algorithm: 'SHA512' },
    ],
    skipped: 0,
  },
  {
    note: 'entries Runova can not use are skipped and counted: MD5, a short key, an unknown type',
    input: link(
      payload([
        { secret: key10, name: 'md5', algorithm: 4 },
        { secret: Buffer.alloc(9, 1), name: 'short' },
        { secret: key10, name: 'strange', type: 9 },
        { secret: key10, name: 'fine' },
      ]),
    ),
    entries: [{ ...base, account: 'fine' }],
    skipped: 3,
  },
  {
    note: 'data that was not percent-encoded, unknown fields of every wire type are skipped',
    input: link(
      payload(
        [{ secret: key10, name: 'plain' }],
        Buffer.concat([
          field(9, 1, Buffer.alloc(8)),
          field(10, 5, Buffer.alloc(4)),
          lenField(11, Buffer.from('x')),
        ]),
      ),
      false,
    ),
    entries: [{ ...base, account: 'plain' }],
    skipped: 0,
  },
  {
    note: 'a name that starts with a byte order mark',
    input: link(payload([{ secret: key10, name: '\ufeffA:B:carol', issuer: 'A:B' }])),
    entries: [{ ...base, issuer: 'A:B', account: 'carol' }],
    skipped: 0,
  },
  { note: 'not base64', input: 'otpauth-migration://offline?data=%%%%', error: 'bad-migration' },
  { note: 'no data', input: 'otpauth-migration://offline', error: 'bad-migration' },
  {
    note: 'cut short',
    input: link(payload([{ secret: key10, name: 'x' }]).subarray(0, 9)),
    error: 'bad-migration',
  },
  {
    note: 'a length far past the end',
    input: link(Buffer.concat([varint((1 << 3) | 2), varint(2n ** 62n)])),
    error: 'bad-migration',
  },
  {
    note: 'a varint of eleven bytes',
    input: link(
      Buffer.concat([
        varint((2 << 3) | 0),
        Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01]),
      ]),
    ),
    error: 'bad-migration',
  },
  { note: 'a group wire type', input: link(Buffer.from([(1 << 3) | 3])), error: 'bad-migration' },
  {
    note: 'more than 500 codes',
    input: link(payload(Array.from({ length: 501 }, () => ({ secret: key10, name: 'n' })))),
    error: 'bad-migration',
  },
  {
    note: 'data over 64 KB',
    input: link(lenField(15, Buffer.alloc(70 * 1024))),
    error: 'too-long',
  },
  { note: 'another host', input: 'otpauth-migration://online?data=AA', error: 'bad-migration' },
];

// Two copies of one entry meet in a sync: an HOTP counter never goes back, so the higher counter
// is kept when both hold the same key and settings. Anything else takes what arrived, as it is.
const hotp = (counter, secret = S, extra = '') =>
  `otpauth://hotp/Bank:erin?secret=${secret}&issuer=Bank${extra}&counter=${counter}`;
const merge = [
  {
    note: 'an older counter arrives',
    local: hotp(5),
    incoming: hotp(3),
    result: `otpauth://hotp/Bank:erin?secret=${S}&issuer=Bank&algorithm=SHA1&digits=6&counter=5`,
  },
  { note: 'a newer counter arrives', local: hotp(3), incoming: hotp(5), result: hotp(5) },
  { note: 'the same counter arrives', local: hotp(5), incoming: hotp(5), result: hotp(5) },
  {
    note: 'the same key written another way',
    local: `otpauth://hotp/Bank:erin?secret=${S.toLowerCase()}====&counter=9`,
    incoming: hotp(2, `${S.slice(0, 4)}-${S.slice(4)}`),
    result: `otpauth://hotp/Bank:erin?secret=${S}&issuer=Bank&algorithm=SHA1&digits=6&counter=9`,
  },
  {
    note: 'a new key arrives',
    local: hotp(5),
    incoming: hotp(1, 'GEZDGNBVGY3TQOJQ'),
    result: hotp(1, 'GEZDGNBVGY3TQOJQ'),
  },
  {
    note: 'other digits',
    local: hotp(5),
    incoming: hotp(1, S, '&digits=8'),
    result: hotp(1, S, '&digits=8'),
  },
  {
    note: 'another algorithm',
    local: hotp(5),
    incoming: hotp(1, S, '&algorithm=SHA256'),
    result: hotp(1, S, '&algorithm=SHA256'),
  },
  {
    note: 'a time-based code here',
    local: `otpauth://totp/Bank:erin?secret=${S}`,
    incoming: hotp(1),
    result: hotp(1),
  },
  {
    note: 'a time-based code arrives',
    local: hotp(5),
    incoming: `otpauth://totp/Bank:erin?secret=${S}`,
    result: `otpauth://totp/Bank:erin?secret=${S}`,
  },
  { note: 'nothing readable here', local: 'not a key', incoming: hotp(1), result: hotp(1) },
  { note: 'nothing readable arrives', local: hotp(5), incoming: 'not a key', result: 'not a key' },
  { note: 'the key was taken out', local: hotp(5), incoming: '', result: '' },
];

const vectors = {
  description:
    'One-time codes (E181). RFC 4226 and RFC 6238 codes, otpauth:// links read and written, and Google Authenticator exports. Replayed by packages/core (vault/otp.ts) and the phone core (crates/otp). Written by a script from node:crypto, checked against the RFC tables.',
  limits: {
    linkChars: 4096,
    migrationChars: 131072,
    migrationBytes: 65536,
    migrationEntries: 500,
    labelChars: 200,
    keyBytesMin: 10,
    keyBytesMax: 128,
    periodMax: 300,
  },
  totp,
  hotp: hotpCases,
  parse,
  build,
  merge,
  group,
  migration,
};
writeFileSync(out, `${JSON.stringify(vectors, null, 2)}\n`);
console.log(
  `totp ${totp.length}, hotp ${hotpCases.length}, parse ${parse.length}, build ${build.length}, merge ${merge.length}, migration ${migration.length}`,
);
