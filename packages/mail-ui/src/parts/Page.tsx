import { type ReactNode, useEffect } from 'react';
import { LoadFailure } from '@/components/pageKit';
import { Skeleton } from '@/components/ui/skeleton';
import { wordsOf } from '../api/client';

/** A screen: its name, a line about it, what can be done, and the rest in a readable column. */
export function Page({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    document.title = `${title} - Runova Mail`;
  }, [title]);
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-4 py-5 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {description ? (
            <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex max-w-full flex-wrap items-center gap-2 max-sm:w-full">
            {actions}
          </div>
        ) : null}
      </header>
      {children}
    </div>
  );
}

/** What was read, a shimmer until then, or why there is nothing with a way to try again. */
export function Loaded<T>({
  of,
  rows = 4,
  shimmer,
  children,
}: {
  of: { data: T | undefined; error: Error | null; refetch: () => unknown };
  /** How many lines the shimmer has. */
  rows?: number;
  shimmer?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  if (of.data !== undefined) return children(of.data);
  if (of.error) {
    return <LoadFailure message={wordsOf(of.error)} retry={() => void of.refetch()} />;
  }
  return (
    <div role="status" aria-label="Loading">
      {shimmer ?? <RowsShimmer rows={rows} />}
    </div>
  );
}

export function RowsShimmer({ rows = 4 }: { rows?: number }) {
  return (
    <div className="glass divide-y divide-foreground/[0.06] rounded-[calc(var(--radius)+2px)]">
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="flex items-center gap-3 p-4">
          <Skeleton className="size-9 rounded-xl" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3 w-2/5" />
            <Skeleton className="h-2.5 w-3/5" />
          </div>
        </div>
      ))}
    </div>
  );
}
