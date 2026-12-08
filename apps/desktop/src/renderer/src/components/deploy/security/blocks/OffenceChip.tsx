import { heldFor, offenceText, ordinal } from '@shared/deploy/blockLadder';
import type { BlockHistoryInfo } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { History } from '@/components/icons';
import { Chip } from '@/components/pageKit';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ago } from '../format';

/**
 * "3rd time" beside a block whose address was blocked before (T034), nginx or SSH. It opens the
 * earlier automatic blocks that still count toward the ladder, newest first, with why each one
 * happened. A first offence and a block made by hand show nothing.
 */
export function OffenceChip({
  offence,
  earlier,
  now = Date.now(),
}: {
  offence?: number;
  earlier?: readonly BlockHistoryInfo[];
  now?: number;
}): React.JSX.Element | null {
  if (!offence || offence < 2) return null;
  const title = 'Earlier blocks that count';
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(click) => click.stopPropagation()}
          className="cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Chip tone="warning" className="hover:bg-warning/20">
            <History aria-hidden />
            {offenceText(offence)}
          </Chip>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={title}
        className="w-80 space-y-2 text-xs"
        onClick={(click) => click.stopPropagation()}
      >
        <p className="font-medium">{title}</p>
        {earlier && earlier.length > 0 ? (
          <ol className="space-y-1.5">
            {earlier.map((entry) => (
              <li
                key={`${entry.startedAtUnixMs}-${entry.offence}`}
                className="rounded-md bg-foreground/[0.04] px-2 py-1.5"
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="font-medium">{offenceText(entry.offence)}</span>
                  <span className="text-muted-foreground">{ago(entry.startedAtUnixMs, now)}</span>
                </span>
                <span className="block truncate" title={entry.reason}>
                  {entry.reason}
                </span>
                <span className="block text-muted-foreground">
                  {entry.endedAtUnixMs === undefined || entry.endedAtUnixMs === null
                    ? 'Blocked for good'
                    : `Lasted ${heldFor(entry)}`}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-muted-foreground">
            This is its {ordinal(offence)} block, but the earlier ones could not be read.
          </p>
        )}
        <p className="text-muted-foreground">
          Forgive it when you unblock it to start the count again.
        </p>
      </PopoverContent>
    </Popover>
  );
}
