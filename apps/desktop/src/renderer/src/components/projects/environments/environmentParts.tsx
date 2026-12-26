import type { ProjectEnvironment } from '@shared/apiTypes';
import type { IconProps } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { timeAgo } from '@/lib/time';
import { cn } from '@/lib/utils';

/** The pieces the cards of the Environments tab share. */

function count(value: number, one: string): string {
  return `${value} ${value === 1 ? one : `${one}s`}`;
}

/** What an environment holds, in words, leaving out what it has none of. */
export function environmentSummary(environment: ProjectEnvironment): string {
  const parts: string[] = [];
  if (environment.files.length > 0) parts.push(count(environment.files.length, 'env file'));
  if (environment.otherFiles.length > 0) {
    parts.push(count(environment.otherFiles.length, 'other file'));
  }
  if (environment.credentials.length > 0) {
    parts.push(count(environment.credentials.length, 'credential'));
  }
  return parts.length > 0 ? parts.join(', ') : 'Empty';
}

export function updatedLabel(updatedAt: number): string {
  return `updated ${timeAgo(new Date(updatedAt).toISOString())}`;
}

/** The size of one row action, for the spacer that keeps rows lined up. */
export const ROW_ACTION_BOX = 'h-7 w-7 shrink-0';

/** A small round icon button in a row or header, named by its tooltip. */
export function IconAction({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <SimpleTooltip label={label}>
      <Button
        size="icon-sm"
        shape="pill"
        variant="ghost"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
      >
        {children}
      </Button>
    </SimpleTooltip>
  );
}

/** The square tile a row starts with. */
export function RowTile({
  icon: Icon,
  className = 'bg-foreground/[0.06] text-foreground/70',
}: {
  icon: React.ComponentType<IconProps>;
  className?: string;
}): React.JSX.Element {
  return (
    <span
      aria-hidden
      className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', className)}
    >
      <Icon className="h-3.5 w-3.5" />
    </span>
  );
}

/**
 * What a card shows while it holds nothing: a dashed slot with a line on what goes there and the
 * button to add it. The card's header leaves its own button out then, so there is only one.
 */
export function EmptySlot({
  text,
  action,
}: {
  text: string;
  action: React.ReactNode;
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-xl bg-foreground/[0.025] px-4 py-3',
        // An outline rather than a border, so the dashes take the theme's tint.
        'outline-1 -outline-offset-1 outline-dashed outline-foreground/15',
      )}
    >
      <p className="min-w-0 max-w-xl flex-1 basis-60 text-xs leading-relaxed text-muted-foreground">
        {text}
      </p>
      {action}
    </div>
  );
}
