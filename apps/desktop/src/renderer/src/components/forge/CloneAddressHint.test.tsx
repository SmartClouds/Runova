import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../../test/renderer/renderWithProviders';
import { CloneAddressHint } from './CloneAddressHint';
import { useGitlabDialogs } from './gitlabDialogsStore';

/** What the address field says about the address while it is being typed. */

const SERVER = { id: 'g1', baseUrl: 'https://code.example', sshHost: null };
const show = (address: string) =>
  renderWithProviders(<CloneAddressHint address={address} />, {
    bridge: { 'gitlab.list': [SERVER] },
  });

beforeEach(() => useGitlabDialogs.setState({ connect: null, unlock: false }));

describe('CloneAddressHint', () => {
  it('names the host and the repository it recognised', async () => {
    const { unmount } = show('github.com/me/app/tree/main');
    expect(await screen.findByText('me/app')).toBeInTheDocument();
    expect(screen.getByText(/GitHub/)).toBeInTheDocument();
    unmount();
    show('https://code.example/team/sub/app.git');
    expect(await screen.findByText('team/sub/app')).toBeInTheDocument();
    expect(screen.getByText(/code\.example/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('offers to connect a host it does not know, and gitlab.com for private projects', async () => {
    const { user, unmount } = show('https://forge.acme.dev/team/app');
    await user.click(await screen.findByRole('button', { name: 'Connect forge.acme.dev' }));
    expect(useGitlabDialogs.getState().connect).toEqual({ server: 'https://forge.acme.dev' });
    unmount();
    show('gitlab.com/team/app');
    expect(await screen.findByRole('button', { name: 'Connect gitlab.com' })).toBeInTheDocument();
    expect(screen.getByText(/private/)).toBeInTheDocument();
  });

  it('says what an address should look like, and nothing about an empty field', async () => {
    const { unmount, container } = show('');
    expect(container).toBeEmptyDOMElement();
    unmount();
    show('C:/code/app');
    expect(await screen.findByText(/GitHub or GitLab address/)).toBeInTheDocument();
  });
});
