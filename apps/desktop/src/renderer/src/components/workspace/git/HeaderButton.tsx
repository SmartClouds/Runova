import { Button } from '@/components/ui/button';
import { SimpleTooltip } from '@/components/ui/tooltip';

/** A small icon button for a header row, with its label as a tooltip. */
export function HeaderButton({
  label,
  onClick,
  children,
  disabled,
  active,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
  /** For a button that turns something on and off, so its state reads at a glance. */
  active?: boolean;
}): React.JSX.Element {
  return (
    <SimpleTooltip label={label} wrapTrigger={disabled}>
      <Button
        type="button"
        variant={active ? 'tint' : 'ghost'}
        size="icon-xs"
        aria-label={label}
        {...(active === undefined ? {} : { 'aria-pressed': active })}
        onClick={onClick}
        disabled={disabled}
      >
        {children}
      </Button>
    </SimpleTooltip>
  );
}
