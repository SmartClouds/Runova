import type { Project } from '@runova/core';
import { type ForgeWords, repoKeyLabel } from '@runova/core';
import type {
  GithubReviewFilter,
  GithubReviewRequestItem,
  GithubReviewScope,
} from '@shared/apiTypes';
import { useEffect, useRef, useState } from 'react';
import { useForge } from '@/components/forge/ForgeProvider';
import { CircleCheck, Eye, GitPullRequest, Globe, Sparkles, Users } from '@/components/icons';
import { Chip, EmptyState, PillTabs, SearchPill } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { timeAgo } from '@/lib/time';
import { cn } from '@/lib/utils';
import { reviewKey, useReviewRequestsStore } from '@/stores/reviewRequestsStore';
import { HubNotice, ListSkeleton, PersonAvatar } from '../parts';
import { useDebouncedValue, useReviewRequests } from '../useGithubHub';
import { ReviewRequestDetail } from './ReviewRequestDetail';

function scopeItems(words: ForgeWords): { value: GithubReviewScope; label: string }[] {
  const many = words.repository === 'project' ? 'projects' : 'repositories';
  return [
    { value: 'repo', label: `This ${words.repository}` },
    { value: 'all', label: `All ${many}` },
  ];
}

/** What the AI review of one pull request is up to, as a word on its row. */
function AiState({ repo, number }: { repo: string; number: number }): React.JSX.Element | null {
  const draft = useReviewRequestsStore((state) => state.drafts[reviewKey(repo, number)]);
  if (!draft) return null;
  if (draft.phase === 'running') {
    return (
      <Chip tone="primary" dot pulse>
        AI reviewing
      </Chip>
    );
  }
  if (draft.phase === 'posted') {
    return (
      <Chip tone="success">
        <CircleCheck />
        Posted
      </Chip>
    );
  }
  if (draft.phase === 'failed') return <Chip tone="destructive">Review failed</Chip>;
  const pending = draft.findings.filter(
    (finding) => (draft.decisions[finding.id] ?? 'pending') === 'pending',
  ).length;
  return (
    <Chip tone={pending > 0 ? 'primary' : 'success'}>
      <Sparkles />
      {draft.findings.length === 0
        ? 'Reviewed'
        : pending > 0
          ? `${pending} to triage`
          : 'Ready to post'}
    </Chip>
  );
}

/** A size bar: green for lines added, red for lines removed, scaled to the change. */
function SizeBar({ additions, deletions }: { additions: number; deletions: number }) {
  const total = additions + deletions;
  // Five blocks like GitHub's, at least one per side that changed at all.
  const added =
    total === 0 ? 0 : Math.max(additions > 0 ? 1 : 0, Math.round((additions / total) * 5));
  return (
    <span aria-hidden className="flex gap-px">
      {Array.from({ length: 5 }, (_, index) => (
        <span
          key={index}
          className={cn(
            'h-1.5 w-1.5 rounded-[2px]',
            total === 0
              ? 'bg-foreground/10'
              : index < added
                ? 'bg-success/80'
                : 'bg-destructive/70',
          )}
        />
      ))}
    </span>
  );
}

function RequestRow({
  item,
  selected,
  showRepo,
  onSelect,
  onKeyDown,
}: {
  item: GithubReviewRequestItem;
  selected: boolean;
  showRepo: boolean;
  onSelect: () => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
}): React.JSX.Element {
  const { words } = useForge();
  const viaTeam = !item.requestedFromYou && item.teams.length > 0;
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      data-review={reviewKey(item.repo, item.number)}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      className={cn(
        'relative flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60',
        selected
          ? 'bg-primary/[0.09] ring-1 ring-inset ring-primary/25'
          : 'hover:bg-foreground/[0.04]',
      )}
    >
      {selected ? (
        <span aria-hidden className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-primary" />
      ) : null}
      {item.author ? (
        <PersonAvatar login={item.author} size="sm" className="mt-0.5" />
      ) : (
        <span className="mt-0.5 h-6 w-6 shrink-0 rounded-full bg-foreground/10" />
      )}
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-[13px] font-medium leading-snug">{item.title}</span>
        <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted-foreground">
          {showRepo ? (
            <span className="max-w-40 truncate font-mono text-foreground/70">
              {repoKeyLabel(item.repo)}
            </span>
          ) : null}
          <span>
            {words.sigil}
            {item.number}
          </span>
          <span aria-hidden>·</span>
          <span>{item.author ?? 'ghost'}</span>
          <span aria-hidden>·</span>
          <span>{timeAgo(item.updatedAt)}</span>
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-1">
          {item.isDraft ? <Chip>Draft</Chip> : null}
          {viaTeam ? (
            <Chip>
              <Users />
              via {item.teams[0]}
            </Chip>
          ) : null}
          <AiState repo={item.repo} number={item.number} />
          {item.additions !== null && item.deletions !== null ? (
            <span className="ml-auto flex items-center gap-1.5 font-mono text-[10.5px] tabular-nums">
              <span className="text-success">+{item.additions}</span>
              <span className="text-destructive">−{item.deletions}</span>
              <SizeBar additions={item.additions} deletions={item.deletions} />
            </span>
          ) : null}
        </span>
      </span>
    </button>
  );
}

/**
 * Review requests: every open pull request someone asked the user (or their team) to review, in
 * this repository or across GitHub, whatever branch is checked out. The list sits on the left; the
 * picked pull request and its AI review on the right.
 */
export function ReviewRequestsTab({ project }: { project: Project }): React.JSX.Element {
  const { words, forge } = useForge();
  const [scope, setScope] = useState<GithubReviewScope>('repo');
  const [filter, setFilter] = useState<GithubReviewFilter>('waiting');
  const [search, setSearch] = useState('');
  const settledSearch = useDebouncedValue(search.trim(), 350);
  const query = useReviewRequests(project.id, scope, filter, settledSearch);
  // The count on the filter is always the waiting one, whichever list is showing.
  const waiting = useReviewRequests(project.id, scope, 'waiting', '');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const result = query.data;
  const items = result?.ok ? (result.data ?? []) : [];
  const selected =
    items.find((item) => reviewKey(item.repo, item.number) === selectedKey) ?? items[0] ?? null;
  const waitingCount = waiting.data?.ok ? (waiting.data.data?.length ?? 0) : undefined;

  // A new list (another scope, filter or search) starts on its first pull request.
  useEffect(() => {
    if (selected && reviewKey(selected.repo, selected.number) !== selectedKey) {
      setSelectedKey(reviewKey(selected.repo, selected.number));
    }
  }, [selected, selectedKey]);

  function select(item: GithubReviewRequestItem, focus = false): void {
    const key = reviewKey(item.repo, item.number);
    setSelectedKey(key);
    // Every row is already on the page, so focus moves right away. Waiting for a frame would leave
    // it on the old row, and a quick second key press would start from there.
    if (focus) {
      listRef.current?.querySelector<HTMLElement>(`[data-review="${CSS.escape(key)}"]`)?.focus();
    }
  }

  function onRowKey(index: number, event: React.KeyboardEvent<HTMLButtonElement>): void {
    const step =
      event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowUp'
          ? -1
          : event.key === 'Home'
            ? -index
            : event.key === 'End'
              ? items.length - 1 - index
              : 0;
    const next = items[index + step];
    if (!step || !next) return;
    event.preventDefault();
    select(next, true);
  }

  function body(): React.JSX.Element {
    if (query.isPending) return <ListSkeleton rows={5} />;
    if (!result?.ok) {
      return (
        <HubNotice
          result={result ?? { onGithub: true, cliAvailable: true, authenticated: true }}
          what="review requests"
          onRetry={() => void query.refetch()}
        />
      );
    }
    if (items.length === 0) {
      const searching = Boolean(settledSearch);
      return (
        <EmptyState
          size="sm"
          icon={filter === 'waiting' ? CircleCheck : Eye}
          title={
            searching
              ? 'Nothing matches'
              : filter === 'waiting'
                ? 'Nobody is waiting on you'
                : 'No open reviews of yours'
          }
          description={
            searching
              ? `No review request matches "${settledSearch}".`
              : filter === 'waiting'
                ? scope === 'repo'
                  ? `No open ${words.change} in this ${words.repository} asks for your review.`
                  : `No open ${words.change} anywhere on ${forge?.host ?? words.name} asks for your review.`
                : `${words.changesTitle} you reviewed show here while they stay open.`
          }
          action={
            scope === 'repo' && !searching ? (
              <Button size="sm" variant="soft" onClick={() => setScope('all')}>
                <Globe className="h-3.5 w-3.5" /> Look in{' '}
                {scopeItems(words)[1]?.label.toLowerCase()}
              </Button>
            ) : undefined
          }
          className="flex-1"
        />
      );
    }
    return (
      <div
        ref={listRef}
        role="listbox"
        aria-label="Review requests"
        className={cn(
          'min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2 transition-opacity',
          query.isPlaceholderData && 'opacity-60',
        )}
      >
        {items.map((item, index) => (
          <RequestRow
            key={reviewKey(item.repo, item.number)}
            item={item}
            selected={selected === item}
            showRepo={scope === 'all'}
            onSelect={() => select(item)}
            onKeyDown={(event) => onRowKey(index, event)}
          />
        ))}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-h-0 w-[22rem] shrink-0 flex-col shadow-[inset_-1px_0_0_hsl(var(--border)/0.6)]">
        <div className="shrink-0 space-y-2.5 px-3 pb-2.5 pt-3 shadow-[inset_0_-1px_0_hsl(var(--border)/0.6)]">
          <PillTabs
            id="github-review-filter"
            label="Which review requests"
            kind="toggle"
            size="xs"
            items={[
              { value: 'waiting', label: 'Waiting for you', count: waitingCount },
              { value: 'reviewed', label: 'You reviewed' },
            ]}
            value={filter}
            onChange={setFilter}
          />
          <div className="flex items-center gap-2">
            <SearchPill
              type="search"
              label="Search review requests"
              placeholder="Search"
              value={search}
              onValueChange={setSearch}
              className="min-w-0 flex-1"
            />
          </div>
          <PillTabs
            id="github-review-scope"
            label="Where to look"
            kind="toggle"
            size="xs"
            items={scopeItems(words).map((item) => ({
              ...item,
              icon:
                item.value === 'repo' ? (
                  <GitPullRequest className="h-3 w-3" />
                ) : (
                  <Globe className="h-3 w-3" />
                ),
            }))}
            value={scope}
            onChange={setScope}
          />
        </div>
        {body()}
      </div>
      {selected ? (
        <ReviewRequestDetail
          key={reviewKey(selected.repo, selected.number)}
          project={project}
          item={selected}
        />
      ) : (
        <div className="flex min-w-0 flex-1 items-center justify-center p-8 text-center">
          <div className="max-w-xs space-y-2">
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Sparkles className="h-5 w-5" />
            </span>
            <p className="text-[13px] font-medium">
              Review your coworkers' {words.changes} with AI
            </p>
            <p className="text-[12px] text-muted-foreground">
              Pick a {words.change} to see it here. An agent CLI lists what it finds, and you post
              the valid findings as one review.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
