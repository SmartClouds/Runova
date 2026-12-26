import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../test/renderer/renderWithProviders';
import { ScanProgressPanel } from './ScanProgressPanel';

/**
 * Cancelling takes a moment (process trees and containers have to go), so the button has to say
 * it heard the click, and each scanner row has to end on what actually happened to it.
 */

describe('ScanProgressPanel', () => {
  it('shows the cancel was heard and does not take a second click', async () => {
    const onCancel = vi.fn();
    const { user } = renderWithProviders(
      <ScanProgressPanel selection={['semgrep']} progress={{}} onCancel={onCancel} />,
    );

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Cancelling...' })).toBeDisabled();
  });

  it('labels each scanner by how it ended', () => {
    const at = Date.now();
    renderWithProviders(
      <ScanProgressPanel
        selection={['semgrep', 'trivy', 'codeql']}
        progress={{
          semgrep: { phase: 'cancelled', message: '', startedAt: at, lines: [] },
          trivy: { phase: 'timed-out', message: '', startedAt: at, lines: [] },
          codeql: { phase: 'skipped', message: '', startedAt: at, lines: [] },
        }}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getAllByText('Cancelled').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Timed out').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Skipped').length).toBeGreaterThan(0);
  });

  it('shows what a scanner is doing in words, not as a raw log line', async () => {
    const line =
      '2026-12-26T08:23:36+03:30 INFO [secret] Loading the config file for secret scanning... config_path="trivy-secret.yaml"';
    const { user } = renderWithProviders(
      <ScanProgressPanel
        selection={['trivy', 'bearer']}
        progress={{
          trivy: { phase: 'scanning', message: line, startedAt: Date.now(), lines: [line] },
        }}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByText('Loading the config file for secret scanning...')).toBeInTheDocument();
    expect(screen.queryByText(/config_path/)).toBeNull();
    expect(screen.getByText('Starts after Trivy')).toBeInTheDocument();
    expect(screen.getByText(/0 of 2 scanners done/)).toBeInTheDocument();

    // The untouched line is still there for whoever wants it.
    await user.click(screen.getByRole('button', { name: 'Show Trivy output' }));
    expect(screen.getByRole('log', { name: 'Trivy output' })).toHaveTextContent(/config_path/);
  });

  it('stops the clock of a scanner that is done and says what it found', () => {
    renderWithProviders(
      <ScanProgressPanel
        selection={['trivy', 'bearer']}
        progress={{
          trivy: {
            phase: 'done',
            message: 'Done',
            startedAt: Date.now() - 600_000,
            lines: [],
            result: { durationMs: 67_000, findingCount: 9 },
          },
        }}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByText('1m 07s')).toBeInTheDocument();
    expect(screen.getByText('9 findings')).toBeInTheDocument();
    expect(screen.getByText(/1 of 2 scanners done/)).toBeInTheDocument();
  });

  it('says when a scanner is taking longer than it usually does', () => {
    renderWithProviders(
      <ScanProgressPanel
        selection={['trivy']}
        progress={{
          trivy: {
            phase: 'scanning',
            message: 'Running Trivy',
            startedAt: Date.now() - 240_000,
            lines: [],
          },
        }}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByText('Longer than usual')).toBeInTheDocument();
  });
});
