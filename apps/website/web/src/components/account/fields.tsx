import { ChevronsUpDown, Eye, EyeOff } from 'lucide-react';
import { type ComponentProps, useState } from 'react';
import { cn } from '@/lib/utils';
import '@/components/ui/open-list';

/**
 * The account panel's form controls, drawn like the app's (desktop `components/ui/input.tsx`,
 * `secret-input.tsx` and `checkbox.tsx`) rather than like the site's own shadcn fields. The
 * unlayered `.app-field` rule in global.css carries the app's wash, edge, hover, focus, invalid and
 * disabled states, so only shape and size are set here. tests/accountFields.test.tsx keeps every
 * control in the panel coming from this file.
 */
const FIELD = 'app-field flex h-9 w-full min-w-0 rounded-full px-3.5 py-1 text-foreground text-sm';

/** A one-line text field: the app's soft pill. */
export function AppInput({ className, ...props }: ComponentProps<'input'>) {
  return <input data-slot="input" className={cn(FIELD, className)} {...props} />;
}

/** A password field with the app's eye toggle sitting inside the pill's round end. */
export function PasswordInput({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <AppInput
        {...props}
        type={visible ? 'text' : 'password'}
        spellCheck={false}
        className={cn('pr-10', visible && 'font-mono', className)}
      />
      <button
        type="button"
        onClick={() => setVisible((current) => !current)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        className="absolute top-1/2 right-1 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {visible ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
      </button>
    </div>
  );
}

/**
 * A select drawn as the app's: a field pill with up and down chevrons, whose open list `app-select`
 * (global.css) draws like the app's dropdown.
 */
export function AppSelect({
  className,
  size = 'default',
  ...props
}: Omit<ComponentProps<'select'>, 'size'> & { size?: 'default' | 'sm' }) {
  return (
    <div className={cn('relative', size === 'sm' ? 'inline-flex' : 'flex')}>
      <select
        className={cn(
          FIELD,
          'app-select cursor-pointer appearance-none pr-8',
          size === 'sm' && 'h-8 w-auto px-3 pr-8',
          className,
        )}
        {...props}
      />
      <ChevronsUpDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 opacity-50"
      />
    </div>
  );
}

/** A radio drawn like the app's checkbox, only round: a soft ring that fills with green. */
export function AppRadio({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  return (
    <input
      type="radio"
      className={cn(
        'size-[18px] shrink-0 cursor-pointer appearance-none rounded-full border-[1.5px] border-foreground/30 bg-foreground/5 transition-all duration-150 hover:border-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-40',
        'checked:border-primary checked:bg-primary checked:shadow-[inset_0_0_0_3.5px_hsl(var(--card)),0_0_10px_-2px_hsl(var(--primary)/0.7)]',
        className,
      )}
      {...props}
    />
  );
}

/** A checkbox drawn like the app's: a soft rounded square that fills with green and a tick. */
export function AppCheckbox({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  return (
    <input
      type="checkbox"
      className={cn(
        'size-[18px] shrink-0 cursor-pointer appearance-none rounded-inner border-[1.5px] border-foreground/30 bg-foreground/5 bg-center bg-no-repeat transition-all duration-150 hover:border-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-40',
        "checked:border-primary checked:bg-primary checked:bg-[url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='white' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3.5 8.5l3 3 6-7'/%3E%3C/svg%3E\")] checked:shadow-[0_0_10px_-2px_hsl(var(--primary)/0.7)]",
        className,
      )}
      {...props}
    />
  );
}
