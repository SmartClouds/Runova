import {
  CalendarDays,
  ChartNoAxesColumn,
  ChartNoAxesGantt,
  SquareKanban,
  Table2,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { BoardView } from './address';

const VIEWS: { view: BoardView; label: string; icon: ReactNode }[] = [
  { view: 'board', label: 'Board', icon: <SquareKanban /> },
  { view: 'table', label: 'Table', icon: <Table2 /> },
  { view: 'calendar', label: 'Calendar', icon: <CalendarDays /> },
  { view: 'timeline', label: 'Timeline', icon: <ChartNoAxesGantt /> },
  { view: 'dashboard', label: 'Dashboard', icon: <ChartNoAxesColumn /> },
];

/** The ways to look at a board. The one that is open has its name; the others say theirs when asked. */
export function ViewSwitch({
  view,
  onChange,
}: {
  view: BoardView;
  onChange: (view: BoardView) => void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form
    <div
      role="group"
      aria-label="View"
      className="flex shrink-0 gap-0.5 rounded-full bg-black/25 p-0.5 ring-1 ring-white/10 ring-inset"
    >
      {VIEWS.map((each, index) => {
        const open = each.view === view;
        return (
          <SimpleTooltip key={each.view} label={`${each.label} (${index + 1})`}>
            <button
              type="button"
              aria-label={each.label}
              aria-pressed={open}
              aria-keyshortcuts={String(index + 1)}
              onClick={() => onChange(each.view)}
              className={cn(
                'flex h-7 min-w-8 items-center justify-center gap-1.5 rounded-full px-2 font-medium text-sm transition-colors duration-[120ms] [&_svg]:size-4',
                open ? 'bg-white text-black' : 'text-white/80 hover:bg-white/15 hover:text-white',
              )}
            >
              {each.icon}
              {open && (
                <span aria-hidden className="max-md:hidden">
                  {each.label}
                </span>
              )}
            </button>
          </SimpleTooltip>
        );
      })}
    </div>
  );
}
