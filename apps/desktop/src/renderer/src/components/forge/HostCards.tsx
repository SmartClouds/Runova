import { CircleCheck } from '@/components/icons';
import { cn } from '@/lib/utils';

export interface HostCard {
  value: string;
  icon: React.ReactNode;
  title: string;
  detail: React.ReactNode;
}

/** Arrow keys move the choice, the way a group of radio buttons works everywhere else. */
function moveChoice(event: React.KeyboardEvent<HTMLDivElement>): void {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (!step) return;
  const radios = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
  const at = radios.indexOf(event.target as HTMLButtonElement);
  if (at === -1) return;
  event.preventDefault();
  const next = radios[(at + step + radios.length) % radios.length];
  next?.focus();
  next?.click();
}

/** A row of cards to pick one from: the hosts a project can live on. */
export function HostCards({
  label,
  cards,
  value,
  onChange,
  className,
}: {
  label: string;
  cards: readonly HostCard[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
}): React.JSX.Element {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={moveChoice}
      className={cn('grid gap-2 sm:grid-cols-2', className)}
    >
      {cards.map((card) => {
        const chosen = card.value === value;
        return (
          <button
            key={card.value}
            type="button"
            role="radio"
            aria-checked={chosen}
            tabIndex={chosen ? 0 : -1}
            onClick={() => onChange(card.value)}
            className={cn(
              // Rings, not borders: the theme's global border colour would repaint the tint.
              'group relative flex min-w-0 cursor-pointer items-center gap-3 rounded-2xl p-3 text-left outline-none ring-1 ring-inset transition-[background-color,box-shadow] duration-150 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
              chosen
                ? 'bg-primary/[0.08] ring-primary/40 shadow-[0_0_28px_-14px_hsl(var(--primary)/0.9)]'
                : 'bg-foreground/[0.03] ring-foreground/[0.08] hover:bg-foreground/[0.06]',
            )}
          >
            <span
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors [&_svg]:h-[1.15rem] [&_svg]:w-[1.15rem]',
                chosen ? 'bg-background/70' : 'bg-foreground/[0.06]',
              )}
            >
              {card.icon}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-semibold">{card.title}</span>
              <span className="block truncate text-[11px] text-muted-foreground">
                {card.detail}
              </span>
            </span>
            <CircleCheck
              className={cn(
                'h-3.5 w-3.5 shrink-0 text-primary transition-opacity motion-reduce:transition-none',
                chosen ? 'opacity-100' : 'opacity-0',
              )}
            />
          </button>
        );
      })}
    </div>
  );
}
