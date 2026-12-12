// @vitest-environment jsdom
import '../setup/dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { connectHub } from '../../src/components/account/hub';

const built = vi.hoisted(() => ({
  connections: [] as {
    handlers: Record<string, (value: unknown) => void>;
    reconnecting?: () => void;
    reconnected?: () => void;
    closed?: () => void;
    stopped: boolean;
  }[],
  fails: false,
}));
vi.mock('@microsoft/signalr', () => {
  class HubConnectionBuilder {
    withUrl = () => this;
    withAutomaticReconnect = () => this;
    configureLogging = () => this;
    build = () => {
      const connection = {
        handlers: {} as Record<string, (value: unknown) => void>,
        reconnecting: undefined as (() => void) | undefined,
        reconnected: undefined as (() => void) | undefined,
        closed: undefined as (() => void) | undefined,
        stopped: false,
      };
      built.connections.push(connection);
      return {
        state: 'Connected',
        on: (name: string, handler: (value: unknown) => void) => {
          connection.handlers[name] = handler;
        },
        onreconnecting: (handler: () => void) => {
          connection.reconnecting = handler;
        },
        onreconnected: (handler: () => void) => {
          connection.reconnected = handler;
        },
        onclose: (handler: () => void) => {
          connection.closed = handler;
        },
        start: async () => {
          if (built.fails) throw new Error('away');
        },
        stop: async () => {
          connection.stopped = true;
        },
      };
    };
  }
  return {
    HubConnectionBuilder,
    HubConnectionState: { Disconnected: 'Disconnected' },
    LogLevel: { None: 6 },
  };
});

describe('the hub', () => {
  beforeEach(() => {
    built.connections.length = 0;
    built.fails = false;
    document.cookie = 'XSRF-TOKEN=xsrf; path=/';
  });

  it('hands messages on, and says when something may have been missed', async () => {
    const changed = vi.fn();
    const connected = vi.fn();
    const states: string[] = [];
    const stop = connectHub({
      on: { BoardChanged: changed },
      connected,
      state: (state) => states.push(state),
    });
    await vi.waitFor(() => expect(connected).toHaveBeenCalledWith(false));
    const [connection] = built.connections;
    connection.handlers.BoardChanged({ boardId: 1 });
    expect(changed).toHaveBeenCalledWith({ boardId: 1 });
    connection.reconnecting?.();
    connection.reconnected?.();
    expect(connected).toHaveBeenLastCalledWith(true);
    expect(states).toEqual(['connecting', 'live', 'connecting', 'live']);
    stop();
    expect(connection.stopped).toBe(true);
  });

  it('tries again later when it can not connect at first', async () => {
    vi.useFakeTimers();
    try {
      built.fails = true;
      const connected = vi.fn();
      const states: string[] = [];
      const stop = connectHub({ on: {}, connected, state: (state) => states.push(state) });
      await vi.advanceTimersByTimeAsync(10);
      expect(states).toEqual(['connecting', 'away']);
      built.fails = false;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(connected).toHaveBeenCalledWith(true);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
