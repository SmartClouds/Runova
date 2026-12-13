import { type InboxCard, inboxCard } from '@runova/core';
import type { OrchestratorAction, OrchestratorRunView } from '@shared/orchestratorTypes';
import { useState } from 'react';
import {
  Check,
  CircleQuestion,
  ListTodo,
  Pause,
  Pencil,
  Play,
  Redo,
  Rocket,
  Send,
  TerminalSquare,
} from '@/components/icons';
import { SectionCard } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

/** What the team can not go on without: a plan to approve, questions, pauses and the landing. */

export type Act = (action: OrchestratorAction, what: string) => Promise<void>;

interface ItemProps<Kind extends InboxCard['kind'] = InboxCard['kind']> {
  card: Extract<InboxCard, { kind: Kind }>;
  /** Who a wish for a change goes to. */
  head: string;
  act: Act;
  onOpenTerminal: (tabId: string) => void;
}

function PlanItem({ card, head, act }: ItemProps<'plan'>): React.JSX.Element {
  const [changing, setChanging] = useState(false);
  const [note, setNote] = useState('');
  const { plan } = card;
  return (
    <SectionCard
      icon={<ListTodo />}
      tone="warning"
      title={card.title}
      description={card.description ?? undefined}
      headingLevel={3}
    >
      <div className="space-y-3">
        {plan.together ? (
          <p className="text-[12.5px]">
            <span className="font-medium">{plan.together}</span>{' '}
            <span className="text-muted-foreground">{plan.why}</span>
          </p>
        ) : null}
        <ul aria-label="The plan" className="divide-y divide-foreground/[0.06] text-[12px]">
          {plan.tasks.map((task) => (
            <li
              key={task.id}
              className="grid gap-x-4 gap-y-1 py-2 sm:grid-cols-[minmax(0,1fr)_auto]"
            >
              <div className="min-w-0">
                <p>
                  <span className="mr-1.5 font-mono text-[10.5px] font-semibold text-muted-foreground">
                    {task.id}
                  </span>
                  <span className="font-medium">{task.title}</span>
                  {task.after.length > 0 ? (
                    <span className="text-muted-foreground"> after {task.after.join(', ')}</span>
                  ) : null}
                </p>
                {task.why ? <p className="text-muted-foreground">{task.why}</p> : null}
              </div>
              <p className="text-muted-foreground sm:text-right">
                {task.tests ? (
                  <>
                    Tests <span className="text-foreground">{task.tests}</span>
                    {' · '}
                  </>
                ) : (
                  <>No tests of its own · </>
                )}
                Builds <span className="text-foreground">{task.build}</span>
                {' · '}Reviews <span className="text-foreground">{task.review}</span>
              </p>
            </li>
          ))}
        </ul>
        {changing ? (
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (note.trim()) void act({ type: 'planRejected', note: note.trim() }, 'send that');
            }}
          >
            <Textarea
              autoFocus
              aria-label="What should change"
              placeholder="What should change? For example: Let Sonnet 2 take T004, and keep T002 for last."
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={3}
            />
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={!note.trim()}>
                <Send /> Send to {head}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setChanging(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => void act({ type: 'planApproved' }, 'approve the plan')}
            >
              <Check /> Approve plan
            </Button>
            <Button type="button" size="sm" variant="soft" onClick={() => setChanging(true)}>
              <Pencil /> Ask for changes
            </Button>
          </div>
        )}
      </div>
    </SectionCard>
  );
}

function QuestionItem({ card, act }: ItemProps<'question'>): React.JSX.Element {
  const [text, setText] = useState('');
  const answer = (value: string): void => {
    if (!value.trim()) return;
    void act({ type: 'userAnswered', questionId: card.id, text: value.trim() }, 'answer');
  };
  return (
    <SectionCard
      icon={<CircleQuestion />}
      tone="warning"
      title={card.title}
      description={card.description ?? undefined}
      headingLevel={3}
    >
      <div className="space-y-2.5">
        <p className="text-[13px] whitespace-pre-wrap break-words">{card.detail}</p>
        {card.options.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {card.options.map((option) => (
              <Button
                key={option}
                type="button"
                size="sm"
                variant="soft"
                className="h-auto min-h-7 max-w-full py-1 text-left whitespace-normal"
                onClick={() => answer(option)}
              >
                {option}
              </Button>
            ))}
          </div>
        ) : null}
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            answer(text);
          }}
        >
          <Input
            aria-label={`Answer ${card.asker}`}
            placeholder={card.options.length > 0 ? 'Or say it yourself' : 'Your answer'}
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="h-8"
          />
          <Button type="submit" disabled={!text.trim()}>
            <Send /> Answer
          </Button>
        </form>
      </div>
    </SectionCard>
  );
}

function SessionItem({ card, act, onOpenTerminal }: ItemProps<'session'>): React.JSX.Element {
  const { taskId, tabId } = card;
  return (
    <SectionCard
      icon={<TerminalSquare />}
      tone="warning"
      title={card.title}
      description={card.description ?? undefined}
      headingLevel={3}
      actions={
        <>
          {taskId && card.canStartAgain ? (
            <Button
              type="button"
              size="sm"
              variant="soft"
              onClick={() =>
                void act({ type: 'userRetried', taskId, note: '' }, 'start that again')
              }
            >
              <Redo /> Start again
            </Button>
          ) : null}
          {tabId ? (
            <Button type="button" size="sm" onClick={() => onOpenTerminal(tabId)}>
              <TerminalSquare /> Open terminal
            </Button>
          ) : null}
        </>
      }
    />
  );
}

function PausedItem({ card, act }: ItemProps<'paused'>): React.JSX.Element {
  const { detail } = card;
  return (
    <SectionCard
      icon={<Pause />}
      tone="warning"
      title={card.title}
      headingLevel={3}
      actions={
        <>
          {card.withoutTests ? (
            <Button
              type="button"
              size="sm"
              variant="soft"
              onClick={() => void act({ type: 'resume', withoutTests: true }, 'resume the team')}
            >
              Go on without checking tests
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            onClick={() => void act({ type: 'resume' }, 'resume the team')}
          >
            <Play /> {card.action}
          </Button>
        </>
      }
    >
      {detail ? (
        <p className="max-h-48 overflow-auto text-[12px] whitespace-pre-wrap break-words text-muted-foreground">
          {detail}
        </p>
      ) : null}
    </SectionCard>
  );
}

function ReadyItem({ card, act }: ItemProps<'ready'>): React.JSX.Element {
  return (
    <SectionCard
      icon={<Rocket />}
      tone={card.tone}
      title={card.title}
      description={card.description ?? undefined}
      headingLevel={3}
      actions={
        <Button type="button" size="sm" onClick={() => void act({ type: 'land' }, 'land the work')}>
          <Rocket /> {card.action}
        </Button>
      }
    >
      {card.detail ? (
        <p
          role={card.error ? 'alert' : undefined}
          className="max-h-48 overflow-auto text-[12px] whitespace-pre-wrap break-words text-foreground/85"
        >
          {card.detail}
        </p>
      ) : null}
    </SectionCard>
  );
}

function Item({ card, ...rest }: ItemProps): React.JSX.Element {
  switch (card.kind) {
    case 'plan':
      return <PlanItem card={card} {...rest} />;
    case 'question':
      return <QuestionItem card={card} {...rest} />;
    case 'session':
      return <SessionItem card={card} {...rest} />;
    case 'paused':
      return <PausedItem card={card} {...rest} />;
    case 'ready':
      return <ReadyItem card={card} {...rest} />;
  }
}

export function RunInbox({
  view,
  act,
  onOpenTerminal,
}: {
  view: OrchestratorRunView;
  act: Act;
  onOpenTerminal: (tabId: string) => void;
}): React.JSX.Element | null {
  if (view.inbox.length === 0) return null;
  return (
    <section aria-label="Waiting for you" className="space-y-2">
      {view.inbox.map((item) => (
        <Item
          key={`${item.kind}-${item.id}`}
          card={inboxCard(view.state, item)}
          head={view.state.team.head.name}
          act={act}
          onOpenTerminal={onOpenTerminal}
        />
      ))}
    </section>
  );
}
