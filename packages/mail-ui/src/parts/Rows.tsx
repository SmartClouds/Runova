import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** A card with one line for each thing. */
export function Rows({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul
      aria-label={label}
      className="glass divide-y divide-foreground/[0.06] rounded-[calc(var(--radius)+2px)]"
    >
      {children}
    </ul>
  );
}

/** One line. With `onOpen` its name is a button that opens it, and the whole line takes the press. */
export function Row({
  icon,
  title,
  badges,
  detail,
  end,
  onOpen,
  children,
}: {
  icon?: ReactNode;
  title: string;
  badges?: ReactNode;
  detail?: ReactNode;
  end?: ReactNode;
  onOpen?: () => void;
  children?: ReactNode;
}) {
  return (
    <li
      className={cn(
        'relative px-4 py-3 first:rounded-t-[inherit] last:rounded-b-[inherit]',
        onOpen && 'transition-colors hover:bg-foreground/[0.03]',
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {icon ? (
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.06] text-sm font-semibold text-foreground/80 [&_svg]:size-4">
            {icon}
          </span>
        ) : null}
        <div className="min-w-0 flex-1 basis-40 space-y-0.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {onOpen ? (
              <button
                type="button"
                onClick={onOpen}
                className="min-w-0 cursor-pointer rounded [overflow-wrap:anywhere] text-left text-sm font-medium outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
              >
                {title}
              </button>
            ) : (
              <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{title}</span>
            )}
            {badges}
          </div>
          {detail ? (
            <div className="text-xs leading-relaxed text-muted-foreground">{detail}</div>
          ) : null}
        </div>
        {end ? (
          <div className="relative z-10 flex shrink-0 flex-wrap items-center gap-1.5">{end}</div>
        ) : null}
      </div>
      {children}
    </li>
  );
}

/** The next part of a long list. */
export function More({ onClick, busy }: { onClick: () => void; busy: boolean }) {
  return (
    <div className="flex justify-center">
      <Button variant="soft" size="sm" onClick={onClick} disabled={busy}>
        {busy ? 'Loading' : 'Show more'}
      </Button>
    </div>
  );
}

/** The first letter of somebody, where a picture would be. */
export const Initial = ({ of }: { of: string }) => (
  <span aria-hidden>{(of.trim()[0] ?? '?').toUpperCase()}</span>
);
