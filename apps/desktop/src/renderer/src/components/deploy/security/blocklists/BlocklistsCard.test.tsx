import { encodeCoreError } from '@shared/coreErrors';
import { FakeBlocklists } from '@shared/deploy/testing/fakeBlocklists';
import type {
  DeployBlocklistCheckInput,
  DeployBlocklistKeyInput,
  DeployBlocklistSourceInput,
} from '@shared/deployBlocklistsTypes';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialogHost } from '@/components/ConfirmDialog';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { SERVER, signedIn } from '../testing/fixtures';

/**
 * The Blocklists card (T039): every list off with its terms linked, turning one on behind a
 * confirmation that accepts the terms and a step-up, turning it off without one, the AbuseIPDB
 * key saved and never shown, an update that failed shown on its row, nginx waiting for an apply,
 * and the address check.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { BlocklistsCard } = await import('./BlocklistsCard');

const PASSWORD = 'hunter2hunter2';
const KEY = 'abc123DEF456ghi789JKL012mno345PQ';

function fake(): FakeBlocklists {
  return new FakeBlocklists({
    now: () => Date.now(),
    userName: () => 'maria',
    raise: () => undefined,
    resolve: () => undefined,
  });
}

/** The core's step-up: a call without the password is turned down, as a real core does. */
function bridge(lists: FakeBlocklists, roles: string[]) {
  let stepped = false;
  const needsStepUp = (input: { password?: string }) => {
    if (input.password === PASSWORD) stepped = true;
    if (!stepped) throw new Error(encodeCoreError('stepUpRequired', 'Confirm your password.'));
  };
  return {
    'deploy.access': async () => signedIn(roles),
    'shell.openExternal': vi.fn(async () => undefined),
    'deployBlocklists.list': vi.fn(async () => structuredClone(lists.info())),
    'deployBlocklists.check': vi.fn(async (input: DeployBlocklistCheckInput) =>
      structuredClone(lists.check(input.address)),
    ),
    'deployBlocklists.enable': vi.fn(async (input: DeployBlocklistSourceInput) => {
      needsStepUp(input);
      return structuredClone(lists.enable(input.sourceId));
    }),
    'deployBlocklists.disable': vi.fn(async (input: DeployBlocklistSourceInput) =>
      structuredClone(lists.disable(input.sourceId)),
    ),
    'deployBlocklists.saveKey': vi.fn(async (input: DeployBlocklistKeyInput) => {
      needsStepUp(input);
      return structuredClone(lists.saveKey(input.sourceId, input.key));
    }),
    'deployBlocklists.refresh': vi.fn(async () => structuredClone(lists.refresh())),
  };
}

function renderCard(lists = fake(), roles = ['owner']) {
  const calls = bridge(lists, roles);
  const view = renderWithProviders(
    <>
      <BlocklistsCard
        server={SERVER}
        owner={roles.includes('owner')}
        admin={roles.includes('owner') || roles.includes('admin')}
      />
      <ConfirmDialogHost />
    </>,
    { route: '/deploy?server=srv-1&view=security&tab=blocklists', bridge: calls },
  );
  return { ...view, lists, calls };
}

function row(name: string): HTMLElement {
  const item = screen
    .getAllByRole('listitem')
    .find((element) => element.querySelector('label')?.textContent === name);
  if (!item) throw new Error(`No row for ${name}`);
  return item;
}

async function stepUp(user: ReturnType<typeof renderCard>['user']): Promise<void> {
  const dialog = await screen.findByRole('dialog', { name: /Confirm it is you/ });
  expect(dialog.textContent).toMatch(/Accepting the terms of|Saving the/);
  await user.type(within(dialog).getByLabelText(/Password/), PASSWORD);
  await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));
}

beforeEach(() => {
  toast.success.mockClear();
  toast.error.mockClear();
});

describe('BlocklistsCard', () => {
  it('lists every source off, each with its operator and a link to its terms', async () => {
    const { user, calls } = renderCard();

    await screen.findByText('FireHOL level 1');
    for (const name of ['Spamhaus DROP', 'FireHOL level 1', 'AbuseIPDB']) {
      expect(within(row(name)).getByText('Off')).toBeTruthy();
      expect(
        (within(row(name)).getByRole('switch') as HTMLButtonElement).getAttribute('aria-checked'),
      ).toBe('false');
    }
    await user.click(within(row('Spamhaus DROP')).getByRole('button', { name: /Terms of use/ }));

    expect(calls['shell.openExternal']).toHaveBeenCalledWith(
      'https://www.spamhaus.org/drop/terms/',
    );
  });

  it('turns a source on only after the Owner accepts its terms and steps up', async () => {
    const { user, calls } = renderCard();
    await screen.findByText('FireHOL level 1');

    await user.click(within(row('FireHOL level 1')).getByRole('switch'));
    const confirm = await screen.findByRole('dialog', { name: 'Turn on FireHOL level 1?' });
    expect(confirm.textContent).toContain('you accept the terms of use of FireHOL level 1');
    await user.click(within(confirm).getByRole('button', { name: 'Accept the terms and turn on' }));
    await stepUp(user);

    await waitFor(() => expect(within(row('FireHOL level 1')).getByText('In use')).toBeTruthy());
    expect(within(row('FireHOL level 1')).getByText('3 blocked')).toBeTruthy();
    expect(calls['deployBlocklists.enable']).toHaveBeenLastCalledWith({
      serverId: SERVER.id,
      sourceId: 'firehol-level1',
      password: PASSWORD,
    });
    expect(toast.success).toHaveBeenCalledWith(
      'FireHOL level 1 is on. The server downloads it now.',
    );
  });

  it('does nothing when the Owner does not accept the terms', async () => {
    const { user, calls } = renderCard();
    await screen.findByText('FireHOL level 1');

    await user.click(within(row('FireHOL level 1')).getByRole('switch'));
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Turn on FireHOL level 1?' })).getByRole(
        'button',
        { name: 'Cancel' },
      ),
    );

    expect(calls['deployBlocklists.enable']).not.toHaveBeenCalled();
  });

  it('lets an Admin turn a list off but not on', async () => {
    const lists = fake();
    lists.enable('spamhaus-drop');
    const { user, calls } = renderCard(lists, ['admin']);
    await screen.findByText('FireHOL level 1');

    expect((within(row('FireHOL level 1')).getByRole('switch') as HTMLButtonElement).disabled).toBe(
      true,
    );
    await user.click(within(row('Spamhaus DROP')).getByRole('switch'));

    await waitFor(() => expect(within(row('Spamhaus DROP')).getByText('Off')).toBeTruthy());
    expect(calls['deployBlocklists.disable']).toHaveBeenCalledWith({
      serverId: SERVER.id,
      sourceId: 'spamhaus-drop',
    });
    expect(screen.queryByLabelText(/AbuseIPDB API key/)).toBeNull();
  });

  it('saves the AbuseIPDB key with a step-up and then only says one is saved', async () => {
    const { user, lists, container } = renderCard();
    await screen.findByText('AbuseIPDB');

    await user.type(screen.getByLabelText('AbuseIPDB API key'), KEY);
    await user.click(screen.getByRole('button', { name: /Save key/ }));
    await stepUp(user);

    await waitFor(() => expect(within(row('AbuseIPDB')).getByText('Key saved')).toBeTruthy());
    expect(lists.storedKey('abuseipdb')).toBe(KEY);
    expect(container.innerHTML).not.toContain(KEY);
    expect(screen.queryByLabelText('AbuseIPDB API key')).toBeNull();
  });

  it('says a key will not do before it is sent', async () => {
    const { user, calls } = renderCard();
    await screen.findByText('AbuseIPDB');

    await user.type(screen.getByLabelText('AbuseIPDB API key'), 'not a key!');

    expect(screen.getByText(/does not look like an API key/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Save key/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(calls['deployBlocklists.saveKey']).not.toHaveBeenCalled();
  });

  it('shows a list that could not be updated, still in use from its last good copy', async () => {
    const lists = fake();
    lists.enable('firehol-level1');
    lists.failNext('firehol-level1');
    lists.refresh();
    renderCard(lists);
    await screen.findByText('FireHOL level 1');

    const firehol = row('FireHOL level 1');
    expect(within(firehol).getByText('Not updating')).toBeTruthy();
    expect(within(firehol).getByRole('alert').textContent).toBe(
      'The list server answered HTTP 503. The last good copy stays in use.',
    );
  });

  it('says nginx reads the lists only after the next apply', async () => {
    const lists = fake();
    lists.nginxReadsLists = false;
    renderCard(lists);

    expect(await screen.findByText(/after the next apply of your websites/)).toBeTruthy();
  });

  it('checks an address against the lists in use, for a Viewer too', async () => {
    const lists = fake();
    lists.enable('firehol-level1');
    const { user } = renderCard(lists, ['viewer']);
    await screen.findByText('FireHOL level 1');

    await user.type(screen.getByLabelText('Check an address'), '45.148.10.9');
    await user.click(screen.getByRole('button', { name: 'Check' }));
    const found = await screen.findByRole('list', { name: 'Lists holding the address' });
    await user.clear(screen.getByLabelText('Check an address'));
    expect(found.textContent).toContain('FireHOL level 1');
    expect(found.textContent).toContain('45.148.10.0/24');
    expect(found.textContent).toContain('Refused by nginx');

    await user.type(screen.getByLabelText('Check an address'), '198.51.100.20');
    await user.click(screen.getByRole('button', { name: 'Check' }));

    expect(await screen.findByText('No list you use holds 198.51.100.20.')).toBeTruthy();
  });
});
