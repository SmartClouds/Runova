// @vitest-environment jsdom
import './setup/dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { MailServers } from '../src/components/account/MailServers';
import type { MailServer } from '../src/lib/account/api';
import { fakeFetch, json, problem } from './helpers/fakeAdminFetch';

const HOME: MailServer = {
  id: 3,
  serverId: '7a1f0a6e-58a1-4d1b-9d0c-0d3c1f6f2a11',
  name: 'Home',
  registered: true,
  keyExpiresAt: null,
  phones: 2,
  createdAt: new Date(Date.now() - 86_400_000 * 3).toISOString(),
  lastEventAt: new Date(Date.now() - 7_200_000).toISOString(),
};
const WAITING: MailServer = {
  ...HOME,
  id: 4,
  name: 'Work',
  registered: false,
  phones: 0,
  lastEventAt: null,
  keyExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
};
const KEY = `rmk1.${'k'.repeat(43)}`;
const list = (...items: MailServer[]) => json({ items, limit: 5 });
const GET = 'GET /api/v1/mail-servers';

beforeEach(() => {
  document.cookie = 'XSRF-TOKEN=xsrf; path=/';
});

describe('MailServers', () => {
  it('says what it is for while there is none', async () => {
    fakeFetch({ [GET]: list() });
    render(<MailServers />);

    expect(await screen.findByText('No mail server yet')).toBeInTheDocument();
    expect(screen.getByText(/never sees your mail/)).toBeInTheDocument();
  });

  it('shows each server with its phones and its last mail', async () => {
    const late = { ...WAITING, id: 5, name: 'Old', keyExpiresAt: '2026-01-01T00:00:00Z' };
    fakeFetch({ [GET]: list(HOME, WAITING, late) });
    render(<MailServers />);

    const home = await screen.findByRole('listitem', { name: 'Home' });
    expect(within(home).getByText('Connected')).toBeInTheDocument();
    expect(home).toHaveTextContent('2 phones');
    expect(home).toHaveTextContent('last new mail 2 hours ago');
    expect(screen.getByRole('listitem', { name: 'Work' })).toHaveTextContent(
      'Waiting for the server',
    );
    expect(screen.getByRole('listitem', { name: 'Old' })).toHaveTextContent('The key ran out');
  });

  it('gives a new server its key once, inside the line that installs it', async () => {
    const api = fakeFetch({
      [GET]: [list(), list(WAITING)],
      'POST /api/v1/mail-servers': json({ server: WAITING, key: KEY }, { status: 201 }),
    });
    const user = userEvent.setup();
    render(<MailServers />);

    await user.click((await screen.findAllByRole('button', { name: 'Connect a server' }))[0]!);
    await user.type(screen.getByLabelText('Name'), ' Work ');
    await user.click(screen.getByRole('button', { name: 'Make a key' }));

    const install = await screen.findByLabelText('To install it on a server');
    expect(install).toHaveValue(
      `curl -fsSL https://runovahq.com/mail/install.sh | sudo sh -s -- --key ${KEY}`,
    );
    expect(screen.getByLabelText('For one that runs already')).toHaveValue(
      `sudo runova-mail connect ${KEY}`,
    );
    expect(screen.getByText(/shown this once/)).toBeInTheDocument();
    expect(api.calls('POST /api/v1/mail-servers')[0]?.json()).toEqual({ name: 'Work' });
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByLabelText('To install it on a server')).not.toBeInTheDocument();
    expect(await screen.findByRole('listitem', { name: 'Work' })).toBeInTheDocument();
  });

  it('says why a server was not added', async () => {
    fakeFetch({
      [GET]: list(HOME),
      'POST /api/v1/mail-servers': problem(400, 'validation-failed', {
        errors: { name: ['Give the server a name, up to 100 characters.'] },
      }),
    });
    const user = userEvent.setup();
    render(<MailServers />);

    await user.click(await screen.findByRole('button', { name: 'Connect a server' }));
    await user.type(screen.getByLabelText('Name'), 'x');
    await user.click(screen.getByRole('button', { name: 'Make a key' }));

    expect(await screen.findByText('Give the server a name, up to 100 characters.')).toBeVisible();
    expect(screen.getByLabelText('Name')).toHaveAttribute('aria-invalid', 'true');
  });

  it('stops at five', async () => {
    fakeFetch({ [GET]: list(...[1, 2, 3, 4, 5].map((id) => ({ ...HOME, id, name: `S${id}` }))) });
    render(<MailServers />);

    expect(await screen.findByText(/has 5 servers, which is the most/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect a server' })).not.toBeInTheDocument();
  });

  it('makes a new key for a server that was set up again', async () => {
    fakeFetch({
      [GET]: list(HOME),
      'POST /api/v1/mail-servers/3/keys': json({ server: HOME, key: KEY }, { status: 201 }),
    });
    const user = userEvent.setup();
    render(<MailServers />);

    await user.click(await screen.findByRole('button', { name: 'New key for Home' }));

    expect(await screen.findByLabelText('For one that runs already')).toHaveValue(
      `sudo runova-mail connect ${KEY}`,
    );
  });

  it('renames a server in place', async () => {
    const api = fakeFetch({
      [GET]: list(HOME),
      'PATCH /api/v1/mail-servers/3': json({ ...HOME, name: 'Cabin' }),
    });
    const user = userEvent.setup();
    render(<MailServers />);

    await user.click(await screen.findByRole('button', { name: 'Rename Home' }));
    const field = screen.getByLabelText('New name for Home');
    expect(field).toHaveValue('Home');
    expect(field).toHaveFocus();
    await user.clear(field);
    await user.type(field, 'Cabin{Enter}');

    expect(await screen.findByRole('listitem', { name: 'Cabin' })).toBeInTheDocument();
    expect(api.calls('PATCH /api/v1/mail-servers/3')[0]?.json()).toEqual({ name: 'Cabin' });
  });

  it('removes a server only after asking', async () => {
    const api = fakeFetch({
      [GET]: list(HOME, WAITING),
      'DELETE /api/v1/mail-servers/3': new Response(null, { status: 204 }),
    });
    const user = userEvent.setup();
    render(<MailServers />);

    await user.click(await screen.findByRole('button', { name: 'Remove Home' }));
    const question = screen.getByRole('alertdialog');
    expect(question).toHaveTextContent('Its mail stays where it is');
    await user.click(within(question).getByRole('button', { name: 'Cancel' }));
    expect(api.calls('DELETE /api/v1/mail-servers/3')).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Remove Home' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('listitem', { name: 'Home' })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('listitem', { name: 'Work' })).toBeInTheDocument();
  });

  it('keeps a server in the list when it could not be removed', async () => {
    fakeFetch({
      [GET]: list(HOME),
      'DELETE /api/v1/mail-servers/3': problem(503, 'unavailable', { detail: 'Try later.' }),
    });
    const user = userEvent.setup();
    render(<MailServers />);

    await user.click(await screen.findByRole('button', { name: 'Remove Home' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }),
    );

    expect(await screen.findByText('Try later.')).toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: 'Home' })).toBeInTheDocument();
  });
});
