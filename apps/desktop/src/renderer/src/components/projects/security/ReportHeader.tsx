import type { SecurityScanRecord, SecuritySeverity, SecurityVerdict } from '@runova/core';
import { SECURITY_SEVERITIES, SECURITY_SEVERITY_LABEL, SECURITY_VERDICT_LABEL } from '@runova/core';
import { RefreshCw, StopCircle, TriangleAlert } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { formatElapsed } from '../RunLogPanel';
import { findingsLabel, nameList } from './scanText';

/** The top of a report: what the scan says about the code, or that it says nothing. */

const VERDICT_STYLE: Record<SecurityVerdict, { tint: string; dial: string; blurb: string }> = {
  safe: {
    tint: 'bg-success/[0.07]',
    dial: 'text-success',
    blurb: 'Nothing the scanners that ran know how to look for turned up here.',
  },
  caution: {
    tint: 'bg-warning/[0.07]',
    dial: 'text-warning',
    blurb: 'A few things are worth reading before this ships.',
  },
  risky: {
    tint: 'bg-destructive/[0.07]',
    dial: 'text-destructive',
    blurb: 'There are real problems in here. Work through the criticals and highs first.',
  },
  dangerous: {
    tint: 'bg-destructive/[0.12]',
    dial: 'text-destructive',
    blurb: 'Several serious findings. Fix these before this goes anywhere near production.',
  },
};

const NO_FINDINGS_BLURB =
  'The scanners that ran matched nothing they know about. That is not a guarantee, so read anything security-sensitive yourself before trusting it.';

/** "Dec 26, 2026, 8:22 AM", in the reader's own format. */
export function scanTime(createdAt: string): string {
  return new Date(createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * A scan whose scanners never ran has nothing to say about the code, so it gets no verdict and no
 * score: an empty failed run would otherwise read "Nothing serious found, 100/100".
 */
export function isIncomplete(record: SecurityScanRecord): boolean {
  return (
    record.status === 'failed' ||
    (record.status === 'cancelled' && Object.values(record.counts).every((count) => count === 0))
  );
}

/** Amber rather than red: red is kept for problems in the code, and this found out nothing. */
export function IncompleteHeader({
  record,
  onRetry,
}: {
  record: SecurityScanRecord;
  onRetry?: () => void;
}): React.JSX.Element {
  const cancelled = record.status === 'cancelled';
  const only = record.runs.length === 1 ? nameList([record.runs[0].scannerId]) : null;
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-3 p-4',
        cancelled ? 'bg-foreground/[0.02]' : 'bg-warning/[0.07]',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'flex h-10 w-10 shrink-0 items-center justify-center rounded-full',
          cancelled ? 'bg-foreground/[0.06] text-muted-foreground' : 'bg-warning/15 text-warning',
        )}
      >
        {cancelled ? <StopCircle className="h-4 w-4" /> : <TriangleAlert className="h-4 w-4" />}
      </span>
      <div className="min-w-0 flex-1 basis-64">
        <p className="text-[15px] font-semibold leading-snug text-foreground">
          {cancelled ? 'The scan was cancelled' : 'The scan did not complete'}
        </p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
          {cancelled
            ? 'It stopped before any scanner reported, so there is nothing to read yet.'
            : `${only ?? 'None of the scanners'} ${only ? 'did not finish' : 'finished'}, so this says nothing about your code.`}
        </p>
        <Meta record={record} />
      </div>
      {onRetry && (
        <Button onClick={onRetry}>
          <RefreshCw /> Try again
        </Button>
      )}
    </div>
  );
}

export function VerdictHeader({ record }: { record: SecurityScanRecord }): React.JSX.Element {
  const style = VERDICT_STYLE[record.verdict];
  const total = record.findings.length;
  const missing = record.runs.filter((run) => run.status !== 'ok').map((run) => run.scannerId);
  return (
    <div className={cn('space-y-4 p-4', style.tint)}>
      <div className="flex items-center gap-4">
        <ScoreDial score={record.score} className={style.dial} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-[15px] font-semibold leading-snug text-foreground">
            {SECURITY_VERDICT_LABEL[record.verdict]}
            {record.status !== 'complete' && (
              <Badge variant="warning">
                {record.status === 'cancelled' ? 'Cancelled early' : 'Partial'}
              </Badge>
            )}
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            {total === 0 ? NO_FINDINGS_BLURB : style.blurb}
          </p>
          <Meta record={record} findings={total} />
        </div>
      </div>
      {total > 0 && <SeverityBar counts={record.counts} total={total} />}
      {missing.length > 0 && (
        <p className="flex items-start gap-2 text-xs leading-relaxed text-foreground/90">
          <TriangleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
          {`${nameList(missing)} did not finish, so ${missing.length === 1 ? 'its' : 'their'} results are missing here.`}
        </p>
      )}
    </div>
  );
}

function Meta({
  record,
  findings,
}: {
  record: SecurityScanRecord;
  findings?: number;
}): React.JSX.Element {
  return (
    <p className="mt-1.5 text-[11px] tabular-nums text-muted-foreground/80">
      {[
        ...(findings ? [findingsLabel(findings)] : []),
        scanTime(record.createdAt),
        `Took ${formatElapsed(record.durationMs)}`,
      ].join(' · ')}
    </p>
  );
}

const DIAL = 52;
const DIAL_STROKE = 4;
const DIAL_RADIUS = (DIAL - DIAL_STROKE) / 2;

/** The score as a ring that is as full as the score is high. */
function ScoreDial({ score, className }: { score: number; className: string }): React.JSX.Element {
  const middle = DIAL / 2;
  return (
    <span
      className={cn('relative flex shrink-0 items-center justify-center', className)}
      style={{ width: DIAL, height: DIAL }}
    >
      <svg
        aria-hidden="true"
        viewBox={`0 0 ${DIAL} ${DIAL}`}
        className="absolute inset-0 -rotate-90"
        fill="none"
        stroke="currentColor"
        strokeWidth={DIAL_STROKE}
      >
        <circle cx={middle} cy={middle} r={DIAL_RADIUS} strokeOpacity={0.18} />
        {score > 0 && (
          <circle
            cx={middle}
            cy={middle}
            r={DIAL_RADIUS}
            pathLength={100}
            strokeDasharray={`${Math.min(100, score)} 100`}
            strokeLinecap={score < 100 ? 'round' : 'butt'}
          />
        )}
      </svg>
      <span aria-hidden className="text-base font-semibold tabular-nums text-foreground">
        {score}
      </span>
      <span className="sr-only">Score {score}/100</span>
    </span>
  );
}

const SEVERITY_FILL: Record<SecuritySeverity, string> = {
  critical: 'bg-destructive',
  high: 'bg-destructive/60',
  medium: 'bg-warning',
  low: 'bg-muted-foreground/50',
  info: 'bg-muted-foreground/25',
};

/** A single proportional bar, which reads the shape of a report faster than five numbers do. */
function SeverityBar({
  counts,
  total,
}: {
  counts: Record<SecuritySeverity, number>;
  total: number;
}): React.JSX.Element {
  return (
    <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full">
      {SECURITY_SEVERITIES.filter((severity) => counts[severity] > 0).map((severity) => (
        <SimpleTooltip
          key={severity}
          label={`${counts[severity]} ${SECURITY_SEVERITY_LABEL[severity].toLowerCase()}`}
        >
          <div
            className={cn('min-w-1', SEVERITY_FILL[severity])}
            style={{ width: `${(counts[severity] / total) * 100}%` }}
          />
        </SimpleTooltip>
      ))}
    </div>
  );
}
