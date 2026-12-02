import type * as React from 'react';

import { cn } from '@/lib/utils';
import './open-list';

// shadcn/ui's NativeSelect (new-york): a plain <select>, so forms and screen readers get a real one,
// styled like Input. `app-select` (global.css) draws its open list like the app's dropdown.
function NativeSelect({ className, ...props }: React.ComponentProps<'select'>) {
  return (
    <select
      data-slot="native-select"
      className={cn(
        'app-select flex h-9 w-full min-w-0 rounded-inner border border-input bg-background px-3 py-1 text-base shadow-xs outline-none transition-[color,border-color] duration-[120ms] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive md:text-sm',
        className,
      )}
      {...props}
    />
  );
}

export { NativeSelect };
