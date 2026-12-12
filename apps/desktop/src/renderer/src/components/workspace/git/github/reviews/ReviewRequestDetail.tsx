import type { Project } from '@runova/core';
import { repoKeyLabel } from '@runova/core';
import type { GithubReviewPullRequest, GithubReviewRequestItem } from '@shared/apiTypes';
import { useEffect, useState } from 'react';
import { MarkdownMessage } from '@/components/askAi/MarkdownMessage';
import { useForge } from '@/components/forge/ForgeProvider';
import {
  ChevronDown,
  CircleCheck,
  ExternalLink,
  FileCode,
  GitCommit,
  RotateCw,
  Sparkles,
  Spinner,
  StopCircle,
  TriangleAlert,
} from '@/components/icons';
import { Chip, type ChipTone, Notice } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { timeAgo } from '@/lib/time';
import { cn } from '@/lib/utils';
import { type ReviewDraft, reviewKey, useReviewRequestsStore } from '@/stores/reviewRequestsStore';
import { plural } from '../format';
import { PersonAvatar } from '../parts';
import { useReviewPullRequest } from '../useGithubHub';
import { FindingsBoard } from './FindingsBoard';
import { RequestedReviewSetupDialog } from './RequestedReviewSetupDialog';
import { SubmitReviewBar } from './SubmitReviewBar';

const CHECKS: Record<NonNullable<GithubReviewPullRequest['checks']>, [string, ChipTone]> = {
  passing: ['Checks passing', 'success'],
  failing: ['Checks failing', 'destructive'],
  pending: ['Checks running', 'warning'],
};

const CHANGE_MARK: Record<GithubReviewPullRequest['files'][number]['changeType'], string> = {
  ADDED: 'A',
  DELETED: 'D',
  MODIFIED: 'M',
  RENAMED: 'R',
  COPIED: 'C',
  CHANGED: 'M',
};

const VIEWER_REVIEW: Record<string, string> = {
  APPROVED: 'You approved',
  CHANGES_REQUESTED: 'You asked for changes',
  COMMENTED: 'You commented',
  DISMISSED: 'Your review was dismissed',
  PENDING: 'Your review is pending',
};

function elapsed(since: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - since) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function Description({ body }: { body: string }): React.JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const long = body.length > 600 || body.split('\n').length > 12;
  if (!body.trim()) {
    return <p className="text-[12px] italic text-muted-foreground">No description.</p>;
  }
  return (
    <div className="relative">
      <div className={cn(!expanded && long && 'max-h-44 overflow-hidden')}>
        <MarkdownMessage
          content={body}
          className="text-[13px] leading-relaxed text-foreground/90"
        />
      </div>
      {long ? (
        <>
          {!expanded ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-7 h-12 bg-gradient-to-t from-card to-transparent" />
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 h-6 px-2 text-[12px]"
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? 'Show less' : 'Show more'}
          </Button>
        </>
      ) : null}
    </div>
  );
}

function FilesList({ pr }: { pr: GithubReviewPullRequest }): React.JSX.Element {
  const { words } = useForge();
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 rounded-lg px-1 py-1 text-left text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronDown className={cn('h-3 w-3 transition-transform', !open && '-rotate-90')} />
        Files changed
        <span className="tabular-nums text-muted-foreground/80">{pr.changedFiles}</span>
      </button>
      {open ? (
        <ul className="mt-1 space-y-px rounded-lg bg-foreground/[0.03] p-1.5">
          {pr.files.map((file) => (
            <li
              key={file.path}
              className="flex items-center gap-2 rounded-md px-2 py-1 text-[12px]"
            >
              <span
                aria-hidden
                className="w-3 shrink-0 text-center font-mono text-[10px] text-muted-foreground"
              >
                {CHANGE_MARK[file.changeType]}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono">{file.path}</span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-success">
                +{file.additions}
              </span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-destructive">
                −{file.deletions}
              </span>
            </li>
          ))}
          {pr.changedFiles > pr.files.length ? (
            <li className="px-2 py-1 text-[11px] text-muted-foreground">
              And {pr.changedFiles - pr.files.length} more on {words.name}.
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

/** Before any review: what the AI review does, and the button that starts it. */
function ReviewCallToAction({
  onStart,
  disabled,
}: {
  onStart: () => void;
  disabled: boolean;
}): React.JSX.Element {
  const { words } = useForge();
  return (
    <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-primary/[0.12] via-primary/[0.04] to-transparent p-5 ring-1 ring-inset ring-primary/20">
      <div className="flex items-start gap-4">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary shadow-[0_0_28px_-8px_hsl(var(--primary)/0.9)]">
          <Sparkles className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[14px] font-semibold">Review it with AI</h3>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">
            An agent CLI reads the diff without changing anything and lists what it finds. You mark
            the valid ones, edit them if you like, and post them as one review with line comments.
          </p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pl-14">
        <ol className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-muted-foreground">
          {['AI finds issues', 'You keep the valid ones', `Post to ${words.name}`].map(
            (label, index) => (
              <li key={label} className="flex items-center gap-1.5 whitespace-nowrap">
                {index > 0 ? (
                  <span aria-hidden className="text-muted-foreground/40">
                    ›
                  </span>
                ) : null}
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-primary/15 text-[10px] font-semibold text-primary">
                  {index + 1}
                </span>
                {label}
              </li>
            ),
          )}
        </ol>
        <Button onClick={onStart} disabled={disabled} className="shrink-0">
          <Sparkles className="h-4 w-4" /> Review with AI
        </Button>
      </div>
    </div>
  );
}

function RunningCard({
  draft,
  onStop,
}: {
  draft: ReviewDraft;
  onStop: () => void;
}): React.JSX.Element {
  const { words } = useForge();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="space-y-3" aria-busy>
      <div className="flex items-center gap-3 rounded-2xl bg-primary/[0.06] px-4 py-3 ring-1 ring-inset ring-primary/20">
        <Spinner className="h-4 w-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium">
            {draft.cliName ?? 'The CLI'} is reading the diff
          </p>
          <p className="text-[11.5px] text-muted-foreground">
            Nothing is changed. You can pick another {words.change} meanwhile; this one keeps going.
          </p>
        </div>
        <span className="font-mono text-[12px] tabular-nums text-muted-foreground">
          {elapsed(draft.startedAt, now)}
        </span>
        <Button variant="ghost" size="sm" onClick={onStop}>
          <StopCircle className="h-3.5 w-3.5" /> Stop review
        </Button>
      </div>
      {[0, 1, 2].map((index) => (
        <div key={index} className="space-y-2 rounded-xl p-3 ring-1 ring-inset ring-border/50">
          <div className="flex items-center gap-2">
            <Skeleton className="h-5 w-14 rounded-full" />
            <Skeleton className="h-4 rounded" style={{ width: `${55 - index * 10}%` }} />
          </div>
          <Skeleton className="h-3 w-1/3 rounded" />
          <Skeleton className="h-3 w-4/5 rounded" />
        </div>
      ))}
    </div>
  );
}

function PostedCard({
  draft,
  onAgain,
}: {
  draft: ReviewDraft;
  onAgain: () => void;
}): React.JSX.Element {
  const { words } = useForge();
  const inline = draft.inlineComments ?? 0;
  return (
    <div className="rounded-2xl bg-success/[0.07] p-5 ring-1 ring-inset ring-success/25">
      <div className="flex items-start gap-4">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-success/15 text-success">
          <CircleCheck className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[14px] font-semibold">Review posted</h3>
          <p className="mt-1 text-[12.5px] text-muted-foreground">
            {inline > 0
              ? `${plural(inline, 'line comment')} and the summary are on the ${words.change}.`
              : `The review is on the ${words.change}.`}
            {draft.folded
              ? ` ${words.name} could not place the line comments on this commit, so every finding is in the review text.`
              : ''}
            {draft.note ? ` ${draft.note}` : ''}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() =>
                draft.postedUrl && void window.runova.shell.openExternal(draft.postedUrl)
              }
            >
              <ExternalLink className="h-3.5 w-3.5" /> View on {words.name}
            </Button>
            <Button size="sm" variant="ghost" onClick={onAgain}>
              <RotateCw className="h-3.5 w-3.5" /> Review again
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * One review request beside the list: the pull request at a glance, and its AI review from the
 * first click to the posted review.
 */
export function ReviewRequestDetail({
  project,
  item,
}: {
  project: Project;
  item: GithubReviewRequestItem;
}): React.JSX.Element {
  const { words } = useForge();
  const query = useReviewPullRequest(project.id, item.repo, item.number);
  const pr = query.data?.ok ? (query.data.data ?? null) : null;
  const key = reviewKey(item.repo, item.number);
  const draft = useReviewRequestsStore((state) => state.drafts[key]);
  const [settingUp, setSettingUp] = useState(false);
  const store = useReviewRequestsStore.getState();
  const checks = pr?.checks ? CHECKS[pr.checks] : null;
  const viewerReview = pr?.viewerReview ? VIEWER_REVIEW[pr.viewerReview.state] : null;

  return (
    <section aria-label={item.title} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
        <header className="space-y-3">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-[17px] font-semibold leading-snug tracking-tight">
                {item.title}
              </h2>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted-foreground">
                {item.author ? (
                  <span className="flex items-center gap-1.5">
                    <PersonAvatar login={item.author} size="xs" />
                    <span className="font-medium text-foreground/90">{item.author}</span>
                  </span>
                ) : null}
                <span className="font-mono">
                  {repoKeyLabel(item.repo)}
                  {words.sigil}
                  {item.number}
                </span>
                <span aria-hidden>·</span>
                <span className="flex min-w-0 items-center gap-1 font-mono text-[11.5px]">
                  <span className="max-w-56 truncate rounded bg-primary/10 px-1.5 py-px text-primary">
                    {item.headRefName}
                  </span>
                  <span aria-hidden>→</span>
                  <span className="max-w-40 truncate rounded bg-foreground/[0.06] px-1.5 py-px">
                    {item.baseRefName}
                  </span>
                </span>
              </div>
            </div>
            <SimpleTooltip label={`Open on ${words.name}`}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Open ${words.sigil}${item.number} on ${words.name}`}
                onClick={() => void window.runova.shell.openExternal(item.url)}
              >
                <ExternalLink />
              </Button>
            </SimpleTooltip>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {pr ? (
              <>
                <Chip>
                  <FileCode />
                  {plural(pr.changedFiles, 'file')}
                </Chip>
                <Chip className="font-mono tabular-nums">
                  <span className="text-success">+{pr.additions}</span>
                  <span className="text-destructive">−{pr.deletions}</span>
                </Chip>
                <Chip>
                  <GitCommit />
                  {plural(pr.commits, 'commit')}
                </Chip>
                {checks ? (
                  <Chip tone={checks[1]} dot>
                    {checks[0]}
                  </Chip>
                ) : null}
                {pr.isDraft ? <Chip>Draft</Chip> : null}
                {viewerReview && pr.viewerReview ? (
                  <Chip tone="primary">
                    {viewerReview}
                    {pr.viewerReview.submittedAt ? ` ${timeAgo(pr.viewerReview.submittedAt)}` : ''}
                  </Chip>
                ) : null}
              </>
            ) : query.isPending ? (
              <>
                <Skeleton className="h-5 w-16 rounded-full" />
                <Skeleton className="h-5 w-20 rounded-full" />
                <Skeleton className="h-5 w-24 rounded-full" />
              </>
            ) : null}
          </div>
        </header>

        {pr ? (
          <div className="space-y-2 rounded-xl bg-card/60 p-4 ring-1 ring-inset ring-border/60">
            <Description body={pr.body} />
            <FilesList pr={pr} />
          </div>
        ) : query.isPending ? (
          <div className="space-y-2 rounded-xl p-4 ring-1 ring-inset ring-border/50">
            <Skeleton className="h-3.5 w-3/4 rounded" />
            <Skeleton className="h-3.5 w-1/2 rounded" />
          </div>
        ) : (
          <Notice tone="warning" className="text-[12px]">
            {query.data?.error ?? `Could not read the ${words.change} from ${words.name}.`}
          </Notice>
        )}

        {!draft ? (
          <ReviewCallToAction onStart={() => setSettingUp(true)} disabled={!pr} />
        ) : draft.phase === 'running' ? (
          <RunningCard draft={draft} onStop={() => store.cancel(key)} />
        ) : draft.phase === 'failed' ? (
          <Notice tone="destructive" icon={TriangleAlert} className="text-[12px]">
            <p className="font-medium text-destructive">The review did not finish</p>
            <p className="mt-0.5 text-muted-foreground">{draft.error}</p>
            <Button
              size="sm"
              variant="soft"
              className="mt-2"
              disabled={!pr}
              onClick={() => setSettingUp(true)}
            >
              Try again
            </Button>
          </Notice>
        ) : draft.phase === 'posted' ? (
          <PostedCard draft={draft} onAgain={() => store.discard(key)} />
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <h3 className="text-[13px] font-semibold">AI review</h3>
              {draft.cliName ? (
                <span className="text-[11.5px] text-muted-foreground">by {draft.cliName}</span>
              ) : null}
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto h-7 text-[12px]"
                disabled={!pr}
                onClick={() => setSettingUp(true)}
              >
                <RotateCw className="h-3.5 w-3.5" /> Run again
              </Button>
            </div>
            <FindingsBoard reviewId={key} />
          </div>
        )}
      </div>
      {draft?.phase === 'ready' ? (
        <SubmitReviewBar project={project} repo={item.repo} number={item.number} reviewId={key} />
      ) : null}
      {pr && settingUp ? (
        <RequestedReviewSetupDialog
          project={project}
          pr={pr}
          open={settingUp}
          onOpenChange={setSettingUp}
        />
      ) : null}
    </section>
  );
}
