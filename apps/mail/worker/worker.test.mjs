import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import worker from './worker.mjs';

const env = { MAIL_URL: 'https://mail.example.com', MAIL_SECRET: 'a secret of the server' };

/** What Cloudflare hands the Worker. */
function incoming({
  from = 'kim@example.org',
  to = 'sam@example.com',
  raw = 'Subject: Hi\r\n\r\nHello',
  size,
} = {}) {
  const bytes = new TextEncoder().encode(raw);
  return {
    from,
    to,
    raw: new Blob([bytes]).stream(),
    rawSize: size ?? bytes.length,
    rejected: null,
    setReject(reason) {
      this.rejected = reason;
    },
  };
}

/** Runs the Worker against a server that answers like this, and gives back what it was sent. */
async function run(message, answer, secret = env.MAIL_SECRET) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init, body: await new Response(init.body).text() });
    if (answer instanceof Error) throw answer;
    return answer;
  };
  let error = null;
  try {
    await worker.email(message, { ...env, MAIL_SECRET: secret });
  } catch (thrown) {
    error = thrown;
  } finally {
    globalThis.fetch = original;
  }
  return { calls, error, rejected: message.rejected };
}

/** The server has the message. */
function taken() {
  return new Response(null, { status: 204, headers: { 'X-Runova-Mail': 'taken' } });
}

const refused = (status) => new Response('', { status, headers: { 'X-Runova-Mail': 'refused' } });

test('a message goes to the server as it came, with its envelope signed', async () => {
  const { calls, error, rejected } = await run(incoming(), taken());

  assert.equal(error, null);
  assert.equal(rejected, null);
  assert.equal(calls.length, 1);
  const [{ url, init, body }] = calls;
  assert.equal(url, 'https://mail.example.com/ingest');
  assert.equal(init.method, 'POST');
  assert.equal(body, 'Subject: Hi\r\n\r\nHello');
  const header = (name) => new Headers(init.headers).get(name);
  assert.ok(Math.abs(Number(header('X-Mail-Time')) - Date.now()) < 10_000);
  const signed = [
    'v1',
    header('X-Mail-Time'),
    header('X-Mail-Nonce'),
    '20',
    'kim@example.org',
    'sam@example.com',
  ].join('\n');
  assert.equal(
    header('X-Mail-Signature'),
    createHmac('sha256', env.MAIL_SECRET).update(signed).digest('hex'),
  );
  assert.equal(header('X-Mail-Size'), '20');
  assert.equal(header('X-Mail-From'), 'kim%40example.org');
  assert.equal(header('X-Mail-To'), 'sam%40example.com');
});

const vectors = JSON.parse(
  readFileSync(new URL('./test-vectors/ingest-v1.json', import.meta.url), 'utf-8'),
);
for (const vector of vectors.cases) {
  test(`it signs as the server expects: ${vector.name}`, async (t) => {
    t.mock.method(Date, 'now', () => Number(vector.time));
    t.mock.method(crypto, 'randomUUID', () => vector.nonce);

    const message = incoming({ from: vector.from, to: vector.to, size: vector.size });
    const { calls } = await run(message, taken(), vectors.secret);

    const headers = new Headers(calls[0].init.headers);
    assert.equal(headers.get('X-Mail-From'), vector.headerFrom);
    assert.equal(headers.get('X-Mail-To'), vector.headerTo);
    assert.equal(headers.get('X-Mail-Signature'), vector.signature);
  });
}

test('no nonce is used twice', async () => {
  const nonces = new Set();
  for (let i = 0; i < 20; i++) {
    const { calls } = await run(incoming(), taken());
    nonces.add(new Headers(calls[0].init.headers).get('X-Mail-Nonce'));
  }
  assert.equal(nonces.size, 20);
});

test('an address in another script, or with a line break, can not break the request or the signature', async () => {
  const from = 'سارا\r\nX-Mail-To: evil@example.com';
  const { calls } = await run(incoming({ from }), taken());

  const headers = new Headers(calls[0].init.headers);
  assert.equal(decodeURIComponent(headers.get('X-Mail-From')), from);
  assert.equal(headers.get('X-Mail-To'), 'sam%40example.com');
});

test('a bounce has no sender', async () => {
  const { calls, error } = await run(incoming({ from: '' }), taken());

  assert.equal(error, null);
  assert.equal(new Headers(calls[0].init.headers).get('X-Mail-From'), '');
});

for (const [status, reason] of [
  [404, /no such address/i],
  [413, /too large/i],
]) {
  test(`a ${status} the server marked as final bounces the message`, async () => {
    const { error, rejected } = await run(incoming(), refused(status));

    assert.equal(error, null);
    assert.match(rejected, reason);
  });
}

// AC1. Each of these is something between the Worker and the mail server, or the server in trouble.
// The sender has to keep the message and try again.
for (const [name, answer] of [
  ['the server can not be reached', new TypeError('connection refused')],
  ['the tunnel is down', new Response('error code: 1033', { status: 530 })],
  ['another site answers 404 on the address', new Response('Not found', { status: 404 })],
  ['Cloudflare says 413 itself', new Response('', { status: 413 })],
  ['something in between says it is fine', new Response(null, { status: 204 })],
  ['a login page answers 200', new Response('<html>', { status: 200 })],
  [
    'a redirect',
    new Response('', { status: 302, headers: { Location: 'https://elsewhere.example' } }),
  ],
  ['the server is busy', new Response('', { status: 503 })],
  ['a full mailbox', new Response('', { status: 507 })],
  ['a signature it does not take', new Response('', { status: 401 })],
  ['a challenge page', new Response('', { status: 403, headers: { 'cf-mitigated': 'challenge' } })],
  ['a final mark on an error that is not final', refused(500)],
]) {
  test(`the sender tries again when ${name}`, async () => {
    const { error, rejected } = await run(incoming(), answer);

    assert.ok(error instanceof Error);
    assert.equal(rejected, null);
  });
}

test('what it throws has no address in it, because it ends up in a log', async () => {
  const { error } = await run(incoming(), new Response('', { status: 503 }));

  assert.doesNotMatch(error.message, /sam|kim|example/);
});

test('a message past the limit is refused without sending it', async () => {
  const { calls, rejected, error } = await run(incoming({ size: 26 * 1024 * 1024 + 1 }), taken());

  assert.equal(error, null);
  assert.equal(calls.length, 0);
  assert.match(rejected, /too large/i);
});

test('it follows no redirect with somebody’s mail', async () => {
  const { calls } = await run(incoming(), taken());

  assert.equal(calls[0].init.redirect, 'manual');
});

test('it answers nothing on the web', () => {
  assert.equal(worker.fetch, undefined);
});
