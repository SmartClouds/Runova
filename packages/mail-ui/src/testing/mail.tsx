import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { Toaster } from 'sonner';
import { vi } from 'vitest';
import { ConfirmDialogHost } from '@/components/ConfirmDialog';
import { TooltipProvider } from '@/components/ui/tooltip';
import { MailClient, type MailRequest } from '../api/client';
import type { AccountDto } from '../api/types';
import { type MailHost, MailProvider, newQueryClient } from '../parts/mail';
import { PasswordQuestion } from '../parts/PasswordQuestion';

type Answer = unknown | ((request: MailRequest) => unknown);

/** An answer that is a refusal, as the mail server words it. */
export class Refusal {
  constructor(
    readonly status: number,
    readonly slug: string,
    readonly detail = 'What went wrong.',
    readonly extra: Record<string, unknown> = {},
  ) {}
}

/**
 * A mail server for a test. `answers` has the body for each "METHOD /route" (without `/api/v1` and
 * the query), and a function may look at the request. What is not in it is a mistake of the test.
 */
export class FakeMail {
  readonly requests: MailRequest[] = [];
  readonly client: MailClient;

  constructor(public answers: Record<string, Answer>) {
    this.client = new MailClient('test', async (request) => {
      this.requests.push(request);
      const route = `${request.method} ${request.path.replace('/api/v1', '').split('?')[0]}`;
      if (!(route in this.answers)) throw new Error(`The test has no answer for ${route}`);
      const answer = this.answers[route];
      const body = typeof answer === 'function' ? await answer(request) : answer;
      return body instanceof Refusal
        ? {
            status: body.status,
            body: {
              type: `https://runovahq.com/problems/${body.slug}`,
              title: 'A title',
              detail: body.detail,
              ...body.extra,
            },
          }
        : { status: body === undefined ? 204 : 200, body };
    });
  }

  /** What was sent with "METHOD /route", in order. */
  sent(route: string): unknown[] {
    return this.requests
      .filter((r) => `${r.method} ${r.path.replace('/api/v1', '').split('?')[0]}` === route)
      .map((r) => r.json);
  }
}

export const person = (change: Partial<AccountDto> = {}): AccountDto => ({
  id: 'me',
  email: 'sam@example.com',
  displayName: 'Sam',
  role: 'owner',
  mustChangePassword: false,
  twoFactorEnabled: false,
  createdAt: 0,
  ...change,
});

/** Draws a screen on a fake server, at an address. */
export function show(
  screen: ReactNode,
  mail: FakeMail,
  {
    at = '/admin',
    me = person(),
    hostname = 'mail.example.com' as string | null,
    update = undefined as MailHost['update'],
  } = {},
) {
  const openExternal = vi.fn();
  const place = { current: at };
  const Where = () => {
    const { pathname, search } = useLocation();
    place.current = pathname + search;
    return null;
  };
  const view = render(
    <QueryClientProvider client={newQueryClient()}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[at]}>
          <MailProvider
            me={me}
            host={{ client: mail.client, base: '/admin', openExternal, hostname, update }}
          >
            {screen}
          </MailProvider>
          <Where />
        </MemoryRouter>
        <PasswordQuestion client={mail.client} />
        <ConfirmDialogHost />
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { ...view, openExternal, place, user: userEvent.setup() };
}
