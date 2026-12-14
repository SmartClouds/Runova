import { Agent, type ClientRequestArgs, request } from 'node:http';
import type { Duplex } from 'node:stream';
import { Readable } from 'node:stream';

/** One HTTP request to a mail server, however it gets there. */
export interface MailCall {
  method: string;
  /** From the root, with the query. */
  path: string;
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
}

/** Throws when nothing answers. */
export type MailLane = (call: MailCall) => Promise<Response>;

/** Errors of a connection that was never made, so the server cannot have seen the request. */
const NEVER_CONNECTED =
  /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED|ERR_ADDRESS_UNREACHABLE|ERR_INTERNET_DISCONNECTED|ERR_CERT|ERR_SSL|CERT_|UND_ERR_CONNECT_TIMEOUT|ERR_CONNECTION_TIMED_OUT/;

export function neverConnected(error: unknown): boolean {
  for (let at = error; at instanceof Error; at = at.cause) {
    if (NEVER_CONNECTED.test(`${(at as NodeJS.ErrnoException).code ?? ''} ${at.message}`))
      return true;
  }
  return false;
}

/** Over the address everybody uses. */
export const addressLane =
  (fetch: typeof globalThis.fetch, url: string): MailLane =>
  ({ method, path, headers, body, timeoutMs }) =>
    fetch(`${url}${path}`, {
      method,
      headers,
      ...(body !== undefined && { body }),
      credentials: 'omit',
      // The server sends nobody elsewhere, so whoever does is not the server.
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });

/** Through SSH to the port the server listens on, on its own machine. */
export function tunnelLane(openStream: () => Promise<Duplex>, port: number): MailLane {
  return ({ method, path, headers, body, timeoutMs }) =>
    new Promise((resolve, reject) => {
      // Its own agent for each request, so no SSH channel outlives what it carried.
      const agent = new Agent({ keepAlive: false });
      agent.createConnection = (
        _options: ClientRequestArgs,
        done?: (error: Error | null, stream: Duplex) => void,
      ) => {
        openStream().then(
          (stream) => done?.(null, stream),
          (error: Error) => done?.(error, undefined as unknown as Duplex),
        );
        return undefined;
      };
      const outgoing = request(
        {
          agent,
          host: '127.0.0.1',
          port,
          path,
          method,
          headers: {
            ...headers,
            ...(body !== undefined && { 'content-length': String(Buffer.byteLength(body)) }),
          },
        },
        (incoming) => {
          const status = incoming.statusCode ?? 502;
          const empty = status === 204 || status === 304;
          if (empty) incoming.resume();
          resolve(
            new Response(empty ? null : (Readable.toWeb(incoming) as ReadableStream), {
              status,
              headers: Object.entries(incoming.headers).flatMap(([name, value]) =>
                value === undefined
                  ? []
                  : [[name, Array.isArray(value) ? value.join(', ') : value] as [string, string]],
              ),
            }),
          );
        },
      );
      outgoing.setTimeout(timeoutMs);
      outgoing.once('timeout', () =>
        outgoing.destroy(new Error('The mail server did not answer in time.')),
      );
      const timer = setTimeout(
        () => outgoing.destroy(new Error('The mail server did not answer in time.')),
        timeoutMs,
      );
      outgoing.once('close', () => clearTimeout(timer));
      outgoing.once('error', reject);
      outgoing.end(body);
    });
}
