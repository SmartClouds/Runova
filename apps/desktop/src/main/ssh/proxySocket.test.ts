import { once } from 'node:events';
import {
  type AddressInfo,
  createServer,
  connect as netConnect,
  type Server,
  type Socket,
} from 'node:net';
import { defaultProxySettings } from '@runova/core';
import { session } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWebSocketStream, WebSocketServer } from 'ws';
import { applyProxySettings } from '../network/proxy';
import { probeHostKey } from './connectConfig';
import { SshConnection } from './connection';
import { openSshThroughProxy } from './proxySocket';
import { type FakeSshServer, startFakeSshServer } from './testing/fakeSshServer';

/**
 * SSH through the proxy in the Network settings. On a network that blocks a server's address,
 * the browser reaches it through the VPN's local proxy, but SSH opens a raw socket that Chromium's
 * proxy settings never touch, so it went straight out and timed out. Here an HTTP proxy on
 * loopback stands in for the VPN's, and the server's name resolves nowhere, so only the proxy
 * can get there.
 */

const BLOCKED = 'ssh.blocked.test';

const servers: Server[] = [];
const accepted = new Set<Socket>();
let ssh: FakeSshServer | null = null;
let edge: WebSocketServer | null = null;

interface FakeProxy {
  port: number;
  /** "host:port" of every connection the proxy was asked to open. */
  requests: string[];
}

async function listen(server: Server): Promise<number> {
  servers.push(server);
  server.on('connection', (socket: Socket) => {
    accepted.add(socket);
    socket.on('close', () => accepted.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}

/** An HTTP CONNECT proxy that opens whatever port it is asked for on loopback. */
async function startHttpProxy(): Promise<FakeProxy> {
  const requests: string[] = [];
  const port = await listen(
    createServer((client) => {
      client.on('error', () => undefined);
      let head = '';
      const onData = (chunk: Buffer): void => {
        head += chunk.toString('latin1');
        if (!head.includes('\r\n\r\n')) return;
        client.off('data', onData);
        client.pause();
        const [, authority] = head.match(/^CONNECT (\S+) HTTP/) ?? [];
        requests.push(authority);
        const target = Number(authority.slice(authority.lastIndexOf(':') + 1));
        const upstream = netConnect({ host: '127.0.0.1', port: target }, () => {
          client.write('HTTP/1.1 200 Connection established\r\n\r\n');
          client.pipe(upstream);
          upstream.pipe(client);
          client.resume();
        });
        upstream.on('error', () => client.destroy());
        client.on('close', () => upstream.destroy());
      };
      client.on('data', onData);
    }),
  );
  return { port, requests };
}

/**
 * A proxy that answers 200 to everything and then passes nothing on, as a VPN's local proxy does
 * when its far end will not carry port 22: it hangs up, or stays silent.
 */
async function startDeafProxy(then: 'hang up' | 'silence'): Promise<FakeProxy> {
  const requests: string[] = [];
  const port = await listen(
    createServer((client) => {
      client.on('error', () => undefined);
      client.once('data', (chunk) => {
        requests.push(chunk.toString('latin1').match(/^CONNECT (\S+) HTTP/)?.[1] ?? '');
        client.write('HTTP/1.1 200 Connection established\r\n\r\n');
        if (then === 'hang up') setTimeout(() => client.destroy(), 20);
      });
    }),
  );
  return { port, requests };
}

/** A port nothing listens on, for a proxy that is not running. */
async function closedPort(): Promise<number> {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

/**
 * Runova set to follow the system proxy, and the system sending everything to `port`; or the same
 * proxy typed into the Network settings.
 */
async function proxyOn(port: number, mode: 'system' | 'manual' = 'system'): Promise<void> {
  vi.spyOn(session.defaultSession, 'resolveProxy').mockResolvedValue(`PROXY 127.0.0.1:${port}`);
  await applyProxySettings({ ...defaultProxySettings(), mode, host: '127.0.0.1', port });
}

beforeEach(async () => {
  ssh = await startFakeSshServer({ password: 'pw', exec: () => ({ stdout: 'hello\n' }) });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await applyProxySettings(defaultProxySettings());
  for (const socket of accepted) socket.destroy();
  accepted.clear();
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
  for (const client of edge?.clients ?? []) client.terminate();
  await new Promise<void>((resolve) => (edge ? edge.close(() => resolve()) : resolve()));
  edge = null;
  await ssh?.close();
  ssh = null;
});

describe('SSH and the proxy in the Network settings', () => {
  it('logs in and runs a command through the proxy', async () => {
    const proxy = await startHttpProxy();
    await proxyOn(proxy.port);
    const server = ssh as FakeSshServer;

    const connection = await SshConnection.open({
      host: BLOCKED,
      port: server.port,
      username: 'deploy',
      authMethod: 'password',
      password: 'pw',
      storedFingerprint: server.fingerprint(),
    });
    const result = await connection.exec('echo hello');
    connection.close();

    expect(result.stdout).toBe('hello\n');
    expect(proxy.requests).toEqual([`${BLOCKED}:${server.port}`]);
  });

  it('reads the host key through the proxy', async () => {
    const proxy = await startHttpProxy();
    await proxyOn(proxy.port);
    const server = ssh as FakeSshServer;

    expect(await probeHostKey(BLOCKED, server.port)).toBe(server.fingerprint());
    expect(proxy.requests).toEqual([`${BLOCKED}:${server.port}`]);
  });

  it('goes straight to the server when the proxy settings skip it', async () => {
    const proxy = await startHttpProxy();
    await proxyOn(proxy.port);
    vi.mocked(session.defaultSession.resolveProxy).mockResolvedValue('DIRECT');
    const server = ssh as FakeSshServer;

    expect(await probeHostKey('127.0.0.1', server.port)).toBe(server.fingerprint());
    expect(proxy.requests).toEqual([]);
  });

  it('says it was the proxy that could not be reached, and which one', async () => {
    const port = await closedPort();
    await proxyOn(port);

    await expect(probeHostKey(BLOCKED, 22)).rejects.toThrow(
      `Could not reach the proxy at 127.0.0.1:${port}`,
    );
  });

  it('goes straight to the server when the system proxy says yes and then hangs up', async () => {
    const proxy = await startDeafProxy('hang up');
    await proxyOn(proxy.port);
    const server = ssh as FakeSshServer;

    const connection = await SshConnection.open({
      host: '127.0.0.1',
      port: server.port,
      username: 'deploy',
      authMethod: 'password',
      password: 'pw',
      storedFingerprint: server.fingerprint(),
    });
    const result = await connection.exec('echo hello');
    connection.close();

    expect(result.stdout).toBe('hello\n');
    expect(proxy.requests).toEqual([`127.0.0.1:${server.port}`]);
  });

  it('goes straight to the server when the system proxy stays silent', async () => {
    const proxy = await startDeafProxy('silence');
    await proxyOn(proxy.port);
    const server = ssh as FakeSshServer;

    const socket = await openSshThroughProxy('127.0.0.1', server.port, {
      headStartMs: 50,
      answerMs: 5_000,
    });
    const [banner] = (await once((socket as Socket).resume(), 'data')) as [Buffer];
    socket?.destroy();

    expect(banner.toString('latin1')).toMatch(/^SSH-2\.0-/);
  });

  it('names the proxy when neither it nor a direct connection gets an answer', async () => {
    const proxy = await startDeafProxy('hang up');
    await proxyOn(proxy.port);
    const nobody = await closedPort();

    await expect(probeHostKey('127.0.0.1', nobody)).rejects.toThrow(
      `The proxy at 127.0.0.1:${proxy.port} opened a connection to 127.0.0.1:${nobody}, but nothing answered, and a direct connection did not get an answer either.`,
    );
  });

  it('never leaves without a proxy the person typed in themselves', async () => {
    const proxy = await startDeafProxy('hang up');
    await proxyOn(proxy.port, 'manual');
    const server = ssh as FakeSshServer;

    await expect(probeHostKey('127.0.0.1', server.port)).rejects.toThrow(/closed by the other end/);
    expect(proxy.requests).toEqual([`127.0.0.1:${server.port}`]);
  });

  it('takes the Cloudflare route through the proxy too', async () => {
    const server = ssh as FakeSshServer;
    edge = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    edge.on('connection', (socket) => {
      const tcp = netConnect(server.port, '127.0.0.1');
      const stream = createWebSocketStream(socket);
      stream.pipe(tcp).pipe(stream);
      stream.on('error', () => tcp.destroy());
      tcp.on('error', () => stream.destroy());
    });
    await once(edge, 'listening');
    const edgePort = (edge.address() as AddressInfo).port;
    const proxy = await startHttpProxy();
    await proxyOn(proxy.port);

    const connection = await SshConnection.open({
      host: '176.9.22.71',
      port: 22,
      username: 'deploy',
      authMethod: 'password',
      password: 'pw',
      storedFingerprint: server.fingerprint(),
      via: {
        kind: 'cloudflare',
        hostname: 'ssh.example.com',
        clientId: 'id.access',
        clientSecret: 'secret',
        url: `ws://edge.blocked.test:${edgePort}/`,
      },
    });
    const result = await connection.exec('echo hello');
    connection.close();

    expect(result.stdout).toBe('hello\n');
    expect(proxy.requests).toEqual([`edge.blocked.test:${edgePort}`]);
  });
});
