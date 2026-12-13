import { describe, expect, it } from 'vitest';
import { sentryOptions } from '../src/lib/sentry';

describe('sentryOptions', () => {
  it('turns Sentry off when the DSN is empty', () => {
    expect(sentryOptions({ dsn: '', environment: 'production', release: '1.0.0' })).toEqual({
      enabled: false,
    });
    expect(sentryOptions({})).toEqual({ enabled: false });
  });

  it('passes the DSN, environment and release from the environment', () => {
    expect(
      sentryOptions({
        dsn: 'https://key@o1.ingest.sentry.io/1',
        environment: 'staging',
        release: '',
      }),
    ).toMatchObject({
      enabled: true,
      dsn: 'https://key@o1.ingest.sentry.io/1',
      environment: 'staging',
      release: undefined,
      sendDefaultPii: false,
      tracesSampleRate: 0.1,
    });
  });

  it('never sends the address of a shared board, which is the key to it', () => {
    const options = sentryOptions({ dsn: 'https://key@o1.ingest.sentry.io/1' });
    const event = (url?: string) => ({ request: { url } });
    for (const send of [options.beforeSend, options.beforeSendTransaction]) {
      expect(send?.(event('https://runovahq.com/b/secret?card=1'))).toBeNull();
      expect(send?.(event('/api/v1/shared-boards/secret/cards/1'))).toBeNull();
      expect(send?.({ transaction: '/b/secret' })).toBeNull();
      const traced = { contexts: { trace: { data: { 'url.full': 'https://a.test/b/secret' } } } };
      expect(send?.(traced)).toBeNull();
      const other = event('https://runovahq.com/blog/boards');
      expect(send?.(other)).toBe(other);
      expect(send?.(event())).toEqual(event());
    }
  });

  it('defaults the environment to production', () => {
    expect(sentryOptions({ dsn: 'https://key@o1.ingest.sentry.io/1' }).environment).toBe(
      'production',
    );
  });
});
