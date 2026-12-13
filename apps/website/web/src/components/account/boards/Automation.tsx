import { ArrowLeft, Check, History, Pencil, Plus, Trash2, TriangleAlert, Zap } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { toast } from '@/components/ui/toast';
import {
  type BoardPageOf,
  type BoardProblem,
  type BoardRule,
  type BoardRuleRun,
  problemText,
  readyRules,
  ruleText,
  transport,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppCheckbox } from '../fields';
import { dateTime, EmptyState, LoadFailure, relativeTime, Shimmer } from '../ui';
import { useConfirm } from './Confirm';
import { useBoard } from './context';
import { IconButton } from './parts';
import { here, type RuleDraft, RuleEditor } from './RuleEditor';

type At = { at: 'list' } | { at: 'edit'; draft: RuleDraft } | { at: 'runs'; rule: BoardRule };

const RUNS = 25;

/** The last times a rule ran, and what stopped it. */
function Runs({ rule, onCard }: { rule: BoardRule; onCard: (id: number) => void }) {
  const [page, setPage] = useState<BoardPageOf<BoardRuleRun> | null>(null);
  const [problem, setProblem] = useState<BoardProblem | null>(null);
  const read = useCallback(
    async (number: number) => {
      const answer = await transport.request<BoardPageOf<BoardRuleRun>>(
        `/board-rules/${rule.id}/runs?page=${number}&pageSize=${RUNS}`,
      );
      if (!answer.ok) {
        setProblem(answer.problem);
        return;
      }
      setProblem(null);
      setPage((before) => ({
        ...answer.value,
        items:
          number === 1 ? answer.value.items : [...(before?.items ?? []), ...answer.value.items],
      }));
    },
    [rule.id],
  );
  useEffect(() => void read(1), [read]);
  if (problem && !page) return <LoadFailure problem={problem} retry={() => void read(1)} />;
  if (!page) return <Shimmer lines={4} />;
  if (page.items.length === 0)
    return (
      <EmptyState icon={<History />} title="It has not run yet">
        Every run of the last 30 days is listed here.
      </EmptyState>
    );
  return (
    <>
      <ol className="divide-y divide-foreground/[0.07]">
        {page.items.map((run) => (
          <li key={run.id} className="flex items-start gap-3 py-2.5 text-sm">
            <span
              aria-hidden
              className={cn(
                'mt-0.5 grid size-5 shrink-0 place-items-center rounded-full',
                run.problem ? 'bg-warning/16 text-warning' : 'bg-success/15 text-success',
              )}
            >
              {run.problem ? (
                <TriangleAlert className="size-3" />
              ) : (
                <Check className="size-3" strokeWidth={3} />
              )}
            </span>
            <div className="min-w-0 flex-1">
              {run.cardId !== null && run.cardTitle ? (
                <button
                  type="button"
                  className="max-w-full truncate text-left font-medium transition-colors hover:text-primary"
                  onClick={() => onCard(run.cardId as number)}
                >
                  {run.cardTitle}
                </button>
              ) : (
                <p className="font-medium">
                  {run.cards} card{run.cards === 1 ? '' : 's'}
                </p>
              )}
              {run.problem && <p className="text-warning text-xs leading-relaxed">{run.problem}</p>}
              <p className="text-muted-foreground text-xs">
                {run.actorName ? `After ${run.actorName}, ` : ''}
                {dateTime(run.at)}
              </p>
            </div>
          </li>
        ))}
      </ol>
      {page.page < page.totalPages && (
        <Button size="sm" variant="ghost" onClick={() => void read(page.page + 1)}>
          Show more
        </Button>
      )}
    </>
  );
}

/** What the board does by itself. */
export default function Automation({ onClose }: { onClose: () => void }) {
  const { content, manageable, openCard } = useBoard();
  const { board } = content;
  const editable = manageable && board.closedAt === null;
  const [rules, setRules] = useState<BoardRule[] | null>(null);
  const [problem, setProblem] = useState<BoardProblem | null>(null);
  const [at, setAt] = useState<At>({ at: 'list' });
  const { ask, dialog } = useConfirm();

  const read = useCallback(async () => {
    const answer = await transport.request<{ items: BoardRule[] }>(`/boards/${board.id}/rules`);
    if (answer.ok) setRules(answer.value.items);
    setProblem(answer.ok ? null : answer.problem);
  }, [board.id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: someone else can have changed them by a later revision
  useEffect(() => void read(), [read, board.revision]);

  const put = (rule: BoardRule) =>
    setRules((before) => {
      const others = before ?? [];
      return others.some((each) => each.id === rule.id)
        ? others.map((each) => (each.id === rule.id ? rule : each))
        : [...others, rule];
    });
  const turn = async (rule: BoardRule, enabled: boolean) => {
    put({ ...rule, enabled });
    const answer = await transport.request<BoardRule>(`/board-rules/${rule.id}`, {
      method: 'PATCH',
      body: { enabled },
    });
    if (answer.ok) put(answer.value);
    else {
      put(rule);
      toast(problemText(answer.problem), { tone: 'problem' });
    }
  };
  const remove = async (rule: BoardRule) => {
    const yes = await ask({
      title: `Delete "${rule.name}"?`,
      text: 'What it has done stays as it is. To stop it only for a while, turn it off.',
      confirm: 'Delete the rule',
      danger: true,
    });
    if (!yes) return;
    const answer = await transport.request(`/board-rules/${rule.id}`, { method: 'DELETE' });
    if (answer.ok) setRules((before) => before?.filter((each) => each.id !== rule.id) ?? null);
    else toast(problemText(answer.problem), { tone: 'problem' });
  };
  const ready = readyRules(content, here());
  const blank = (): RuleDraft => ({
    rule: null,
    name: '',
    start: { trigger: { type: 'card-added' }, conditions: [], actions: [{ type: 'complete' }] },
  });
  const title = {
    list: 'Automation',
    edit: at.at === 'edit' && at.draft.rule ? 'Change the rule' : 'New rule',
    runs: at.at === 'runs' ? `What "${at.rule.name}" did` : '',
  }[at.at];

  const suggestions = (
    <div>
      <h3 className="mb-2.5 font-sans font-semibold text-sm tracking-normal">Ready-made rules</h3>
      <ul className="grid gap-2 sm:grid-cols-2">
        {ready.map(({ name, rule }) => (
          <li key={name}>
            <button
              type="button"
              onClick={() => setAt({ at: 'edit', draft: { rule: null, name, start: rule } })}
              className="flex h-full w-full flex-col items-start rounded-inner bg-foreground/[0.04] p-3 text-left ring-1 ring-foreground/[0.08] ring-inset transition-[box-shadow,background-color] duration-[120ms] hover:bg-foreground/[0.07] hover:ring-foreground/25"
            >
              <span className="block font-medium text-sm">{name}</span>
              <span className="mt-1 block text-muted-foreground text-xs leading-relaxed">
                {ruleText(rule, content)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        side="page"
        className="max-w-3xl"
        // What was written is not lost to a click beside it.
        onInteractOutside={(event) => at.at === 'edit' && event.preventDefault()}
      >
        <div className="flex items-center gap-2 border-foreground/[0.07] border-b py-3 pr-3 pl-4 sm:pl-6">
          {at.at !== 'list' && (
            <IconButton
              label="Back to the rules"
              className="-ml-2"
              onClick={() => setAt({ at: 'list' })}
            >
              <ArrowLeft />
            </IconButton>
          )}
          <DialogTitle className="min-w-0 flex-1 truncate">{title}</DialogTitle>
          {at.at === 'list' && editable && (
            <Button size="sm" onClick={() => setAt({ at: 'edit', draft: blank() })}>
              <Plus aria-hidden />
              New rule
            </Button>
          )}
          <DialogClose />
        </div>
        {at.at === 'edit' ? (
          <RuleEditor
            draft={at.draft}
            onDone={(saved) => {
              if (saved) {
                put(saved);
                toast(`"${saved.name}" is ${saved.enabled ? 'on' : 'saved, and off'}.`);
              }
              setAt({ at: 'list' });
            }}
          />
        ) : (
          <div className="board-scroll min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
            {at.at === 'runs' ? (
              <Runs
                rule={at.rule}
                onCard={(id) => {
                  onClose();
                  openCard(id);
                }}
              />
            ) : problem && !rules ? (
              <LoadFailure problem={problem} retry={() => void read()} />
            ) : !rules ? (
              <Shimmer lines={4} />
            ) : rules.length === 0 ? (
              <div className="space-y-6">
                <EmptyState icon={<Zap />} title="This board does nothing by itself yet">
                  {editable
                    ? 'A rule takes over what is done by hand again and again: moving, marking, reminding. Start with one of these, or make your own.'
                    : 'Whoever manages the board can give it rules.'}
                </EmptyState>
                {editable && suggestions}
              </div>
            ) : (
              <div className="space-y-7">
                <ul aria-label="Rules" className="space-y-2">
                  {rules.map((rule) => (
                    <li
                      key={rule.id}
                      className="flex items-start gap-3 rounded-inner bg-foreground/[0.04] p-3 ring-1 ring-foreground/[0.07] ring-inset"
                    >
                      {editable ? (
                        <AppCheckbox
                          aria-label={`${rule.name} is on`}
                          className="mt-0.5"
                          checked={rule.enabled}
                          onChange={(event) => void turn(rule, event.target.checked)}
                        />
                      ) : (
                        <Zap
                          className={cn(
                            'mt-0.5 size-4 shrink-0',
                            rule.enabled ? 'text-primary' : 'text-muted-foreground',
                          )}
                          aria-hidden
                        />
                      )}
                      <div className={cn('min-w-0 flex-1', !rule.enabled && 'opacity-60')}>
                        <p className="break-words font-medium text-sm">{rule.name}</p>
                        <p className="mt-0.5 break-words text-muted-foreground text-sm leading-relaxed">
                          {ruleText(rule, content)}
                        </p>
                        {rule.problem && (
                          <p className="mt-1.5 flex items-start gap-1.5 text-warning text-xs leading-relaxed">
                            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                            {rule.problem} It does nothing until that is changed.
                          </p>
                        )}
                        <p className="mt-1.5 text-muted-foreground text-xs">
                          {rule.enabled
                            ? rule.nextRunAt
                              ? `Next ${dateTime(rule.nextRunAt)}. `
                              : ''
                            : 'Off. '}
                          {rule.runCount === 0
                            ? 'Has not run yet'
                            : `Ran ${rule.runCount} time${rule.runCount === 1 ? '' : 's'}${rule.lastRunAt ? `, last ${relativeTime(rule.lastRunAt)}` : ''}`}
                        </p>
                      </div>
                      <div className="flex shrink-0 text-muted-foreground max-sm:flex-col">
                        <IconButton
                          label={`What ${rule.name} did`}
                          className="hover:text-foreground"
                          onClick={() => setAt({ at: 'runs', rule })}
                        >
                          <History />
                        </IconButton>
                        {editable && (
                          <>
                            <IconButton
                              label={`Change ${rule.name}`}
                              className="hover:text-foreground"
                              onClick={() =>
                                setAt({
                                  at: 'edit',
                                  draft: {
                                    rule,
                                    name: rule.name,
                                    start: {
                                      trigger: rule.trigger,
                                      conditions: rule.conditions,
                                      actions: rule.actions,
                                    },
                                  },
                                })
                              }
                            >
                              <Pencil />
                            </IconButton>
                            <IconButton
                              label={`Delete ${rule.name}`}
                              className="hover:text-destructive"
                              onClick={() => void remove(rule)}
                            >
                              <Trash2 />
                            </IconButton>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
                {editable && suggestions}
              </div>
            )}
          </div>
        )}
        {dialog}
      </DialogContent>
    </Dialog>
  );
}
