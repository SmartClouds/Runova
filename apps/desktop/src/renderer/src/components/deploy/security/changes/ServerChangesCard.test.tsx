import { encodeCoreError } from '@shared/coreErrors';
import { FakeServerChanges, WATCHED_PLACES } from '@shared/deploy/testing/fakeServerChanges';
import type {
  DeployServerChangesAcceptInput,
  DeployServerChangesInput,
  DeployServerChangesUndoInput,
} from '@shared/deployServerChangesTypes';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialogHost } from '@/components/ConfirmDialog';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { SERVER, signedIn } from '../testing/fixtures';

/**
 * The Server changes card (T037): the timeline with readable lines, a filter by kind and a
 * Waiting/All toggle, the lines behind a change, "This was me" with a note and a step-up, Undo for
 * an added key behind a confirmation and a step-up, Check now, and an empty state that says what
 * the core watches.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { ServerChangesCard } = await import('./ServerChangesCard');

const KEY = 'SHA256:AbCdEfGhIjKlMnOpQrStUvWxYz0123456789+/AbCdE';
const PASSWORD = 'hunter2hunter2';

function fake(): FakeServerChanges {
  return new FakeServerChanges({
    now: () => Date.now(),
    userName: () => 'maria',
    raise: () => undefined,
    resolve: () => undefined,
  });
}

/** The core's step-up: the first call without a password is turned down, as a real core does. */
function bridge(changes: FakeServerChanges) {
  let stepped = false;
  const needsStepUp = (input: { password?: string }) => {
    if (input.password === PASSWORD) stepped = true;
    if (!stepped) throw new Error(encodeCoreError('stepUpRequired', 'Confirm your password.'));
  };
  return {
    'deploy.access': async () => signedIn(['admin']),
    'deployServerChanges.report': vi.fn(async (input: DeployServerChangesInput) =>
      structuredClone(
        changes.report({
          ...(input.kind ? { kind: input.kind } : {}),
          ...(input.all ? {} : { status: 'pending' as const }),
          allStatuses: input.all === true,
          ...(input.beforeId ? { beforeId: input.beforeId } : {}),
        }),
      ),
    ),
    'deployServerChanges.check': vi.fn(async () => structuredClone(changes.check())),
    'deployServerChanges.accept': vi.fn(async (input: DeployServerChangesAcceptInput) => {
      needsStepUp(input);
      return structuredClone(
        changes.accept({ ids: input.ids, ...(input.note ? { note: input.note } : {}) }),
      );
    }),
    'deployServerChanges.undo': vi.fn(async (input: DeployServerChangesUndoInput) => {
      needsStepUp(input);
      return structuredClone(changes.undo({ id: input.id }));
    }),
  };
}

function renderCard(changes = fake()) {
  const view = renderWithProviders(
    <>
      <ServerChangesCard server={SERVER} />
      <ConfirmDialogHost />
    </>,
    { route: '/deploy?server=srv-1&view=security&tab=changes', bridge: bridge(changes) },
  );
  return { ...view, changes };
}

async function stepUp(user: ReturnType<typeof renderCard>['user']): Promise<void> {
  const dialog = await screen.findByRole('dialog', { name: /Confirm it is you/ });
  await user.type(within(dialog).getByLabelText(/Password/), PASSWORD);
  await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));
}

beforeEach(() => {
  toast.success.mockClear();
  toast.error.mockClear();
});

describe('ServerChangesCard', () => {
  it('says what is watched when nothing waits', async () => {
    renderCard();

    expect(await screen.findByText(/Nothing changed since the baseline was taken/)).toBeVisible();
    const watched = screen.getByRole('list', { name: 'What the core watches' });
    for (const place of WATCHED_PLACES) {
      expect(within(watched).getByText(place.label)).toBeVisible();
    }
    expect(within(watched).getByText('/etc/ld.so.preload')).toBeVisible();
  });

  it('lists each change with its readable line, kind and severity, newest first', async () => {
    const changes = fake();
    changes.plant({
      kind: 'cron',
      summary: 'New cron line in /etc/cron.d/x: * * * * * root /tmp/x',
    });
    changes.plantKey(KEY);
    renderCard(changes);

    const list = await screen.findByRole('list', { name: 'Changes' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((row) => row.getAttribute('data-kind'))).toEqual(['sshKey', 'cron']);
    expect(rows[0]).toHaveTextContent(`New SSH key for root: ED25519 ${KEY} comment 'laptop'`);
    expect(within(rows[0]!).getByText('Critical')).toBeVisible();
    expect(within(rows[0]!).getByText('SSH keys')).toBeVisible();
    expect(within(rows[1]!).getByText('Warning')).toBeVisible();
    expect(within(rows[1]!).queryByRole('button', { name: /Undo/ })).toBeNull();
  });

  it('shows a line as text, so markup in a cron line never becomes part of the page', async () => {
    const changes = fake();
    const line = '* * * * * root echo "<img src=x onerror=window.__pwned=1>"';
    changes.plant({
      kind: 'cron',
      summary: `New cron line in /etc/crontab: ${line}`,
      after: [line],
    });
    const { user, container } = renderCard(changes);

    await user.click(await screen.findByRole('button', { name: 'Show the lines' }));

    expect(screen.getByText(line)).toBeVisible();
    expect(container.querySelector('img')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('shows the lines of a change as a diff', async () => {
    const changes = fake();
    changes.plant({
      kind: 'unit',
      action: 'changed',
      summary: 'backup.service now starts with /tmp/x',
      before: ['ExecStart=/usr/bin/backup'],
      after: ['ExecStart=/tmp/x'],
    });
    const { user } = renderCard(changes);

    await user.click(await screen.findByRole('button', { name: 'Show the lines' }));

    const diff = screen.getByTestId('server-change-diff');
    expect(
      within(diff).getByText('ExecStart=/usr/bin/backup').closest('[data-line]'),
    ).toHaveAttribute('data-line', 'removed');
    expect(within(diff).getByText('ExecStart=/tmp/x').closest('[data-line]')).toHaveAttribute(
      'data-line',
      'added',
    );
  });

  it('filters by kind and shows settled changes on request', async () => {
    const changes = fake();
    changes.plantKey(KEY);
    const cron = changes.plant({ kind: 'cron', summary: 'New cron line in /etc/cron.d/x: x' });
    cron.status = 'accepted';
    cron.resolvedBy = 'maria';
    cron.resolvedAtUnixMs = Date.now() - 5 * 60_000;
    const { user, bridge: calls } = renderCard(changes);

    await screen.findByRole('list', { name: 'Changes' });
    await user.click(screen.getByRole('button', { name: 'Cron' }));
    expect(await screen.findByText('No changes of this kind.')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'All' }));
    const list = await screen.findByRole('list', { name: 'Changes' });
    const row = within(list).getByRole('listitem');
    expect(within(row).getByText('This was me')).toBeVisible();
    expect(within(row).getByText(/maria/)).toBeVisible();
    expect(calls.$fn('deployServerChanges.report')).toHaveBeenLastCalledWith({
      serverId: 'srv-1',
      kind: 'cron',
      all: true,
    });
  });

  it('takes a change into the baseline after a step-up, with the note', async () => {
    const changes = fake();
    const key = changes.plantKey(KEY);
    const { user, bridge: calls } = renderCard(changes);

    const list = await screen.findByRole('list', { name: 'Changes' });
    await user.click(within(list).getByRole('button', { name: 'This was me' }));
    const dialog = await screen.findByRole('dialog', { name: 'Was this change you?' });
    await user.type(within(dialog).getByLabelText(/Note/), 'My new laptop');
    await user.click(within(dialog).getByRole('button', { name: 'Yes, this was me' }));
    await stepUp(user);

    expect(await screen.findByText(/Nothing changed since the baseline/)).toBeVisible();
    expect(changes.changes[0]).toMatchObject({
      id: key.id,
      status: 'accepted',
      note: 'My new laptop',
    });
    expect(calls.$fn('deployServerChanges.accept')).toHaveBeenLastCalledWith(
      expect.objectContaining({
        serverId: 'srv-1',
        ids: [key.id],
        note: 'My new laptop',
        password: PASSWORD,
      }),
    );
    expect(toast.success).toHaveBeenCalledWith('Taken into the baseline.');
  });

  it('takes every change shown at once', async () => {
    const changes = fake();
    changes.plantKey(KEY);
    changes.plant({ kind: 'cron', summary: 'New cron line in /etc/cron.d/x: x' });
    const { user } = renderCard(changes);

    await user.click(await screen.findByRole('button', { name: 'This was me for all 2 shown' }));
    const dialog = await screen.findByRole('dialog', { name: 'Were these 2 changes you?' });
    await user.click(within(dialog).getByRole('button', { name: 'Yes, this was me' }));
    await stepUp(user);

    await waitFor(() =>
      expect(changes.changes.every((row) => row.status === 'accepted')).toBe(true),
    );
  });

  it('removes an added key only after the confirmation and a step-up', async () => {
    const changes = fake();
    changes.plantKey(KEY);
    const { user, bridge: calls } = renderCard(changes);

    const list = await screen.findByRole('list', { name: 'Changes' });
    await user.click(within(list).getByRole('button', { name: 'Undo' }));
    const confirm = await screen.findByRole('dialog', { name: 'Remove this SSH key?' });
    expect(confirm).toHaveTextContent(
      `one line from /root/.ssh/authorized_keys, the ED25519 key ${KEY} with the comment 'laptop'`,
    );
    await user.click(within(confirm).getByRole('button', { name: 'Remove the key' }));
    await stepUp(user);

    await waitFor(() => expect(changes.changes[0]?.status).toBe('undone'));
    expect(calls.$fn('deployServerChanges.undo')).toHaveBeenLastCalledWith(
      expect.objectContaining({ serverId: 'srv-1', id: 1, password: PASSWORD }),
    );
    expect(toast.success).toHaveBeenCalledWith('The key was removed.');
  });

  it("says why the core kept the app's own key", async () => {
    const changes = fake();
    changes.plantKey(KEY);
    changes.appKeys.add(KEY);
    const { user } = renderCard(changes);

    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await user.click(await screen.findByRole('button', { name: 'Remove the key' }));
    await stepUp(user);

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('the app signs in')),
    );
    expect(changes.changes[0]?.status).toBe('pending');
  });

  it('checks now and says what it found', async () => {
    const changes = fake();
    const { user, bridge: calls } = renderCard(changes);

    await screen.findByText(/Nothing changed/);
    changes.plantKey(KEY);
    await user.click(screen.getByRole('button', { name: 'Check now' }));

    await waitFor(() => expect(calls.$fn('deployServerChanges.check')).toHaveBeenCalled());
    expect(toast.success).toHaveBeenCalledWith('1 change is waiting.');
    expect(await screen.findByRole('list', { name: 'Changes' })).toBeVisible();
  });

  it('shows a load failure with a way to try again', async () => {
    const changes = fake();
    const view = renderWithProviders(<ServerChangesCard server={SERVER} />, {
      bridge: {
        ...bridge(changes),
        'deployServerChanges.report': vi.fn(async () => {
          throw new Error('This server runs an older core that does not watch for server changes.');
        }),
      },
    });

    expect(await screen.findByText(/older core/)).toBeVisible();
    expect(screen.getByRole('button', { name: /Try again/ })).toBeVisible();
    view.unmount();
  });
});
