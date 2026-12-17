import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../test/renderer/renderWithProviders';
import { ChangeKeyDialog } from './ChangeKeyDialog';
import { NOW_SECONDS, wpKey, wpSite } from './testing/fixtures';

/**
 * Changing a connected site's key: the new key is read here first, so a key for another site or
 * one that no longer works never leaves the dialog, the user sees what access changes before
 * anything is sent, and the key is gone once it has been used or the dialog closes.
 */

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }),
);
vi.mock('sonner', () => ({ toast }));

beforeEach(() => {
  toast.success.mockClear();
  toast.error.mockClear();
  toast.warning.mockClear();
});

function keyBox(): HTMLTextAreaElement {
  return screen.getByLabelText('New connection key') as HTMLTextAreaElement;
}

/** Pasting is one input event. */
function paste(value: string): void {
  fireEvent.change(keyBox(), { target: { value } });
}

function changeButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: 'Change key' }) as HTMLButtonElement;
}

function renderDialog(
  bridge: Record<string, unknown> = {},
  site = wpSite(),
  props: { multisite?: boolean } = {},
) {
  const onOpenChange = vi.fn();
  const view = renderWithProviders(
    <ChangeKeyDialog site={site} open onOpenChange={onOpenChange} {...props} />,
    { bridge },
  );
  return { ...view, onOpenChange };
}

function Toggle(): React.JSX.Element {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open again
      </button>
      <ChangeKeyDialog site={wpSite()} open={open} onOpenChange={setOpen} />
    </>
  );
}

describe('ChangeKeyDialog before sending', () => {
  it('names the site and keeps Change key off until a key is pasted', () => {
    renderDialog();

    expect(screen.getByRole('heading', { name: 'Change the key for Bakery' })).toBeTruthy();
    expect(
      screen.getByText(/name, linked projects and HTTP sign-in stay as they are/),
    ).toBeTruthy();
    expect(changeButton().disabled).toBe(true);
  });

  it('shows the access the new key gives next to the current one', () => {
    renderDialog({}, wpSite({ scope: 'read' }));
    paste(wpKey({ scope: 'write' }));

    const access = screen.getByRole('group', { name: 'Access before and after' });
    expect(within(access).getByText('Read-only key')).toBeTruthy();
    expect(within(access).getByText('Read and write key')).toBeTruthy();
    expect(screen.getByText(/This computer will be able to deploy to the site/)).toBeTruthy();
    expect(screen.getByText(/Works for (9|10) more minutes/)).toBeTruthy();
    expect(changeButton().disabled).toBe(false);
  });

  it('warns when the new key gives less access than now', () => {
    renderDialog({}, wpSite({ scope: 'write' }));
    paste(wpKey({ scope: 'read' }));

    expect(screen.getByText(/can still pull, but won't be able to deploy anymore/)).toBeTruthy();
    expect(changeButton().disabled).toBe(false);
  });

  it('says when the access stays the same', () => {
    renderDialog();
    paste(wpKey({ scope: 'write' }));

    expect(screen.getByText('Same access as now.')).toBeTruthy();
  });

  it('refuses a key made on another site without sending it', async () => {
    const changeKey = vi.fn();
    const { user } = renderDialog({ 'deployWordPress.changeKey': changeKey });
    paste(
      wpKey({
        siteUrl: 'https://cafe.example',
        restUrl: 'https://cafe.example/wp-json/runova/v1',
        ajaxUrl: 'https://cafe.example/wp-admin/admin-ajax.php',
      }),
    );

    expect(screen.getByText(/made on cafe.example, not on bakery.example/)).toBeTruthy();
    expect(changeButton().disabled).toBe(true);
    await user.click(changeButton());
    expect(changeKey).not.toHaveBeenCalled();
  });

  it('says what is wrong with a key that does not read', () => {
    renderDialog();
    paste('hello there');
    expect(screen.getByText(/doesn't look like a connection key/)).toBeTruthy();
    expect(changeButton().disabled).toBe(true);

    paste(wpKey({ expiresAt: NOW_SECONDS - 5 }));
    expect(screen.getByText(/This key has expired/)).toBeTruthy();
    expect(changeButton().disabled).toBe(true);
  });

  it('opens the connector page in the site admin', async () => {
    const { user, bridge } = renderDialog({ 'shell.openExternal': async () => undefined });

    await user.click(screen.getByRole('button', { name: /Open Runova Connector/ }));

    expect(bridge.$fn('shell.openExternal')).toHaveBeenCalledWith(
      'https://bakery.example/wp-admin/tools.php?page=runova-connector',
    );
  });

  it('opens the network admin page on a multisite network', async () => {
    const { user, bridge } = renderDialog(
      { 'shell.openExternal': async () => undefined },
      wpSite({ siteUrl: 'https://bakery.example/shop/' }),
      { multisite: true },
    );

    await user.click(screen.getByRole('button', { name: /Open Runova Connector/ }));

    expect(bridge.$fn('shell.openExternal')).toHaveBeenCalledWith(
      'https://bakery.example/shop/wp-admin/network/settings.php?page=runova-connector',
    );
  });
});

describe('ChangeKeyDialog changing', () => {
  it('sends the key without whitespace, says it worked, closes and clears the key', async () => {
    const { user, bridge, onOpenChange } = renderDialog(
      {
        'deployWordPress.changeKey': async () => ({
          site: wpSite({ scope: 'write' }),
          oldKeyRevoked: true,
        }),
      },
      wpSite({ scope: 'read' }),
    );
    const key = wpKey();
    paste(`  ${key.slice(0, 30)}\n${key.slice(30)}\n`);
    await user.click(changeButton());

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(bridge.$fn('deployWordPress.changeKey')).toHaveBeenCalledWith({
      siteId: wpSite().id,
      connectionKey: key,
    });
    expect(toast.success).toHaveBeenCalledWith('Changed the key for Bakery.', {
      description: 'Read and write key. The old key no longer works on the site.',
    });
    expect(toast.warning).not.toHaveBeenCalled();
    expect(keyBox().value).toBe('');
    for (const call of toast.success.mock.calls) expect(JSON.stringify(call)).not.toContain(key);
  });

  it('warns when the old key could not be revoked on the site', async () => {
    const { user } = renderDialog({
      'deployWordPress.changeKey': async () => ({ site: wpSite(), oldKeyRevoked: false }),
    });
    paste(wpKey());
    await user.click(changeButton());

    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(toast.warning.mock.calls[0][0]).toMatch(/old key may still work/);
    expect(toast.success).toHaveBeenCalledWith('Changed the key for Bakery.', expect.anything());
  });

  it('shows why a change failed and keeps the key for another try', async () => {
    const { user, onOpenChange } = renderDialog({
      'deployWordPress.changeKey': async () => {
        throw new Error(
          "Error invoking remote method 'deployWordPress:changeKey': Error: [wp:vaultLocked] locked",
        );
      },
    });
    const key = wpKey();
    paste(key);
    await user.click(changeButton());

    expect(await screen.findByText(/Unlock them on the Deploy page/)).toBeTruthy();
    expect(keyBox().value).toBe(key);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it('shows a spinner and blocks a second click while it works', async () => {
    let finish: (value: unknown) => void = () => undefined;
    const { user, bridge } = renderDialog({
      'deployWordPress.changeKey': () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    paste(wpKey());
    await user.click(changeButton());

    const busy = screen.getByRole('button', { name: /Changing key/ }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    expect(keyBox().readOnly).toBe(true);
    await user.click(busy);
    expect(bridge.$fn('deployWordPress.changeKey')).toHaveBeenCalledTimes(1);
    finish({ site: wpSite(), oldKeyRevoked: true });
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });

  it('clears the key when the dialog is closed and opened again', async () => {
    const { user } = renderWithProviders(<Toggle />);
    paste(wpKey());

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Open again' }));

    expect(keyBox().value).toBe('');
  });
});
