import type { ScannerRunResult } from '@runova/core';
import { useMemo } from 'react';
import { formatElapsed } from '../RunLogPanel';
import { ScannerRow, type ScannerRowState } from './ScannerRow';
import { findingsLabel, lastProblem, RUN_STATUS_LABEL } from './scanText';

const ROW_STATE: Record<ScannerRunResult['status'], ScannerRowState> = {
  ok: 'done',
  failed: 'failed',
  'timed-out': 'failed',
  skipped: 'skipped',
  cancelled: 'skipped',
};

/**
 * How each scanner of a finished scan got on. The output is kept with the run, because a scan can
 * take the better part of an hour and nobody should have to repeat one to read an error message.
 */
export function ScannerRuns({ runs }: { runs: ScannerRunResult[] }): React.JSX.Element {
  return (
    <ul className="settings-rows" aria-label="Scanners">
      {runs.map((run) => (
        <FinishedRow key={run.scannerId} run={run} />
      ))}
    </ul>
  );
}

function FinishedRow({ run }: { run: ScannerRunResult }): React.JSX.Element {
  const log = useMemo(() => (run.log?.trim() ? run.log.trimEnd().split('\n') : []), [run.log]);
  const broke = run.status === 'failed' || run.status === 'timed-out';
  const message = run.error ?? (run.status === 'timed-out' ? 'It ran out of time.' : null);
  const problem = broke ? lastProblem(run.log) : null;

  return (
    <ScannerRow
      scannerId={run.scannerId}
      state={ROW_STATE[run.status]}
      status={run.status === 'ok' ? findingsLabel(run.findingCount) : RUN_STATUS_LABEL[run.status]}
      message={message}
      problem={problem === message ? null : problem}
      notes={[
        ...(run.truncated ? ['It found more than Runova keeps, so the list is cut short.'] : []),
        ...run.warnings,
      ]}
      time={run.durationMs > 0 ? formatElapsed(run.durationMs) : null}
      aside={
        broke && run.exitCode !== null
          ? `Exit code ${run.exitCode}`
          : run.toolVersion
            ? `Version ${run.toolVersion}`
            : null
      }
      log={log}
    />
  );
}
