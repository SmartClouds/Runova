import * as DialogPrimitive from '@radix-ui/react-dialog';
import type * as React from 'react';
import { X } from '@/components/icons';
import { cn } from '@/lib/utils';

/**
 * A board's dialogs. The app's own (ui/dialog) is one box in the middle with a fixed grid; a card
 * is a tall page that grows while it is open, and the board's menu a panel along the right edge.
 */
export const Dialog = DialogPrimitive.Root;

const SIDES = {
  center:
    'top-1/2 left-1/2 max-h-[calc(100dvh-4rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2',
  /** From the top, for something long that grows and shrinks while it is open. */
  page: 'inset-x-0 top-13 mx-auto max-h-[calc(100dvh-5rem)] w-[calc(100%-3rem)] max-w-5xl',
  /** Along the right edge, under the window's own buttons. */
  right: 'top-13 right-3 bottom-3 w-full max-w-md',
} as const;

export function DialogContent({
  className,
  side = 'center',
  children,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & { side?: keyof typeof SIDES }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        className={cn(
          'fixed inset-0 z-40 data-[state=open]:animate-in data-[state=open]:fade-in-0',
          // Beside a panel on the right, what it changes stays in sight.
          side === 'right' ? 'bg-black/20' : 'bg-black/50 backdrop-blur-[2px]',
        )}
      />
      <DialogPrimitive.Content
        data-side={side}
        className={cn(
          'app-dialog fixed z-40 flex flex-col overflow-hidden rounded-box border border-foreground/10 bg-card text-foreground shadow-[0_24px_80px_-16px_hsl(0_0%_0%/0.6)] outline-none [-webkit-app-region:no-drag]',
          SIDES[side],
          className,
        )}
        // A dialog that needs a description gives its own.
        aria-describedby={undefined}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn('font-semibold text-lg leading-tight', className)}
      {...props}
    />
  );
}

/** The round cross in a dialog's corner. */
export function DialogClose({ className }: { className?: string }) {
  return (
    <DialogPrimitive.Close
      aria-label="Close"
      className={cn(
        'grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground',
        className,
      )}
    >
      <X className="size-4" />
    </DialogPrimitive.Close>
  );
}
