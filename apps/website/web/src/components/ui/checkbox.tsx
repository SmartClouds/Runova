import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/**
 * The site's one checkbox: a real `<input type="checkbox">` that `.checkbox` (global.css) draws
 * like the app's. Astro markup without React puts the class on its own input.
 */
export function Checkbox({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  return <input type="checkbox" className={cn('checkbox', className)} {...props} />;
}
