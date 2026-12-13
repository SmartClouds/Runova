/**
 * Runova Mail's receiver at Cloudflare. Email Routing hands it a message, and it passes the message
 * on to the mail server as it is: no parsing, no storing. The server uploads this file itself, with
 * its address in MAIL_URL and the secret they share in MAIL_SECRET.
 *
 * What it must never do is lose mail or bounce it by mistake. It returns only when the server says it
 * has the message. It refuses a message for good only when the server says nobody will ever take it.
 * Anything else throws, which Cloudflare answers with a temporary error, and the sender tries again.
 */

/** As the server's own limit. Cloudflare stops at 25 MiB before that. */
const MAX_BYTES = 26 * 1024 * 1024;

const FINAL = {
  404: 'There is no such address here.',
  413: 'The message is too large.',
};

async function sign(secret, text) {
  const encoder = new TextEncoder();
  const algorithm = { name: 'HMAC', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), algorithm, false, [
    'sign',
  ]);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(text));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

export default {
  async email(message, env) {
    const { from, to, raw, rawSize } = message;
    if (rawSize > MAX_BYTES) {
      message.setReject(FINAL[413]);
      return;
    }

    const time = String(Date.now());
    const nonce = crypto.randomUUID();
    const signature = await sign(
      env.MAIL_SECRET,
      ['v1', time, nonce, rawSize, from, to].join('\n'),
    );
    const response = await fetch(`${env.MAIL_URL}/ingest`, {
      method: 'POST',
      // Never hand somebody's mail to wherever an answer points.
      redirect: 'manual',
      headers: {
        'Content-Type': 'message/rfc822',
        'X-Mail-Time': time,
        'X-Mail-Nonce': nonce,
        'X-Mail-Size': String(rawSize),
        // A header takes plain ASCII only, and an address can be in any script.
        'X-Mail-From': encodeURIComponent(from),
        'X-Mail-To': encodeURIComponent(to),
        'X-Mail-Signature': signature,
      },
      body: raw,
      duplex: 'half',
    });

    // Only the mail server sets this header, so an answer from a tunnel that is down, a login page
    // or Cloudflare itself is never taken for its word.
    const says = response.headers.get('X-Runova-Mail');
    if (says === 'taken' && response.status === 204) return;
    if (says === 'refused' && FINAL[response.status]) {
      message.setReject(FINAL[response.status]);
      return;
    }

    throw new Error(`The mail server did not take the message (${response.status}).`);
  },
};
