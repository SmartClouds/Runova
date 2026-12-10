import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { SERVER } from '../testing/fixtures';
import {
  CHECKLIST,
  CONTAINER_CHECKLIST,
  change,
  PORT_FIX_PREVIEW,
  PREVIEW,
  STACK_ID,
} from './testing/fixtures';

/**
 * The Security checklist in every state: shimmer, error with a retry, and the list with its score.
 * Each fix previews what it changes: the SSH fix shows the exact file and commands and whether
 * key login is proven, applies only with that proof, and then waits to be kept or reverted.
 */

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
const confirm = vi.fn(async () => true);
vi.mock('@/stores/confirmStore', () => ({
  confirmDialog: (...args: unknown[]) => confirm(...(args as [])),
}));

const { ChecklistCard } = await import('./ChecklistCard');

const STEP_UP_OK = { twoFactorEnabled: false, stepUpUntilUnixMs: Date.now() + 600_000 };

function renderCard(
  options: {
    checklist?: unknown;
    owner?: boolean;
    admin?: boolean;
    bridge?: Record<string, unknown>;
  } = {},
) {
  const onUpdateCore = vi.fn();
  const rendered = renderWithProviders(
    <ChecklistCard
      server={SERVER}
      owner={options.owner ?? true}
      admin={options.admin ?? true}
      onUpdateCore={onUpdateCore}
    />,
    {
      route: '/deploy?server=srv-1&view=security',
      bridge: {
        'deployHardening.checklist': options.checklist ?? (async () => CHECKLIST),
        'deployHardening.previewSsh': async () => PREVIEW,
        'deployHardening.applySsh': async () => change(),
        'deployHardening.confirmSsh': async () => change({ state: 'confirmed' }),
        'deployHardening.revertSsh': async () => change({ state: 'rolledBack' }),
        'deploy.account': async () => STEP_UP_OK,
        ...options.bridge,
      },
    },
  );
  return { ...rendered, onUpdateCore };
}

const row = (name: RegExp) => screen.getByRole('listitem', { name });

describe('ChecklistCard', () => {
  it('shimmers while the core looks', () => {
    const { container } = renderCard({ checklist: () => new Promise(() => undefined) });

    expect(container.querySelector('[aria-busy="true"] .shimmer')).not.toBeNull();
  });

  it('says what went wrong and tries again', async () => {
    let calls = 0;
    const { user } = renderCard({
      checklist: async () => {
        calls += 1;
        if (calls === 1) throw new Error('The server core did not answer.');
        return CHECKLIST;
      },
    });

    expect(await screen.findByText('The server core did not answer.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('list', { name: 'Checklist' })).toBeTruthy();
  });

  it('shows the score and every item in words, not by colour alone', async () => {
    renderCard();

    expect(
      await screen.findByRole('img', {
        name: /Score 31 out of 100: 1 done, 4 worth fixing, 3 need fixing, 1 not checked/,
      }),
    ).toBeTruthy();
    expect(screen.getByText('7 things to fix')).toBeTruthy();
    expect(row(/SSH password login off: Needs fixing/)).toBeTruthy();
    expect(row(/No reboot waiting: Done/)).toBeTruthy();
    expect(row(/Two-factor for every Owner: Not checked/)).toBeTruthy();
  });

  it('previews the SSH fix with the exact file, applies it and keeps it over a new connection', async () => {
    const { user, bridge } = renderCard();

    await user.click(await screen.findByRole('button', { name: 'Turn off passwords' }));
    const dialog = await screen.findByRole('dialog', { name: 'SSH password login off' });
    expect(within(dialog).getByLabelText('File contents').textContent).toContain(
      'PasswordAuthentication no',
    );
    expect(within(dialog).getByRole('list', { name: 'Commands' }).textContent).toContain(
      'systemctl reload ssh',
    );
    expect(within(dialog).getByText(/Key login proven/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));

    expect(bridge.$fn('deployHardening.applySsh')).toHaveBeenCalledWith({
      serverId: 'srv-1',
      disablePasswordLogin: true,
      restrictRootLogin: false,
    });
    expect(await screen.findByRole('heading', { name: 'Keep the SSH change?' })).toBeTruthy();
    expect(screen.getByRole('timer').getAttribute('aria-label')).toMatch(/^\d+ seconds left$/);
    expect(
      screen.getByRole('button', { name: 'Turn off passwords' }).hasAttribute('disabled'),
    ).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Keep the change' }));

    expect(bridge.$fn('deployHardening.confirmSsh')).toHaveBeenCalledWith({
      serverId: 'srv-1',
      changeId: change().id,
    });
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Keep the SSH change?' })).toBeNull(),
    );
  });

  it('keeps Apply off when key login is not proven', async () => {
    const { user } = renderCard({
      bridge: {
        'deployHardening.previewSsh': async () => ({
          ...PREVIEW,
          allowed: false,
          proof: {
            keyLoginProven: false,
            explanation: 'This connection signed in with "password", not a key.',
          },
        }),
      },
    });

    await user.click(await screen.findByRole('button', { name: 'Turn off passwords' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Key login not proven/)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Apply' }).hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('reverts a change that waits', async () => {
    const { user, bridge } = renderCard({
      checklist: async () => ({ ...CHECKLIST, pendingSshChange: change() }),
    });

    await user.click(await screen.findByRole('button', { name: 'Revert' }));

    expect(bridge.$fn('deployHardening.revertSsh')).toHaveBeenCalledWith({
      serverId: 'srv-1',
      changeId: change().id,
    });
  });

  it('confirms before turning on automatic updates and renewing certificates', async () => {
    const { user, bridge } = renderCard();

    await user.click(await screen.findByRole('button', { name: 'Turn on' }));
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Turn on automatic security updates?' }),
    );
    expect(bridge.$fn('deploySystem.setAutomaticUpdates')).toHaveBeenCalledWith('srv-1', true);

    await user.click(screen.getByRole('button', { name: 'Renew now' }));
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ items: [{ name: 'blog' }] }));
    expect(bridge.$fn('deployCerts.renew')).toHaveBeenCalledWith('srv-1', 'blog');
  });

  it('opens the core update', async () => {
    const { user, onUpdateCore } = renderCard();

    await user.click(await screen.findByRole('button', { name: 'Update the core' }));

    expect(onUpdateCore).toHaveBeenCalled();
  });

  it('leaves the SSH fixes to Owners', async () => {
    renderCard({ owner: false });

    expect(
      (await screen.findByRole('button', { name: 'Turn off passwords' })).hasAttribute('disabled'),
    ).toBe(true);
    expect(
      screen.getByRole('button', { name: 'Turn on the firewall' }).hasAttribute('disabled'),
    ).toBe(false);
  });

  it('expands a container item to list each container with its app and the risk (T040)', async () => {
    const { user } = renderCard({ checklist: async () => CONTAINER_CHECKLIST });

    const item = await screen.findByRole('listitem', {
      name: /Container ports kept private: Needs fixing/,
    });
    const toggle = within(item).getByRole('button', { name: 'Show 2 containers' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await user.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const rows = within(item).getByRole('list', {
      name: 'Containers in Container ports kept private',
    });
    const web = within(rows).getByRole('listitem', { name: /shop-web-1: Needs fixing/ });
    expect(within(web).getByText('App shop')).toBeTruthy();
    expect(within(web).getByText(/8080\/tcp on every address/)).toBeTruthy();
    const grafana = within(rows).getByRole('listitem', { name: /monitoring-grafana-1/ });
    expect(within(grafana).getByText('Not from Runova')).toBeTruthy();
    expect(within(grafana).queryByRole('button', { name: /Bind/ })).toBeNull();
  });

  it('shows How to fix with the compose lines and copies them (T040)', async () => {
    const { user } = renderCard({ checklist: async () => CONTAINER_CHECKLIST });

    await user.click(await screen.findByRole('button', { name: 'Show 2 containers' }));
    const grafana = screen.getByRole('listitem', { name: /monitoring-grafana-1/ });
    await user.click(within(grafana).getByRole('button', { name: 'How to fix' }));
    const lines = within(grafana).getByLabelText('How to fix monitoring-grafana-1');
    expect(lines.textContent).toContain('+      - "127.0.0.1:3001:3000"');
    await user.click(within(grafana).getByRole('button', { name: 'Copy the lines' }));

    expect(await navigator.clipboard.readText()).toContain('127.0.0.1:3001:3000');
  });

  it('previews the port fix and applies it only after the direct use is accepted (T040)', async () => {
    const { user, bridge } = renderCard({
      checklist: async () => CONTAINER_CHECKLIST,
      bridge: {
        'deployHardening.previewPortFix': async () => PORT_FIX_PREVIEW,
        'deployHardening.applyPortFix': async () => ({
          revision: { number: 2, state: 'ready' },
          jobId: 'job-1',
        }),
      },
    });

    await user.click(await screen.findByRole('button', { name: 'Show 2 containers' }));
    const web = screen.getByRole('listitem', { name: /shop-web-1/ });
    await user.click(within(web).getByRole('button', { name: 'Bind to 127.0.0.1' }));
    const dialog = await screen.findByRole('dialog', { name: 'Bind web to 127.0.0.1?' });
    const changes = await within(dialog).findByRole('list', { name: 'Port changes' });
    expect(changes.textContent).toContain('0.0.0.0:8080');
    expect(changes.textContent).toContain('127.0.0.1:8080');
    expect(within(dialog).getByLabelText('Override file').textContent).toContain(
      'host_ip: 127.0.0.1',
    );
    expect(within(dialog).getByText(/people may open it on that port/)).toBeTruthy();
    const apply = within(dialog).getByRole('button', { name: 'Bind and deploy' });
    expect(apply.hasAttribute('disabled')).toBe(true);
    await user.click(within(dialog).getByRole('checkbox', { name: /may lose/ }));
    await user.click(apply);

    expect(bridge.$fn('deployHardening.previewPortFix')).toHaveBeenCalledWith({
      serverId: 'srv-1',
      stackId: STACK_ID,
      service: 'web',
      acceptDirectUse: false,
    });
    expect(bridge.$fn('deployHardening.applyPortFix')).toHaveBeenCalledWith({
      serverId: 'srv-1',
      stackId: STACK_ID,
      service: 'web',
      acceptDirectUse: true,
    });
    // Under the item, not the row: the row goes once the checklist sees the port private.
    const item = screen.getByRole('listitem', { name: /Container ports kept private/ });
    expect(await within(item).findByText(/Deploying shop again as revision 2/)).toBeTruthy();
    expect(within(web).queryByRole('button', { name: 'Bind to 127.0.0.1' })).toBeNull();
  });

  it('shows the refusal of a port the core needs and offers no apply (T040)', async () => {
    const { user } = renderCard({
      checklist: async () => CONTAINER_CHECKLIST,
      bridge: {
        'deployHardening.previewPortFix': async () => {
          throw new Error('web publishes port 443, which is kept for the websites (nginx).');
        },
      },
    });

    await user.click(await screen.findByRole('button', { name: 'Show 2 containers' }));
    await user.click(screen.getByRole('button', { name: 'Bind to 127.0.0.1' }));
    const dialog = await screen.findByRole('dialog');

    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(within(dialog).getByText(/kept for the websites/)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Bind and deploy' })).toBeNull();
  });

  it('ignores a container only with a reason (T040)', async () => {
    const { user, bridge } = renderCard({ checklist: async () => CONTAINER_CHECKLIST });

    await user.click(await screen.findByRole('button', { name: 'Show 2 containers' }));
    const grafana = screen.getByRole('listitem', { name: /monitoring-grafana-1/ });
    await user.click(within(grafana).getByRole('button', { name: 'Ignore monitoring-grafana-1' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ignore monitoring-grafana-1?' });
    await user.click(within(dialog).getByRole('button', { name: 'Ignore' }));
    expect(within(dialog).getByRole('alert').textContent).toMatch(/Say why/);

    await user.type(within(dialog).getByLabelText('Why is it fine?'), 'Only on the office VPN.');
    await user.click(within(dialog).getByRole('button', { name: 'Ignore' }));

    expect(bridge.$fn('deployHardening.ignoreItem')).toHaveBeenCalledTimes(1);
    expect(bridge.$fn('deployHardening.ignoreItem')).toHaveBeenCalledWith({
      serverId: 'srv-1',
      itemId: 'container-ports',
      subject: 'monitoring/grafana',
      reason: 'Only on the office VPN.',
    });
  });

  it('fades an ignored item, says why and shows it again (T040)', async () => {
    const { user, bridge } = renderCard({ checklist: async () => CONTAINER_CHECKLIST });

    const item = await screen.findByRole('listitem', {
      name: /No container holds the Docker socket: Ignored/,
    });
    expect(item.className).toContain('opacity');
    // The ignored socket item no longer counts: the 7 above and the ports item.
    expect(screen.getByText('8 things to fix')).toBeTruthy();
    await user.click(within(item).getByRole('button', { name: 'Show 1 container' }));
    const agent = within(item).getByRole('listitem', { name: /ops-agent-1: Ignored/ });
    expect(within(agent).getByText(/Portainer manages the other apps\./)).toBeTruthy();
    await user.click(within(agent).getByRole('button', { name: 'Stop ignoring ops-agent-1' }));

    expect(bridge.$fn('deployHardening.unignoreItem')).toHaveBeenCalledWith({
      serverId: 'srv-1',
      ignoreId: 9,
    });
  });

  it('ignores a whole item that has no containers (T040)', async () => {
    const { user, bridge } = renderCard();

    const item = await screen.findByRole('listitem', { name: /Certificates healthy/ });
    await user.click(within(item).getByRole('button', { name: 'Ignore Certificates healthy' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ignore Certificates healthy?' });
    await user.type(within(dialog).getByLabelText('Why is it fine?'), 'Old domain, going away.');
    await user.click(within(dialog).getByRole('button', { name: 'Ignore' }));

    expect(bridge.$fn('deployHardening.ignoreItem')).toHaveBeenCalledWith({
      serverId: 'srv-1',
      itemId: 'certificates',
      subject: '',
      reason: 'Old domain, going away.',
    });
  });

  it('leaves ignoring to Admins (T040)', async () => {
    renderCard({ admin: false, owner: false });

    expect(
      (await screen.findByRole('button', { name: 'Ignore Certificates healthy' })).hasAttribute(
        'disabled',
      ),
    ).toBe(true);
  });
});
