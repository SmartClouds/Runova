import type * as React from 'react';
import {
  DropdownMenuContent as AppMenuContent,
  DropdownMenuItem as AppMenuItem,
  DropdownMenuSub as AppMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { PopoverContent as AppPopoverContent } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

/** The app's menus and popovers, with what the shared board files ask of them. */

export function DropdownMenuContent(props: React.ComponentProps<typeof AppMenuContent>) {
  return <AppMenuContent collisionPadding={8} {...props} />;
}

export function DropdownMenuItem({
  danger = false,
  ...props
}: React.ComponentProps<typeof AppMenuItem> & { danger?: boolean }) {
  return <AppMenuItem tone={danger ? 'danger' : 'default'} {...props} />;
}

/** A row that opens another menu beside it. */
export function DropdownMenuSub({
  label,
  icon,
  children,
  disabled,
}: {
  label: React.ReactNode;
  icon?: React.ReactNode;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <AppMenuSub>
      <DropdownMenuSubTrigger disabled={disabled}>
        {icon}
        {label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        collisionPadding={8}
        className="max-h-[min(20rem,60dvh)] max-w-64 overflow-y-auto"
      >
        {children}
      </DropdownMenuSubContent>
    </AppMenuSub>
  );
}

export function PopoverContent({
  className,
  ...props
}: React.ComponentProps<typeof AppPopoverContent>) {
  return (
    <AppPopoverContent
      align="center"
      className={cn(
        'max-h-[min(34rem,var(--radix-popover-content-available-height))] w-72 overflow-y-auto',
        className,
      )}
      {...props}
    />
  );
}
