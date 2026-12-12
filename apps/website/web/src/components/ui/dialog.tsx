import { X } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import type * as React from 'react';
import { cn } from '@/lib/utils';

// shadcn/ui's Dialog (new-york), restyled with the site tokens. Radix traps focus inside it, closes
// it on Escape and gives focus back to the control that opened it. A question that has to be
// answered is an AlertDialog.

function Dialog(props: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

const SIDES = {
  /** In the middle, as tall as what is in it. */
  center:
    'top-1/2 left-1/2 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-box',
  /** From the top, for something long that grows and shrinks while it is open. A phone's whole screen. */
  page: 'inset-x-0 top-0 mx-auto h-dvh w-full max-w-5xl sm:top-[4dvh] sm:h-auto sm:max-h-[92dvh] sm:w-[calc(100%-3rem)] sm:rounded-box',
  /** Along the right edge. */
  right: 'inset-y-0 right-0 h-dvh w-full max-w-md sm:inset-y-3 sm:right-3 sm:h-auto sm:rounded-box',
} as const;

function DialogContent({
  className,
  side = 'center',
  children,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & { side?: keyof typeof SIDES }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        data-slot="dialog-overlay"
        className={cn(
          'fixed inset-0 z-40',
          // Beside a panel on the right, what it changes stays in sight.
          side === 'right' ? 'bg-black/25' : 'bg-black/60 backdrop-blur-[2px]',
        )}
      />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          'app-dialog fixed z-40 flex flex-col overflow-hidden border border-foreground/10 bg-card text-foreground shadow-[0_24px_80px_-16px_hsl(0_0%_0%/0.7)] outline-none',
          SIDES[side],
          className,
        )}
        data-side={side}
        // A dialog that needs a description gives its own.
        aria-describedby={undefined}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn('font-display font-semibold text-lg leading-tight', className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn('text-muted-foreground text-sm leading-relaxed', className)}
      {...props}
    />
  );
}

/** The round cross in a dialog's corner. */
function DialogClose({ className }: { className?: string }) {
  return (
    <DialogPrimitive.Close
      aria-label="Close"
      className={cn(
        'grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground',
        className,
      )}
    >
      <X className="size-4" aria-hidden />
    </DialogPrimitive.Close>
  );
}

export { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle };
