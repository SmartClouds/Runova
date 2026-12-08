import { forgiveText, type Ladder, letInText, sshStep } from '@shared/deploy/blockLadder';
import { useCallback, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Radio } from '@/components/ui/radio';
import { cn } from '@/lib/utils';

/**
 * Letting an automatically blocked address back in (T034), nginx or SSH. "Just let them in now"
 * keeps its earlier blocks, so a return climbs the ladder; "Forgive" also resets the count. Blocks
 * made by hand have no count and keep the plain confirm.
 */

export type UnblockChoice = 'letIn' | 'forgive';

export interface UnblockQuestion {
  title: string;
  description: string;
  /** Which offence the block being lifted is. */
  offence: number;
  /** The server's ladder, when it is known, so the choices can name the next block's length. */
  ladder?: Ladder;
  /** SSH blocks stop at 30 days. */
  ssh?: boolean;
}

const CHOICES: ReadonlyArray<{ value: UnblockChoice; label: string }> = [
  { value: 'letIn', label: 'Just let them in now' },
  { value: 'forgive', label: 'Forgive (reset the count)' },
];

/** Whether lifting this block has a count to keep or forgive. */
export function hasCount(block: { automatic: boolean; offence?: number }): boolean {
  return block.automatic && (block.offence ?? 0) > 0;
}

/** `ask` opens the choice and resolves with it, or null when cancelled; render `element` once. */
export function useUnblockChoice(): {
  ask: (question: UnblockQuestion) => Promise<UnblockChoice | null>;
  element: React.JSX.Element | null;
} {
  const [question, setQuestion] = useState<UnblockQuestion | null>(null);
  const [choice, setChoice] = useState<UnblockChoice>('letIn');
  const resolveRef = useRef<((choice: UnblockChoice | null) => void) | null>(null);

  const ask = useCallback((next: UnblockQuestion) => {
    resolveRef.current?.(null);
    setChoice('letIn');
    setQuestion(next);
    return new Promise<UnblockChoice | null>((resolve) => {
      resolveRef.current = resolve;
    });
  }, []);

  const finish = (answer: UnblockChoice | null) => {
    resolveRef.current?.(answer);
    resolveRef.current = null;
    setQuestion(null);
  };

  if (!question) return { ask, element: null };
  const step = question.ssh ? sshStep : undefined;
  const hints: Record<UnblockChoice, string> = {
    letIn: letInText(question.offence, question.ladder, step),
    forgive: forgiveText(question.ladder, step),
  };
  const element = (
    <Dialog open onOpenChange={(open) => !open && finish(null)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{question.title}</DialogTitle>
          <DialogDescription>{question.description}</DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-2">
          <legend className="sr-only">How to let it in</legend>
          {CHOICES.map((option) => {
            const id = `unblock-choice-${option.value}`;
            return (
              <label
                key={option.value}
                htmlFor={id}
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 transition-colors',
                  choice === option.value
                    ? 'bg-primary/[0.08] ring-1 ring-primary/40'
                    : 'bg-foreground/[0.04] hover:bg-foreground/[0.06]',
                )}
              >
                <Radio
                  id={id}
                  name="unblock-choice"
                  value={option.value}
                  checked={choice === option.value}
                  onChange={() => setChoice(option.value)}
                  aria-describedby={`${id}-hint`}
                  className="mt-0.5"
                />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium">{option.label}</span>
                  <span id={`${id}-hint`} className="block text-xs text-muted-foreground">
                    {hints[option.value]}
                  </span>
                </span>
              </label>
            );
          })}
        </fieldset>
        <DialogFooter>
          <Button variant="soft" onClick={() => finish(null)}>
            Cancel
          </Button>
          <Button onClick={() => finish(choice)}>Unblock</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { ask, element };
}
