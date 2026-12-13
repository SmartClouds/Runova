import type { StoryPerson, TaskStory } from '@runova/core';
import { useState } from 'react';
import { Pencil, Send, UserRound } from '@/components/icons';
import { Chip } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { clock, day } from './runText';

/** A task's history as direct answers: who planned, tested, built, asked, answered and reviewed. */

function Person({ by }: { by: StoryPerson }): React.JSX.Element {
  return (
    <span>
      <span className="font-medium">{by.name}</span>
      {by.pick ? <span className="text-muted-foreground"> {by.pick}</span> : null}
    </span>
  );
}

function People({ list, none }: { list: StoryPerson[]; none: string }): React.JSX.Element {
  if (list.length === 0) return <span className="text-muted-foreground">{none}</span>;
  return (
    <span className="flex flex-col gap-0.5">
      {list.map((by) => (
        <Person key={`${by.name}-${by.pick}`} by={by} />
      ))}
    </span>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** The user's word over an answer that was given already. */
function NewAnswer({ hint, onSend }: { hint?: string; onSend: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  if (!open) {
    return (
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="mt-1 -ml-1 text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        <Pencil /> Change this answer
      </Button>
    );
  }
  const close = (): void => {
    setOpen(false);
    setText('');
  };
  return (
    <form
      className="mt-2 space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!text.trim()) return;
        onSend(text.trim());
        close();
      }}
    >
      <Textarea
        autoFocus
        aria-label="New answer"
        placeholder="What should the agent go by instead?"
        rows={2}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
      <div className="flex gap-1.5">
        <Button type="submit" size="sm" disabled={!text.trim()}>
          <Send /> Send
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={close}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

const when = (at: number): string => `${day(at)}, ${clock(at)}`;

export function TaskStoryView({
  story,
  noTests = false,
  onCorrect,
  correctHint,
}: {
  story: TaskStory;
  /** The head left the tests out, so nobody writing them is no gap. */
  noTests?: boolean;
  /** Only while the team is at work: there is nobody to tell a new answer afterwards. */
  onCorrect?: (questionId: string, text: string) => void;
  /** What a new answer leads to, where that is not plain. */
  correctHint?: string;
}): React.JSX.Element {
  const decisions = story.decisions.filter((item) => item.text);
  return (
    <div className="space-y-4 text-[12px] leading-snug">
      <dl className="space-y-1.5">
        <Fact label="Planned by">
          <People list={story.plannedBy ? [story.plannedBy] : []} none="Nobody yet" />
        </Fact>
        <Fact label="Tests by">
          <People
            list={story.testsBy}
            none={noTests ? 'Left out, there is nothing to test' : 'Nobody yet'}
          />
        </Fact>
        <Fact label="Built by">
          <People list={story.builtBy} none="Nobody yet" />
        </Fact>
        <Fact label="Reviewed by">
          {story.reviews.length === 0 ? (
            <span className="text-muted-foreground">Nobody yet</span>
          ) : (
            <ol className="space-y-1.5">
              {story.reviews.map((review) => (
                <li key={review.at}>
                  <span className="flex flex-wrap items-center gap-1.5">
                    <Person by={review.by} />
                    <Chip tone={review.result === 'accept' ? 'success' : 'warning'}>
                      {review.result === 'accept' ? 'Accepted' : 'Sent back'}
                    </Chip>
                  </span>
                  <span className="text-foreground/80">{review.summary}</span>
                </li>
              ))}
            </ol>
          )}
        </Fact>
        <Fact label="Merged">
          {story.mergedAt ? (
            when(story.mergedAt)
          ) : (
            <span className="text-muted-foreground">Not yet</span>
          )}
        </Fact>
      </dl>

      {story.questions.length > 0 ? (
        <section aria-label="Questions" className="space-y-2">
          <h4 className="text-[11px] font-semibold text-muted-foreground">Questions</h4>
          {story.questions.map((question) => (
            <div key={question.id} className="rounded-lg bg-foreground/[0.04] px-2.5 py-2">
              <p className="whitespace-pre-wrap break-words">
                <span className="font-medium">{question.by.name} asked: </span>
                {question.text}
              </p>
              {question.answers.length === 0 ? (
                <p className="mt-1.5 text-warning">No answer yet</p>
              ) : (
                question.answers.map((answer) => (
                  <p
                    key={answer.at}
                    className="mt-1.5 border-l-2 border-foreground/15 pl-2 whitespace-pre-wrap break-words"
                  >
                    <span className="font-medium">
                      {answer.by.kind === 'user' ? (
                        <UserRound aria-hidden className="mr-1 inline h-2.5 w-2.5" />
                      ) : null}
                      {answer.by.name} {answer.correction ? 'corrected that' : 'answered'}:{' '}
                    </span>
                    {answer.text}
                  </p>
                ))
              )}
              {onCorrect && question.answers.length > 0 ? (
                <NewAnswer hint={correctHint} onSend={(text) => onCorrect(question.id, text)} />
              ) : null}
            </div>
          ))}
        </section>
      ) : null}

      {decisions.length > 0 ? (
        <section aria-label="Decisions" className="space-y-1.5">
          <h4 className="text-[11px] font-semibold text-muted-foreground">Decisions</h4>
          <ul className="space-y-1.5">
            {decisions.map((item) => (
              <li key={`${item.at}-${item.text}`}>
                <span className="font-medium">{item.text}</span>
                <span className="text-muted-foreground"> {item.by.name}</span>
                {item.why ? (
                  <p className="text-foreground/75 whitespace-pre-wrap break-words">{item.why}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
