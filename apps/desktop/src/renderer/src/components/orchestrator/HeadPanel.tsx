import { HEAD_SEAT, isRunOver, type OrchestrationState } from '@runova/core';
import type { OrchestratorFeedEvent } from '@shared/orchestratorTypes';
import { useEffect, useRef, useState } from 'react';
import { CliLogo } from '@/components/cliLogos';
import { Send } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import type { Act } from './RunInbox';
import { clock, seatStatus } from './runText';

/** Talking to the head, and what it and the others are saying while they work. */

interface Line {
  id: string;
  at: number;
  mine: boolean;
  by: string;
  text: string;
  /** Not taken in yet. */
  waiting?: boolean;
}

function conversation(run: OrchestrationState): Line[] {
  const { name } = run.team.head;
  const lines: Line[] = [];
  for (const message of run.messages) {
    lines.push({
      id: message.id,
      at: message.at,
      mine: true,
      by: 'You',
      text: message.text,
      waiting: !message.seen,
    });
    if (message.reply) {
      lines.push({
        id: `${message.id}-reply`,
        at: message.at,
        mine: false,
        by: name,
        text: message.reply,
      });
    }
  }
  // What the head decided for an agent, or asked the user, is part of the same talk.
  for (const question of run.questions) {
    if (!question.answer) continue;
    const { by, text, at } = question.answer;
    lines.push({
      id: question.id,
      at,
      mine: by === 'user',
      by: by === 'user' ? 'You' : name,
      text: `${question.fromName} asked: ${question.text}\n\n${text}`,
    });
  }
  return lines.sort((a, b) => a.at - b.at);
}

/** Who a line of the feed is about: the head, the test run, or a task's reviewer. */
function sourceName(run: OrchestrationState, source: string): string {
  if (source === HEAD_SEAT) return run.team.head.name;
  if (source === 'tests') return 'Tests';
  return source;
}

export function HeadPanel({
  run,
  feed,
  act,
}: {
  run: OrchestrationState;
  feed: readonly OrchestratorFeedEvent[];
  act: Act;
}): React.JSX.Element {
  const [text, setText] = useState('');
  const talk = useRef<HTMLDivElement>(null);
  const status = seatStatus(run, HEAD_SEAT);
  const lines = conversation(run);
  const over = isRunOver(run);
  const { head } = run.team;
  const recent = over ? [] : feed.slice(-6);

  // Only a new line of the talk moves it, not every word of the feed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls when a line is added
  useEffect(() => {
    // Its own box only. Scrolling a line into view would move the whole page with it.
    if (talk.current) talk.current.scrollTop = talk.current.scrollHeight;
  }, [lines.length]);

  const send = (): void => {
    const message = text.trim();
    if (!message) return;
    setText('');
    void act({ type: 'userMessage', text: message }, 'send that');
  };

  return (
    <section aria-label={`Talk to ${head.name}`} className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-2.5 pb-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-foreground/[0.06]">
          <CliLogo cliId={head.cliId} className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[13px] font-semibold">{head.name} leads</h3>
          <p
            role="status"
            className={cn(
              'truncate text-[11px]',
              status.live ? 'text-primary' : 'text-muted-foreground',
            )}
          >
            {over ? 'The run is over' : status.text}
          </p>
        </div>
      </header>

      <div ref={talk} className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
        {run.head.summary ? (
          <p className="text-[12.5px] leading-relaxed text-foreground/85">{run.head.summary}</p>
        ) : null}
        {lines.length > 0 ? (
          <ol aria-label="Messages" className="space-y-2.5">
            {lines.map((line) => (
              <li key={line.id} className={cn('flex flex-col', line.mine && 'items-end')}>
                <p
                  className={cn(
                    'max-w-[92%] rounded-2xl px-3 py-2 text-[12.5px] leading-snug whitespace-pre-wrap break-words',
                    line.mine
                      ? 'rounded-br-md bg-primary/12 text-foreground'
                      : 'rounded-bl-md bg-foreground/[0.06]',
                  )}
                >
                  {line.text}
                </p>
                <span className="mt-0.5 px-1 text-[10px] text-muted-foreground tabular-nums">
                  {line.by}, {clock(line.at)}
                  {line.waiting && !over ? `. ${head.name} reads it next` : ''}
                </span>
              </li>
            ))}
          </ol>
        ) : null}
      </div>

      {recent.length > 0 ? (
        <div
          aria-label="What is being said right now"
          className="mt-3 space-y-0.5 rounded-lg bg-foreground/[0.04] px-2.5 py-2 font-mono text-[10.5px] text-muted-foreground"
        >
          {recent.map((line, index) => (
            <p
              key={`${line.at}-${line.source}-${line.line}`}
              className={cn('truncate', index === recent.length - 1 && 'text-foreground')}
            >
              <span className="text-primary">{sourceName(run, line.source)}</span> {line.line}
            </p>
          ))}
        </div>
      ) : null}

      {over ? null : (
        <form
          className="mt-3 flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <Textarea
            aria-label={`Message to ${head.name}`}
            placeholder={`Tell ${head.name} something, such as a change of plan`}
            rows={2}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              send();
            }}
            className="min-h-0 resize-none text-[12.5px]"
          />
          <Button type="submit" size="icon" aria-label="Send" disabled={!text.trim()}>
            <Send />
          </Button>
        </form>
      )}
    </section>
  );
}
