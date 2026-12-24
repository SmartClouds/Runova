import { FakeServerChanges } from '@shared/deploy/testing/fakeServerChanges';
import { FakeSshGuard } from '@shared/deploy/testing/fakeSshGuard';
import { act, screen, within } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { queryKeys } from '@/lib/queryKeys';
import { renderWithProviders } from '../../../../../test/renderer/renderWithProviders';
import { notSetUp } from '../errorReporting/testing/fixtures';
import { CHECKLIST } from './checklist/testing/fixtures';
import { MARIA, SERVER, signedIn, THIS_COMPUTER, THIS_SESSION } from './testing/fixtures';

/**
 * A server's Security area shows only what the signed-in role may use: users for Owners, the
 * audit trail for Admins and Owners, and everyone's own devices and sessions. Without a session
 * it offers the way in instead of a dead end.
 */

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { SecurityPanel } = await import('./SecurityPanel');

const SSH_GUARD = new FakeSshGuard({ now: () => Date.now(), userName: () => 'maria' });

/** Shows the page's address, which is where the open tab is kept. */
function Address(): React.JSX.Element {
  return <output data-testid="address">{useLocation().search}</output>;
}

const SERVER_CHANGES = new FakeServerChanges({
  now: () => Date.now(),
  userName: () => 'maria',
  raise: () => undefined,
  resolve: () => undefined,
});

function renderPanel(access: unknown, route?: string) {
  return renderWithProviders(
    <>
      <SecurityPanel server={SERVER} />
      <Address />
    </>,
    {
      route,
      bridge: {
        'deploy.access': access,
        'deploySecurity.listUsers': async () => [MARIA],
        'deploySecurity.listDevices': async () => [THIS_COMPUTER],
        'deploySecurity.listSessions': async () => [THIS_SESSION],
        'deploySecurity.queryAudit': async () => ({ events: [] }),
        'deployHardening.checklist': async () => CHECKLIST,
        'deployErrorReporting.status': async () => notSetUp(),
        'deploySshGuard.attempts': async () => SSH_GUARD.attempts(),
        'deploySshGuard.blocks': async () => SSH_GUARD.blocks(),
        'deployServerChanges.report': async () => SERVER_CHANGES.report({ allStatuses: false }),
      },
    },
  );
}

describe('SecurityPanel', () => {
  it('shimmers while it finds out who is signed in', () => {
    const { container } = renderPanel(() => new Promise(() => undefined));

    expect(container.querySelector('[aria-busy="true"] .shimmer')).not.toBeNull();
  });

  it('offers the way in when this computer is not signed in', async () => {
    renderPanel(async () => ({ state: 'needs-sign-in' }));

    expect(await screen.findByText('Sign in to Production')).toBeTruthy();
    expect(
      screen.getByText('Sign in to see who can reach it, and from which computers.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByRole('button', { name: 'Restore a backup over SSH' })).toBeTruthy();
  });

  it('gives an Owner the checklist, users, devices and sessions, the audit trail and backups, starting with the checklist', async () => {
    const { user } = renderPanel(async () => signedIn(['owner']));

    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'Checklist',
      'SSH sign-ins',
      'Changes',
      'Processes',
      'Blocklists',
      'Users',
      'Devices and sessions',
      'Audit trail',
      'Backups',
      'Error reporting',
      'Connection',
    ]);
    expect(await screen.findByRole('list', { name: 'Checklist' })).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: 'Users' }));
    expect(await screen.findByRole('listitem', { name: 'maria' })).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: 'Backups' }));
    expect(await screen.findByRole('button', { name: 'Back up now' })).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: 'Audit trail' }));

    expect(await screen.findByText('Nothing has been recorded yet.')).toBeTruthy();
  });

  it('gives an Admin the checklist, devices of everyone and the audit trail, but no users or backups', async () => {
    const { user } = renderPanel(async () => signedIn(['admin']));

    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'Checklist',
      'SSH sign-ins',
      'Changes',
      'Processes',
      'Blocklists',
      'Devices and sessions',
      'Audit trail',
      'Error reporting',
      'Connection',
    ]);
    await user.click(screen.getByRole('tab', { name: 'Devices and sessions' }));
    expect(await screen.findByText(/Every computer enrolled on this core/)).toBeTruthy();
    const devices = await screen.findByRole('list', { name: 'Devices' });
    expect(within(devices).getByRole('listitem', { name: 'Maria-PC' })).toBeTruthy();
  });

  it('puts secure access first, with the core domain and direct TLS under Advanced', async () => {
    const { user } = renderPanel(async () => signedIn(['owner']));
    await user.click(await screen.findByRole('tab', { name: 'Connection' }));

    expect(await screen.findByRole('heading', { name: 'Secure access' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Core domain' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /Advanced/ }));

    expect(await screen.findByRole('heading', { name: 'Core domain' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Direct TLS' })).toBeTruthy();
  });

  it('opens error reporting from its tab, with the form for an Owner and none for an Admin', async () => {
    const owner = renderPanel(async () => signedIn(['owner']));
    await owner.user.click(await screen.findByRole('tab', { name: 'Error reporting' }));
    expect(await screen.findByLabelText('Sentry DSN')).toBeTruthy();
    owner.unmount();

    const admin = renderPanel(async () => signedIn(['admin']));
    await admin.user.click(await screen.findByRole('tab', { name: 'Error reporting' }));
    expect(await screen.findByText(/An Owner can set this up/)).toBeTruthy();
    expect(screen.queryByLabelText('Sentry DSN')).toBeNull();
  });

  it('moves an Owner who stepped down off the Users tab', async () => {
    const { queryClient, user } = renderPanel(async () => signedIn(['owner']));
    expect(await screen.findByRole('tab', { name: 'Users' })).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: 'Users' }));

    act(() => {
      queryClient.setQueryData(queryKeys.deployAccess('srv-1'), signedIn(['admin']));
    });

    expect(await screen.findByRole('list', { name: 'Checklist' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Users' })).toBeNull();
  });

  it('keeps the open tab in the address, with the first tab left out', async () => {
    const { user } = renderPanel(
      async () => signedIn(['owner']),
      '/deploy?server=srv-1&view=security',
    );

    await user.click(await screen.findByRole('tab', { name: 'Audit trail' }));
    expect(screen.getByTestId('address').textContent).toBe('?server=srv-1&view=security&tab=audit');

    await user.click(screen.getByRole('tab', { name: 'Checklist' }));
    expect(screen.getByTestId('address').textContent).toBe('?server=srv-1&view=security');
  });

  it('opens the tab the address names, as when Deploy is opened again', async () => {
    renderPanel(async () => signedIn(['owner']), '/deploy?server=srv-1&view=security&tab=backups');

    expect(await screen.findByRole('button', { name: 'Back up now' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Backups' }).getAttribute('data-state')).toBe('active');
    expect(screen.getByRole('tab', { name: 'Checklist' }).getAttribute('data-state')).toBe(
      'inactive',
    );
  });

  it('starts on the first tab when the address names one the role cannot use, or none it knows', async () => {
    const admin = renderPanel(
      async () => signedIn(['admin']),
      '/deploy?server=srv-1&view=security&tab=users',
    );
    expect(await admin.findByRole('list', { name: 'Checklist' })).toBeTruthy();
    admin.unmount();

    const viewer = renderPanel(
      async () => signedIn(['viewer']),
      '/deploy?server=srv-1&view=security&tab=bogus',
    );
    expect(await viewer.findByText(/Your computers enrolled on this core/)).toBeTruthy();
  });

  it('gives a Viewer the blocklists and their own devices and sessions only', async () => {
    renderPanel(async () => signedIn(['viewer']));

    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'SSH sign-ins',
      'Blocklists',
      'Devices and sessions',
      'Connection',
    ]);
    expect(await screen.findByText(/Your computers enrolled on this core/)).toBeTruthy();
    expect(screen.getByText('Your sessions')).toBeTruthy();
  });

  it('opens Changes from the address a server change alert links to, for an Admin (T037)', async () => {
    renderPanel(async () => signedIn(['admin']), '/deploy?server=srv-1&view=security&tab=changes');

    expect(await screen.findByText(/Nothing changed since the baseline was taken/)).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Changes' }).getAttribute('data-state')).toBe('active');
  });

  it('opens SSH sign-ins from the address an SSH alert links to, for every role (T031)', async () => {
    renderPanel(async () => signedIn(['viewer']), '/deploy?server=srv-1&view=security&tab=ssh');

    expect(await screen.findByText('No wrong SSH passwords in the last 7 days.')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'SSH sign-ins' }).getAttribute('data-state')).toBe(
      'active',
    );
  });
});
