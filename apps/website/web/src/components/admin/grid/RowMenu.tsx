import { Ellipsis } from 'lucide-react';
import { type ReactNode, useRef } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SimpleTooltip } from '@/components/ui/tooltip';

export interface RowAction {
  id: string;
  label: string;
  icon: ReactNode;
  /** A page to open; leave out for something done here. */
  href?: string;
  /** Told the menu's button, so a question it opens can hand focus back to it. */
  onSelect?: (trigger: HTMLButtonElement | null) => void;
  danger?: boolean;
}

/** The "..." at the end of a row, with what can be done to that row. */
export function RowMenu({ name, actions }: { name: string; actions: RowAction[] }) {
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    // Not modal: a question opened from an item takes focus itself, without the menu holding on.
    <DropdownMenu modal={false}>
      <SimpleTooltip label="Actions">
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            type="button"
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={`Actions for ${name}`}
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </SimpleTooltip>
      <DropdownMenuContent align="end">
        {actions.map((action) =>
          action.href ? (
            <DropdownMenuItem key={action.id} asChild>
              <a href={action.href}>
                {action.icon}
                {action.label}
              </a>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              key={action.id}
              danger={action.danger}
              onSelect={() => action.onSelect?.(trigger.current)}
            >
              {action.icon}
              {action.label}
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
