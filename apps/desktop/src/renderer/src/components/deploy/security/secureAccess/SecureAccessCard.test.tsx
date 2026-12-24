import { encodeCloudflareError } from '@shared/cloudflareErrors';
import { encodeCoreError } from '@shared/coreErrors';
import type {
  SecureAccessNow,
  SecureAccessPlan,
  SecureAccessRun,
  SecureAccessStepId,
  SecureAccessStepState,
} from '@shared/secureAccessTypes';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { SERVER } from '../testing/fixtures';

/**
 * Secure access (E186) as the person sees it: a name already filled in and one button, the steps
 * as they happen, what to do when one fails, and how it stands once it is on.
 */

const confirm = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@/stores/confirmStore', () => ({ confirmDialog: confirm }));

const { SecureAccessCard } = await import('./SecureAccessCard');

const ZONE = '023e105f4ecef8ad9ca31a8372d0c353';
const OTHER = '5e2f7a5e4f0e4cf9ad0c5e6e1f9b0c11';

const PLAN: SecureAccessPlan = {
  state: 'off',
  cloudflare: 'ready',
  zones: [
    { id: ZONE, name: 'example.com' },
    { id: OTHER, name: 'example.org' },
  ],
  suggestedLabel: 'runova-prod',
  sshWay: 'cloudflare',
  risks: [],
  canCloseSsh: true,
  problem: null,
  now: null,
  run: null,
};

const NOW: SecureAccessNow = {
  domain: 'runova-prod.example.com',
  connected: true,
  portsClosed: true,
  ssh: 'cloudflare',
  reopensSsh: true,
  sshReopened: false,
  warnings: [],
  check: { ok: true, message: null, checkedAt: Date.now() },
};

const ORDER: SecureAccessStepId[] = ['check', 'nginx', 'tunnel', 'domain', 'proof', 'ports', 'ssh'];

function run(
  states: Partial<Record<SecureAccessStepId, SecureAccessStepState>>,
  fields: Partial<SecureAccessRun> = {},
): SecureAccessRun {
  return {
    serverId: SERVER.id,
    kind: 'on',
    state: 'running',
    domain: 'runova-prod.example.com',
    steps: ORDER.map((id) => ({ id, state: states[id] ?? 'waiting' })),
    startedAt: 1,
    choice: { zoneId: ZONE, label: 'runova-prod', ssh: 'cloudflare', acceptRisks: false },
    ...fields,
  };
}

function setup(
  plan: Partial<SecureAccessPlan> = {},
  options: { owner?: boolean; run?: SecureAccessRun | null; start?: () => Promise<unknown> } = {},
) {
  let tell: (next: SecureAccessRun) => void = () => undefined;
  const api = {
    plan: vi.fn(async () => ({ ...PLAN, ...plan })),
    check: vi.fn(async () => ({ ...PLAN, ...plan })),
    checkName: vi.fn(async ({ label }: { label: string }) =>
      label === 'blog'
        ? { state: 'taken', message: 'blog.example.com already has a DNS record.' }
        : { state: 'free', message: null },
    ),
    start: vi.fn(options.start ?? (async () => run({ check: 'running' }))),
    turnOff: vi.fn(async () => run({}, { kind: 'off', choice: null, steps: [] })),
    status: vi.fn(async () => options.run ?? null),
    onChanged: vi.fn((cb: typeof tell) => {
      tell = cb;
      return () => undefined;
    }),
  };
  const view = renderWithProviders(
    <SecureAccessCard server={SERVER} owner={options.owner ?? true} />,
    {
      bridge: Object.fromEntries(
        Object.entries(api).map(([name, answer]) => [`secureAccess.${name}`, answer]),
      ),
    },
  );
  return { ...view, api, tell: (next: SecureAccessRun) => act(() => tell(next)) };
}

const TURN_ON = { name: 'Turn on secure access' };

beforeEach(() => {
  confirm.mockClear();
});

describe('before it is on', () => {
  it('needs one press: the name is there, SSH closes too', async () => {
    const { user, api } = setup();

    expect(await screen.findByLabelText('Name for this server')).toHaveValue('runova-prod');
    expect(screen.getByRole('switch', { name: 'Close SSH as well' })).toBeChecked();
    expect(await screen.findByText(/runova-prod\.example\.com is free/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', TURN_ON));

    expect(api.start).toHaveBeenCalledWith({
      serverId: SERVER.id,
      zoneId: ZONE,
      label: 'runova-prod',
      ssh: 'cloudflare',
      acceptRisks: false,
    });
    expect(await screen.findByRole('list', { name: 'Steps' })).toBeInTheDocument();
  });

  it('says a name is taken before anything starts', async () => {
    const { user } = setup();
    const name = await screen.findByLabelText('Name for this server');

    await user.clear(name);
    await user.type(name, 'blog');

    expect(await screen.findByText(/already has a DNS record/)).toBeInTheDocument();
    expect(screen.getByRole('button', TURN_ON)).toBeDisabled();
  });

  it('warns about websites Runova does not manage, as long as the ports close', async () => {
    const outside = /websites you set up outside Runova stop answering/i;
    const first = setup();
    expect(await screen.findByText(outside)).toBeInTheDocument();
    first.unmount();

    setup({ risks: [{ kind: 'mail', name: 'mail.example.com' }] });
    await screen.findByRole('list', { name: 'What needs the open ports' });
    expect(screen.queryByText(outside)).toBeNull();
  });

  it('leaves SSH alone when the switch is off', async () => {
    const { user, api } = setup();

    await user.click(await screen.findByRole('switch', { name: 'Close SSH as well' }));
    await user.click(screen.getByRole('button', TURN_ON));

    expect(api.start).toHaveBeenCalledWith(expect.objectContaining({ ssh: 'open' }));
  });

  it('says plainly when closing SSH stops the terminals', async () => {
    setup({ sshWay: 'closed' });

    expect(await screen.findByText(/terminals and files stop/i)).toBeInTheDocument();
  });

  it('keeps SSH open on a core that cannot reopen it', async () => {
    const { user, api } = setup({ canCloseSsh: false });

    expect(await screen.findByRole('switch', { name: 'Close SSH as well' })).toBeDisabled();
    expect(screen.getByText(/update the server core/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', TURN_ON));

    expect(api.start).toHaveBeenCalledWith(expect.objectContaining({ ssh: 'open' }));
  });

  it('names the sites that keep the ports open, and closes them only on a tick', async () => {
    const { user, api } = setup({
      risks: [
        { kind: 'not-on-cloudflare', name: 'shop.example.net' },
        { kind: 'mail', name: 'mail.example.com' },
      ],
    });

    const risks = await screen.findByRole('list', { name: 'What needs the open ports' });
    expect(within(risks).getAllByRole('listitem')).toHaveLength(2);
    expect(risks).toHaveTextContent('shop.example.net');
    await user.click(screen.getByRole('checkbox', { name: /close the ports anyway/i }));
    await user.click(screen.getByRole('button', TURN_ON));

    expect(api.start).toHaveBeenCalledWith(expect.objectContaining({ acceptRisks: true }));
  });

  it('asks for the password only when the core wants it', async () => {
    const start = vi
      .fn()
      .mockRejectedValueOnce(new Error(encodeCoreError('stepUpRequired', 'Confirm.')))
      .mockResolvedValueOnce(run({ check: 'running' }));
    const { user, api } = setup({}, { start });

    await user.click(await screen.findByRole('button', TURN_ON));
    await user.type(await screen.findByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() =>
      expect(api.start).toHaveBeenLastCalledWith(expect.objectContaining({ password: 'pw' })),
    );
  });

  it('connects Cloudflare right here when there is no account yet', async () => {
    setup({ cloudflare: 'no-account', zones: [] });

    expect(await screen.findByLabelText('API token')).toBeInTheDocument();
    expect(screen.queryByRole('button', TURN_ON)).toBeNull();
  });

  it('shows the way to a missing permission', async () => {
    setup({
      problem: encodeCloudflareError('missing-permission', 'No.', 'tunnel'),
    });

    expect(await screen.findByText('Account > Cloudflare Tunnel > Edit')).toBeInTheDocument();
    expect(screen.getByRole('button', TURN_ON)).toBeDisabled();
  });

  it('is only to look at for anyone but the Owner', async () => {
    setup({}, { owner: false });

    expect(await screen.findByText(/only an owner/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', TURN_ON)).toBeNull();
  });
});

describe('while it works', () => {
  it('follows the steps, wherever the run was started', async () => {
    const { tell } = setup({}, { run: run({ check: 'done', nginx: 'running' }) });
    const steps = await screen.findByRole('list', { name: 'Steps' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(7);

    tell(run({ check: 'done', nginx: 'done', tunnel: 'done', domain: 'done', proof: 'running' }));

    await waitFor(() => {
      const [current] = within(steps)
        .getAllByRole('listitem')
        .filter((item) => item.getAttribute('aria-current') === 'step');
      expect(current).toHaveTextContent(/get in through runova-prod\.example\.com/i);
    });
  });

  it('says why it stopped, and goes on with the same choices', async () => {
    const { user, api } = setup(
      {},
      {
        run: run(
          { check: 'done', nginx: 'done', tunnel: 'done', domain: 'done', proof: 'failed' },
          {
            state: 'failed',
            error: 'runova-prod.example.com did not answer. No port was closed.',
            choice: { zoneId: OTHER, label: 'core', ssh: 'open', acceptRisks: true },
          },
        ),
      },
    );

    expect(await screen.findByText(/No port was closed/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(api.start).toHaveBeenCalledWith({
      serverId: SERVER.id,
      zoneId: OTHER,
      label: 'core',
      ssh: 'open',
      acceptRisks: true,
    });
  });

  it('can be undone', async () => {
    const { user, api } = setup(
      {},
      { run: run({ check: 'done', nginx: 'failed' }, { state: 'failed', error: 'apt failed.' }) },
    );

    await user.click(await screen.findByRole('button', { name: 'Undo' }));

    expect(api.turnOff).toHaveBeenCalledWith({ serverId: SERVER.id });
  });
});

describe('once it is on', () => {
  it('shows the domain and which doors are closed', async () => {
    setup({ state: 'on', now: NOW });

    expect(await screen.findByText('runova-prod.example.com')).toBeInTheDocument();
    const ways = screen.getByRole('list', { name: 'Ways in' });
    expect(ways).toHaveTextContent(/80 closed/);
    expect(ways).toHaveTextContent(/443 closed/);
    expect(ways).toHaveTextContent(/SSH 22 closed/);
    expect(screen.getByRole('button', { name: 'Check now' })).toBeInTheDocument();
  });

  it('checks again and shows what is wrong', async () => {
    const { user, api } = setup({
      state: 'on',
      now: { ...NOW, check: { ok: false, message: 'It did not answer in time.', checkedAt: 1 } },
    });

    await user.click(await screen.findByRole('button', { name: 'Check now' }));

    expect(api.check).toHaveBeenCalledWith(SERVER.id);
    expect(screen.getByText('It did not answer in time.')).toBeInTheDocument();
  });

  it('turns off after a question', async () => {
    const { user, api } = setup({ state: 'on', now: NOW });

    await user.click(await screen.findByRole('button', { name: 'Turn off' }));

    expect(confirm).toHaveBeenCalled();
    expect(api.turnOff).toHaveBeenCalledWith({ serverId: SERVER.id });
  });

  it('finishes the job while the ports are still open', async () => {
    const { user, api } = setup({
      state: 'partial',
      now: { ...NOW, portsClosed: false, ssh: 'open' },
    });

    await user.click(await screen.findByRole('button', { name: 'Close the ports' }));

    expect(api.start).toHaveBeenCalledWith(
      expect.objectContaining({ label: 'runova-prod', zoneId: ZONE, ssh: 'cloudflare' }),
    );
  });
});
