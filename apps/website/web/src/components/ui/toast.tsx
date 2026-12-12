import { CircleAlert, CircleCheck, X } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { cn } from '@/lib/utils';

/** A short word about something that happened, in the corner, with at most one thing to do about it. */
export interface Toast {
  id: number;
  text: string;
  tone: 'done' | 'problem';
  action?: { label: string; run: () => void };
}

const SHOWN_MS = { done: 5_000, problem: 9_000 };

let toasts: readonly Toast[] = [];
let lastId = 0;
const listeners = new Set<() => void>();
const set = (next: readonly Toast[]) => {
  toasts = next;
  for (const listener of listeners) listener();
};

export const dismissToast = (id: number) => set(toasts.filter((toast) => toast.id !== id));

/** Shows a toast. The same words twice in a row stay one toast. */
export function toast(
  text: string,
  { tone = 'done', action }: { tone?: Toast['tone']; action?: Toast['action'] } = {},
): void {
  lastId += 1;
  const id = lastId;
  set([...toasts.filter((each) => each.text !== text), { id, text, tone, action }].slice(-3));
  setTimeout(() => dismissToast(id), SHOWN_MS[tone]);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const read = () => toasts;

/** Where toasts show. One per page. */
export function Toaster() {
  const shown = useSyncExternalStore(subscribe, read, read);
  return (
    <section
      aria-label="Messages"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-3 bottom-3 z-[60] flex flex-col items-center gap-2 sm:inset-x-auto sm:right-5 sm:bottom-5 sm:items-end"
    >
      {shown.map(({ id, text, tone, action }) => (
        <div
          key={id}
          className="app-toast pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-box border border-foreground/10 bg-popover py-2.5 pr-2 pl-3.5 text-sm shadow-[0_16px_48px_-12px_hsl(0_0%_0%/0.7)]"
        >
          {tone === 'problem' ? (
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          ) : (
            <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
          )}
          <p className="min-w-0 flex-1 break-words leading-snug">{text}</p>
          {action && (
            <button
              type="button"
              className="shrink-0 rounded-full px-2 font-medium text-primary transition-colors hover:bg-primary/10"
              onClick={() => {
                dismissToast(id);
                action.run();
              }}
            >
              {action.label}
            </button>
          )}
          <button
            type="button"
            aria-label="Dismiss"
            className={cn(
              'grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground',
              'transition-colors hover:bg-foreground/[0.08] hover:text-foreground',
            )}
            onClick={() => dismissToast(id)}
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </div>
      ))}
    </section>
  );
}
