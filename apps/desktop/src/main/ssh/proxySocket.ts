import { connect as netConnect, type Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { openTunnel, TunnelError, type TunnelRoute } from '../network/tunnel';

/**
 * SSH through the proxy in the Network settings. Chromium only proxies its own requests, and an
 * SSH connection is a raw socket, so with a VPN's local proxy on, the browser reached a server
 * that SSH, going straight out, could not. This asks the same question Remote Desktop does (the
 * bypass list, the system settings and a PAC script all count) and opens the socket through the
 * proxy when the answer is one.
 *
 * A system proxy is meant for the web, and many (a VPN's local one above all) answer "connected"
 * for any port and then pass nothing on for port 22. An SSH server speaks first, so the wait for
 * its greeting tells, and SSH then goes straight out as it would without Runova's proxy support. A
 * proxy typed into the Network settings is never left out like that.
 */

const PROXY_TIMEOUT_MS = 15_000;

export interface AnswerWaits {
  /** How long only the proxy is tried, before a direct connection is tried beside it. */
  headStartMs: number;
  /** How long either of them may take to bring the server's greeting. */
  answerMs: number;
}

const ANSWER_WAITS: AnswerWaits = { headStartMs: 5_000, answerMs: 15_000 };

export type ProxyRouteResolver = (host: string, port: number) => Promise<TunnelRoute | null>;

/**
 * The Network settings' answer. Loaded on the first connection rather than with this module, so
 * the SSH code still loads without Electron's sessions and the settings store behind it.
 */
const networkSettingsRoute: ProxyRouteResolver = async (host, port) =>
  (await import('../network/proxy')).resolveTunnelRoute(host, port);

/**
 * A socket to `host:port` through the proxy, or null when no proxy is on or this host skips it
 * (the caller then connects straight there). It comes back paused, with anything the far end
 * already sent still in it.
 */
export async function openThroughProxy(
  host: string,
  port: number,
  resolve: ProxyRouteResolver = networkSettingsRoute,
): Promise<Socket | null> {
  const route = await resolve(host, port);
  return route ? openRoute(route, host, port) : null;
}

async function openRoute(route: TunnelRoute, host: string, port: number): Promise<Socket> {
  try {
    return await openTunnel(route, host, port, undefined, AbortSignal.timeout(PROXY_TIMEOUT_MS));
  } catch (error) {
    throw proxyFailure(error, route, host, port);
  }
}

/**
 * The same for a connection to an SSH server itself: through the system proxy when the server's
 * greeting comes back that way, straight to the server when it only comes back without the proxy.
 */
export async function openSshThroughProxy(
  host: string,
  port: number,
  waits: AnswerWaits = ANSWER_WAITS,
): Promise<Socket | null> {
  const route = await networkSettingsRoute(host, port);
  if (!route) return null;
  if (!(await import('../network/proxy')).followsSystemProxy()) return openRoute(route, host, port);

  const stopProxied = new AbortController();
  const stopStraight = new AbortController();
  const proxied = openRoute(route, host, port).then((socket) =>
    greeted(socket, waits.answerMs, stopProxied.signal).catch(() => {
      throw new Error(
        `The proxy at ${route.host}:${route.port} opened a connection to ${host}:${port}, but nothing answered, and a direct connection did not get an answer either. Check that SSH is open on that port, or change the Network settings.`,
      );
    }),
  );
  const straight = (async () => {
    const answered = await Promise.race([
      proxied.then(
        () => true,
        () => false,
      ),
      delay(waits.headStartMs, false, { signal: stopStraight.signal }),
    ]);
    if (answered) throw new Error('The proxy answered.');
    return greeted(netConnect({ host, port }), waits.answerMs, stopStraight.signal);
  })();

  let winner: Socket | null = null;
  try {
    winner = await Promise.any([proxied, straight]);
    return winner;
  } catch {
    // Neither got through: what the proxy did is the part a person can act on.
    return await proxied;
  } finally {
    stopProxied.abort();
    stopStraight.abort();
    for (const attempt of [proxied, straight]) {
      attempt.then(
        (socket) => {
          if (socket !== winner) socket.destroy();
        },
        () => undefined,
      );
    }
  }
}

/** The socket once the far end sent its first bytes, paused with them still in it. */
function greeted(socket: Socket, timeoutMs: number, stop: AbortSignal): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const cleanup = (): void => {
      clearTimeout(timer);
      stop.removeEventListener('abort', onEnd);
      socket.off('data', onData);
      socket.off('error', onEnd);
      socket.off('close', onEnd);
    };
    const onData = (chunk: Buffer): void => {
      cleanup();
      socket.pause();
      socket.unshift(chunk);
      resolve(socket);
    };
    const onEnd = (): void => {
      cleanup();
      // A late error on a socket nobody reads any more must not end up uncaught.
      socket.on('error', () => undefined);
      socket.destroy();
      reject(new Error('No greeting came.'));
    };
    const timer = setTimeout(onEnd, timeoutMs);
    socket.on('data', onData);
    socket.once('error', onEnd);
    socket.once('close', onEnd);
    if (stop.aborted) onEnd();
    else {
      stop.addEventListener('abort', onEnd, { once: true });
      socket.resume();
    }
  });
}

/** A failure on the way through the proxy, in words that say which side it was. */
export function proxyFailure(
  error: unknown,
  route: TunnelRoute,
  host: string,
  port: number,
): Error {
  const proxy = `${route.host}:${route.port}`;
  const detail = error instanceof Error ? error.message : String(error);
  const reason = error instanceof TunnelError ? error.reason : 'proxy-unreachable';
  switch (reason) {
    case 'proxy-auth':
      return new Error(
        route.username
          ? `The proxy at ${proxy} turned down the username and password in the Network settings.`
          : `The proxy at ${proxy} asks for a username and password. Add them in the Network settings.`,
      );
    case 'proxy-refused':
      return new Error(`The proxy at ${proxy} would not open a connection to ${host}:${port}.`);
    case 'target-refused':
    case 'target-unreachable':
      return new Error(`The proxy at ${proxy} could not reach ${host}:${port}.`);
    case 'proxy-protocol':
      return new Error(
        `The proxy at ${proxy} gave an answer Runova did not understand while connecting to ${host}:${port} (${detail}).`,
      );
    default:
      return new Error(
        `Could not reach the proxy at ${proxy} (${detail}). Check that it is running, or change the Network settings.`,
      );
  }
}
