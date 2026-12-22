import { describe, expect, it } from 'vitest';
import { connectionMessage, OFFLINE_MESSAGE, UNTRUSTED_MESSAGE } from './connectionFailure';

describe('connectionMessage', () => {
  it.each([
    'net::ERR_NETWORK_CHANGED',
    'net::ERR_INTERNET_DISCONNECTED',
    'net::ERR_HTTP2_PING_FAILED',
    'TypeError: fetch failed',
    'TimeoutError: The operation was aborted due to timeout',
  ])('says %s in words', (text) => {
    expect(connectionMessage(text)).toBe(OFFLINE_MESSAGE);
  });

  it('tells a certificate problem apart from being offline', () => {
    expect(connectionMessage('net::ERR_CERT_DATE_INVALID')).toBe(UNTRUSTED_MESSAGE);
  });

  it('leaves every other message alone', () => {
    expect(connectionMessage('That passphrase is not right.')).toBeNull();
  });
});
