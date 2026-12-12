import { QueryClient } from '@tanstack/react-query';
import { waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useStartupLoading } from '@/hooks/useAppLoadingOverlay';
import { renderHookWithProviders } from '../../../../test/renderer/renderWithProviders';
import { useAgentChoices } from './useAgentChoices';

describe('useAgentChoices', () => {
  // Looking for every CLI can take half a minute on a busy machine, and the launcher shows its
  // own loading state, so opening the app on the Workspace must not keep the overlay up for it.
  it('does not hold the startup overlay while the CLIs are being detected', async () => {
    const { result } = renderHookWithProviders(
      () => ({ startup: useStartupLoading(), choices: useAgentChoices(null) }),
      {
        queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
        bridge: { 'cli.detectAll': () => new Promise(() => undefined) },
      },
    );

    await waitFor(() => expect(result.current.startup.booted).toBe(true), { timeout: 2500 });
    expect(result.current.startup.showOverlay).toBe(false);
    expect(result.current.choices.loading).toBe(true);
  });
});
