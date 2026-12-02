import type { GithubAccountSpend } from '@shared/apiTypes';
import { useState } from 'react';
import { ChevronRight, ExternalLink, Key, Lock, TriangleAlert } from '@/components/icons';
import { Chip, type ChipTone, SECTION_WELL } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { CountUp } from '@/components/usage/CountUp';
import { cn } from '@/lib/utils';
import { RunnerMixBar } from './RunnerMixBar';
import { SpendRing } from './SpendRing';
import { allowanceTone, formatMinutes, formatUsd } from './spendFormat';

const PLAN_TONE: Record<NonNullable<GithubAccountSpend['plan']>['key'], ChipTone> = {
  free: 'neutral',
  pro: 'primary',
  team: 'primary',
  enterprise: 'success',
  unknown: 'neutral',
};

const BILLED_TEXT = {
  primary: 'text-foreground',
  warning: 'text-foreground',
  neutral: 'text-foreground',
  destructive: 'text-destructive',
} as const;

/** The tile's frame: a soft lift on hover, so the grid feels like cards to pick from. */
const TILE =
  'group relative flex w-full flex-col gap-3 overflow-hidden rounded-2xl bg-foreground/[0.03] p-3.5 text-left ring-1 ring-inset ring-foreground/[0.07]';

/** The account's GitHub avatar, or its first letter on a tinted disc when there is none. */
export function AccountAvatar({
  spend,
  size = 32,
}: {
  spend: Pick<GithubAccountSpend, 'login' | 'avatarUrl' | 'kind'>;
  size?: number;
}): React.JSX.Element {
  const [broken, setBroken] = useState(false);
  const rounded = spend.kind === 'user' ? 'rounded-full' : 'rounded-lg';
  if (spend.avatarUrl && !broken) {
    return (
      <img
        src={spend.avatarUrl}
        alt={spend.login}
        width={size}
        height={size}
        onError={() => setBroken(true)}
        className={cn(
          'shrink-0 bg-foreground/[0.06] object-cover ring-1 ring-foreground/10',
          rounded,
        )}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center bg-primary/12 text-sm font-semibold text-primary',
        rounded,
      )}
      style={{ width: size, height: size }}
    >
      {spend.login.charAt(0).toUpperCase()}
    </span>
  );
}

export function PlanChip({ plan }: { plan: GithubAccountSpend['plan'] }): React.JSX.Element {
  if (!plan) {
    return (
      <Chip tone="neutral">
        <Lock /> Plan hidden
      </Chip>
    );
  }
  return <Chip tone={PLAN_TONE[plan.key]}>{plan.label}</Chip>;
}

function TileHead({ spend }: { spend: GithubAccountSpend }): React.JSX.Element {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <AccountAvatar spend={spend} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold leading-tight text-foreground">
          {spend.login}
        </div>
        <div className="text-[11px] text-muted-foreground">
          {spend.kind === 'user' ? 'Personal' : 'Organization'}
        </div>
      </div>
      <PlanChip plan={spend.plan} />
    </div>
  );
}

/** What the line under the big number says about the plan's included compute. */
function allowanceLine(spend: GithubAccountSpend): string {
  if (spend.billedUsd > 0) return 'Over the included compute';
  if (spend.includedUsd == null) return `${formatUsd(spend.grossUsd)} used`;
  return `${formatUsd(spend.includedUsedUsd)} of ${formatUsd(spend.includedUsd)} included`;
}

/** An account GitHub would not give usage for: why, and the one thing that can help. */
function LockedTile({
  spend,
  onGrantAccess,
}: {
  spend: GithubAccountSpend;
  onGrantAccess: () => void;
}): React.JSX.Element {
  const refused = spend.access === 'no-access';
  return (
    <article aria-label={spend.login} className={cn(TILE, 'opacity-90')}>
      <TileHead spend={spend} />
      <div className={cn(SECTION_WELL, 'flex items-start gap-2 p-2.5')}>
        {spend.access === 'error' ? (
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0 text-destructive" />
        ) : (
          <Lock className="mt-px h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        )}
        <p className="min-w-0 break-words text-xs leading-relaxed text-muted-foreground">
          {spend.message}
        </p>
      </div>
      <div className="mt-auto flex flex-wrap gap-1.5">
        {refused ? (
          <Button size="sm" variant="soft" onClick={onGrantAccess}>
            <Key className="h-3.5 w-3.5" /> Grant access
          </Button>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void window.runova.shell.openExternal(spend.billingUrl)}
          >
            <ExternalLink className="h-3.5 w-3.5" /> Open billing on GitHub
          </Button>
        )}
      </div>
    </article>
  );
}

/**
 * One account on the spend card: avatar, plan, what GitHub billed this month, how much of the
 * plan's included compute is gone, and the runner mix. Clicking it opens the full breakdown.
 */
export function AccountSpendTile({
  spend,
  onOpen,
  onGrantAccess,
}: {
  spend: GithubAccountSpend;
  onOpen: (login: string) => void;
  onGrantAccess: () => void;
}): React.JSX.Element {
  if (spend.access !== 'ok') return <LockedTile spend={spend} onGrantAccess={onGrantAccess} />;

  const tone = allowanceTone(spend);
  return (
    <button
      type="button"
      aria-label={`${spend.login} Actions spend, open details`}
      onClick={() => onOpen(spend.login)}
      className={cn(
        TILE,
        'cursor-pointer outline-none transition-[transform,box-shadow,background-color] duration-200 hover:-translate-y-0.5 hover:bg-foreground/[0.05] hover:shadow-lg hover:shadow-black/10 focus-visible:ring-2 focus-visible:ring-ring/60 motion-reduce:transition-none motion-reduce:hover:translate-y-0',
        tone === 'destructive' && 'ring-destructive/25',
      )}
    >
      {/* A faint wash in the tone's colour, so a tile over its allowance stands out in the grid. */}
      <span
        aria-hidden
        className={cn(
          'pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full blur-2xl transition-opacity duration-300 group-hover:opacity-100',
          tone === 'destructive'
            ? 'bg-destructive/15 opacity-80'
            : tone === 'warning'
              ? 'bg-warning/15 opacity-70'
              : 'bg-primary/10 opacity-50',
        )}
      />
      <TileHead spend={spend} />

      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground/70">
            Billed this month
          </div>
          <div
            data-testid="spend-billed"
            data-tone={tone}
            className={cn(
              'text-2xl font-semibold leading-none tracking-tight tabular-nums',
              BILLED_TEXT[tone],
            )}
          >
            <CountUp value={spend.billedUsd} format={formatUsd} />
          </div>
          <div
            className={cn(
              'truncate text-[11px]',
              tone === 'destructive' ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            {allowanceLine(spend)}
          </div>
        </div>
        <SpendRing
          usedUsd={spend.includedUsedUsd}
          includedUsd={spend.includedUsd}
          billedUsd={spend.billedUsd}
          size={58}
        />
      </div>

      <RunnerMixBar skus={spend.skus} legend={false} />

      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span className="tabular-nums">{formatMinutes(spend.minutes)}</span>
        <span className="flex items-center gap-0.5 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100">
          Details <ChevronRight className="h-3 w-3" />
        </span>
      </div>
    </button>
  );
}
