import { isIP, connect as netConnect, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { type ClientOptions, WebSocket } from 'ws';
import { openThroughProxy } from '../ssh/proxySocket';

/** Long enough for a slow VPN, whose TLS handshake alone can take ten seconds. */
const OPEN_TIMEOUT_MS = 30_000;

export interface WebsiteSocketOptions extends ClientOptions {
  /** How long the whole way to an open socket may take: the proxy, TLS and the upgrade. */
  openTimeoutMs?: number;
}

/** The connection under the WebSocket: through the proxy when one is on for this host. */
async function openConnection(host: string, port: number, secure: boolean): Promise<Socket> {
  const tunnel = await openThroughProxy(host, port);
  // It comes back paused. Nothing arrives before the client speaks, so resuming loses nothing.
  tunnel?.resume();
  if (!secure) return tunnel ?? netConnect({ host, port });
  const servername = isIP(host) ? undefined : host;
  return tlsConnect(tunnel ? { socket: tunnel, servername } : { host, port, servername });
}

/**
 * A WebSocket to the website (its hubs and the relay). A plain `ws` socket has two faults the
 * hubs can not live with. It goes straight out whatever the Network settings say, so on a network
 * that only reaches the website through the proxy the app's requests worked while its hubs did
 * not, and the phone showed the computer as offline. And it waits for good on a connection that
 * opens and then says nothing, which leaves SignalR reconnecting forever without a second try.
 */
export class WebsiteSocket extends WebSocket {
  constructor(
    address: string | URL,
    protocols?: string | string[],
    { openTimeoutMs = OPEN_TIMEOUT_MS, ...options }: WebsiteSocketOptions = {},
  ) {
    const url = new URL(address);
    const secure = url.protocol === 'wss:';
    const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
    const port = Number(url.port) || (secure ? 443 : 80);
    // `ws` hands this to node:http, which takes a callback for a socket that is made later.
    const createConnection = ((
      _options: unknown,
      callback: (error: Error | null, socket?: Socket) => void,
    ) => {
      openConnection(host, port, secure).then(
        (socket) => callback(null, socket),
        (error: Error) => callback(error),
      );
      return undefined;
    }) as unknown as ClientOptions['createConnection'];

    super(address, protocols, { ...options, createConnection });

    const timer = setTimeout(() => {
      if (this.readyState === WebSocket.CONNECTING) this.terminate();
    }, openTimeoutMs);
    this.once('open', () => clearTimeout(timer));
    this.once('close', () => clearTimeout(timer));
  }
}
