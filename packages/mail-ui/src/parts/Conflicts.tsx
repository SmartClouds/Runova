import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { type Conflict, MailProblem } from '../api/client';

/** What each kind is, and what a yes does to it. */
const WORDS: Record<string, { what: string; yes: string }> = {
  mx: {
    what: 'Mail for this domain goes to another service now',
    yes: 'New mail will come here instead. Mail that is there stays there.',
  },
  catchAll: {
    what: 'Cloudflare passes mail on to somewhere else',
    yes: 'It will come here instead.',
  },
  rules: {
    what: 'Some addresses have a rule of their own at Cloudflare',
    yes: 'Those rules go, so these addresses come here as well.',
  },
  record: {
    what: 'Something else answers at this address',
    yes: 'The address will lead to this mail server instead.',
  },
  sendingRecord: {
    what: 'A DNS record that sending needs is taken',
    yes: 'Its content is replaced with what the sending service needs.',
  },
};

interface Question {
  conflicts: Conflict[];
  answer: (replace: string[] | null) => void;
}

/**
 * Runs something that may be in the way of something else (E160). When the server says so, the person
 * reads what it is, and a yes repeats the request for exactly that.
 */
export function useReplacing() {
  const [question, setQuestion] = useState<Question | null>(null);

  async function replacing<Result>(run: (replace: string[]) => Promise<Result>): Promise<Result> {
    let agreed: string[] = [];
    for (;;) {
      try {
        return await run(agreed);
      } catch (error) {
        if (!(error instanceof MailProblem) || error.slug !== 'in-use') throw error;
        const said = await new Promise<string[] | null>((answer) =>
          setQuestion({ conflicts: error.conflicts, answer }),
        );
        setQuestion(null);
        if (!said) throw new MailProblem(error.slug, error.status, error.message, {}, true);
        agreed = [...new Set([...agreed, ...said])];
      }
    }
  }

  const dialog = (
    <Dialog open={question !== null} onOpenChange={(open) => !open && question?.answer(null)}>
      <DialogContent>
        {question ? (
          <>
            <DialogHeader>
              <DialogTitle>Something is there already</DialogTitle>
              <DialogDescription>Read what would stop working before you go on.</DialogDescription>
            </DialogHeader>
            <ul className="space-y-3 overflow-y-auto">
              {question.conflicts.map(({ kind, details }) => (
                <li
                  key={kind}
                  className="rounded-xl bg-warning/10 p-3 ring-1 ring-inset ring-warning/30"
                >
                  <p className="text-sm font-medium">{WORDS[kind]?.what ?? kind}</p>
                  <ul className="mt-1.5 space-y-0.5 font-mono text-xs text-muted-foreground">
                    {details.map((detail) => (
                      <li key={detail} className="break-all">
                        {detail}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-xs leading-relaxed">{WORDS[kind]?.yes}</p>
                </li>
              ))}
            </ul>
            <DialogFooter>
              <Button variant="soft" onClick={() => question.answer(null)}>
                Leave it as it is
              </Button>
              <Button
                variant="destructive"
                onClick={() => question.answer(question.conflicts.map(({ kind }) => kind))}
              >
                Replace it
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );

  return { replacing, dialog };
}
