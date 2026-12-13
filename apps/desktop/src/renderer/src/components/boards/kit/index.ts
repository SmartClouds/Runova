import type { ReactNode } from 'react';
import { toast as appToast } from 'sonner';
import { confirmDialog } from '@/stores/confirmStore';

/**
 * What the shared board files (src/shared/boards/ui) take from the app they are in, here from the
 * desktop app. They import it as `@boards-kit`, and the website has one of its own with the same
 * names (E143), so a part that is added here is needed there too.
 */
export type { TeamView as Team } from '@shared/syncTypes';
export { Button } from '@/components/ui/button';
export {
  DropdownMenu,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
export { Popover, PopoverTrigger } from '@/components/ui/popover';
export { SimpleTooltip, TooltipProvider } from '@/components/ui/tooltip';
export { relativeTime } from '@/hooks/useAccount';
export { cn } from '@/lib/utils';
export { CardMarkdown } from './CardMarkdown';
export { Dialog, DialogClose, DialogContent, DialogTitle } from './dialog';
export * from './fields';
export * from './icons';
export * from './links';
export * from './menus';
export * from './parts';
export * from './server';

/** The app has one place for messages already (App.tsx), so a page adds none. */
export const Toaster = (): null => null;

/** A short word about something that happened, with at most one thing to do about it. */
export function toast(
  text: string,
  {
    tone = 'done',
    action,
  }: { tone?: 'done' | 'problem'; action?: { label: string; run: () => void } } = {},
): void {
  const show = tone === 'problem' ? appToast.error : appToast.success;
  show(text, action ? { action: { label: action.label, onClick: action.run } } : undefined);
}

interface Question {
  title: string;
  text: string;
  confirm: string;
  /** For what can not be undone. */
  danger?: boolean;
}

const ask = ({ title, text, confirm, danger }: Question): Promise<boolean> =>
  confirmDialog({
    title,
    description: text,
    confirmLabel: confirm,
    variant: danger ? 'destructive' : 'default',
  });

/** Asks before something is done. The question itself is drawn by the app, not by the page. */
export const useConfirm = (): { ask: typeof ask; dialog: ReactNode } => ({ ask, dialog: null });
