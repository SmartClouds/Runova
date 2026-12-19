import type { AlertInfo } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { screen, within } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../test/renderer/renderWithProviders';
import { AlertsCard } from './AlertsCard';
import { SERVER, sampleAlert } from './testing/fixtures';

/**
 * Each open alert names the part of the server it is about, and a click on that name opens it,
 * so nobody has to guess which site or tab "15 wrong SSH passwords" belongs to.
 */

const NOW = 1_700_000_000_000;

function Where() {
  const location = useLocation();
  return <output aria-label="Address">{`${location.pathname}${location.search}`}</output>;
}

function renderCard(alerts: AlertInfo[], onAcknowledge?: (alert: AlertInfo) => void) {
  return renderWithProviders(
    <>
      <AlertsCard
        serverId={SERVER.id}
        alerts={alerts}
        ready
        error={null}
        now={NOW}
        acknowledging={null}
        onAcknowledge={onAcknowledge}
      />
      <Where />
    </>,
    { route: `/deploy?server=${SERVER.id}` },
  );
}

const SHELL = sampleAlert({
  id: 1,
  kind: 'webShellAnswered',
  severity: 'critical',
  resource: 'site:kungfutoa-ca',
  message: 'A web shell path answered on kungfutoa-ca: /fa (200). The site may be compromised.',
  lastSeenAtUnixMs: NOW - 60_000,
});
const SSH = sampleAlert({
  id: 2,
  kind: 'sshBruteForce',
  severity: 'warning',
  resource: 'ssh',
  message: '15 wrong SSH passwords from 1 address.',
  lastSeenAtUnixMs: NOW - 53_000,
});
const REBOOT = sampleAlert({
  id: 3,
  kind: 'rebootRequired',
  severity: 'info',
  resource: 'system',
  message: 'A reboot would finish an update.',
  lastSeenAtUnixMs: NOW - 10_000,
});

describe('AlertsCard', () => {
  it('names where each alert is, and opens that place on click', async () => {
    const { user } = renderCard([SHELL, SSH]);
    const rows = within(screen.getByRole('list', { name: 'Open alerts' })).getAllByRole('listitem');

    const site = within(rows[0]).getByRole('button', { name: 'Open Traffic: kungfutoa-ca' });
    expect(site).toHaveTextContent('Traffic: kungfutoa-ca');
    expect(within(rows[1]).getByRole('button', { name: 'Open Security: SSH' })).toHaveTextContent(
      'Security: SSH',
    );

    await user.click(site);
    expect(screen.getByRole('status', { name: 'Address' })).toHaveTextContent(
      `/deploy?server=${SERVER.id}&view=traffic&traffic=kungfutoa-ca&panel=security&attack=shell`,
    );

    await user.click(screen.getByRole('button', { name: 'Open Security: SSH' }));
    expect(screen.getByRole('status', { name: 'Address' })).toHaveTextContent(
      `/deploy?server=${SERVER.id}&view=security&tab=ssh`,
    );
  });

  it('shows no place for an alert the Overview itself handles', () => {
    renderCard([REBOOT]);
    const row = within(screen.getByRole('list', { name: 'Open alerts' })).getByRole('listitem');
    expect(within(row).queryByRole('button', { name: /^Open / })).toBeNull();
    expect(row).toHaveTextContent('A reboot would finish an update.');
  });

  it('keeps Acknowledge apart from the place, so one click does not do the other', async () => {
    const acknowledge = vi.fn();
    const { user } = renderCard([SSH], acknowledge);
    await user.click(screen.getByRole('button', { name: /Acknowledge/ }));
    expect(acknowledge).toHaveBeenCalledWith(SSH);
    expect(screen.getByRole('status', { name: 'Address' })).toHaveTextContent(
      `/deploy?server=${SERVER.id}`,
    );
    expect(screen.getByRole('status', { name: 'Address' })).not.toHaveTextContent('view=');
  });

  it('shows a site name as text, whatever characters it holds', () => {
    renderCard([{ ...SHELL, resource: 'site:<b>x</b>&view=files' }]);
    const link = screen.getByRole('button', { name: 'Open Traffic: <b>x</b>&view=files' });
    expect(link).toHaveTextContent('Traffic: <b>x</b>&view=files');
    expect(link.querySelector('b')).toBeNull();
  });
});
