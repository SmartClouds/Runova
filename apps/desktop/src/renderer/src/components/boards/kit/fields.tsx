import type { ComponentProps, Ref } from 'react';
import { ChevronsUpDown, Upload } from '@/components/icons';
import { DatePicker } from '@/components/ui/date-picker';
import { FIELD_SURFACE } from '@/components/ui/input';
import { TimePicker } from '@/components/ui/time-picker';
import { cn } from '@/lib/utils';

/** The app's fields, by the names the shared board files use. */
export { Input as AppInput } from '@/components/ui/input';
export { Radio as AppRadio } from '@/components/ui/radio';
export { Textarea as AppTextarea } from '@/components/ui/textarea';

/** The app's checkbox as a native one, since the shared files read `event.target.checked`. */
export function AppCheckbox({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  return <input type="checkbox" className={cn('board-check', className)} {...props} />;
}

/** A list to pick from. Chromium draws the open list with the app's own menu styles (boards.css). */
export function AppSelect({
  className,
  size = 'default',
  ...props
}: Omit<ComponentProps<'select'>, 'size'> & { size?: 'default' | 'sm' }) {
  return (
    <div className={cn('relative', size === 'sm' ? 'inline-flex' : 'flex')}>
      <select
        className={cn(
          FIELD_SURFACE,
          'board-select h-9 w-full min-w-0 cursor-pointer appearance-none rounded-full px-3.5 py-1 pr-8 text-foreground text-sm',
          size === 'sm' && 'h-8 w-auto px-3 pr-8',
          className,
        )}
        {...props}
      />
      <ChevronsUpDown className="pointer-events-none absolute top-1/2 right-3 size-3 -translate-y-1/2 opacity-50" />
    </div>
  );
}

interface DayFieldProps {
  id?: string;
  /** `YYYY-MM-DD` or `HH:MM`, or empty. */
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  'aria-label'?: string;
}

export function DateField(props: DayFieldProps) {
  return <DatePicker clearable placeholder="No date" className="w-full" {...props} />;
}

export function TimeField(props: DayFieldProps) {
  return <TimePicker className="w-full" {...props} />;
}

/** A button that opens the file chooser. The same file can be picked twice in a row. */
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
        'search-pill flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-full px-4 font-medium text-sm has-focus-visible:outline-2 has-focus-visible:outline-ring has-focus-visible:outline-offset-2',
        disabled && 'pointer-events-none opacity-50',
      )}
    >
      <Upload className="size-3.5" />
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

/** A board's own search field: white on the board's color instead of the app's wash. */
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
        'h-8 rounded-full border-0 bg-white/10 pr-2.5 pl-8 text-sm text-white outline-none transition-[width,background-color] duration-150 placeholder:text-white/60 hover:bg-white/16 focus:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/60',
        value ? 'w-52' : 'w-40 focus:w-52',
      )}
    />
  );
}
