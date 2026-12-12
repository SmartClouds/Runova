import { HubConnectionBuilder, HubConnectionState, LogLevel } from '@microsoft/signalr';
import { antiforgeryToken, XSRF_HEADER } from '@/lib/admin/api';

/** Live: connected. Connecting: the first try, or coming back after a drop. Away: given up for now. */
export type LiveState = 'connecting' | 'live' | 'away';

export interface HubHandlers {
  /** What to do with each message, by its name. */
  // biome-ignore lint/suspicious/noExplicitAny: each message has its own shape, named by whoever listens
  on: Record<string, (message: any) => void>;
  /** The connection is there, or is again: something may have been missed. */
  connected: (again: boolean) => void;
  state: (state: LiveState) => void;
}

/** After a drop: at once, then a little longer each time, and every 30 seconds from then on. */
const RETRY_MS = [0, 2_000, 10_000, 30_000];

/**
 * The notifications hub with the session cookie (E57). SignalR reconnects by itself after a drop;
 * a first connection that fails is tried again every 30 seconds. The negotiation is a POST with
 * the cookie, so it carries the antiforgery header like every other unsafe call.
 */
export function connectHub(handlers: HubHandlers): () => void {
  let stopped = false;
  let before = false;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let connection: ReturnType<HubConnectionBuilder['build']> | null = null;

  const live = () => {
    handlers.state('live');
    handlers.connected(before);
    before = true;
  };
  const away = () => {
    handlers.state('away');
    // What happens until it is back is missed, also when it never was there.
    before = true;
    retry = setTimeout(() => void start(), RETRY_MS[RETRY_MS.length - 1]);
  };

  async function start(): Promise<void> {
    if (stopped) return;
    handlers.state('connecting');
    const token = await antiforgeryToken();
    const built = new HubConnectionBuilder()
      .withUrl('/hubs/notifications', {
        headers: token ? { [XSRF_HEADER]: token } : {},
        withCredentials: true,
      })
      .withAutomaticReconnect({
        nextRetryDelayInMilliseconds: (context) =>
          RETRY_MS[Math.min(context.previousRetryCount, RETRY_MS.length - 1)],
      })
      .configureLogging(LogLevel.None)
      .build();
    for (const [name, handler] of Object.entries(handlers.on)) built.on(name, handler);
    built.onreconnecting(() => handlers.state('connecting'));
    built.onreconnected(live);
    built.onclose(() => {
      if (!stopped) away();
    });
    connection = built;
    try {
      await built.start();
      if (stopped) {
        await built.stop();
        return;
      }
      live();
    } catch {
      if (!stopped) away();
    }
  }

  void start();
  return () => {
    stopped = true;
    if (retry) clearTimeout(retry);
    if (connection && connection.state !== HubConnectionState.Disconnected) void connection.stop();
  };
}
