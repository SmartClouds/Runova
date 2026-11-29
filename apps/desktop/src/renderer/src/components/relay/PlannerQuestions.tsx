import type { RelayPlannerAnswer, RelayPlannerQuestion } from '@shared/relayTypes';
import { useState } from 'react';
import { CircleQuestion, Sparkles } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

/** What goes back to the planner for a question the user left blank. */
export const NO_PREFERENCE = 'No preference. Choose what fits the project best.';

/** The user's answers as the planner gets them: blank ones say there is no preference. */
export function answersFor(
  questions: readonly RelayPlannerQuestion[],
  typed: readonly string[],
): RelayPlannerAnswer[] {
  return questions.map((entry, index) => ({
    question: entry.question,
    answer: typed[index]?.trim() || NO_PREFERENCE,
  }));
}

export interface PlannerQuestionsProps {
  /** Who asked, such as "Claude Code". */
  cliName: string;
  questions: RelayPlannerQuestion[];
  /** What the user answered in earlier rounds, shown above so they know what was said. */
  asked: RelayPlannerAnswer[];
  onAnswer: (answers: RelayPlannerAnswer[]) => void;
  /** Plan now on the planner's own reading of what is unclear. */
  onSkip: () => void;
  disabled?: boolean;
}

/**
 * The questions a planner asks before it splits a request, when something open would change the
 * plan. Suggested answers fill the box with one click, and the user can still write their own.
 */
export function PlannerQuestions({
  cliName,
  questions,
  asked,
  onAnswer,
  onSkip,
  disabled = false,
}: PlannerQuestionsProps): React.JSX.Element {
  const [typed, setTyped] = useState<string[]>(() => questions.map(() => ''));

  function setAnswer(index: number, value: string): void {
    setTyped((current) => current.map((entry, at) => (at === index ? value : entry)));
  }

  return (
    <section
      aria-label="Questions before planning"
      className="space-y-4 rounded-xl border border-primary/25 bg-primary/[0.04] p-4"
    >
      <div className="flex items-start gap-2">
        <CircleQuestion aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <div className="space-y-0.5">
          <p className="text-sm font-medium">{cliName} has questions before it plans</p>
          <p className="text-xs text-muted-foreground">
            Your answers go to the planner with the request. Leave one blank to let it choose.
          </p>
        </div>
      </div>

      {asked.length > 0 ? (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">
            {asked.length === 1 ? '1 earlier answer' : `${asked.length} earlier answers`}
          </summary>
          <dl className="mt-2 space-y-2">
            {asked.map((entry, index) => (
              <div key={`${index}:${entry.question}`}>
                <dt className="font-medium text-foreground/80">{entry.question}</dt>
                <dd>{entry.answer}</dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}

      <ol className="space-y-4">
        {questions.map((entry, index) => {
          const id = `relay-planner-answer-${index}`;
          return (
            <li key={`${index}:${entry.question}`} className="space-y-2">
              <Label htmlFor={id} className="block whitespace-pre-wrap text-sm leading-snug">
                {entry.question}
              </Label>
              {entry.options.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {entry.options.map((option) => {
                    const picked = typed[index]?.trim() === option;
                    return (
                      <Button
                        key={option}
                        type="button"
                        size="xs"
                        variant={picked ? 'tint' : 'soft'}
                        aria-pressed={picked}
                        disabled={disabled}
                        className="h-auto min-h-6 whitespace-normal py-1 text-left"
                        onClick={() => setAnswer(index, option)}
                      >
                        {option}
                      </Button>
                    );
                  })}
                </div>
              ) : null}
              <Textarea
                id={id}
                value={typed[index] ?? ''}
                disabled={disabled}
                placeholder="Your answer"
                onChange={(event) => setAnswer(index, event.target.value)}
                className="min-h-16 text-sm"
              />
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={onSkip}>
          Plan without answering
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={disabled}
          onClick={() => onAnswer(answersFor(questions, typed))}
        >
          <Sparkles /> Plan with these answers
        </Button>
      </div>
    </section>
  );
}
