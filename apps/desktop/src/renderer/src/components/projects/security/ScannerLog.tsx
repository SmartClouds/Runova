import { useEffect, useMemo, useRef } from 'react';
import { cn } from '@/lib/utils';
import { type LogLevel, parseLogLine } from './scanText';

/** Within this many pixels of the bottom counts as reading the latest, so new lines follow. */
const STICK_DISTANCE_PX = 24;

const LEVEL_TONE: Record<LogLevel, string> = {
  debug: 'text-white/40',
  info: 'text-white/60',
  warn: 'text-amber-300',
  error: 'text-red-400',
};

/**
 * What a scanner printed, untouched, in the app's terminal look. It opens at the end, where the
 * reason for a failure is, and follows new lines until someone scrolls up to read.
 */
export function ScannerLog({ name, lines }: { name: string; lines: string[] }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const parsed = useMemo(() => lines.map(parseLogLine), [lines]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: new lines are the trigger, the effect only moves the scroll position
  useEffect(() => {
    const element = box.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [lines]);

  return (
    <div
      ref={box}
      role="log"
      aria-label={`${name} output`}
      aria-live="off"
      tabIndex={0}
      onScroll={(event) => {
        const element = event.currentTarget;
        following.current =
          element.scrollHeight - element.scrollTop - element.clientHeight < STICK_DISTANCE_PX;
      }}
      className="terminal-well max-h-72 select-text overflow-y-auto overscroll-contain whitespace-pre-wrap break-words rounded-lg px-3 py-2.5 font-mono text-[11px] leading-relaxed text-white/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {parsed.map((line, index) => (
        <div key={index}>
          {line.time && <span className="text-white/35">{line.time} </span>}
          {line.level && (
            <span className={cn('font-semibold', LEVEL_TONE[line.level])}>{line.label} </span>
          )}
          {line.text}
        </div>
      ))}
    </div>
  );
}
