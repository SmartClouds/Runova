import type { SecurityScannerId } from '@runova/core';
import { useId, useState } from 'react';
import { Check, ChevronDown, Clock, Minus, X } from '@/components/icons';
import { CopyButton } from '@/components/ui/copy-button';
import { cn } from '@/lib/utils';
import { ScannerLog } from './ScannerLog';
import { scannerName } from './scanText';

/**
 * One scanner, drawn the same way while it runs and in the report afterwards, so the row someone
 * watched is the row they read the outcome on. Everything about that scanner is here: how it
 * ended, why, how long it took and what it printed.
 */

export type ScannerRowState = 'waiting' | 'running' | 'done' | 'failed' | 'skipped';

function Marker({ state }: { state: ScannerRowState }): React.JSX.Element {
  return (
    <span
      aria-hidden
      className={cn(
        'flex h-5 w-5 shrink-0 items-center justify-center rounded-full ring-1 ring-inset transition-colors duration-300 [&_svg]:h-2.5 [&_svg]:w-2.5',
        state === 'done' && 'bg-success/15 text-success ring-success/30',
        state === 'running' && 'bg-primary/10 ring-primary/50',
        state === 'failed' && 'bg-warning/15 text-warning ring-warning/35',
        state === 'skipped' && 'bg-foreground/[0.06] text-muted-foreground ring-foreground/10',
        state === 'waiting' && 'text-muted-foreground/70 ring-foreground/10',
      )}
    >
      {state === 'done' && <Check />}
      {state === 'running' && <span className="h-2 w-2 rounded-full bg-primary" />}
      {state === 'failed' && <X />}
      {state === 'skipped' && <Minus />}
      {state === 'waiting' && <Clock />}
    </span>
  );
}

export function ScannerRow({
  scannerId,
  state,
  status,
  message,
  problem,
  notes = [],
  time,
  aside,
  log,
}: {
  scannerId: SecurityScannerId;
  state: ScannerRowState;
  /** How it stands, in a word or two: "Scanning", "9 findings", "Failed". */
  status: string;
  /** What it is doing, or why it ended the way it did. */
  message?: string | null;
  /** The scanner's own last error, word for word. */
  problem?: string | null;
  /** Smaller things worth knowing about a run that worked. */
  notes?: string[];
  time?: string | null;
  /** A quiet fact beside the time: the usual duration, a version. */
  aside?: string | null;
  log?: string[];
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const logId = useId();
  const name = scannerName(scannerId);
  const hasLog = Boolean(log && log.length > 0);
  const running = state === 'running';

  return (
    <li>
      <div
        className={cn(
          'relative isolate flex items-start gap-3 px-4 py-3 transition-colors has-[[data-row-toggle]:hover]:bg-foreground/[0.025]',
          running && 'scan-beam',
        )}
      >
        {hasLog && (
          // Stretched under the row's own content, so the whole row opens the output while its
          // text can still be selected and the copy button keeps its own click.
          <button
            type="button"
            data-row-toggle
            aria-label={`${open ? 'Hide' : 'Show'} ${name} output`}
            aria-expanded={open}
            aria-controls={open ? logId : undefined}
            onClick={() => setOpen((value) => !value)}
            className="absolute inset-0 cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        )}
        <Marker state={state} />
        <div className="pointer-events-none min-w-0 flex-1">
          <div className="flex min-h-5 flex-wrap items-center gap-x-2.5 gap-y-0.5">
            <span
              className={cn(
                'text-sm font-medium leading-5',
                state === 'waiting' ? 'text-muted-foreground' : 'text-foreground',
              )}
            >
              {name}
            </span>
            <span
              className={cn(
                'text-xs font-medium',
                state === 'running' && 'text-primary',
                state === 'done' && 'text-foreground/70',
                state === 'failed' && 'text-warning',
                (state === 'skipped' || state === 'waiting') && 'text-muted-foreground',
              )}
            >
              {status}
            </span>
          </div>
          {message && (
            <p
              className={cn(
                'mt-0.5 text-xs leading-relaxed text-muted-foreground',
                // One line while it streams, so the row holds still under changing text.
                running ? 'truncate' : 'pointer-events-auto w-fit select-text break-words',
              )}
            >
              {message}
            </p>
          )}
          {problem && (
            <p className="pointer-events-auto mt-2 line-clamp-4 w-fit max-w-full select-text break-words rounded-md bg-foreground/[0.05] px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-foreground/85">
              {problem}
            </p>
          )}
          {notes.map((note) => (
            <p key={note} className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              {note}
            </p>
          ))}
        </div>
        <div className="pointer-events-none flex min-h-5 shrink-0 items-center gap-3">
          {aside && (
            <span className="hidden text-[11px] text-muted-foreground/80 sm:inline">{aside}</span>
          )}
          {time && (
            <span className="text-right text-xs tabular-nums text-foreground/80">{time}</span>
          )}
          {/* Kept when there is no output either, so the times line up down the list. */}
          <span className="-my-0.5 flex w-[42px] items-center justify-end gap-1">
            {hasLog && (
              <>
                <CopyButton
                  text={`# ${name} output\n\n${log?.join('\n') ?? ''}`}
                  label={`Copy ${name} output`}
                  alwaysVisible
                  className="pointer-events-auto relative"
                />
                <ChevronDown
                  aria-hidden
                  className={cn(
                    'h-3.5 w-3.5 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none',
                    open && 'rotate-180',
                  )}
                />
              </>
            )}
          </span>
        </div>
      </div>
      {open && log && (
        <div id={logId} className="px-4 pb-4 pl-12">
          <ScannerLog name={name} lines={log} />
        </div>
      )}
    </li>
  );
}
