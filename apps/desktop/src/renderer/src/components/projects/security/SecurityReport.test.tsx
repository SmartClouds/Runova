import type { ScannerRunResult, SecurityScanRecord } from '@runova/core';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../test/renderer/renderWithProviders';
import { SecurityReport } from './SecurityReport';

/**
 * A report whose scanners never ran has nothing to say about the code. It must not show the
 * "Nothing serious found, 100/100" banner a clean scan gets.
 */

function run(over: Partial<ScannerRunResult>): ScannerRunResult {
  return {
    scannerId: 'semgrep',
    status: 'ok',
    transport: 'native',
    toolVersion: '1.0.0',
    findingCount: 0,
    durationMs: 1000,
    exitCode: 0,
    truncated: false,
    error: null,
    warnings: [],
    log: null,
    ...over,
  };
}

function record(over: Partial<SecurityScanRecord>): SecurityScanRecord {
  return {
    id: 'scan-1',
    projectId: 'p1',
    projectName: 'Shop',
    status: 'complete',
    verdict: 'safe',
    score: 100,
    findings: [],
    runs: [run({})],
    counts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
    durationMs: 1000,
    options: {
      scannerIds: ['semgrep'],
      semgrepConfig: 'auto',
      trivyScanners: ['vuln'],
      codeqlLanguage: null,
      codeqlBuildCommand: null,
      sonarProjectKey: null,
      includeInfo: false,
      maxFindingsPerScanner: 2000,
    },
    createdAt: '2026-11-01T10:00:00Z',
    ...over,
  };
}

describe('SecurityReport', () => {
  it('shows a clean scan as safe with its score', () => {
    renderWithProviders(<SecurityReport record={record({})} />);

    expect(screen.getByText('Nothing serious found')).toBeInTheDocument();
    expect(screen.getByText('Score 100/100')).toBeInTheDocument();
  });

  it('does not call a scan where every scanner failed safe', () => {
    renderWithProviders(
      <SecurityReport
        record={record({
          status: 'failed',
          runs: [run({ status: 'failed', error: 'semgrep: command not found' })],
        })}
      />,
    );

    expect(screen.getByText('The scan did not complete')).toBeInTheDocument();
    expect(screen.queryByText('Nothing serious found')).toBeNull();
    expect(screen.queryByText(/Score \d+\/100/)).toBeNull();
    // Once: the reason sits on the scanner it belongs to and nowhere else.
    expect(screen.getAllByText(/semgrep: command not found/)).toHaveLength(1);
    // Neither a count nor a "no findings" note, which would read as a result.
    expect(screen.queryByText(/\bfindings?\b/i)).toBeNull();
  });

  it("shows the scanner's own last error and why another one was skipped", () => {
    renderWithProviders(
      <SecurityReport
        record={record({
          status: 'failed',
          durationMs: 317_000,
          runs: [
            run({
              scannerId: 'trivy',
              status: 'failed',
              exitCode: 1,
              durationMs: 304_000,
              error: 'Trivy did not produce a report.',
              log: '2026-12-26T08:27:17+03:30\tFATAL\tFatal error\trun error: context deadline exceeded',
            }),
            run({
              scannerId: 'bearer',
              status: 'skipped',
              durationMs: 0,
              exitCode: null,
              error: 'Docker is installed but not running. Start Docker Desktop.',
            }),
          ],
        })}
      />,
    );

    expect(screen.getByText('run error: context deadline exceeded')).toBeInTheDocument();
    expect(screen.getByText(/Start Docker Desktop/)).toBeInTheDocument();
    expect(screen.getByText('5m 04s')).toBeInTheDocument();
    expect(screen.getByText(/5m 17s/)).toBeInTheDocument();
  });

  it('offers to run a scan that did not complete again', async () => {
    const onRetry = vi.fn();
    const { user } = renderWithProviders(
      <SecurityReport
        record={record({ status: 'failed', runs: [run({ status: 'failed', error: 'no' })] })}
        onRetry={onRetry}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('names the scanners a partial report is missing', () => {
    renderWithProviders(
      <SecurityReport
        record={record({
          status: 'partial',
          runs: [
            run({}),
            run({ scannerId: 'trivy', status: 'failed', error: 'no' }),
            run({ scannerId: 'bearer', status: 'skipped', error: 'no' }),
          ],
        })}
      />,
    );

    expect(
      screen.getByText('Trivy and Bearer did not finish, so their results are missing here.'),
    ).toBeInTheDocument();
  });

  it("opens and copies a scanner's output", async () => {
    const { user } = renderWithProviders(
      <SecurityReport record={record({ runs: [run({ log: 'scanned 12 files' })] })} />,
    );
    expect(screen.queryByText('scanned 12 files')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show Semgrep output' }));

    expect(screen.getByRole('log', { name: 'Semgrep output' })).toHaveTextContent(
      'scanned 12 files',
    );
    await user.click(screen.getByRole('button', { name: 'Copy Semgrep output' }));
    expect(await navigator.clipboard.readText()).toBe('# Semgrep output\n\nscanned 12 files');
  });

  it('does not call a cancelled scan with no findings safe', () => {
    renderWithProviders(
      <SecurityReport
        record={record({ status: 'cancelled', runs: [run({ status: 'cancelled' })] })}
      />,
    );

    expect(screen.getByText('The scan was cancelled')).toBeInTheDocument();
    expect(screen.queryByText(/Score \d+\/100/)).toBeNull();
  });
});
