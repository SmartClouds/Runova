import type { ForgeRef } from '@runova/core';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../test/renderer/renderWithProviders';
import { ForgeIcon } from './ForgeIcon';
import { ForgeProvider, forgeOf, useForge } from './ForgeProvider';
import { GitlabSetupNotice, gitlabSetup } from './GitlabSetupNotice';
import { useGitlabDialogs } from './gitlabDialogsStore';

/** Which host a view is for, and what it says when that host can't be asked. */

const GITLAB: ForgeRef = {
  kind: 'gitlab',
  key: 'gitlab:git.corp.example/team/app',
  label: 'team/app',
  url: 'https://git.corp.example/team/app',
  host: 'git.corp.example',
  baseUrl: 'https://git.corp.example',
};

function Probe(): React.JSX.Element {
  const { words, repo, links } = useForge();
  return (
    <p>
      {words.changeTitle} | {repo ?? 'none'} | {links?.branch('main') ?? 'none'}
    </p>
  );
}

beforeEach(() => useGitlabDialogs.setState({ connect: null, unlock: false }));

describe('useForge', () => {
  it('is GitHub without a provider, which is what every view was before', () => {
    render(<Probe />);
    expect(screen.getByText('Pull request | none | none')).toBeInTheDocument();
  });

  it('speaks for the project around it', () => {
    render(
      <ForgeProvider forge={GITLAB}>
        <Probe />
      </ForgeProvider>,
    );
    expect(
      screen.getByText('Merge request | team/app | https://git.corp.example/team/app/-/tree/main'),
    ).toBeInTheDocument();
  });

  it('reads the project out of a status, on either host', () => {
    expect(forgeOf({ github: { owner: 'me', repo: 'app' } })).toMatchObject({
      kind: 'github',
      label: 'me/app',
      url: 'https://github.com/me/app',
    });
    expect(forgeOf({ github: null, forge: GITLAB })).toBe(GITLAB);
    expect(forgeOf({ github: null })).toBeNull();
    expect(forgeOf(undefined)).toBeNull();
  });
});

describe('ForgeIcon', () => {
  it('names the host for screen readers when asked to', () => {
    render(<ForgeIcon kind="gitlab" label />);
    expect(screen.getByRole('img', { name: 'GitLab' })).toBeInTheDocument();
  });
});

describe('what to do first', () => {
  it('is nothing for a project that can be read', () => {
    expect(gitlabSetup({ authenticated: true, forge: GITLAB })).toBeNull();
    expect(gitlabSetup({ authenticated: true })).toBeNull();
    expect(gitlabSetup(undefined)).toBeNull();
  });

  it('connects the server of the project', async () => {
    const { user } = renderWithProviders(
      <GitlabSetupNotice status={{ authenticated: false, access: 'connect', forge: GITLAB }} />,
    );
    expect(screen.getByText('Connect git.corp.example')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(useGitlabDialogs.getState().connect).toEqual({ server: 'https://git.corp.example' });
  });

  it('unlocks the passkey, or replaces a token that stopped working', async () => {
    const { user, rerender } = renderWithProviders(
      <GitlabSetupNotice status={{ authenticated: false, access: 'locked', forge: GITLAB }} />,
    );
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(useGitlabDialogs.getState().unlock).toBe(true);
    rerender(
      <GitlabSetupNotice
        status={{
          authenticated: false,
          access: 'token',
          forge: GITLAB,
          error: 'The GitLab token has expired.',
        }}
      />,
    );
    expect(screen.getByText(/has expired/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Replace token' })).toBeInTheDocument();
  });

  it('offers to connect a host the app does not know', async () => {
    const onAction = vi.fn();
    const { user } = renderWithProviders(
      <GitlabSetupNotice
        status={{ authenticated: true, unknownServer: 'https://forge.acme.dev' }}
        onAction={onAction}
      />,
    );
    expect(screen.getByText(/Is forge\.acme\.dev a GitLab server\?/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(onAction).toHaveBeenCalled();
    expect(useGitlabDialogs.getState().connect).toEqual({ server: 'https://forge.acme.dev' });
  });
});
