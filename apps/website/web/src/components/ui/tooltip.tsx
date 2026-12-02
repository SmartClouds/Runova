import { Tooltip as TooltipPrimitive } from 'radix-ui';
import type * as React from 'react';

// The app's tooltip (desktop ui/tooltip.tsx), in place of the browser's own `title`. Its look and
// motion are `.app-tooltip` in styles/global.css; Astro markup without React uses `data-tooltip`.

/** Each island is its own React root, so each one that has tooltips wraps them in this. */
export function TooltipProvider(
  props: React.ComponentProps<typeof TooltipPrimitive.Provider>,
): React.JSX.Element {
  // The app's timing: a short wait, then none while the pointer moves from one trigger to the next.
  return <TooltipPrimitive.Provider delayDuration={300} skipDelayDuration={100} {...props} />;
}

export function SimpleTooltip({
  label,
  side,
  children,
}: {
  label: React.ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
  children: React.ReactElement;
}): React.JSX.Element {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          className="app-tooltip"
          side={side}
          sideOffset={8}
          collisionPadding={8}
          // A trigger that goes away without the pointer leaving it never closes its tooltip.
          hideWhenDetached
        >
          {label}
          <TooltipPrimitive.Arrow className="fill-popover/80" />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
