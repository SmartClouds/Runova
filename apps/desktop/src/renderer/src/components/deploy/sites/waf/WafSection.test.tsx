import type {
  SiteFirewallMode,
  WafFindings,
  WafStatus,
} from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blankDraft, type SiteDraft } from '@/lib/deploy/sites/draft';
import { renderWithProviders } from '../../../../../../test/renderer/renderWithProviders';
import { NOW, SERVER, sitesBridge } from '../testing/fixtures';

/**
 * The firewall for requests in a site's Security tab (T041): installing it, the three modes with
 * Block only after Detect only was saved, the paranoia level, what Detect only would have
 * refused, "Allow this here" with a preview of the exclusion before it is added, the warning
 * before Block when normal-looking visitors tripped it, and what a Viewer may not do.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { WafSection } = await import('./WafSection');

const INSTALLED: WafStatus = { installed: true, possible: true, ruleSet: '4.31.0' };

function findings(overrides: Partial<WafFindings> = {}): WafFindings {
  return {
    siteId: 'blog',
    sinceUnixMs: NOW - 7 * 86_400_000,
    groups: [
      {
        ruleId: 942100,
        message: 'SQL Injection Attack Detected via libinjection',
        path: '/search',
        requests: 12,
        addresses: 3,
        normalLooking: 2,
        lastSeenAtUnixMs: NOW - 3_600_000,
        example: "q=1' OR '1'='1",
      },
    ],
    detections: 12,
    normalLooking: 2,
    refused: 0,
    ...overrides,
  };
}

function renderSection(
  options: {
    status?: WafStatus;
    found?: WafFindings;
    savedMode?: SiteFirewallMode;
    draft?: Partial<SiteDraft>;
    readOnly?: boolean;
    roles?: string[];
    bridge?: Record<string, unknown>;
  } = {},
) {
  const latest: { draft: SiteDraft } = { draft: blankDraft() };
  const installWaf = vi.fn(async () => ({
    id: '00000000-0000-4000-8000-000000000009',
    kind: 'wafInstall',
    title: 'Install the firewall for requests',
    state: 'running',
    createdAtUnixMs: NOW,
    logLines: 0,
    cancellable: false,
  }));
  const wafFindings = vi.fn(async () => options.found ?? findings());
  function Harness(): React.JSX.Element {
    const [draft, setDraft] = useState<SiteDraft>(() => ({
      ...blankDraft(),
      id: 'blog',
      firewallMode: options.savedMode ?? 'detectOnly',
      ...options.draft,
    }));
    latest.draft = draft;
    return (
      <WafSection
        draft={draft}
        set={(patch) => setDraft((current) => ({ ...current, ...patch }))}
        error={() => undefined}
        readOnly={options.readOnly ?? false}
        serverId={SERVER.id}
        siteId="blog"
        savedMode={options.savedMode ?? 'detectOnly'}
      />
    );
  }
  const view = renderWithProviders(<Harness />, {
    bridge: {
      ...sitesBridge(options.roles),
      'deploySites.wafStatus': options.status ?? INSTALLED,
      'deploySites.installWaf': installWaf,
      'deploySites.wafFindings': wafFindings,
      ...options.bridge,
    },
  });
  return { ...view, latest, installWaf, wafFindings };
}

beforeEach(() => {
  toast.success.mockClear();
  toast.error.mockClear();
});

describe('WafSection install', () => {
  it('offers an Admin the install once nginx is set up, and starts the job', async () => {
    const { user, installWaf } = renderSection({
      status: { installed: false, possible: true },
      savedMode: 'off',
    });

    await user.click(await screen.findByRole('button', { name: 'Install the firewall' }));

    expect(installWaf).toHaveBeenCalledWith(SERVER.id);
    expect(screen.queryByRole('radiogroup', { name: 'Firewall mode' })).toBeNull();
  });

  it('says why it cannot be installed yet, and a Viewer gets no button', async () => {
    renderSection({
      status: { installed: false, possible: false, problem: 'Set nginx up under Websites first.' },
      savedMode: 'off',
      readOnly: true,
    });

    expect(await screen.findByText('Set nginx up under Websites first.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Install the firewall' })).toBeNull();
  });
});

describe('WafSection modes', () => {
  it('starts a site Off, with Block closed until Detect only is saved', async () => {
    const { user, latest, wafFindings } = renderSection({ savedMode: 'off' });

    const modes = await screen.findByRole('radiogroup', { name: 'Firewall mode' });
    expect(within(modes).getByRole('radio', { name: /^Off/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(within(modes).getByRole('radio', { name: /^Block/ })).toBeDisabled();
    expect(screen.getByText(/Save the site in Detect only first/)).toBeInTheDocument();
    expect(wafFindings).not.toHaveBeenCalled();

    await user.click(within(modes).getByRole('radio', { name: /^Detect only/ }));
    expect(latest.draft.firewallMode).toBe('detectOnly');
  });

  it('sets the paranoia level', async () => {
    const { user, latest } = renderSection();

    const levels = await screen.findByRole('radiogroup', { name: 'Paranoia level' });
    await user.click(within(levels).getByRole('radio', { name: /^Strict/ }));

    expect(latest.draft.firewallParanoia).toBe(2);
  });

  it('warns before Block when normal-looking visitors tripped it, and keeps Detect only on Cancel', async () => {
    const { user, latest } = renderSection();
    await screen.findByText('SQL Injection Attack Detected via libinjection');

    await user.click(screen.getByRole('radio', { name: /^Block/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Switch to Block?' });
    expect(within(dialog).getByText(/2 of the 12 requests it caught/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Keep Detect only' }));
    expect(latest.draft.firewallMode).toBe('detectOnly');

    await user.click(screen.getByRole('radio', { name: /^Block/ }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Switch to Block' }),
    );
    expect(latest.draft.firewallMode).toBe('block');
  });

  it('switches to Block at once when nothing normal-looking tripped it', async () => {
    const { user, latest } = renderSection({
      found: findings({ groups: [], detections: 0, normalLooking: 0 }),
    });
    await screen.findByText('Nothing would have been blocked in the last 7 days.');

    await user.click(screen.getByRole('radio', { name: /^Block/ }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(latest.draft.firewallMode).toBe('block');
  });
});

describe('WafSection findings and exclusions', () => {
  it('lists what Detect only would have refused, by rule and path, and reads it again', async () => {
    const { user, wafFindings } = renderSection();

    const list = await screen.findByRole('list', { name: 'Would have been blocked' });
    const row = within(list).getByText('/search').closest('li') as HTMLElement;
    expect(within(row).getByText('942100')).toBeInTheDocument();
    expect(within(row).getByText('12 requests from 3 addresses')).toBeInTheDocument();
    expect(within(row).getByText('2 look normal')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Read again' }));
    await waitFor(() => expect(wafFindings).toHaveBeenCalledTimes(2));
  });

  it('previews the scoped exclusion before adding it to the site', async () => {
    const { user, latest } = renderSection();

    await user.click(
      await screen.findByRole('button', { name: 'Allow this here: 942100 on /search' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Allow this here' });
    expect(
      within(dialog).getByText('Rule 942100 no longer checks requests under /search.'),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/SecRule REQUEST_FILENAME "@beginsWith \/search"/),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole('radio', { name: /Rule 942100 on the whole site/ }));
    expect(
      within(dialog).getByText('Rule 942100 no longer checks any request to this site.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/ctl:ruleRemoveById=942100/)).toBeInTheDocument();
    expect(latest.draft.firewallExclusions).toEqual([]);

    await user.click(within(dialog).getByRole('radio', { name: /Rule 942100 on this path/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add exclusion' }));

    expect(latest.draft.firewallExclusions).toEqual([{ ruleId: 942100, path: '/search' }]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const added = screen.getByRole('list', { name: 'Exclusions' });
    expect(
      within(added).getByText('Rule 942100 no longer checks requests under /search.'),
    ).toBeInTheDocument();
  });

  it('refuses a path the core would refuse, and an exclusion already there', async () => {
    const { user } = renderSection({
      draft: { firewallExclusions: [{ ruleId: 942100, path: '/other' }] },
    });

    await user.click(
      await screen.findByRole('button', { name: 'Allow this here: 942100 on /search' }),
    );
    const dialog = await screen.findByRole('dialog');
    const path = within(dialog).getByLabelText('Path');
    await user.clear(path);
    await user.type(path, '/other');
    expect(within(dialog).getByText('This exclusion is already on the site.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Add exclusion' })).toBeDisabled();

    await user.clear(path);
    await user.type(path, "/x' OR '1'='1");
    expect(within(dialog).getByText(/A path starts with \//)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Add exclusion' })).toBeDisabled();
  });

  it('marks a finding an exclusion already covers instead of offering it again', async () => {
    renderSection({ draft: { firewallExclusions: [{ ruleId: 942100, path: '/se' }] } });

    const list = await screen.findByRole('list', { name: 'Would have been blocked' });
    expect(within(list).getByText('Allowed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Allow this here/ })).toBeNull();
  });

  it('removes an exclusion', async () => {
    const { user, latest } = renderSection({
      draft: { firewallExclusions: [{ path: '/hooks/stripe' }, { ruleId: 941100 }] },
    });

    await user.click(
      await screen.findByRole('button', {
        name: 'Remove: No rule checks requests under /hooks/stripe.',
      }),
    );

    expect(latest.draft.firewallExclusions).toEqual([{ ruleId: 941100 }]);
  });

  it('shows a Viewer the findings and exclusions without the buttons that change them', async () => {
    renderSection({ readOnly: true, draft: { firewallExclusions: [{ ruleId: 941100 }] } });

    await screen.findByRole('list', { name: 'Would have been blocked' });
    expect(screen.queryByRole('button', { name: /Allow this here/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect(screen.getByRole('radio', { name: /^Block/ })).toBeDisabled();
  });
});
