import type { GitlabTokenCheck } from '@shared/gitlabTypes';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../test/renderer/renderWithProviders';
import { GitlabDialogs } from './GitlabDialogs';
import { openConnectGitlab, useGitlabDialogs } from './gitlabDialogsStore';

/** Connecting a GitLab server: where it is, a token, what the token turned out to be, saved. */

const check = (overrides: Partial<GitlabTokenCheck> = {}): GitlabTokenCheck => ({
  baseUrl: 'https://gitlab.com',
  username: 'lin',
  name: 'Lin Chen',
  version: '18.6.0',
  scopes: ['api', 'write_repository'],
  missingScopes: [],
  expiresAt: '2099-01-31',
  insecure: false,
  connected: false,
  ...overrides,
});

function open(bridge: Record<string, unknown> = {}, server?: string) {
  openConnectGitlab(server ? { server } : {});
  return renderWithProviders(<GitlabDialogs />, {
    bridge: { 'gitlab.list': [], 'gitlab.checkToken': check(), ...bridge },
  });
}
const dialog = () => screen.findByRole('dialog', { name: 'Connect GitLab' });

beforeEach(() => useGitlabDialogs.setState({ connect: null, unlock: false }));

describe('ConnectGitlabDialog', () => {
  it('starts on gitlab.com, checks the token and connects', async () => {
    const connect = vi.fn(async () => ({
      id: 'g1',
      baseUrl: 'https://gitlab.com',
      username: 'lin',
    }));
    const { user } = open({ 'gitlab.connect': connect });
    const view = await dialog();
    expect(within(view).getByRole('radio', { name: /GitLab\.com/ })).toBeChecked();
    expect(within(view).queryByLabelText('Server address')).not.toBeInTheDocument();

    await user.type(within(view).getByLabelText('Access token'), 'glpat-secret');
    await user.click(within(view).getByRole('button', { name: 'Check token' }));
    expect(await within(view).findByText('Lin Chen')).toBeInTheDocument();
    expect(within(view).getByText('@lin')).toBeInTheDocument();
    expect(within(view).getByText(/GitLab 18\.6\.0/)).toBeInTheDocument();

    await user.click(within(view).getByRole('button', { name: 'Connect' }));
    expect(connect).toHaveBeenCalledWith({ server: 'https://gitlab.com', token: 'glpat-secret' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('opens on the server a project points at', async () => {
    open({}, 'https://git.corp.example');
    const view = await dialog();
    expect(within(view).getByRole('radio', { name: /Your own server/ })).toBeChecked();
    expect(within(view).getByLabelText('Server address')).toHaveValue('https://git.corp.example');
  });

  it('opens the token page of the chosen server', async () => {
    const openExternal = vi.fn();
    const { user } = open({ 'shell.openExternal': openExternal }, 'https://git.corp.example');
    await user.click(within(await dialog()).getByRole('button', { name: /Create a token/ }));
    expect(openExternal).toHaveBeenCalledWith(
      'https://git.corp.example/-/user_settings/personal_access_tokens?name=Runova&scopes=api%2Cwrite_repository',
    );
  });

  it('says which scope is missing and does not let it be saved', async () => {
    const { user } = open({
      'gitlab.checkToken': check({ scopes: ['read_api'], missingScopes: ['api'] }),
    });
    const view = await dialog();
    await user.type(within(view).getByLabelText('Access token'), 'glpat-x');
    await user.click(within(view).getByRole('button', { name: 'Check token' }));
    const scopes = await within(view).findByRole('list', { name: 'Token scopes' });
    expect(within(scopes).getAllByText('Missing')).toHaveLength(2);
    expect(within(view).getByRole('button', { name: 'Connect' })).toBeDisabled();
  });

  it('wants a yes before a token goes out without TLS', async () => {
    const checkToken = vi.fn(async () => check({ insecure: true }));
    const { user } = open({ 'gitlab.checkToken': checkToken }, 'http://git.corp.example');
    const view = await dialog();
    await user.type(within(view).getByLabelText('Access token'), 'glpat-x');
    const button = within(view).getByRole('button', { name: 'Check token' });
    expect(button).toBeDisabled();
    await user.click(within(view).getByRole('checkbox', { name: /without encryption/ }));
    await user.click(button);
    expect(checkToken).toHaveBeenCalledWith({
      server: 'http://git.corp.example',
      token: 'glpat-x',
      acceptInsecure: true,
    });
  });

  it('shows why a token was refused, and forgets the check when anything changes', async () => {
    const checkToken = vi
      .fn()
      .mockRejectedValueOnce(
        new Error(
          "Error invoking remote method 'gitlab:checkToken': Error: GitLab rejected the token.",
        ),
      )
      .mockResolvedValue(check());
    const { user } = open({ 'gitlab.checkToken': checkToken });
    const view = await dialog();
    const token = within(view).getByLabelText('Access token');
    await user.type(token, 'glpat-x');
    await user.click(within(view).getByRole('button', { name: 'Check token' }));
    expect(await within(view).findByRole('alert')).toHaveTextContent('GitLab rejected the token.');
    await user.click(within(view).getByRole('button', { name: 'Check token' }));
    await within(view).findByText('Lin Chen');
    await user.type(token, 'y');
    expect(within(view).queryByText('Lin Chen')).not.toBeInTheDocument();
  });
});
