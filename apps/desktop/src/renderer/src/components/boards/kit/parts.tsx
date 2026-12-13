import type { BoardProblem } from '@shared/boards/model';
import type { ReactNode } from 'react';
import { Spinner as SpinnerIcon, TriangleAlert } from '@/components/icons';
import { Chip } from '@/components/pageKit';
import { GLASS_CARD } from '@/components/pageKit/styles';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** The small things the shared board files draw with, in the app's own look. */

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn(GLASS_CARD, className)}>{children}</section>;
}

/** What is missing, and how it gets there. */
export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-foreground/[0.05] text-muted-foreground ring-1 ring-foreground/[0.08] ring-inset [&_svg]:size-5">
        {icon}
      </div>
      <p className="font-medium">{title}</p>
      {children && (
        <div className="mt-1.5 max-w-sm text-muted-foreground text-sm leading-relaxed">
          {children}
        </div>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function LoadFailure({ problem, retry }: { problem: BoardProblem; retry: () => void }) {
  return (
    <div role="alert" className="flex gap-3 p-5 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div>
        <p className="font-medium">This did not load</p>
        <p className="mt-1 text-muted-foreground">{problem.detail || problem.title}</p>
        <Button size="sm" variant="outline" className="mt-3" onClick={retry}>
          Try again
        </Button>
      </div>
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="break-words font-semibold text-2xl tracking-tight">{title}</h1>
        {description && (
          <p className="mt-1 max-w-2xl text-muted-foreground text-sm">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

const CHIP_TONES = {
  success: 'success',
  warning: 'warning',
  danger: 'destructive',
  neutral: 'neutral',
  primary: 'primary',
} as const;

export function Pill({
  tone = 'neutral',
  children,
}: {
  tone?: keyof typeof CHIP_TONES;
  children: ReactNode;
}) {
  return <Chip tone={CHIP_TONES[tone]}>{children}</Chip>;
}

export function Shimmer({ lines = 3 }: { lines?: number }) {
  return (
    <div className="space-y-3 p-5" aria-hidden>
      {Array.from({ length: lines }, (_, i) => (
        <div
          key={i}
          className="h-3.5 animate-pulse rounded-full bg-foreground/[0.07] motion-reduce:animate-none"
          style={{ width: `${88 - i * 17}%` }}
        />
      ))}
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-muted-foreground text-sm">
      <SpinnerIcon className="size-4 animate-spin motion-reduce:animate-none" />
      {label}
    </span>
  );
}

export function dateTime(iso: string): string {
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

export function bytes(value: number): string {
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB'];
  let size = value / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(size < 10 ? 1 : 0)} ${units[unit]}`;
}
