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
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';
import { createRelayOpener } from '../remote/anywhere/relay';
import { applyProxySettings } from './proxy';
import { websiteHubOptions } from './websiteHub';
import { WebsiteSocket } from './websiteSocket';

/**
 * The website's WebSockets on a network where only the VPN's local proxy reaches it. The name
 * below resolves nowhere, so a socket that goes straight out can not get there.
 */
const BLOCKED = 'website.blocked.test';

const servers: Server[] = [];
const accepted = new Set<Socket>();
let site: WebSocketServer | null = null;

async function listen(server: Server): Promise<number> {
  servers.push(server);
  server.on('connection', (socket: Socket) => {
    accepted.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => accepted.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}

/** An HTTP CONNECT proxy that opens whatever port it is asked for on loopback. */
async function startProxy(): Promise<string[]> {
  const requests: string[] = [];
  const port = await listen(
    createServer((client) => {
      client.once('data', (chunk: Buffer) => {
        const authority = chunk.toString('latin1').match(/^CONNECT (\S+) HTTP/)?.[1] ?? '';
        requests.push(authority);
        const upstream = netConnect(
          { host: '127.0.0.1', port: Number(authority.split(':')[1]) },
          () => {
            client.write('HTTP/1.1 200 Connection established\r\n\r\n');
            client.pipe(upstream);
            upstream.pipe(client);
          },
        );
        upstream.on('error', () => client.destroy());
        client.on('close', () => upstream.destroy());
      });
    }),
  );
  vi.spyOn(session.defaultSession, 'resolveProxy').mockResolvedValue(`PROXY 127.0.0.1:${port}`);
  await applyProxySettings({ ...defaultProxySettings(), mode: 'system' });
  return requests;
}

async function startSite(): Promise<number> {
  site = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(site, 'listening');
  return (site.address() as AddressInfo).port;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await applyProxySettings(defaultProxySettings());
  for (const client of site?.clients ?? []) client.terminate();
  site?.close();
  site = null;
  for (const socket of accepted) socket.destroy();
  accepted.clear();
  await Promise.all(
    servers.splice(0).map((s) => new Promise<void>((resolve) => s.close(() => resolve()))),
  );
});

describe("the website's WebSockets", () => {
  it('go through the proxy in the Network settings, with their headers', async () => {
    const port = await startSite();
    const requests = await startProxy();
    const connected = once(site as WebSocketServer, 'connection');

    const socket = new WebsiteSocket(`ws://${BLOCKED}:${port}/hubs/remote`, undefined, {
      headers: { Authorization: 'Bearer t' },
    });
    await once(socket, 'open');
    const [, request] = await connected;

    expect(requests).toEqual([`${BLOCKED}:${port}`]);
    expect(request.headers.authorization).toBe('Bearer t');
    socket.terminate();
  });

  it('go straight there when no proxy is on', async () => {
    const port = await startSite();

    const socket = new WebsiteSocket(`ws://127.0.0.1:${port}/`);
    await once(socket, 'open');

    socket.terminate();
  });

  it.each(['ws', 'wss'])('give up on a %s connection nothing ever answers', async (scheme) => {
    const port = await listen(createServer(() => undefined));

    const socket = new WebsiteSocket(`${scheme}://127.0.0.1:${port}/`, undefined, {
      openTimeoutMs: 200,
    });
    const failed = new Promise((resolve) => socket.once('close', resolve));
    socket.on('error', () => undefined);

    await failed;
    expect(socket.readyState).toBe(WebsiteSocket.CLOSED);
  });

  it('fail, rather than hang, when the proxy is not running', async () => {
    vi.spyOn(session.defaultSession, 'resolveProxy').mockResolvedValue('PROXY 127.0.0.1:1');
    await applyProxySettings({ ...defaultProxySettings(), mode: 'system' });

    const socket = new WebsiteSocket(`ws://${BLOCKED}/`);
    const [error] = await once(socket, 'error');

    expect(String(error)).toMatch(/proxy/);
  });

  it('are what both website hubs connect with', () => {
    expect(websiteHubOptions(async () => 't')).toMatchObject({ WebSocket: WebsiteSocket });
  });

  it('carry the relay through the proxy too', async () => {
    const port = await startSite();
    site?.on('connection', (socket) => socket.send('ready'));
    const requests = await startProxy();
    const opener = createRelayOpener({
      siteUrl: `http://${BLOCKED}:${port}`,
      ticket: async () => ({ path: '/relay/remote/s1', ticket: 't' }),
      readyTimeoutMs: 5_000,
    });

    const link = await opener({ sessionId: 's1', role: 'host' });

    expect(link.kind).toBe('relay');
    expect(requests).toEqual([`${BLOCKED}:${port}`]);
    link.transport.close('done');
  });
});
