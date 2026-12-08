import { encodeCoreError } from '@shared/coreErrors';
import type { SshSignInSettings } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { SERVER, signedIn } from '../testing/fixtures';

/**
 * The SSH sign-in settings (T033): when sign-ins tell anyone, the trusted networks and how long
 * sign-ins are kept. Only an Owner saves them, after a step-up; the form's own check speaks first,
 * and everyone else reads.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { SshSignInSettingsDialog } = await import('./SshSignInSettingsDialog');

const SETTINGS: SshSignInSettings = { notify: 'newPlaces', trusted: ['10.0.0.0/8'], keepDays: 90 };

function renderDialog(options: { owner?: boolean; bridge?: Record<string, unknown> } = {}) {
  const onClose = vi.fn();
  const view = renderWithProviders(
    <SshSignInSettingsDialog
      server={SERVER}
      settings={SETTINGS}
      owner={options.owner ?? true}
      onClose={onClose}
    />,
    {
      bridge: {
        'deploy.access': async () => signedIn(['owner']),
        'deploy.stepUpSaved': async () => false,
        'deploySshGuard.saveSignInSettings': vi.fn(async ({ settings }) => ({
          problems: [],
          settings,
        })),
        ...options.bridge,
      },
    },
  );
  return { ...view, onClose };
}

beforeEach(() => {
  toast.success.mockClear();
  toast.error.mockClear();
});

describe('SshSignInSettingsDialog', () => {
  it('shows the settings as they stand', () => {
    renderDialog();

    expect(screen.getByRole('radio', { name: /Only from new places/ })).toBeChecked();
    expect(screen.getByLabelText('Trusted addresses and networks')).toHaveValue('10.0.0.0/8');
    expect(screen.getByLabelText('Keep sign-ins for (days)')).toHaveValue('90');
  });

  it('says what is wrong before anything is sent', async () => {
    const save = vi.fn();
    const { user } = renderDialog({ bridge: { 'deploySshGuard.saveSignInSettings': save } });

    await user.type(screen.getByLabelText('Trusted addresses and networks'), '\noffice');
    await user.clear(screen.getByLabelText('Keep sign-ins for (days)'));
    await user.type(screen.getByLabelText('Keep sign-ins for (days)'), '3');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Keep sign-ins for 7 to 365 days.')).toBeInTheDocument();
    expect(
      screen.getByText("'office' is not an address or a network like 203.0.113.0/24."),
    ).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it('saves for an Owner after a step-up', async () => {
    let calls = 0;
    const { user, bridge, onClose } = renderDialog({
      bridge: {
        'deploySshGuard.saveSignInSettings': vi.fn(async ({ settings }) => {
          calls += 1;
          if (calls === 1)
            throw new Error(encodeCoreError('stepUpRequired', 'Needs your password.'));
          return { problems: [], settings };
        }),
      },
    });

    await user.click(screen.getByRole('radio', { name: /Every sign-in/ }));
    await user.type(screen.getByLabelText('Trusted addresses and networks'), '\n203.0.113.0/24');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.type(await screen.findByLabelText('Password'), 'secret');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() =>
      expect(bridge.$fn('deploySshGuard.saveSignInSettings')).toHaveBeenLastCalledWith({
        serverId: SERVER.id,
        settings: { notify: 'every', trusted: ['10.0.0.0/8', '203.0.113.0/24'], keepDays: 90 },
        password: 'secret',
      }),
    );
    expect(toast.success).toHaveBeenCalledWith('SSH sign-in notices saved.');
    expect(onClose).toHaveBeenCalled();
  });

  it('shows what the core refused', async () => {
    const { user } = renderDialog({
      bridge: {
        'deploySshGuard.saveSignInSettings': vi.fn(async () => ({
          problems: ['The trusted list holds at most 100 entries.'],
          settings: SETTINGS,
        })),
      },
    });

    await user.click(screen.getByRole('radio', { name: /Never/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText('The trusted list holds at most 100 entries.'),
    ).toBeInTheDocument();
  });

  it('only shows the settings to someone who is not an Owner', () => {
    renderDialog({ owner: false });

    expect(screen.getByRole('radio', { name: /Every sign-in/ })).toBeDisabled();
    expect(screen.getByLabelText('Trusted addresses and networks')).toBeDisabled();
    expect(screen.getByText(/Only an Owner can change/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
});
