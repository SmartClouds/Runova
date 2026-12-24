import { describe, expect, it, vi } from 'vitest';
import { encodeSshError } from '../../shared/sshErrors';
import type { SshEndpoint } from './connectConfig';
import { openWithFallback } from './directFallback';

/**
 * With SSH behind Cloudflare the core reopens the server's own port when Cloudflare stops
 * working. The app then has to try that port, or the reopened door helps nobody.
 */

const routed: SshEndpoint = {
  host: '100.96.0.12',
  port: 22,
  username: 'deploy',
  authMethod: 'password',
  password: 'pw',
  storedFingerprint: 'ab'.repeat(32),
  via: { kind: 'cloudflare', hostname: 'ssh.example.com', clientId: 'id', clientSecret: 's' },
  directHost: 'prod.example',
};

describe('openWithFallback', () => {
  it('uses the saved route alone while it works', async () => {
    const open = vi.fn(async () => 'routed');

    expect(await openWithFallback(routed, open)).toBe('routed');
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(routed);
  });

  it.each([
    ['a route that does not answer', new Error('Connection to 100.96.0.12:22 timed out.')],
    ['Access that refuses the token', new Error(encodeSshError('access-refused', 'Refused.'))],
  ])('goes straight to the server after %s, with the same login and host key', async (_, error) => {
    const open = vi.fn(async (endpoint: SshEndpoint) => {
      if (endpoint.via) throw error;
      return 'direct';
    });

    expect(await openWithFallback(routed, open)).toBe('direct');
    const direct = open.mock.calls[1]?.[0];
    expect(direct).toMatchObject({
      host: 'prod.example',
      password: 'pw',
      storedFingerprint: 'ab'.repeat(32),
    });
    expect(direct).not.toHaveProperty('via');
    expect(direct).not.toHaveProperty('directHost');
  });

  it.each([
    encodeSshError('host-key-changed', 'The host key has changed.'),
    encodeSshError('host-key-unknown', 'Not trusted yet.'),
    encodeSshError('vault-locked', 'Unlock your servers.'),
    'Authentication failed. Check the username, password, or private key.',
  ])('never sends the login a second way after: %s', async (message) => {
    const open = vi.fn(async () => Promise.reject(new Error(message)));

    await expect(openWithFallback(routed, open)).rejects.toThrow(message);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('says why the route failed when the server does not answer directly either', async () => {
    const open = vi.fn(async (endpoint: SshEndpoint) =>
      Promise.reject(new Error(endpoint.via ? 'the tunnel is down' : 'timed out')),
    );

    await expect(openWithFallback(routed, open)).rejects.toThrow('the tunnel is down');
  });

  it('says what the server itself answered when it was reached directly', async () => {
    const open = vi.fn(async (endpoint: SshEndpoint) =>
      Promise.reject(
        new Error(
          endpoint.via ? 'the tunnel is down' : encodeSshError('host-key-changed', 'Changed.'),
        ),
      ),
    );

    await expect(openWithFallback(routed, open)).rejects.toThrow('Changed.');
  });

  it('has nothing to fall back to without a route', async () => {
    const { via: _via, directHost: _direct, ...plain } = routed;
    const open = vi.fn(async () => Promise.reject(new Error('timed out')));

    await expect(openWithFallback(plain, open)).rejects.toThrow('timed out');
    expect(open).toHaveBeenCalledTimes(1);
  });
});
