import type { LabelDto, Person } from '@runova/mail-ui';
import { type ComponentProps, type CSSProperties, forwardRef, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { hueOf, nameOf } from './people';

/** The first letter of somebody, in a color that is always theirs. */
export function Avatar({ person, className }: { person: Person; className?: string }) {
  return (
    <span
      aria-hidden
      style={{ '--hue': hueOf(person.address) } as CSSProperties}
      className={cn(
        'flex size-9 shrink-0 select-none items-center justify-center rounded-full text-sm font-semibold',
        'bg-[hsl(var(--hue)_55%_45%/0.16)] text-[hsl(var(--hue)_60%_28%)] dark:text-[hsl(var(--hue)_60%_78%)]',
        className,
      )}
    >
      {(nameOf(person).match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toUpperCase()}
    </span>
  );
}

const COLORS: Record<string, string> = {
  gray: '220 9% 55%',
  red: '0 72% 55%',
  orange: '25 90% 52%',
  yellow: '45 90% 48%',
  green: '142 60% 40%',
  teal: '175 65% 38%',
  blue: '214 80% 55%',
  purple: '265 65% 60%',
  pink: '330 70% 58%',
  brown: '25 40% 42%',
};

export const LABEL_COLORS = Object.keys(COLORS);

const colorOf = (color: string): string => `hsl(${COLORS[color] ?? COLORS.gray})`;

export const LabelDot = ({ color, className }: { color: string; className?: string }) => (
  <span
    aria-hidden
    style={{ background: colorOf(color) }}
    className={cn('inline-block size-2.5 shrink-0 rounded-full', className)}
  />
);

export function LabelChip({ label }: { label: LabelDto }) {
  return (
    <span className="inline-flex h-4.5 max-w-32 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-2 text-[11px] leading-none text-foreground/80">
      <LabelDot color={label.color} className="size-2" />
      <span className="truncate">{label.name}</span>
    </span>
  );
}

/** A round button with nothing but a sign, whose name shows when the pointer rests on it. */
export const IconAction = forwardRef<
  HTMLButtonElement,
  Omit<ComponentProps<typeof Button>, 'children'> & {
    label: string;
    /** The key that does the same. */
    hint?: string;
    children: ReactNode;
  }
>(({ label, hint, children, ...button }, ref) => (
  <SimpleTooltip label={hint ? `${label} (${hint})` : label} ariaLabel={label}>
    <Button ref={ref} type="button" variant="ghost" size="icon" aria-label={label} {...button}>
      {children}
    </Button>
  </SimpleTooltip>
));
IconAction.displayName = 'IconAction';

/** A notice whose buttons go below its words where there is no room for both. */
export const ROOMY_NOTICE = '[&>div:first-of-type]:min-w-48';
