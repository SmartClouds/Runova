import type { SiteInfo } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmDialogHost } from '@/components/ConfirmDialog';
import { renderWithProviders } from '../../../../../test/renderer/renderWithProviders';
import {
  ZONE as CLOUDFLARE_ZONE,
  EMAIL_GATE_PLAN,
  SITE_HOST,
} from '../../cloudflare/testing/fixtures';
import { trafficFake } from '../traffic/testing/fixtures';
import { certificate, SERVER, SHOP, site, sitesBridge } from './testing/fixtures';

/**
 * The site editor: every tab's fields, checks made before the core is asked, the core's problems
 * shown next to their field, saving, deleting, and what a Viewer may not touch.
 */

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }),
);
vi.mock('sonner', () => ({ toast }));
vi.mock('@/components/editor/MonacoEditor', async () => ({
  MonacoEditor: (await import('./testing/monacoMocks')).FakeMonacoEditor,
}));
vi.mock('@/components/editor/MonacoDiffEditor', async () => ({
  MonacoDiffEditor: (await import('./testing/monacoMocks')).FakeMonacoDiffEditor,
}));

const { SiteEditor } = await import('./SiteEditor');

function renderEditor(
  options: {
    site?: SiteInfo;
    admin?: boolean;
    bridge?: Record<string, unknown>;
    tab?: 'domains' | 'security' | 'performance';
  } = {},
) {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  const onChanged = vi.fn();
  const view = renderWithProviders(
    <>
      <SiteEditor
        server={SERVER}
        site={options.site}
        admin={options.admin ?? true}
        owner={options.admin ?? true}
        applyProblems={[]}
        initialTab={options.tab}
        onClose={onClose}
        onSaved={onSaved}
        onChanged={onChanged}
      />
      <ConfirmDialogHost />
    </>,
    { bridge: { ...sitesBridge(), ...options.bridge } },
  );
  return { ...view, onSaved, onClose, onChanged };
}

describe('SiteEditor domains and proxy', () => {
  it('shows the email code gate beside each saved domain a Cloudflare zone holds (E96)', async () => {
    const find = vi.fn(async (hostname: string) =>
      hostname === 'shop.example.com'
        ? {
            zone: CLOUDFLARE_ZONE,
            readiness: EMAIL_GATE_PLAN.readiness,
            host: { ...SITE_HOST, hostname: 'shop.example.com' },
          }
        : null,
    );
    const { user } = renderEditor({ site: SHOP, bridge: { 'cloudflareEmailGate.find': find } });

    expect(await screen.findByRole('button', { name: /Email code off/ })).toBeTruthy();
    await user.type(screen.getByLabelText('Domain 1'), 'x');
    expect(find).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /Email code off/ })).toBeNull();
  });

  it('suggests an id from the first domain and checks domains and the port here first', async () => {
    const { user, bridge } = renderEditor();
    await user.type(screen.getByRole('textbox', { name: 'Domain 1' }), 'shop.example.com');
    expect(screen.getByLabelText('Id')).toHaveValue('shop-example-com');
    await user.click(screen.getByRole('button', { name: /Add a domain/ }));
    await user.type(screen.getByRole('textbox', { name: 'Domain 2' }), 'not a domain');
    await user.click(screen.getByRole('button', { name: /Save the site/ }));
    expect(await screen.findByText(/can't contain spaces/)).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: /Domains, 1 problem|Domains, one problem/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Proxy, one problem/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove not a domain' }));
    await user.click(screen.getByRole('tab', { name: /Proxy/ }));
    await user.type(screen.getByLabelText('Port'), '99999');
    await user.click(screen.getByRole('button', { name: /Save the site/ }));
    expect(await screen.findByText('Ports go from 1 to 65535.')).toBeInTheDocument();
    expect(() => bridge.$fn('deploySites.save')).toThrow(/has not been touched/);
  });

  it('shows the core’s problems next to their field and on their tab', async () => {
    const { user } = renderEditor({
      bridge: {
        'deploySites.save': {
          problems: [
            {
              field: 'sites[shop-example-com].domains[0]',
              message: 'shop.example.com already belongs to the site shop.',
            },
            {
              field: 'sites[shop-example-com].upstream',
              message: 'Port 5000 is the Runova core.',
            },
          ],
        },
      },
    });
    await user.type(screen.getByRole('textbox', { name: 'Domain 1' }), 'shop.example.com');
    await user.click(screen.getByRole('tab', { name: 'Proxy' }));
    await user.type(screen.getByLabelText('Port'), '5000');
    await user.click(screen.getByRole('button', { name: /Save the site/ }));
    expect(await screen.findByText(/already belongs to the site shop/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Proxy/ }));
    expect(screen.getByText('Port 5000 is the Runova core.')).toBeInTheDocument();
  });

  it('switches to an address upstream with its own options', async () => {
    const saved = site();
    const { user, bridge, onSaved } = renderEditor({
      site: SHOP,
      bridge: { 'deploySites.save': { problems: [], site: saved } },
    });
    await user.click(screen.getByRole('tab', { name: 'Proxy' }));
    expect(screen.getByRole('radio', { name: /An address/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByLabelText('Address')).toHaveValue('http://10.0.0.5:8080');
    await user.click(screen.getByRole('switch', { name: /Send the upstream's own host name/ }));
    await user.click(screen.getByRole('switch', { name: 'WebSockets' }));
    await user.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(bridge.$fn('deploySites.save')).toHaveBeenCalledWith(
      SERVER.id,
      expect.objectContaining({
        websocket: true,
        upstream: expect.objectContaining({ kind: 'url', sendUpstreamHost: true }),
      }),
    );
    expect(toast.success).toHaveBeenCalledWith('blog.example.com saved. Apply to put it live.');
    await user.click(screen.getByRole('radio', { name: /A port on this server/ }));
    expect(screen.getByLabelText('Service name')).toBeInTheDocument();
  });

  it('says when saving failed outright', async () => {
    const { user } = renderEditor({
      site: SHOP,
      bridge: { 'deploySites.save': () => Promise.reject(new Error('The core went away.')) },
    });
    await user.click(screen.getByRole('button', { name: /Save changes/ }));
    expect(await screen.findByText('The core went away.')).toBeInTheDocument();
  });
});

describe('SiteEditor performance and security', () => {
  it('turns the cache on with its options and limits the body size', async () => {
    const { user, bridge } = renderEditor({
      site: SHOP,
      tab: 'performance',
      bridge: { 'deploySites.save': { problems: [], site: SHOP } },
    });
    await user.click(screen.getByRole('switch', { name: 'Cache responses' }));
    await user.clear(screen.getByLabelText('Keep for'));
    await user.type(screen.getByLabelText('Keep for'), '120');
    await user.type(screen.getByLabelText('Skip the cache for these cookies'), 'sid');
    await user.type(screen.getByLabelText('Largest request body'), '50');
    await user.type(screen.getByLabelText('Read timeout'), '90');
    await user.click(screen.getByRole('switch', { name: 'Gzip' }));
    await user.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() =>
      expect(bridge.$fn('deploySites.save')).toHaveBeenCalledWith(
        SERVER.id,
        expect.objectContaining({
          gzip: true,
          proxyCache: { ttlSeconds: 120, maxSizeMegabytes: 256, bypassCookies: ['sid'] },
          clientMaxBodySizeMegabytes: 50,
          timeouts: { readSeconds: 90 },
        }),
      ),
    );
  });

  it('adds headers, IP rules, basic auth users and a rate limit', async () => {
    const { user, bridge } = renderEditor({
      site: SHOP,
      tab: 'security',
      bridge: { 'deploySites.save': { problems: [], site: SHOP } },
    });
    await user.click(screen.getByRole('switch', { name: 'Add security headers' }));
    await user.click(screen.getByRole('combobox', { name: 'X-Frame-Options' }));
    await user.click(await screen.findByRole('option', { name: 'No site may frame it' }));
    await user.click(screen.getByRole('combobox', { name: 'Referrer-Policy' }));
    await user.click(await screen.findByRole('option', { name: 'no-referrer' }));
    await user.click(screen.getByRole('switch', { name: /nosniff/ }));
    await user.click(screen.getByRole('button', { name: /Add a header/ }));
    await user.type(screen.getByRole('textbox', { name: 'Header 1 name' }), 'X-Robots-Tag');
    await user.type(screen.getByRole('textbox', { name: 'Header 1 value' }), 'noindex');
    await user.type(screen.getByLabelText('Allow only'), '10.0.0.0/8');
    await user.type(screen.getByLabelText('Block'), 'nope');
    await user.click(screen.getByRole('switch', { name: 'Basic auth' }));
    await user.click(screen.getByRole('button', { name: /Add a user/ }));
    await user.click(screen.getByRole('switch', { name: 'Limit requests' }));
    await user.click(screen.getByRole('combobox', { name: 'Per' }));
    await user.click(await screen.findByRole('option', { name: 'minute' }));
    await user.click(screen.getByRole('switch', { name: 'Serve a burst at once' }));
    await user.click(screen.getByRole('button', { name: /Save changes/ }));
    expect(await screen.findByText(/^nope: /)).toBeInTheDocument();
    expect(screen.getByText('Enter a user name.')).toBeInTheDocument();
    expect(screen.getByText('A new user needs a password.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Add a header/ }));
    await user.click(screen.getByRole('button', { name: 'Remove header 2' }));
    await user.click(screen.getByRole('button', { name: /Add a user/ }));
    await user.click(screen.getByRole('button', { name: 'Remove user 2' }));
    await user.clear(screen.getByLabelText('Block'));
    await user.type(screen.getByRole('textbox', { name: 'User 1 name' }), 'ana');
    await user.type(screen.getByLabelText('User 1 password'), 'secret');
    await user.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() =>
      expect(bridge.$fn('deploySites.save')).toHaveBeenCalledWith(
        SERVER.id,
        expect.objectContaining({
          securityHeaders: { noSniff: false, frameOptions: 'deny', referrerPolicy: 'noReferrer' },
          responseHeaders: [{ name: 'X-Robots-Tag', value: 'noindex' }],
          ipRules: { allow: ['10.0.0.0/8'], deny: [] },
          basicAuth: { realm: 'Restricted', users: [{ name: 'ana', password: 'secret' }] },
          rateLimit: { requests: 10, per: 'minute', burst: 20, noDelay: false },
        }),
      ),
    );
    // The editor reloads what the core saved, which here has none of it.
    await waitFor(() =>
      expect(screen.queryByRole('textbox', { name: 'Header 1 name' })).toBeNull(),
    );
    expect(screen.queryByLabelText('X-Frame-Options')).toBeNull();
    // Many fields typed one key at a time: slow under a full parallel run.
  }, 40_000);
});

describe('SiteEditor scripts in upload folders (T030)', () => {
  it('turns the switch on, saying in one sentence what it blocks and that files still load', async () => {
    const { user, bridge } = renderEditor({
      site: SHOP,
      tab: 'security',
      bridge: { 'deploySites.save': { problems: [], site: SHOP } },
    });
    const toggle = screen.getByRole('switch', { name: 'Block scripts in upload folders' });
    expect(toggle).not.toBeChecked();
    expect(
      screen.getByText(
        /^Answers 403 to PHP and other scripts [^.]* images, PDFs and other files still load\.$/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/looks like WordPress/)).toBeNull();

    await user.click(toggle);
    await user.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() =>
      expect(bridge.$fn('deploySites.save')).toHaveBeenCalledWith(
        SERVER.id,
        expect.objectContaining({ blockUploadScripts: true }),
      ),
    );
  });

  it('suggests it for a WordPress site until it is on', async () => {
    const { user } = renderEditor({ site: site({ wordPress: true }), tab: 'security' });

    expect(screen.getByText(/looks like WordPress/)).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Block scripts in upload folders' }));
    expect(screen.queryByText(/looks like WordPress/)).toBeNull();
  });
});

describe('SiteEditor firewall for requests (T041)', () => {
  it("saves a site in Detect only and puts the core's firewall problem on the Security tab", async () => {
    const save = vi.fn(async () => ({
      problems: [
        {
          siteId: 'shop',
          field: 'sites[shop].firewall.mode',
          message: 'The firewall for requests is not installed on this server yet.',
        },
      ],
    }));
    const { user } = renderEditor({
      site: SHOP,
      tab: 'security',
      bridge: {
        'deploySites.wafStatus': { installed: true, possible: true, ruleSet: '4.31.0' },
        'deploySites.save': save,
      },
    });

    const modes = await screen.findByRole('radiogroup', { name: 'Firewall mode' });
    await user.click(within(modes).getByRole('radio', { name: /^Detect only/ }));
    await user.click(screen.getByRole('button', { name: /Save changes/ }));

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        SERVER.id,
        expect.objectContaining({ firewall: { mode: 'detectOnly', paranoia: 1, exclusions: [] } }),
      ),
    );
    expect(
      await screen.findByText('The firewall for requests is not installed on this server yet.'),
    ).toBeInTheDocument();
  });

  it('has no firewall on a redirect site', async () => {
    renderEditor({
      site: site(
        {},
        {
          id: 'old',
          domains: ['old.example.com'],
          upstream: {
            kind: 'redirect',
            address: 'https://runovahq.com',
            verifyCertificate: true,
            sendUpstreamHost: false,
          },
        },
      ),
      tab: 'security',
    });

    expect(await screen.findByRole('heading', { name: 'Security headers' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Firewall for requests' })).toBeNull();
  });
});

describe('SiteEditor for a saved site', () => {
  it("shows the site's trap paths in its Security tab, and none for a new site (T035)", async () => {
    const traps = vi.fn(async () => trafficFake().listTraps('blog'));
    renderEditor({ site: site(), tab: 'security', bridge: { 'deployTraffic.traps': traps } });

    expect(await screen.findByRole('heading', { name: 'Trap paths' })).toBeInTheDocument();
    expect(traps).toHaveBeenCalledWith({ serverId: SERVER.id, siteId: 'blog' });
  });

  it('has no trap paths before the site is saved (T035)', () => {
    renderEditor({ tab: 'security' });

    expect(screen.queryByRole('heading', { name: 'Trap paths' })).toBeNull();
  });

  it('deletes the site after asking', async () => {
    const { user, bridge, onClose, onChanged } = renderEditor({
      site: site(),
      bridge: { 'deploySites.remove': async () => undefined },
    });
    await user.click(screen.getByRole('button', { name: /Delete$/ }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete blog.example.com?' });
    await user.click(within(confirm).getByRole('button', { name: 'Delete the site' }));
    await waitFor(() =>
      expect(bridge.$fn('deploySites.remove')).toHaveBeenCalledWith(SERVER.id, 'blog'),
    );
    expect(onClose).toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalled();
  });

  it('keeps the site when the delete is cancelled, and says why one failed', async () => {
    const { user } = renderEditor({
      site: site(),
      bridge: { 'deploySites.remove': () => Promise.reject(new Error('Not yours.')) },
    });
    await user.click(screen.getByRole('button', { name: /Delete$/ }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );
    await user.click(screen.getByRole('button', { name: /Delete$/ }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete the site' }),
    );
    expect(await screen.findByText('Not yours.')).toBeInTheDocument();
  });

  it('shows a Viewer the settings without letting them change anything', async () => {
    const { user } = renderEditor({ site: site(), admin: false });
    expect(screen.getByRole('textbox', { name: 'Domain 1' })).toBeDisabled();
    expect(screen.getByLabelText('Id')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Save changes/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add a domain/ })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Advanced' }));
    expect(
      await screen.findByText(/Only an Owner can change custom directives/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Logs' }));
    expect(await screen.findByRole('log', { name: 'Access log' })).toBeInTheDocument();
  });
});

describe('SiteEditor traffic', () => {
  it('shows a saved site its own traffic on a tab of its own (E109)', async () => {
    const report = vi.fn(async () => {
      throw new Error(
        'This server runs an older core without traffic statistics. Update the core from the Overview, then try again.',
      );
    });
    const { user } = renderEditor({
      site: SHOP,
      bridge: {
        'deploy.access': async () => ({ state: 'signed-in', user: { roles: ['viewer'] } }),
        'deployTraffic.status': async () => {
          throw new Error(
            'This server runs an older core without traffic statistics. Update the core from the Overview, then try again.',
          );
        },
        'deployTraffic.report': report,
      },
    });

    await user.click(screen.getByRole('tab', { name: 'Traffic' }));
    expect(await screen.findByText(/older core without traffic statistics/)).toBeInTheDocument();
  });

  it('has no Traffic tab for a site not saved yet', () => {
    renderEditor();
    expect(screen.queryByRole('tab', { name: 'Traffic' })).toBeNull();
  });
});

describe('SiteEditor redirects', () => {
  const APEX = site(
    { certificate: certificate({ domains: ['runovahq.com'] }) },
    { id: 'apex', domains: ['runovahq.com'] },
  );
  const MOVED = site(
    { certificate: undefined },
    {
      id: 'moved',
      domains: ['old.example.com'],
      upstream: {
        kind: 'redirect',
        address: 'https://runovahq.com',
        verifyCertificate: true,
        sendUpstreamHost: false,
      },
      proxyCache: undefined,
    },
  );

  it('sends a whole site to another address, temporarily and without the path', async () => {
    const { user, bridge } = renderEditor({
      bridge: { 'deploySites.save': { problems: [], site: MOVED } },
    });
    await user.type(screen.getByRole('textbox', { name: 'Domain 1' }), 'old.example.com');
    await user.click(screen.getByRole('tab', { name: 'Proxy' }));
    await user.click(screen.getByRole('radio', { name: /Redirect to another address/ }));
    expect(screen.queryByRole('switch', { name: 'WebSockets' })).toBeNull();
    await user.type(screen.getByLabelText('Send visitors to'), 'https://runovahq.com');
    const example = screen.getByRole('group', { name: 'Example' });
    expect(within(example).getByText('old.example.com/pricing?plan=pro')).toBeInTheDocument();
    expect(within(example).getByText('https://runovahq.com/pricing?plan=pro')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Permanent \(301\)/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await user.click(screen.getByRole('radio', { name: /Temporary \(302\)/ }));
    await user.click(screen.getByRole('switch', { name: 'Keep the path and query' }));
    expect(within(example).getByText('https://runovahq.com')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Save the site/ }));
    await waitFor(() =>
      expect(bridge.$fn('deploySites.save')).toHaveBeenCalledWith(
        SERVER.id,
        expect.objectContaining({
          domains: ['old.example.com'],
          upstream: expect.objectContaining({
            kind: 'redirect',
            address: 'https://runovahq.com',
            permanent: false,
            keepPath: false,
          }),
        }),
      ),
    );
  });

  it('catches a redirect that would loop before asking the core', async () => {
    const { user, bridge } = renderEditor();
    await user.type(screen.getByRole('textbox', { name: 'Domain 1' }), 'old.example.com');
    await user.click(screen.getByRole('tab', { name: 'Proxy' }));
    await user.click(screen.getByRole('radio', { name: /Redirect to another address/ }));
    await user.type(screen.getByLabelText('Send visitors to'), 'https://old.example.com/new');
    await user.click(screen.getByRole('button', { name: /Save the site/ }));
    expect(await screen.findByText(/loop back/)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Proxy, one problem/ })).toBeInTheDocument();
    expect(() => bridge.$fn('deploySites.save')).toThrow(/has not been touched/);
  });

  it('redirects www to the first domain in one click', async () => {
    const { user, bridge } = renderEditor({
      site: APEX,
      bridge: { 'deploySites.save': { problems: [], site: APEX } },
    });
    const section = screen.getByRole('region', { name: 'Redirected here' });
    await user.click(
      within(section).getByRole('button', {
        name: 'Redirect www.runovahq.com here',
      }),
    );
    expect(within(section).getByRole('textbox', { name: 'Redirected name 1' })).toHaveValue(
      'www.runovahq.com',
    );
    expect(within(section).queryByRole('button', { name: /Redirect www/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() =>
      expect(bridge.$fn('deploySites.save')).toHaveBeenCalledWith(
        SERVER.id,
        expect.objectContaining({
          domains: ['runovahq.com'],
          redirectDomains: ['www.runovahq.com'],
        }),
      ),
    );
  });

  it('turns a served www into a redirect, and adds any other name by hand', async () => {
    const { user } = renderEditor({
      site: site({}, { domains: ['runovahq.com', 'www.runovahq.com'] }),
    });
    const section = screen.getByRole('region', { name: 'Redirected here' });
    await user.click(
      within(section).getByRole('button', {
        name: 'Redirect www.runovahq.com here instead of serving it',
      }),
    );
    expect(screen.queryByRole('textbox', { name: 'Domain 2' })).toBeNull();
    await user.click(within(section).getByRole('button', { name: /Add a name/ }));
    await user.type(
      within(section).getByRole('textbox', { name: 'Redirected name 2' }),
      'old-runova.com',
    );
    await user.click(screen.getByRole('button', { name: 'Remove www.runovahq.com' }));
    expect(within(section).getByRole('textbox', { name: 'Redirected name 1' })).toHaveValue(
      'old-runova.com',
    );
  });

  it('says when the certificate does not cover every name yet', () => {
    renderEditor({
      site: {
        ...APEX,
        settings: { ...APEX.settings, redirectDomains: ['www.runovahq.com'] },
      },
    });
    expect(screen.getByText(/does not cover www\.runovahq\.com yet/)).toBeInTheDocument();
  });

  it('keeps proxy-only settings out of a redirect site', async () => {
    const { user } = renderEditor({ site: MOVED, tab: 'performance' });
    expect(screen.queryByRole('switch', { name: 'Cache responses' })).toBeNull();
    expect(screen.queryByLabelText('Read timeout')).toBeNull();
    expect(screen.getByRole('switch', { name: 'Gzip' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Domains' }));
    expect(screen.queryByRole('region', { name: 'Redirected here' })).toBeNull();
  });

  it('has no upload-folder script switch on a redirect site, which serves no files (T030)', () => {
    renderEditor({ site: MOVED, tab: 'security' });
    expect(screen.getByRole('switch', { name: 'Limit requests' })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Block scripts in upload folders' })).toBeNull();
  });
});
