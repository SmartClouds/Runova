import { encodeCoreError } from '@shared/coreErrors';
import type { SshGuardSettings } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { trafficFake } from '../../traffic/testing/fixtures';
import { SERVER, signedIn } from '../testing/fixtures';

/**
 * The SSH guard's settings (T031): Admins change the numbers with the core's limits shown as
 * problems, auto-block is an Owner's after a step-up, and everyone else only reads.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { SshGuardSettingsDialog } = await import('./SshGuardSettingsDialog');

const SETTINGS: SshGuardSettings = {
  enabled: true,
  attempts: 10,
  windowMinutes: 10,
  autoBlock: false,
  blockMinutes: 60,
};

function renderDialog(
  options: { admin?: boolean; owner?: boolean; bridge?: Record<string, unknown> } = {},
) {
  const onClose = vi.fn();
  const view = renderWithProviders(
    <SshGuardSettingsDialog
      server={SERVER}
      settings={SETTINGS}
      admin={options.admin ?? true}
      owner={options.owner ?? true}
      onClose={onClose}
    />,
    {
      bridge: {
        'deploy.access': async () => signedIn(['owner']),
        'deploy.stepUpSaved': async () => false,
        // Auto-block follows the ladder in Traffic settings (T034).
        'deployTraffic.status': async () => trafficFake().status(),
        'deploySshGuard.saveSettings': vi.fn(async ({ settings }) =>
          settings.attempts < 3
            ? { problems: ['Flag an address after 3 to 100 wrong passwords.'], settings: null }
            : { problems: [], settings: { ...SETTINGS, ...settings } },
        ),
        'deploySshGuard.saveAutoBlock': vi.fn(async ({ autoBlock }) => ({
          problems: [],
          settings: { ...SETTINGS, autoBlock },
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

describe('SshGuardSettingsDialog', () => {
  it('shows a number out of range as a problem, then saves once it holds', async () => {
    const { user, bridge, onClose } = renderDialog();
    const attempts = screen.getByLabelText('Flag an address after (wrong passwords)');
    await user.clear(attempts);
    await user.type(attempts, '2');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('Flag an address after 3 to 100 wrong passwords.'),
    ).toBeInTheDocument();

    await user.clear(attempts);
    await user.type(attempts, '5x');
    const block = screen.getByLabelText('Block by hand for (minutes)');
    await user.clear(block);
    await user.type(block, '120');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(bridge.$fn('deploySshGuard.saveSettings')).toHaveBeenLastCalledWith({
        serverId: SERVER.id,
        settings: { enabled: true, attempts: 5, windowMinutes: 10, blockMinutes: 120 },
      }),
    );
    expect(toast.success).toHaveBeenCalledWith('SSH sign-in settings saved.');
    expect(onClose).toHaveBeenCalled();
  });

  it('turns auto-block on for an Owner after a step-up, and leaves the numbers alone', async () => {
    let calls = 0;
    const { user, bridge } = renderDialog({
      bridge: {
        'deploySshGuard.saveAutoBlock': vi.fn(async ({ autoBlock }) => {
          calls += 1;
          if (calls === 1)
            throw new Error(encodeCoreError('stepUpRequired', 'Needs your password.'));
          return { problems: [], settings: { ...SETTINGS, autoBlock } };
        }),
      },
    });

    await user.click(screen.getByRole('switch', { name: 'Block guessers by itself' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.type(await screen.findByLabelText('Password'), 'secret');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() =>
      expect(bridge.$fn('deploySshGuard.saveAutoBlock')).toHaveBeenLastCalledWith({
        serverId: SERVER.id,
        autoBlock: true,
        password: 'secret',
      }),
    );
  });

  it('says auto-block follows the ladder in Traffic settings (T034)', async () => {
    renderDialog();

    expect(
      await screen.findByText(
        'Each automatic block follows the ladder in Traffic settings: 1 hour, then 1 day, then 7 days.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/How long a block you make by hand lasts/)).toBeInTheDocument();
  });

  it('says when a ladder step is longer than an SSH block can last (T034)', async () => {
    const traffic = trafficFake();
    traffic.autoBlock = { ...traffic.autoBlock, steps: [60, 0] };
    renderDialog({ bridge: { 'deployTraffic.status': async () => traffic.status() } });

    expect(await screen.findByText(/1 hour, then for good\./)).toBeInTheDocument();
    expect(screen.getByText(/SSH blocks last at most 30 days/)).toBeInTheDocument();
  });

  it('still points to the ladder when Traffic settings cannot be read (T034)', async () => {
    renderDialog({
      bridge: {
        'deployTraffic.status': async () => {
          throw new Error('older core');
        },
      },
    });

    expect(
      await screen.findByText('Each automatic block follows the ladder in Traffic settings.'),
    ).toBeInTheDocument();
  });

  it('lets an Admin change the numbers but not auto-block', () => {
    renderDialog({ owner: false });

    expect(screen.getByRole('switch', { name: 'Block guessers by itself' })).toBeDisabled();
    expect(screen.getByText(/Only an Owner can change auto-block/)).toBeInTheDocument();
    expect(screen.getByLabelText('Within (minutes)')).toBeEnabled();
  });

  it('only shows the settings to someone who is neither', () => {
    renderDialog({ admin: false, owner: false });

    expect(screen.getByLabelText('Within (minutes)')).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Watch for password guessing' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
});
