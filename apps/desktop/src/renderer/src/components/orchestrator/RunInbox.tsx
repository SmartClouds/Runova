import { type InboxItem, neverStarted, type OrchestrationState, parallelLimit } from '@runova/core';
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
import { inOrder, memberName, PAUSE_TITLES, plural } from './runText';

/** What the team can not go on without: a plan to approve, questions, pauses and the landing. */

export type Act = (action: OrchestratorAction, what: string) => Promise<void>;

interface ItemProps {
  run: OrchestrationState;
  item: InboxItem;
  act: Act;
  onOpenTerminal: (tabId: string) => void;
}

function PlanItem({ run, act }: ItemProps): React.JSX.Element {
  const [changing, setChanging] = useState(false);
  const [note, setNote] = useState('');
  const tasks = inOrder(run.tasks);
  const { parallel } = run;
  return (
    <SectionCard
      icon={<ListTodo />}
      tone="warning"
      title={`${run.team.head.name} has a plan for ${plural(tasks.length, 'task')}`}
      description={run.head.summary || undefined}
      headingLevel={3}
    >
      <div className="space-y-3">
        {parallel && tasks.length > 1 ? (
          <p className="text-[12.5px]">
            <span className="font-medium">
              {parallelLimit(run) > 1
                ? `Up to ${parallelLimit(run)} tasks run side by side.`
                : 'One task at a time.'}
            </span>{' '}
            <span className="text-muted-foreground">{parallel.why}</span>
          </p>
        ) : null}
        <ul aria-label="The plan" className="divide-y divide-foreground/[0.06] text-[12px]">
          {tasks.map((task) => (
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
                  {task.depends.length > 0 ? (
                    <span className="text-muted-foreground"> after {task.depends.join(', ')}</span>
                  ) : null}
                </p>
                {task.assignment?.why ? (
                  <p className="text-muted-foreground">{task.assignment.why}</p>
                ) : null}
              </div>
              {task.assignment ? (
                <p className="text-muted-foreground sm:text-right">
                  {task.assignment.testFirst ? (
                    <>
                      Tests{' '}
                      <span className="text-foreground">
                        {memberName(run, task.assignment.tests)}
                      </span>
                      {' · '}
                    </>
                  ) : (
                    <>No tests of its own · </>
                  )}
                  Builds{' '}
                  <span className="text-foreground">{memberName(run, task.assignment.build)}</span>
                  {' · '}Reviews{' '}
                  <span className="text-foreground">{memberName(run, task.assignment.review)}</span>
                </p>
              ) : null}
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
                <Send /> Send to {run.team.head.name}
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

function QuestionItem({ run, item, act }: ItemProps): React.JSX.Element | null {
  const [text, setText] = useState('');
  const question = run.questions.find((one) => one.id === item.id);
  if (!question) return null;
  const answer = (value: string): void => {
    if (!value.trim()) return;
    void act({ type: 'userAnswered', questionId: question.id, text: value.trim() }, 'answer');
  };
  const { name } = run.team.head;
  return (
    <SectionCard
      icon={<CircleQuestion />}
      tone="warning"
      title={`${question.fromName} asks${question.taskId ? ` about ${question.taskId}` : ''}`}
      description={question.why ? `${name} passed this on: ${question.why}` : undefined}
      headingLevel={3}
    >
      <div className="space-y-2.5">
        <p className="text-[13px] whitespace-pre-wrap break-words">{question.text}</p>
        {question.options.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {question.options.map((option) => (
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
            aria-label={`Answer ${question.fromName}`}
            placeholder={question.options.length > 0 ? 'Or say it yourself' : 'Your answer'}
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

function SessionItem({ run, item, act, onOpenTerminal }: ItemProps): React.JSX.Element {
  const task = run.tasks.find((one) => one.id === item.taskId);
  const tabId = task?.session?.tabId;
  return (
    <SectionCard
      icon={<TerminalSquare />}
      tone="warning"
      title={item.text}
      description={`For ${item.taskId}. Answer it there, and the agent goes on by itself.`}
      headingLevel={3}
      actions={
        <>
          {task && neverStarted(task) ? (
            <Button
              type="button"
              size="sm"
              variant="soft"
              onClick={() =>
                void act({ type: 'userRetried', taskId: task.id, note: '' }, 'start that again')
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

function PausedItem({ run, act }: ItemProps): React.JSX.Element | null {
  const { paused } = run;
  if (!paused) return null;
  const withoutTests = paused.reason === 'baseline-failed' || paused.reason === 'tests-broken';
  const limit = paused.reason === 'token-limit';
  // The title already says what happened, so this says what it means for the work.
  const detail =
    paused.reason === 'restart'
      ? 'Nothing is lost. The work is in its folders, and the agents carry on from there.'
      : paused.detail;
  return (
    <SectionCard
      icon={<Pause />}
      tone="warning"
      title={PAUSE_TITLES[paused.reason]}
      headingLevel={3}
      actions={
        <>
          {withoutTests ? (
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
            <Play /> {withoutTests ? 'Try again' : limit ? 'Go on anyway' : 'Resume'}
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

function ReadyItem({ run, act }: ItemProps): React.JSX.Element {
  const { finalCheck, landError, tasks } = run;
  const done = tasks.filter((task) => task.stage === 'done').length;
  const left = tasks.length - done;
  const failed = finalCheck.status === 'failed';
  const tests =
    finalCheck.status === 'passed'
      ? 'All tests pass on the merged work.'
      : failed
        ? 'The tests fail on the merged work. Tell the head, or land it as it is.'
        : 'No tests were run on the merged work.';
  return (
    <SectionCard
      icon={<Rocket />}
      tone={failed ? 'destructive' : 'primary'}
      title={
        left > 0
          ? `${done} of ${plural(tasks.length, 'task')} can land`
          : 'The work is ready to land'
      }
      description={`${tests} Landing puts it on the branch you are on. Nothing is pushed.`}
      headingLevel={3}
      actions={
        <Button type="button" size="sm" onClick={() => void act({ type: 'land' }, 'land the work')}>
          <Rocket /> {failed ? 'Land anyway' : 'Land the work'}
        </Button>
      }
    >
      {landError || failed ? (
        <p
          role={landError ? 'alert' : undefined}
          className="max-h-48 overflow-auto text-[12px] whitespace-pre-wrap break-words text-foreground/85"
        >
          {landError ?? finalCheck.detail}
        </p>
      ) : null}
    </SectionCard>
  );
}

const ITEMS: Record<InboxItem['kind'], (props: ItemProps) => React.JSX.Element | null> = {
  plan: PlanItem,
  question: QuestionItem,
  session: SessionItem,
  paused: PausedItem,
  ready: ReadyItem,
};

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
      {view.inbox.map((item) => {
        const Item = ITEMS[item.kind];
        return (
          <Item
            key={`${item.kind}-${item.id}`}
            run={view.state}
            item={item}
            act={act}
            onOpenTerminal={onOpenTerminal}
          />
        );
      })}
    </section>
  );
}
