import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HttpTransportType } from '@microsoft/signalr';
import { afterEach, describe, expect, it } from 'vitest';
import { websiteAlertHub } from '../dependencyAlerts/hub';
import { websiteAnywhereHub } from '../remote/anywhere/hub';
import { WEBSITE_HUB_TRANSPORTS, websiteHubOptions } from './websiteHub';

const RS = '\u001e';

/**
 * A website hub that offers Server-Sent Events first and long polling second. Its event stream
 * is the one that crashed the main process: held up on the way, so its headers only came with
 * the server's "Handshake was canceled." in the same packet. Long polling works as the real
 * server's does.
 */
async function fakeWebsite(): Promise<{ siteUrl: string; server: Server; seen: string[] }> {
  const seen: string[] = [];
  const queued: string[] = [];
  let waiting: ServerResponse | null = null;
  let firstPoll = true;

  const flush = (): void => {
    if (!waiting || queued.length === 0) return;
    waiting.writeHead(200, { 'Content-Type': 'text/plain' });
    waiting.end(queued.splice(0).join(''));
    waiting = null;
  };

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (req.method === 'POST' && path.endsWith('/negotiate')) {
      seen.push('negotiate');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          negotiateVersion: 1,
          connectionId: 'c1',
          connectionToken: 't1',
          availableTransports: [
            { transport: 'ServerSentEvents', transferFormats: ['Text'] },
            { transport: 'LongPolling', transferFormats: ['Text', 'Binary'] },
          ],
        }),
      );
      return;
    }
    if (req.method === 'GET' && req.headers.accept === 'text/event-stream') {
      seen.push('event-stream');
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: {"error":"Handshake was canceled."}${RS}\r\n\r\n`);
      return;
    }
    if (req.method === 'GET') {
      seen.push('poll');
      if (firstPoll) {
        firstPoll = false;
        res.writeHead(200);
        res.end();
        return;
      }
      waiting = res;
      flush();
      return;
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        if (body.includes('"protocol"')) {
          seen.push('handshake');
          queued.push(`{}${RS}`);
          flush();
        }
        res.writeHead(200);
        res.end();
      });
      return;
    }
    if (req.method === 'DELETE') {
      seen.push('delete');
      waiting?.writeHead(204);
      waiting?.end();
      waiting = null;
      res.writeHead(202);
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { siteUrl: `http://127.0.0.1:${port}`, server, seen };
}

let server: Server | null = null;

afterEach(async () => {
  const closing = server;
  server = null;
  if (!closing) return;
  closing.closeAllConnections();
  await new Promise<void>((resolve) => closing.close(() => resolve()));
});

const accessToken = async (): Promise<string> => 'device-token';

describe('the website hubs', () => {
  it('reach the website by WebSocket or long polling, never by Server-Sent Events', () => {
    expect(WEBSITE_HUB_TRANSPORTS & HttpTransportType.ServerSentEvents).toBe(0);
    expect(WEBSITE_HUB_TRANSPORTS & HttpTransportType.WebSockets).toBeTruthy();
    expect(WEBSITE_HUB_TRANSPORTS & HttpTransportType.LongPolling).toBeTruthy();
    expect(websiteHubOptions(accessToken)).toMatchObject({
      transport: WEBSITE_HUB_TRANSPORTS,
      accessTokenFactory: accessToken,
      logMessageContent: false,
    });
  });

  // Before, the notifications hub picked the event stream, and the refused handshake in its
  // first packet threw out of the stream's handler: "A JavaScript error occurred in the main
  // process". A throw like that fails this test as an unhandled error.
  it('connects the notifications hub by long polling where the event stream is held up', async () => {
    const site = await fakeWebsite();
    server = site.server;
    const logged: string[] = [];
    const hub = websiteAlertHub({
      siteUrl: site.siteUrl,
      accessToken,
      log: (message) => logged.push(message),
    });
    const states: string[] = [];
    hub.onState?.((state) => states.push(state));

    await hub.start();
    await hub.stop();

    expect(site.seen).not.toContain('event-stream');
    expect(site.seen).toEqual(expect.arrayContaining(['negotiate', 'poll', 'handshake']));
    expect(states).toEqual(['connecting', 'live', 'away']);
    expect(logged).toEqual([]);
  });

  it('connects the remote hub by long polling where the event stream is held up', async () => {
    const site = await fakeWebsite();
    server = site.server;
    const hub = websiteAnywhereHub({ siteUrl: site.siteUrl, accessToken });
    const noop = (): void => undefined;

    await hub.start({
      incoming: noop,
      resolved: noop,
      signal: noop,
      ended: noop,
      presence: noop,
      reconnected: noop,
      disconnected: noop,
    });
    await hub.stop();

    expect(site.seen).not.toContain('event-stream');
    expect(site.seen).toEqual(expect.arrayContaining(['negotiate', 'poll', 'handshake']));
  });
});
