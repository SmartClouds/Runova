import type { HealthCloudMissing as Missing } from '@shared/healthTypes';
import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLastGoodData } from '@/hooks/useLastGoodData';
import { renderWithProviders } from '../../../../test/renderer/renderWithProviders';
import { project, target } from './testing/fixtures';

/** Monitors Runova Cloud still checks that this computer lost: said on the page, brought back. */

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() }),
);
vi.mock('sonner', () => ({ toast }));

const { HealthBoard } = await import('./HealthBoard');

function missing(overrides: Partial<Missing> = {}): Missing {
  return {
    monitorId: 41,
    name: 'shop-site',
    projectName: 'Storefront',
    projectId: 'p1',
    url: 'https://shop.example.com/_runova/health',
    ...overrides,
  };
}

function renderBoard(bridge: Record<string, unknown>) {
  return renderWithProviders(<HealthBoard />, {
    bridge: {
      'projects.list': [project()],
      'environments.list': [],
      'health.list': [],
      ...bridge,
    },
  });
}

beforeEach(() => {
  clearLastGoodData();
  localStorage.clear();
  toast.success.mockClear();
  toast.error.mockClear();
});

describe('monitors missing from this computer', () => {
  it('says so on an empty page and brings them back', async () => {
    let restored = false;
    const restore = vi.fn(async () => {
      restored = true;
      return 2;
    });
    const { user } = renderBoard({
      'health.list': async () => (restored ? [target({ name: 'shop-site' })] : []),
      'health.cloudMissing': async () =>
        restored ? [] : [missing(), missing({ monitorId: 42, name: 'blog-site' })],
      'health.cloudRestore': restore,
    });

    const notice = await screen.findByRole('status', { name: 'Monitors missing here' });
    expect(notice).toHaveTextContent(
      'Runova Cloud still checks 2 monitors that are missing from this computer: shop-site and blog-site.',
    );

    await user.click(screen.getByRole('button', { name: 'Bring them back' }));

    expect(await screen.findByRole('article', { name: 'shop-site' })).toBeInTheDocument();
    expect(restore).toHaveBeenCalledWith([41, 42]);
    expect(toast.success).toHaveBeenCalledWith('2 monitors are back', expect.anything());
    await waitFor(() =>
      expect(screen.queryByRole('status', { name: 'Monitors missing here' })).toBeNull(),
    );
  });

  it('names the project one needs when it is not on this computer', async () => {
    renderBoard({
      'health.cloudMissing': async () => [missing({ projectName: 'Elsewhere', projectId: null })],
    });

    expect(await screen.findByRole('status', { name: 'Monitors missing here' })).toHaveTextContent(
      'shop-site belongs to Elsewhere, which is not on this computer. Add that project first.',
    );
    expect(screen.queryByRole('button', { name: /Bring/ })).toBeNull();
  });

  it('shows why bringing one back failed', async () => {
    const { user } = renderBoard({
      'health.cloudMissing': async () => [missing()],
      'health.cloudRestore': async () => {
        throw new Error('health-targets.json is not valid JSON.');
      },
    });

    await user.click(await screen.findByRole('button', { name: 'Bring it back' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not bring the monitors back', {
        description: 'health-targets.json is not valid JSON.',
      }),
    );
  });

  it('says nothing when none is missing', async () => {
    renderBoard({ 'health.cloudMissing': async () => [] });

    expect(await screen.findByText('Know the moment your app stops answering')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Monitors missing here' })).toBeNull();
  });
});
