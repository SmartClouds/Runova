import { type AccountDto, MailClient, type MailRequest, newQueryClient } from '@runova/mail-ui';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { App } from './App';
import { mailbox } from './mail/testing/samples';
import { startTheme } from './theme';

vi.mock('./mail/live', () => ({ useLive: () => undefined }));

const person = (change: Partial<AccountDto> = {}): AccountDto => ({
  id: 'me',
  email: 'sam@example.com',
  displayName: 'Sam',
  role: 'domainAdmin',
  mustChangePassword: false,
  twoFactorEnabled: false,
  createdAt: 0,
  ...change,
});

/** A server with one account, which is signed in or not. */
function server(state: {
  me: AccountDto | null;
  setupRequired?: boolean;
  down?: boolean;
  hasMailbox?: boolean;
}) {
  const requests: string[] = [];
  const answers: Record<string, (request: MailRequest) => unknown> = {
    'GET /health': () => ({
      status: 'ok',
      version: '1',
      setupRequired: state.setupRequired ?? false,
    }),
    'GET /me': () => state.me ?? 401,
    'POST /auth/sign-in': () => {
      state.me ??= person();
      return state.me;
    },
    'POST /auth/sign-out': () => {
      state.me = null;
    },
    'PUT /me/password': () => {
      state.me = person({ ...state.me, mustChangePassword: false });
      return state.me;
    },
    'POST /setup': () => {
      state.setupRequired = false;
      state.me = person({ role: 'owner' });
      return state.me;
    },
    'GET /mail': () => (state.hasMailbox ? mailbox() : 404),
    'GET /mail/threads': () => ({ items: [], next: null }),
    'GET /me/sessions': () => [],
    'GET /admin/domains': () => (state.me ? { domains: [], available: [], problem: null } : 401),
    'GET /admin/cloudflare': () => ({ connected: false, tokenPage: '', rights: [], address: null }),
    'GET /admin/providers': () => ({ providers: [], kinds: [] }),
  };
  const client = new MailClient('test', async (request) => {
    if (state.down) throw new TypeError('Failed to fetch');
    const route = `${request.method} ${request.path.replace('/api/v1', '').split('?')[0]}`;
    requests.push(route);
    const body = answers[route]?.(request);
    if (body === 404) {
      return {
        status: 404,
        body: { type: 'https://runovahq.com/problems/not-found', detail: 'No mailbox.' },
      };
    }
    return body === 401
      ? {
          status: 401,
          body: { type: 'https://runovahq.com/problems/unauthorized', detail: 'Sign in.' },
        }
      : { status: body === undefined ? 204 : 200, body };
  });
  return { client, requests, state };
}

function start(client: MailClient, at = '/') {
  const place = { current: at };
  const Where = () => {
    place.current = useLocation().pathname;
    return null;
  };
  render(
    <QueryClientProvider client={newQueryClient()}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[at]}>
          <App client={client} />
          <Where />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { place, user: userEvent.setup() };
}

describe('the web app', () => {
  beforeEach(() => localStorage.clear());

  it('signs in, goes where one wanted to go, and signs out', async () => {
    const { client, requests } = server({ me: null });
    const { user, place } = start(client, '/admin/domains');

    await user.type(await screen.findByLabelText('Email address'), 'sam@example.com');
    await user.type(screen.getByLabelText('Password'), 'secret words{Enter}');
    expect(await screen.findByText('No domain yet')).toBeVisible();
    expect(place.current).toBe('/admin/domains');
    await user.click(screen.getByRole('button', { name: 'Account of Sam' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }));

    expect(await screen.findByText('Sign in to Runova Mail')).toBeVisible();
    expect(requests).toContain('POST /auth/sign-out');
  });

  it('asks to sign in again when the session is over', async () => {
    const { client, state } = server({ me: person() });
    const { user } = start(client, '/account');
    expect(await screen.findByText('Where you are signed in')).toBeVisible();

    state.me = null;
    await user.click(screen.getByRole('link', { name: 'Admin' }));

    expect(await screen.findByText('Sign in to Runova Mail')).toBeVisible();
  });

  it('asks for an own password before anything else', async () => {
    const { client } = server({ me: person({ mustChangePassword: true }) });
    const { user } = start(client);

    await user.type(await screen.findByLabelText('Password you were given'), 'given');
    await user.type(screen.getByLabelText('New password'), 'a long password{Enter}');

    expect(await screen.findByText('No domain yet')).toBeVisible();
  });

  it('sets an empty server up, and goes on with the guide', async () => {
    const { client } = server({ me: null, setupRequired: true });
    const { user, place } = start(client);

    await user.type(await screen.findByLabelText('Setup code'), 'CODE');
    await user.type(screen.getByLabelText('Your name'), 'Sam');
    await user.type(screen.getByLabelText('Email address'), 'sam@example.com');
    await user.type(screen.getByLabelText('Password'), 'a long password{Enter}');

    expect(await screen.findByText('Set up your mail server')).toBeVisible();
    expect(place.current).toBe('/admin/setup');
  });

  it('brings somebody without a role to their account', async () => {
    const { client } = server({ me: person({ role: 'user' }) });
    const { place } = start(client, '/admin/people');

    expect(await screen.findByText('Where you are signed in')).toBeVisible();
    expect(place.current).toBe('/settings/account');
    expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();
  });

  it('opens the mail of somebody who has a mailbox, next to the admin panel', async () => {
    const { client } = server({ me: person(), hasMailbox: true });
    const { user, place } = start(client);

    expect(await screen.findByLabelText('Search mail')).toBeVisible();
    expect(place.current).toBe('/mail/inbox');
    await user.click(screen.getByRole('link', { name: 'Admin' }));
    expect(await screen.findByText('No domain yet')).toBeVisible();
    expect(screen.queryByLabelText('Search mail')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Account of Sam' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Settings' }));
    expect(await screen.findByRole('heading', { name: 'General' })).toBeVisible();
    expect(place.current).toBe('/settings/general');
  });

  it('says that the server does not answer, and tries again', async () => {
    const { client, state } = server({ me: person(), down: true });
    const { user } = start(client);

    expect(
      await screen.findByText('The mail server does not answer', {}, { timeout: 10_000 }),
    ).toBeVisible();
    state.down = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('No domain yet')).toBeVisible();
  });

  it('keeps the chosen theme', async () => {
    startTheme();
    const { client } = server({ me: person() });
    const { user } = start(client);

    await user.click(await screen.findByRole('button', { name: 'Account of Sam' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Dark' }));
    await waitFor(() => expect(document.documentElement).toHaveClass('dark'));
    expect(localStorage.getItem('runova-mail-theme')).toBe('dark');

    await user.click(screen.getByRole('button', { name: 'Account of Sam' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Like the system' }));
    expect(document.documentElement).not.toHaveClass('dark');
    expect(localStorage.length).toBe(0);
  });
});
