import type { GithubSpendSku } from '@shared/apiTypes';
import { useChartColors } from '@/lib/chartColors';
import { cn } from '@/lib/utils';

type Family = GithubSpendSku['family'];

const FAMILY_ORDER: Family[] = ['linux', 'windows', 'macos', 'other'];

const FAMILY_LABEL: Record<Family, string> = {
  linux: 'Linux',
  windows: 'Windows',
  macos: 'macOS',
  other: 'Other',
};

/** Slots of the app's colour-blind safe chart palette, one per operating system. */
const FAMILY_SLOT: Record<Family, number> = { linux: 0, windows: 1, macos: 6, other: 3 };

interface Slice {
  family: Family;
  minutes: number;
  percent: number;
}

/** The month's minutes split by operating system, biggest first, in whole percent. */
function slices(skus: GithubSpendSku[]): Slice[] {
  const byFamily = new Map<Family, number>();
  for (const sku of skus) {
    byFamily.set(sku.family, (byFamily.get(sku.family) ?? 0) + sku.minutes);
  }
  const total = [...byFamily.values()].reduce((sum, minutes) => sum + minutes, 0);
  if (total <= 0) return [];
  return [...byFamily.entries()]
    .filter(([, minutes]) => minutes > 0)
    .sort(([a, ma], [b, mb]) => mb - ma || FAMILY_ORDER.indexOf(a) - FAMILY_ORDER.indexOf(b))
    .map(([family, minutes]) => ({
      family,
      minutes,
      percent: Math.round((minutes / total) * 1000) / 10,
    }));
}

/**
 * A stacked bar of the minutes each operating system used, with a small legend. macOS minutes
 * cost about ten times Linux ones, so seeing the mix explains most of a bill at a glance.
 */
export function RunnerMixBar({
  skus,
  legend = true,
  className,
}: {
  skus: GithubSpendSku[];
  legend?: boolean;
  className?: string;
}): React.JSX.Element {
  const { categorical } = useChartColors();
  const parts = slices(skus);
  const describe = parts.map((part) => `${FAMILY_LABEL[part.family]} ${part.percent}%`).join(', ');

  return (
    <div className={cn('space-y-1.5', className)}>
      <div
        role="img"
        aria-label="Minutes by runner"
        aria-description={describe || undefined}
        className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-foreground/[0.08]"
      >
        {parts.map((part) => (
          <span
            key={part.family}
            data-testid="runner-mix-segment"
            data-family={part.family}
            className="h-full first:rounded-l-full last:rounded-r-full transition-[width] duration-500"
            style={{
              width: `${part.percent}%`,
              backgroundColor: categorical[FAMILY_SLOT[part.family]],
            }}
          />
        ))}
      </div>
      {parts.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">No GitHub-hosted minutes yet</p>
      ) : legend ? (
        <ul aria-label="Runner legend" className="flex flex-wrap gap-x-3 gap-y-1">
          {parts.map((part) => (
            <li
              key={part.family}
              className="flex items-center gap-1.5 text-[11px] text-muted-foreground"
            >
              <span
                aria-hidden
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: categorical[FAMILY_SLOT[part.family]] }}
              />
              <span className="text-foreground/80">{FAMILY_LABEL[part.family]}</span>
              <span className="tabular-nums">{part.percent}%</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
