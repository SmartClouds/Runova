import type { Socket } from 'node:net';
import { openTunnel, TunnelError, type TunnelRoute } from '../network/tunnel';

/**
 * SSH through the proxy in the Network settings. Chromium only proxies its own requests, and an
 * SSH connection is a raw socket, so with a VPN's local proxy on, the browser reached a server
 * that SSH, going straight out, could not. This asks the same question Remote Desktop does (the
 * bypass list, the system settings and a PAC script all count) and opens the socket through the
 * proxy when the answer is one.
 */

const PROXY_TIMEOUT_MS = 15_000;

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
  if (!route) return null;
  try {
    return await openTunnel(route, host, port, undefined, AbortSignal.timeout(PROXY_TIMEOUT_MS));
  } catch (error) {
    throw proxyFailure(error, route, host, port);
  }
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
