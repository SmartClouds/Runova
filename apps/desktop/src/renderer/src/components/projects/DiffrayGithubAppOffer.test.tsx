import type { ProjectForgeHome } from '@shared/apiTypes';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../../test/renderer/renderWithProviders';
import { GithubAppOffer } from './DiffrayReviewWizard';

/** Diffray's GitHub App only helps a project on GitHub. */

function forge(kind: 'github' | 'gitlab'): ProjectForgeHome {
  return {
    forge: {
      kind,
      key: kind === 'github' ? 'acme/app' : 'gitlab:git.acme.dev/team/app',
      label: kind === 'github' ? 'acme/app' : 'team/app',
      url: 'https://example.test/app',
      host: kind === 'github' ? 'github.com' : 'git.acme.dev',
      baseUrl: 'https://example.test',
    },
  };
}

describe('GithubAppOffer', () => {
  it('offers the GitHub App on a GitHub project', async () => {
    renderWithProviders(<GithubAppOffer projectId="p1" />, {
      bridge: { 'gitlab.projectHost': forge('github') },
    });
    expect(await screen.findByRole('button', { name: /Install the GitHub App/ })).toBeTruthy();
  });

  it('says nothing about it on a GitLab project or one without a host', async () => {
    for (const host of [forge('gitlab'), { forge: null }]) {
      const projectHost = async () => host;
      const { unmount } = renderWithProviders(<GithubAppOffer projectId="p1" />, {
        bridge: { 'gitlab.projectHost': projectHost },
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.queryByText(/GitHub App/)).toBeNull();
      unmount();
    }
  });
});
