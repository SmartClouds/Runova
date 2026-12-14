import { useMail } from '@runova/mail-ui';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { refreshMail } from './data';

/** What is needed of the server's hub. */
export interface Connection {
  start: () => Promise<void>;
  stop: () => Promise<void>;
  onChanged: (run: () => void) => void;
  onClosed: (run: () => void) => void;
}

/** A change is often several, such as a message and its labels. */
const CALM_MS = 250;
/** How often to ask while there is no connection. */
const ASK_MS = 60_000;
const MAX_WAIT_MS = 30_000;

/**
 * Keeps a connection to the server and calls `refresh` when something changed there, and when it may
 * have while there was none. Answers with what ends it.
 */
export function keepLive(connect: () => Promise<Connection>, refresh: () => void): () => void {
  let connection: Connection | undefined;
  let isOver = false;
  let hasMissed = false;
  let failures = 0;
  let calm: ReturnType<typeof setTimeout> | undefined;
  let again: ReturnType<typeof setTimeout> | undefined;
  let asking: ReturnType<typeof setInterval> | undefined;

  const soon = () => {
    clearTimeout(calm);
    calm = setTimeout(refresh, CALM_MS);
  };

  const lost = () => {
    if (isOver) return;
    hasMissed = true;
    asking ??= setInterval(refresh, ASK_MS);
    clearTimeout(again);
    again = setTimeout(() => void open(), Math.min(1_000 * 2 ** failures++, MAX_WAIT_MS));
  };

  const open = async () => {
    try {
      const next = await connect();
      if (isOver) return;
      next.onChanged(soon);
      next.onClosed(lost);
      await next.start();
      connection = next;
      if (isOver) return void next.stop();
      failures = 0;
      clearInterval(asking);
      asking = undefined;
      if (hasMissed) soon();
      hasMissed = false;
    } catch {
      lost();
    }
  };

  void open();
  return () => {
    isOver = true;
    clearTimeout(calm);
    clearTimeout(again);
    clearInterval(asking);
    void connection?.stop();
  };
}

async function toServer(): Promise<Connection> {
  const { HubConnectionBuilder, LogLevel } = await import('@microsoft/signalr');
  const hub = new HubConnectionBuilder()
    .withUrl('/hubs/mail')
    .configureLogging(LogLevel.None)
    .build();
  return {
    start: () => hub.start(),
    stop: () => hub.stop(),
    onChanged: (run) => hub.on('MailChanged', run),
    onClosed: (run) => hub.onclose(run),
  };
}

/** New mail, and what another device does, appears by itself. */
export function useLive(connect: () => Promise<Connection> = toServer): void {
  const { client } = useMail();
  const queries = useQueryClient();
  useEffect(
    () => keepLive(connect, () => void refreshMail(queries, client)),
    [connect, queries, client],
  );
}
