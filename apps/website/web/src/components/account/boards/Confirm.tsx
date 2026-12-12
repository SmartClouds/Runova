import { type ReactNode, useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { buttonVariants } from '@/components/ui/button';

export interface Question {
  title: string;
  text: ReactNode;
  confirm: string;
  /** For what can not be undone. */
  danger?: boolean;
}

/** Asks before something is done: `if (await ask({...})) ...`, with `dialog` somewhere on the page. */
export function useConfirm(): { ask: (question: Question) => Promise<boolean>; dialog: ReactNode } {
  const [question, setQuestion] = useState<Question | null>(null);
  const [open, setOpen] = useState(false);
  const answer = useRef<(yes: boolean) => void>(undefined);
  const close = (yes: boolean) => {
    answer.current?.(yes);
    answer.current = undefined;
    setOpen(false);
  };
  return {
    ask: (next) =>
      new Promise((resolve) => {
        answer.current = resolve;
        setQuestion(next);
        setOpen(true);
      }),
    dialog: (
      <AlertDialog open={open} onOpenChange={(next) => !next && close(false)}>
        <AlertDialogContent className="max-w-md border-foreground/10 bg-card">
          <AlertDialogHeader>
            <AlertDialogTitle>{question?.title}</AlertDialogTitle>
            <AlertDialogDescription>{question?.text}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: question?.danger ? 'destructive' : 'default' })}
              onClick={() => close(true)}
            >
              {question?.confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    ),
  };
}
