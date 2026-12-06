import type { ReactNode, Ref } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface ConfirmButtonProps {
  /** The button that opens the question. */
  label: string;
  title: string;
  description: ReactNode;
  /** The button in the dialog that goes ahead. */
  confirmLabel: string;
  onConfirm: () => void;
  /** Fields that shape the action, such as how long an old key keeps working. */
  children?: ReactNode;
  /** The opening button, for an action whose result should hand focus back to it. */
  triggerRef?: Ref<HTMLButtonElement>;
  /** Size of the opening button, to match the buttons beside it. */
  size?: 'default' | 'sm';
  /** An icon in front of the opening button's text. */
  icon?: ReactNode;
  /**
   * Shorter text to show on the opening button. The full label is still its accessible name, so
   * "Remove" can show while a screen reader hears "Remove eu-1".
   */
  shortLabel?: string;
  /** Tints the opening button red, for an action that destroys something. */
  danger?: boolean;
  /**
   * The main action on its card, which changes something but destroys nothing: the opening
   * button is solid and the dialog's button is not red.
   */
  primary?: boolean;
}

/**
 * A button for an action that can not be taken back. It asks first; Cancel and Escape leave
 * everything as it was and give focus back to the button.
 */
export function ConfirmButton({
  label,
  title,
  description,
  confirmLabel,
  onConfirm,
  children,
  triggerRef,
  size = 'default',
  icon,
  shortLabel,
  danger = false,
  primary = false,
}: ConfirmButtonProps) {
  const rest =
    shortLabel && label.startsWith(shortLabel) ? label.slice(shortLabel.length).trim() : null;
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant={primary ? 'default' : 'outline'}
          size={size}
          aria-label={shortLabel && rest === null ? label : undefined}
          className={cn(
            danger &&
              'text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive',
          )}
        >
          {icon}
          {shortLabel ?? label}
          {rest && (
            <>
              {' '}
              <span className="sr-only">{rest}</span>
            </>
          )}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: primary ? 'default' : 'destructive' })}
            onClick={onConfirm}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
