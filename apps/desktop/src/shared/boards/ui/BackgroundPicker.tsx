import { Check, cn, SimpleTooltip } from '@boards-kit';
import { BACKGROUNDS } from '../palette';

/** The colors a board can be drawn on. */
export function BackgroundPicker({
  value,
  onChange,
  disabled,
}: {
  /** Null while the board has a picture. */
  value: string | null;
  onChange: (name: string) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="Background" className="grid grid-cols-6 gap-2">
      {BACKGROUNDS.map((each) => (
        <SimpleTooltip key={each.name} label={each.label}>
          <button
            type="button"
            role="radio"
            aria-label={each.label}
            aria-checked={value === each.name}
            disabled={disabled}
            onClick={() => onChange(each.name)}
            className={cn(
              'grid h-10 place-items-center rounded-inner ring-1 ring-foreground/15 ring-inset transition-shadow duration-[120ms] hover:ring-foreground/50 disabled:opacity-50',
              value === each.name && 'ring-2 ring-foreground',
            )}
            style={{ backgroundImage: each.image, backgroundColor: each.base }}
          >
            {value === each.name && <Check className="size-4 text-white" aria-hidden />}
          </button>
        </SimpleTooltip>
      ))}
    </div>
  );
}
