import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

async function freshStore(): Promise<typeof import('./githubHubStore')> {
  vi.resetModules();
  return import('./githubHubStore');
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe('githubHubStore', () => {
  it('opens the GitHub view at its normal size the first time', async () => {
    const { useGithubHubStore } = await freshStore();
    expect(useGithubHubStore.getState().maximized).toBe(false);
  });

  it('remembers a maximized view for the next time it opens', async () => {
    const first = await freshStore();
    first.useGithubHubStore.getState().setMaximized(true);

    const second = await freshStore();
    expect(second.useGithubHubStore.getState().maximized).toBe(true);
  });

  it('starts at the normal size when what it saved no longer parses', async () => {
    localStorage.setItem('runova-github-hub', '{not json');
    const { useGithubHubStore } = await freshStore();
    expect(useGithubHubStore.getState().maximized).toBe(false);
  });
});
