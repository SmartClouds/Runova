import { REVIEW_SEVERITIES, type ReviewSeverity, SEVERITY_LABELS } from '@runova/core';
import type { RequestedReviewFinding } from '@shared/apiTypes';
import { useRef, useState } from 'react';
import { MarkdownMessage } from '@/components/askAi/MarkdownMessage';
import { Check, CircleCheck, Pencil, X } from '@/components/icons';
import { Chip, Notice, PillTabs } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import {
  type FindingDecision,
  type ReviewDraft,
  useReviewRequestsStore,
} from '@/stores/reviewRequestsStore';
import { bySeverity, SEVERITY_EDGE, SEVERITY_TONE } from './severity';

type SeverityFilter = 'all' | ReviewSeverity;

function where(finding: RequestedReviewFinding): string {
  return finding.line !== null ? `${finding.path}:${finding.line}` : finding.path;
}

function FindingCard({
  finding,
  decision,
  onDecide,
  onEdit,
  onMove,
}: {
  finding: RequestedReviewFinding;
  decision: FindingDecision;
  onDecide: (decision: FindingDecision) => void;
  onEdit: (patch: { title?: string; body?: string }) => void;
  /** Moves the keyboard focus to the next (1) or previous (-1) card. */
  onMove: (step: 1 | -1) => void;
}): React.JSX.Element {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(finding.title);
  const [body, setBody] = useState(finding.body);
  const valid = decision === 'valid';
  const dismissed = decision === 'dismissed';
  const toggle = (next: FindingDecision) => onDecide(decision === next ? 'pending' : next);

  function finishEditing(): void {
    onEdit({ title: title.trim() || finding.title, body });
    setEditing(false);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLElement>): void {
    if (editing || event.target !== event.currentTarget) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 'a' || key === 'v') toggle('valid');
    else if (key === 'd' || key === 'x') toggle('dismissed');
    else if (key === 'e') setEditing(true);
    else if (key === 'j' || event.key === 'ArrowDown') onMove(1);
    else if (key === 'k' || event.key === 'ArrowUp') onMove(-1);
    else return;
    event.preventDefault();
  }

  return (
    <article
      aria-label={`${SEVERITY_LABELS[finding.severity]}: ${finding.title}`}
      tabIndex={0}
      data-finding={finding.id}
      onKeyDown={onKeyDown}
      className={cn(
        'group relative overflow-hidden rounded-xl bg-card/70 pl-4 pr-3 py-3 outline-none ring-1 ring-inset ring-border/70 transition-[opacity,box-shadow,background-color] focus-visible:ring-2 focus-visible:ring-ring/70',
        valid && 'bg-success/[0.06] ring-success/40',
        dismissed && 'opacity-55 hover:opacity-80',
      )}
    >
      <span
        aria-hidden
        className={cn('absolute inset-y-0 left-0 w-1', SEVERITY_EDGE[finding.severity])}
      />
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Chip tone={SEVERITY_TONE[finding.severity]}>{SEVERITY_LABELS[finding.severity]}</Chip>
            {editing ? (
              <Input
                aria-label="Title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                className="h-7 min-w-0 flex-1 text-[13px]"
              />
            ) : (
              <h4
                className={cn(
                  'min-w-0 text-[13px] font-semibold leading-snug',
                  dismissed && 'line-through decoration-muted-foreground/50',
                )}
              >
                {finding.title}
              </h4>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="max-w-full truncate font-mono">{where(finding)}</span>
            <SimpleTooltip
              label={
                finding.onDiff
                  ? 'Posted as a comment on this line of the diff'
                  : 'GitHub only takes comments on lines the diff shows, so this one goes in the review text'
              }
            >
              <span
                className={cn(
                  'rounded-full px-1.5 py-px text-[10px] font-medium',
                  finding.onDiff
                    ? 'bg-primary/10 text-primary'
                    : 'bg-foreground/[0.06] text-muted-foreground',
                )}
              >
                {finding.onDiff ? 'Inline' : 'In summary'}
              </span>
            </SimpleTooltip>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {editing ? (
            <Button size="sm" variant="soft" onClick={finishEditing}>
              <Check className="h-3.5 w-3.5" /> Done
            </Button>
          ) : (
            <>
              <SimpleTooltip label="Edit (E)">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Edit"
                  className="opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
                  onClick={() => setEditing(true)}
                >
                  <Pencil />
                </Button>
              </SimpleTooltip>
              <Button
                size="sm"
                variant="ghost"
                aria-pressed={dismissed}
                onClick={() => toggle('dismissed')}
                className={cn(
                  'h-7 gap-1 px-2 text-[12px] text-muted-foreground',
                  dismissed && 'bg-foreground/[0.08] text-foreground',
                )}
              >
                <X className="h-3.5 w-3.5" />
                Dismiss
              </Button>
              <Button
                size="sm"
                variant={valid ? 'default' : 'soft'}
                aria-pressed={valid}
                onClick={() => toggle('valid')}
                className={cn(
                  'h-7 gap-1 px-2.5 text-[12px]',
                  valid && 'bg-success text-success-foreground hover:bg-success/90',
                )}
              >
                <Check className="h-3.5 w-3.5" />
                Valid
              </Button>
            </>
          )}
        </div>
      </div>
      {editing ? (
        <Textarea
          aria-label="Comment"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) finishEditing();
          }}
          className="mt-2 min-h-[7rem] resize-y p-2.5 text-[12px] leading-relaxed"
        />
      ) : finding.body && finding.body !== finding.title ? (
        <MarkdownMessage
          content={finding.body}
          className="mt-2 text-[12.5px] leading-relaxed text-foreground/85"
        />
      ) : null}
    </article>
  );
}

/**
 * The AI's findings, for the user to triage: each one marked valid (it goes to GitHub) or
 * dismissed, and edited on the way. The worst come first, and the keyboard can do all of it.
 */
export function FindingsBoard({ reviewId }: { reviewId: string }): React.JSX.Element | null {
  const draft: ReviewDraft | undefined = useReviewRequestsStore((state) => state.drafts[reviewId]);
  const actions = useReviewRequestsStore.getState();
  const [filter, setFilter] = useState<SeverityFilter>('all');
  const listRef = useRef<HTMLDivElement>(null);
  if (!draft) return null;

  const sorted = bySeverity(draft.findings);
  const shown = filter === 'all' ? sorted : sorted.filter((item) => item.severity === filter);
  const count = (decision: FindingDecision) =>
    draft.findings.filter((item) => draft.decisions[item.id] === decision).length;
  const valid = count('valid');
  const dismissed = count('dismissed');
  const severityItems = [
    { value: 'all' as const, label: 'All', count: draft.findings.length },
    ...REVIEW_SEVERITIES.flatMap((severity) => {
      const total = draft.findings.filter((item) => item.severity === severity).length;
      return total > 0 ? [{ value: severity, label: SEVERITY_LABELS[severity], count: total }] : [];
    }),
  ];

  function move(id: string, step: 1 | -1): void {
    const cards = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-finding]') ?? [])];
    const index = cards.findIndex((card) => card.dataset.finding === id);
    cards[index + step]?.focus();
  }

  return (
    <div className="space-y-4">
      <label className="block space-y-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          Summary
        </span>
        <Textarea
          aria-label="Review summary"
          value={draft.summary}
          placeholder="A line or two for the author about the review as a whole"
          onChange={(event) => actions.setSummary(reviewId, event.target.value)}
          className="min-h-[4.5rem] resize-y p-3 text-[13px] leading-relaxed"
        />
      </label>

      {draft.unstructured ? (
        <Notice tone="primary" className="text-[12px]">
          The CLI answered in prose, so there are no findings to pick from. Edit the summary above
          and post it as the review.
        </Notice>
      ) : draft.findings.length === 0 ? (
        <div className="flex items-center gap-3 rounded-xl bg-success/[0.07] px-4 py-3 ring-1 ring-inset ring-success/25">
          <CircleCheck className="h-5 w-5 shrink-0 text-success" />
          <div className="min-w-0">
            <p className="text-[13px] font-semibold">No findings</p>
            <p className="text-[12px] text-muted-foreground">
              The CLI found nothing worth changing. You can approve, or add your own words above.
            </p>
          </div>
        </div>
      ) : (
        <section aria-label="Findings" className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <PillTabs
              id="review-severity"
              label="Severity"
              kind="toggle"
              size="xs"
              items={severityItems}
              value={filter}
              onChange={setFilter}
            />
            <span className="text-[11px] text-muted-foreground">
              {valid} valid · {dismissed} dismissed
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto h-7 text-[12px]"
              onClick={() => actions.decideAll(reviewId, 'valid')}
            >
              <Check className="h-3.5 w-3.5" /> Mark all valid
            </Button>
          </div>
          <div ref={listRef} className="space-y-2">
            {shown.map((item) => (
              <FindingCard
                key={item.id}
                finding={item}
                decision={draft.decisions[item.id] ?? 'pending'}
                onDecide={(decision) => actions.decide(reviewId, item.id, decision)}
                onEdit={(patch) => actions.editFinding(reviewId, item.id, patch)}
                onMove={(step) => move(item.id, step)}
              />
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground/80">
            Keys on a focused finding: <kbd className="font-mono">A</kbd> valid,{' '}
            <kbd className="font-mono">D</kbd> dismiss, <kbd className="font-mono">E</kbd> edit,{' '}
            <kbd className="font-mono">J</kbd>/<kbd className="font-mono">K</kbd> next and previous.
          </p>
        </section>
      )}
    </div>
  );
}
