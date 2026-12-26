import type { ScanPhase, SecurityScannerId } from '@runova/core';
import { SCAN_PHASE_LABEL } from '@runova/core';
import { useEffect, useState } from 'react';
import { StopCircle } from '@/components/icons';
import { FOOTER_HAIRLINE, GLASS_CARD } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { formatElapsed } from '../RunLogPanel';
import { ScannerRow, type ScannerRowState } from './ScannerRow';
import { estimateMinutes, findingsLabel, inRunOrder, readableLine, waitingFor } from './scanText';
import type { ScannerProgressState } from './useSecurityScan';

/**
 * The live state of a running scan. A scan can take the better part of an hour, so it always says
 * what it is doing, how long that usually takes and what comes next, and it can be stopped.
 */

const ENDED: Partial<Record<ScanPhase, ScannerRowState>> = {
  done: 'done',
  failed: 'failed',
  'timed-out': 'failed',
  skipped: 'skipped',
  cancelled: 'skipped',
};

/** How far a running scanner's piece of the track may fill on the clock alone. */
const FULLEST_GUESS = 0.92;

function usualTime(id: SecurityScannerId): string | null {
  const range = estimateMinutes(id);
  return range ? `Usually ${range.min} to ${range.max} min` : null;
}

export function ScanProgressPanel({
  selection,
  progress,
  startedAt = null,
  onCancel,
}: {
  selection: SecurityScannerId[];
  progress: Record<string, ScannerProgressState>;
  /** When the whole run began, for the clock in the header. */
  startedAt?: number | null;
  onCancel: () => void;
}): React.JSX.Element {
  // Stopping takes a moment (process trees and containers have to go), so the button says it
  // heard the click and does not take a second one.
  const [cancelling, setCancelling] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // One shared timer rather than one per row: the elapsed counters only need second resolution.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const order = inRunOrder(selection);
  const endedState = (id: SecurityScannerId): ScannerRowState | undefined => {
    const phase = progress[id]?.phase;
    return phase && ENDED[phase];
  };
  const ended = order.filter(endedState).length;
  return (
    <section aria-label="Scan in progress" className={cn(GLASS_CARD, 'overflow-hidden')}>
      <div className="flex items-start justify-between gap-3 px-4 pt-4">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">
            {cancelling
              ? 'Stopping the scan'
              : ended > 0 && ended === order.length
                ? 'Putting the report together'
                : 'Scanning your project'}
          </p>
          <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
            {/* Only the count is announced; the clock beside it changes every second. */}
            <span role="status">
              {`${ended} of ${order.length} scanner${order.length === 1 ? '' : 's'} done`}
            </span>
            {startedAt ? ` · ${formatElapsed(now - startedAt)} so far` : null}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={cancelling}
          onClick={() => {
            setCancelling(true);
            onCancel();
          }}
        >
          <StopCircle /> {cancelling ? 'Cancelling...' : 'Cancel'}
        </Button>
      </div>

      {/* One piece per scanner, as wide as that scanner usually takes. */}
      <div className="flex gap-1 px-4 pb-4 pt-3.5" aria-hidden>
        {order.map((id) => {
          const state = endedState(id);
          const range = estimateMinutes(id);
          const started = progress[id]?.startedAt;
          const guess =
            started && range ? Math.min(FULLEST_GUESS, (now - started) / (range.max * 60_000)) : 0;
          return (
            <span
              key={id}
              data-state={state ?? (started ? 'running' : 'waiting')}
              className="relative h-1.5 min-w-6 overflow-hidden rounded-full bg-foreground/[0.08]"
              style={{ flexGrow: range ? range.min + range.max : 1, flexBasis: 0 }}
            >
              <span
                className={cn(
                  'absolute inset-0 origin-left rounded-full transition-transform duration-1000 ease-linear motion-reduce:transition-none',
                  state === undefined && 'bg-primary',
                  state === 'done' && 'bg-success',
                  state === 'failed' && 'bg-warning',
                  state === 'skipped' && 'bg-muted-foreground/40',
                )}
                style={{ transform: `scaleX(${state ? 1 : Math.max(started ? 0.02 : 0, guess)})` }}
              />
            </span>
          );
        })}
      </div>

      <ul className={cn('settings-rows', FOOTER_HAIRLINE)} aria-label="Scanners">
        {order.map((id) => (
          <LiveRow
            key={id}
            scannerId={id}
            progress={progress[id]}
            state={endedState(id) ?? (progress[id] ? 'running' : 'waiting')}
            waiting={waitingFor(id, order, (other) => endedState(other) !== undefined)}
            now={now}
          />
        ))}
      </ul>
    </section>
  );
}

function LiveRow({
  scannerId,
  progress,
  state,
  waiting,
  now,
}: {
  scannerId: SecurityScannerId;
  progress: ScannerProgressState | undefined;
  state: ScannerRowState;
  waiting: string;
  now: number;
}): React.JSX.Element {
  if (!progress) {
    return (
      <ScannerRow
        scannerId={scannerId}
        state="waiting"
        status={waiting}
        aside={usualTime(scannerId)}
      />
    );
  }

  const label = SCAN_PHASE_LABEL[progress.phase];
  const running = state === 'running';
  const elapsed = running ? now - progress.startedAt : (progress.result?.durationMs ?? 0);
  const range = estimateMinutes(scannerId);
  const slow = running && range !== null && elapsed > range.max * 60_000;
  // The row always has a line under it while it runs, so it does not jump when one arrives.
  const message = readableLine(progress.message) || (running ? label : null);

  return (
    <ScannerRow
      scannerId={scannerId}
      state={state}
      status={
        state === 'done' && progress.result ? findingsLabel(progress.result.findingCount) : label
      }
      message={state === 'done' ? null : message}
      time={running || elapsed > 0 ? formatElapsed(elapsed) : null}
      aside={running ? (slow ? 'Longer than usual' : usualTime(scannerId)) : null}
      log={progress.lines}
    />
  );
}
