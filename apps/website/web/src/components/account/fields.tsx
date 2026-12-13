import { ChevronsUpDown, Eye, EyeOff, Upload } from 'lucide-react';
import { type ComponentProps, type Ref, useState } from 'react';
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

type DayFieldProps = Omit<ComponentProps<'input'>, 'type' | 'onChange' | 'value'> & {
  /** `YYYY-MM-DD` or `HH:MM`, or empty. */
  value: string;
  onChange: (value: string) => void;
};

/** A day, picked in the browser's own calendar. */
export function DateField({ onChange, ...props }: DayFieldProps) {
  return <AppInput type="date" onChange={(event) => onChange(event.target.value)} {...props} />;
}

export function TimeField({ onChange, ...props }: DayFieldProps) {
  return <AppInput type="time" onChange={(event) => onChange(event.target.value)} {...props} />;
}

/** A button that opens the browser's file chooser. The same file can be picked twice in a row. */
export function FilePicker({
  label,
  accept,
  multiple = true,
  disabled,
  onPick,
}: {
  label: string;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  onPick: (files: File[]) => void;
}) {
  return (
    <label
      className={cn(
        'flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-foreground/[0.07] px-4 font-medium text-sm transition-colors duration-[120ms] hover:bg-foreground/[0.12] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring',
        disabled && 'pointer-events-none opacity-50',
      )}
    >
      <Upload className="size-4" aria-hidden="true" />
      {label}
      <input
        type="file"
        className="sr-only"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = '';
          if (files.length > 0) onPick(files);
        }}
      />
    </label>
  );
}

/**
 * A board's own search field: white on the board's color instead of the panel's wash, narrow on a
 * phone until it is used.
 */
export function BoardSearchField({
  value,
  onChange,
  field,
}: {
  value: string;
  onChange: (text: string) => void;
  field?: Ref<HTMLInputElement>;
}) {
  return (
    <input
      ref={field}
      type="search"
      aria-label="Find cards on this board"
      aria-keyshortcuts="/"
      placeholder="Find cards"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        onChange('');
        event.currentTarget.blur();
      }}
      className={cn(
        'h-8 rounded-full border-0 bg-white/10 pr-2.5 pl-8 text-sm text-white outline-none transition-[width,background-color] duration-150 placeholder:text-white/60 hover:bg-white/16 focus:bg-white/20 focus-visible:ring-2 focus-visible:ring-ring',
        value ? 'w-36 sm:w-52' : 'w-8 focus:w-36 sm:w-40 sm:focus:w-52 max-sm:not-focus:pr-0',
      )}
    />
  );
}

/** A field of several lines, with the box's corners: a pill can not hold more than one. */
export function AppTextarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'app-field block min-h-20 w-full min-w-0 resize-y rounded-inner px-3.5 py-2.5 text-foreground text-sm leading-relaxed',
        className,
      )}
      {...props}
    />
  );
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

/** The panel's checkbox is the site's, which is drawn like the app's. */
export { Checkbox as AppCheckbox } from '@/components/ui/checkbox';
