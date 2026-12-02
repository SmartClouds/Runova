// @vitest-environment jsdom
import './setup/dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import ApiClientList from '../src/components/admin/ApiClientList';
import ItemList from '../src/components/admin/ItemList';
import UserList from '../src/components/admin/UserList';
import { NEWS_ITEM } from './fixtures/admin/items';
import { API_CLIENT, page, STAFF_USER } from './fixtures/admin/staff';
import { fakeFetch, json, problem } from './helpers/fakeAdminFetch';

const me = { ...STAFF_USER, id: 1, displayName: 'Ada Admin', roles: ['Admin'], version: '1' };
const sam = { ...STAFF_USER, id: 7, displayName: 'Sam Editor', version: '70' };
const eda = { ...STAFF_USER, id: 8, displayName: 'Eda Editor', version: '80' };
const old = { ...STAFF_USER, id: 9, displayName: 'Old Editor', disabled: true, version: '90' };

const USERS = 'GET /api/v1/users?page=1&pageSize=20';
const box = (name: string) => screen.getByRole('checkbox', { name: `Select ${name}` });
const all = () => screen.getByRole('checkbox', { name: 'Select all on this page' });
const status = () => screen.getByRole('status');

beforeEach(() => {
  document.cookie = 'XSRF-TOKEN=xsrf; path=/';
  window.history.replaceState(null, '', '/admin/users');
});

describe('selecting users', () => {
  it('takes everyone on the page but yourself, and offers only what would change someone', async () => {
    fakeFetch({ [USERS]: json(page([me, sam, old])) });
    const user = userEvent.setup();
    render(<UserList selfId={1} />);
    await screen.findByRole('link', { name: 'Sam Editor' });

    expect(box('Ada Admin')).toBeDisabled();
    expect(box('Ada Admin')).toHaveAccessibleDescription('This is your own account.');
    expect(screen.queryByRole('button', { name: /Disable|Enable/ })).toBeNull();

    await user.click(box('Sam Editor'));
    expect(screen.getByText('1 selected')).toBeVisible();
    expect(all()).toBePartiallyChecked();
    expect(screen.getByRole('button', { name: 'Disable' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Enable/ })).toBeNull();

    await user.click(all());
    expect(screen.getByText('2 selected')).toBeVisible();
    expect(box('Ada Admin')).not.toBeChecked();
    // One of the two can be disabled, the other enabled.
    expect(screen.getByRole('button', { name: 'Disable (1)' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Enable (1)' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(screen.queryByText(/ selected$/)).toBeNull();
  });

  it('forgets the selection when the list shows something else', async () => {
    fakeFetch({
      [USERS]: json(page([sam])),
      'GET /api/v1/users?sort=name&page=1&pageSize=20': json(page([sam])),
    });
    const user = userEvent.setup();
    render(<UserList selfId={1} />);
    await screen.findByRole('link', { name: 'Sam Editor' });
    await user.click(box('Sam Editor'));

    await user.click(screen.getByRole('button', { name: 'Name' }));

    await waitFor(() => expect(screen.queryByText('1 selected')).toBeNull());
    expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
    expect(window.location.search).toBe('?sort=name');
    expect(box('Sam Editor')).not.toBeChecked();
  });
});

describe('disabling several users', () => {
  it('asks first, sends each version, and leaves what failed selected', async () => {
    const api = fakeFetch({
      [USERS]: [
        json(page([sam, eda])),
        json(page([{ ...sam, disabled: true, version: '71' }, eda])),
      ],
      'PATCH /api/v1/users/7': json({ ...sam, disabled: true }),
      'PATCH /api/v1/users/8': problem(412, 'version-mismatch'),
    });
    const user = userEvent.setup();
    render(<UserList selfId={1} />);
    await screen.findByRole('link', { name: 'Sam Editor' });
    await user.click(all());

    const disable = screen.getByRole('button', { name: 'Disable' });
    await user.click(disable);
    const dialog = await screen.findByRole('alertdialog', { name: 'Disable 2 users?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(disable).toHaveFocus();
    expect(api.calls('PATCH /api/v1/users/7')).toHaveLength(0);

    await user.click(disable);
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Disable' }),
    );

    await waitFor(() => expect(status()).toHaveTextContent('Disabled 1 of 2.'));
    for (const [path, version] of [
      ['PATCH /api/v1/users/7', '"70"'],
      ['PATCH /api/v1/users/8', '"80"'],
    ]) {
      const [call] = api.calls(path);
      expect(call.headers.get('If-Match')).toBe(version);
      expect(call.json()).toEqual({ disabled: true });
    }
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Eda Editor: Changed since the list loaded. Run it again to retry.',
    );
    await waitFor(() => expect(api.calls(USERS)).toHaveLength(2));
    expect(box('Eda Editor')).toBeChecked();
    expect(box('Sam Editor')).not.toBeChecked();
  });

  it('enables from a row menu without asking, leaving the selection alone', async () => {
    const api = fakeFetch({
      [USERS]: json(page([sam, old])),
      'PATCH /api/v1/users/9': json({ ...old, disabled: false }),
    });
    const user = userEvent.setup();
    render(<UserList selfId={1} />);
    await screen.findByRole('link', { name: 'Sam Editor' });
    await user.click(box('Sam Editor'));

    await user.click(screen.getByRole('button', { name: 'Actions for Old Editor' }));
    expect(screen.getByRole('menuitem', { name: 'Open' })).toHaveAttribute(
      'href',
      '/admin/users/9',
    );
    expect(screen.queryByRole('menuitem', { name: 'Disable' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Enable' }));

    await waitFor(() => expect(status()).toHaveTextContent('Enabled 1 of 1.'));
    expect(api.calls('PATCH /api/v1/users/9')[0].json()).toEqual({ disabled: false });
    expect(box('Sam Editor')).toBeChecked();
  });
});

describe('archiving news', () => {
  it('archives what is selected with its version, and not what already is', async () => {
    window.history.replaceState(null, '', '/admin/news');
    const list =
      'GET /api/v1/news?status=draft&status=scheduled&status=published&page=1&pageSize=20';
    const api = fakeFetch({
      [list]: [json(page([NEWS_ITEM])), json(page([]))],
      'DELETE /api/v1/news/42': new Response(null, { status: 204 }),
    });
    const user = userEvent.setup();
    render(<ItemList kind="news" />);
    await screen.findByRole('link', { name: NEWS_ITEM.title });

    await user.click(box(NEWS_ITEM.title));
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: `Archive ${NEWS_ITEM.title}?`,
    });
    await user.click(within(dialog).getByRole('button', { name: 'Archive' }));

    expect(await screen.findByText('Nothing here yet.')).toBeVisible();
    expect(api.calls('DELETE /api/v1/news/42')[0].headers.get('If-Match')).toBe('"12"');
    expect(status()).toHaveTextContent('Archived 1 of 1.');
  });
});

describe('revoking API clients', () => {
  it('revokes from the row menu after the warning', async () => {
    window.history.replaceState(null, '', '/admin/api-clients');
    const list = 'GET /api/v1/api-clients?revoked=false&page=1&pageSize=20';
    const api = fakeFetch({
      [list]: [json(page([API_CLIENT])), json(page([]))],
      'DELETE /api/v1/api-clients/3': new Response(null, { status: 204 }),
    });
    const user = userEvent.setup();
    render(<ApiClientList />);
    await screen.findByRole('link', { name: 'Advisory importer' });

    await user.click(screen.getByRole('button', { name: 'Actions for Advisory importer' }));
    await user.click(screen.getByRole('menuitem', { name: 'Revoke' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Revoke Advisory importer?' });
    expect(dialog).toHaveTextContent('This can not be undone');
    expect(api.calls('DELETE /api/v1/api-clients/3')).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Revoke' }));

    expect(await screen.findByText('No API clients here.')).toBeVisible();
    expect(api.calls('DELETE /api/v1/api-clients/3')[0].headers.get('If-Match')).toBe('"887"');
  });
});
