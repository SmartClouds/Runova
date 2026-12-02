import { cn } from '@/lib/utils';
import { allowanceShare, allowanceTone, formatUsd } from './spendFormat';

const STROKE = {
  primary: 'stroke-primary',
  warning: 'stroke-warning',
  destructive: 'stroke-destructive',
  neutral: 'stroke-muted-foreground/40',
} as const;

const TEXT = {
  primary: 'text-foreground',
  warning: 'text-warning',
  destructive: 'text-destructive',
  neutral: 'text-muted-foreground',
} as const;

/**
 * How much of a plan's included Actions compute the month has used, as a ring with the share in
 * the middle. It warms near the limit and turns red once GitHub starts billing.
 */
export function SpendRing({
  usedUsd,
  includedUsd,
  billedUsd,
  size = 64,
  className,
}: {
  usedUsd: number;
  includedUsd: number | null;
  billedUsd: number;
  size?: number;
  className?: string;
}): React.JSX.Element {
  const tone = allowanceTone({ includedUsedUsd: usedUsd, includedUsd, billedUsd });
  const known = includedUsd != null && includedUsd > 0;
  const share = allowanceShare(usedUsd, includedUsd);
  const percent = Math.round(share * 100);
  const stroke = Math.max(4, Math.round(size / 11));
  const center = size / 2;
  const radius = center - stroke / 2 - 1;
  const circumference = 2 * Math.PI * radius;

  return (
    <span
      role="meter"
      aria-label="Included compute used"
      aria-valuemin={0}
      aria-valuemax={known ? includedUsd : undefined}
      aria-valuenow={known ? usedUsd : undefined}
      aria-valuetext={
        known
          ? `${formatUsd(usedUsd)} of ${formatUsd(includedUsd)} included, ${percent}%`
          : 'Plan allowance unknown'
      }
      data-tone={tone}
      className={cn('relative inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden
        className="-rotate-90"
      >
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          className="stroke-foreground/[0.08]"
        />
        <circle
          data-testid="spend-ring-arc"
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - share)}
          className={cn(
            'transition-[stroke-dashoffset] duration-700 ease-out motion-reduce:transition-none',
            STROKE[tone],
            share === 0 && 'opacity-0',
          )}
        />
      </svg>
      <span
        aria-hidden
        className={cn(
          'absolute inset-0 flex items-center justify-center text-xs font-semibold tabular-nums',
          TEXT[tone],
        )}
      >
        {known ? `${percent}%` : '?'}
      </span>
    </span>
  );
}
