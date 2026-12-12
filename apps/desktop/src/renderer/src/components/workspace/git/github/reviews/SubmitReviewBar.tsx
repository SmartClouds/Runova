import type { Project } from '@runova/core';
import { planPullRequestReview, type ReviewFinding } from '@runova/core';
import type { PullRequestReviewEvent, RequestedReviewFinding } from '@shared/apiTypes';
import { useState } from 'react';
import { toast } from 'sonner';
import { MarkdownMessage } from '@/components/askAi/MarkdownMessage';
import { ForgeIcon } from '@/components/forge/ForgeIcon';
import { useForge } from '@/components/forge/ForgeProvider';
import { Eye, Send, Spinner } from '@/components/icons';
import { Notice, PillTabs } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useReviewRequestsStore, validFindings } from '@/stores/reviewRequestsStore';
import { useSubmitReview } from '../useGithubHub';

const EVENTS: { value: PullRequestReviewEvent; label: string }[] = [
  { value: 'COMMENT', label: 'Comment' },
  { value: 'REQUEST_CHANGES', label: 'Request changes' },
  { value: 'APPROVE', label: 'Approve' },
];

const EVENT_HINT: Record<PullRequestReviewEvent, string> = {
  COMMENT: 'Feedback without a verdict.',
  REQUEST_CHANGES: 'The author has to address it before merging.',
  APPROVE: 'Approves it, with any notes you keep.',
};

/** The finding without the pane's own flag, as the main process takes it. */
function plain({ onDiff: _onDiff, ...finding }: RequestedReviewFinding): ReviewFinding {
  return finding;
}

function ReviewPreview({
  open,
  onOpenChange,
  summary,
  findings,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  summary: string;
  findings: RequestedReviewFinding[];
}): React.JSX.Element {
  const { words } = useForge();
  const byId = new Map(findings.map((finding) => [finding.id, finding]));
  const plan = planPullRequestReview({
    summary,
    findings: findings.map(plain),
    canComment: (finding) => byId.get(finding.id)?.onDiff ?? false,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[80vh] max-w-2xl flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>Review preview</DialogTitle>
          <DialogDescription>
            What the author will see on {words.name}. Line comments are pinned to the commit the AI
            read.
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1">
          <section className="rounded-xl bg-foreground/[0.03] p-4 ring-1 ring-inset ring-border/60">
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Review text
            </h3>
            {plan.body.trim() ? (
              <MarkdownMessage content={plan.body} className="text-[13px]" />
            ) : (
              <p className="text-[13px] text-muted-foreground">No text, only the verdict.</p>
            )}
          </section>
          {plan.comments.length > 0 ? (
            <section className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Line comments
              </h3>
              {plan.comments.map((comment) => (
                <div
                  key={`${comment.path}:${comment.line}:${comment.body.slice(0, 20)}`}
                  className="rounded-xl ring-1 ring-inset ring-border/60"
                >
                  <p className="border-b border-border/50 px-3 py-1.5 font-mono text-[11px] text-muted-foreground">
                    {comment.path}:{comment.line}
                  </p>
                  <MarkdownMessage content={comment.body} className="px-3 py-2 text-[13px]" />
                </div>
              ))}
            </section>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The foot of the review pane: what will go to GitHub, the verdict, a preview, and the button
 * that posts it as one review on the coworker's pull request.
 */
export function SubmitReviewBar({
  project,
  repo,
  number,
  reviewId,
}: {
  project: Project;
  repo: string;
  number: number;
  reviewId: string;
}): React.JSX.Element | null {
  const { words, kind } = useForge();
  const draft = useReviewRequestsStore((state) => state.drafts[reviewId]);
  const submit = useSubmitReview(project.id);
  const [error, setError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  if (!draft || draft.phase !== 'ready') return null;

  const valid = validFindings(draft);
  const inline = valid.filter((finding) => finding.onDiff).length;
  const undecided = draft.findings.filter(
    (finding) => (draft.decisions[finding.id] ?? 'pending') === 'pending',
  ).length;
  const hasText = !!draft.summary.trim();
  const canPost = draft.event === 'APPROVE' || hasText || valid.length > 0;
  const posting = submit.isPending;

  async function post(): Promise<void> {
    if (!draft) return;
    setError(null);
    const result = await submit.mutateAsync({
      repo,
      number,
      commitId: draft.commitId,
      event: draft.event,
      summary: draft.summary,
      findings: valid.map(plain),
    });
    if (!result.ok) {
      setError(result.error ?? `${words.name} did not take the review.`);
      return;
    }
    useReviewRequestsStore.getState().posted(reviewId, {
      url: result.url ?? (kind === 'github' ? `https://github.com/${repo}/pull/${number}` : ''),
      inlineComments: result.inlineComments ?? 0,
      folded: result.folded ?? false,
      note: result.note,
    });
    toast.success(`Review posted on ${words.sigil}${number}`, {
      description: result.folded
        ? `${words.name} could not place the line comments, so every finding is in the review text.`
        : result.note,
    });
  }

  return (
    <footer className="shrink-0 space-y-2.5 bg-background/80 px-5 py-3 shadow-[inset_0_1px_0_hsl(var(--border)/0.6)] backdrop-blur">
      {error ? (
        <Notice tone="destructive" className="text-[12px]">
          {error}
        </Notice>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 leading-tight">
          <p className="text-[13px] font-semibold">
            <span className={cn(valid.length > 0 ? 'text-success' : 'text-muted-foreground')}>
              {valid.length} valid
            </span>
          </p>
          <p className="text-[11px] text-muted-foreground">
            {valid.length > 0
              ? `${inline} inline · ${valid.length - inline} in summary`
              : 'Mark findings valid to send them'}
          </p>
          {undecided > 0 ? (
            <p className="text-[11px] text-warning">{undecided} undecided left out</p>
          ) : null}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="flex flex-col items-end gap-0.5">
            <PillTabs
              id="review-event"
              label="Verdict"
              kind="toggle"
              size="xs"
              items={EVENTS}
              value={draft.event}
              onChange={(event) => useReviewRequestsStore.getState().setEvent(reviewId, event)}
            />
            <span className="pr-2 text-[10.5px] text-muted-foreground">
              {EVENT_HINT[draft.event]}
            </span>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setPreviewing(true)}>
            <Eye className="h-3.5 w-3.5" /> Preview
          </Button>
          <Button
            size="sm"
            disabled={!canPost || posting}
            onClick={() => void post()}
            className={cn(
              draft.event === 'REQUEST_CHANGES' &&
                'bg-warning text-warning-foreground hover:bg-warning/90',
              draft.event === 'APPROVE' && 'bg-success text-success-foreground hover:bg-success/90',
            )}
          >
            {posting ? (
              <Spinner className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            {posting ? 'Posting…' : 'Post review'}
            <ForgeIcon kind={kind} plain className="h-3.5 w-3.5 opacity-70" />
          </Button>
        </div>
      </div>
      <ReviewPreview
        open={previewing}
        onOpenChange={setPreviewing}
        summary={draft.summary}
        findings={valid}
      />
    </footer>
  );
}
