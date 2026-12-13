import { useMemo } from 'react';
import { cn } from '@/lib/utils';
import { cardMarkdown } from './markdown';

/**
 * What the shared board files (apps/desktop/src/shared/boards/ui) take from the app they are in,
 * here from the website. They import it as `@boards-kit` (tsconfig.json, astro.config.mjs), and the
 * desktop app has one of its own with the same names (E143), so a part that is added here is needed
 * there too.
 */
export { Button } from '@/components/ui/button';
export { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';
export {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
export { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
export { Toaster, toast } from '@/components/ui/toast';
export { SimpleTooltip, TooltipProvider } from '@/components/ui/tooltip';
export type { Team } from '@/lib/account/api';
export { cn } from '@/lib/utils';
export {
  AppCheckbox,
  AppInput,
  AppRadio,
  AppSelect,
  AppTextarea,
  BoardSearchField,
  DateField,
  FilePicker,
  TimeField,
} from '../../fields';
export { connectHub, type LiveState } from '../../hub';
export {
  bytes,
  Card,
  dateTime,
  EmptyState,
  LoadFailure,
  PageHeader,
  Pill,
  relativeTime,
  Shimmer,
  Spinner,
  useLoad,
} from '../../ui';
export { useConfirm } from './confirm';
export * from './icons';
export * from './links';
export * from './server';

/** Text from a card, rendered. It can hold nothing that runs or that reaches outside its box. */
export function CardMarkdown({ text, className }: { text: string; className?: string }) {
  const html = useMemo(() => cardMarkdown(text), [text]);
  return (
    <div
      className={cn('card-text', className)}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: cleaned by cardMarkdown
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
