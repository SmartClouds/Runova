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

  it('has no section to return to before the view was ever opened', async () => {
    const { useGithubHubStore } = await freshStore();
    expect(useGithubHubStore.getState().lastTabs).toEqual({});
  });

  it('remembers the section each project was left on', async () => {
    const first = await freshStore();
    first.useGithubHubStore.getState().setLastTab('p1', 'issues');
    first.useGithubHubStore.getState().setLastTab('p2', 'commits');
    first.useGithubHubStore.getState().setLastTab('p1', 'releases');

    const second = await freshStore();
    expect(second.useGithubHubStore.getState().lastTabs).toEqual({
      p1: 'releases',
      p2: 'commits',
    });
  });

  it('forgets a saved section that the view no longer has', async () => {
    localStorage.setItem(
      'runova-github-hub',
      JSON.stringify({
        state: { maximized: true, lastTabs: { p1: 'wiki', p2: 'actions', p3: 'toString' } },
        version: 0,
      }),
    );
    const { useGithubHubStore } = await freshStore();
    expect(useGithubHubStore.getState().lastTabs).toEqual({ p2: 'actions' });
    expect(useGithubHubStore.getState().maximized).toBe(true);
  });
});
