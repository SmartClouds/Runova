import { hasShareKey } from './shareLink';

interface SentryEnv {
  dsn?: string;
  environment?: string;
  release?: string;
}

interface SentAddresses {
  request?: { url?: string };
  transaction?: string;
  contexts?: { trace?: { data?: Record<string, unknown> } };
}

/** Nothing is reported from a shared board: a report has the page's address in it (E142). */
const unlessShared = <T extends SentAddresses>(event: T): T | null =>
  [event.request?.url, event.transaction, ...Object.values(event.contexts?.trace?.data ?? {})].some(
    (value) => typeof value === 'string' && hasShareKey(value),
  )
    ? null
    : event;

/** Sentry init options from the environment. An empty DSN turns Sentry off and breaks nothing. */
export function sentryOptions({ dsn, environment, release }: SentryEnv) {
  if (!dsn) return { enabled: false };
  return {
    enabled: true,
    dsn,
    environment: environment || 'production',
    release: release || undefined,
    sendDefaultPii: false,
    tracesSampleRate: 0.1,
    beforeSend: unlessShared,
    beforeSendTransaction: unlessShared,
  };
}
