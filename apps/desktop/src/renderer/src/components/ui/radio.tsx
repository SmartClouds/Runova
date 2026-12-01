import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * A native radio, so name groups and arrow keys keep working, drawn to match the Checkbox instead
 * of the browser's own circle. The dot is a background gradient because an input has no children.
 */
const Radio = React.forwardRef<
  HTMLInputElement,
  Omit<React.ComponentPropsWithoutRef<'input'>, 'type'>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    type="radio"
    className={cn(
      'h-[18px] w-[18px] shrink-0 cursor-pointer appearance-none rounded-full border-[1.5px] bg-foreground/5 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-40 checked:bg-primary checked:bg-[radial-gradient(circle,hsl(var(--primary-foreground))_3px,transparent_3.5px)] checked:shadow-[0_0_10px_-2px_hsl(var(--primary)/0.7)]',
      className,
    )}
    {...props}
  />
));
Radio.displayName = 'Radio';

export { Radio };
