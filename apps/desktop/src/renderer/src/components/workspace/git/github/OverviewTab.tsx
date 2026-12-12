import { type Project, summarizeChecks } from '@runova/core';
import type { GithubRepoOverview, PullRequestStatus } from '@shared/apiTypes';
import { useId } from 'react';
import { ForgeIcon } from '@/components/forge/ForgeIcon';
import { useForge } from '@/components/forge/ForgeProvider';
import {
  ArrowRight,
  CircleDot,
  Clock,
  Eye,
  GitBranch,
  GitFork,
  GitPullRequest,
  Link,
  Play,
  Scale,
  Star,
  Tag,
  Users,
} from '@/components/icons';
import { Chip } from '@/components/pageKit';
import { RunStatusIcon } from '@/components/pipelines/runStatus';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { timeAgo } from '@/lib/time';
import { cn } from '@/lib/utils';
import type { PipelinesState } from '../usePipelineStatus';
import { formatCompact, parseHexColor, plural, rgb } from './format';
import { CardHeading, HubNotice, PersonAvatar } from './parts';
import { type GithubHubTab, useRepoOverview, useReviewRequests } from './useGithubHub';

/** A card on the overview: the soft inset well the rest of the app draws its panels with. */
const CARD = 'rounded-2xl bg-foreground/[0.03] p-4 ring-1 ring-inset ring-foreground/[0.07]';

function percentLabel(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`;
}

function OverviewSkeleton(): React.JSX.Element {
  return (
    <div className="space-y-4 p-5" aria-busy data-testid="github-overview-loading">
      <Skeleton className="h-40 rounded-2xl" />
      <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-20 rounded-2xl" />
        ))}
      </div>
      <div className="grid gap-4 @3xl:grid-cols-2">
        <Skeleton className="h-44 rounded-2xl" />
        <Skeleton className="h-44 rounded-2xl" />
      </div>
    </div>
  );
}

function Hero({ repo }: { repo: GithubRepoOverview }): React.JSX.Element {
  const { kind } = useForge();
  // A GitLab project can sit in subgroups, all of which read as its owner.
  const cut = repo.fullName.lastIndexOf('/');
  const owner = repo.fullName.slice(0, cut);
  const name = repo.fullName.slice(cut + 1);
  return (
    <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-primary/[0.12] via-foreground/[0.03] to-transparent p-5 ring-1 ring-inset ring-foreground/[0.08]">
      <ForgeIcon
        kind={kind}
        plain
        className="pointer-events-none absolute -right-6 -top-6 h-40 w-40 text-foreground/[0.04]"
      />
      <div className="relative flex flex-wrap items-center gap-1.5">
        <Chip tone={repo.isPrivate ? 'warning' : 'success'} dot>
          {repo.isPrivate ? 'Private' : 'Public'}
        </Chip>
        {repo.isFork ? <Chip>Fork</Chip> : null}
        {repo.isArchived ? <Chip tone="warning">Archived</Chip> : null}
      </div>
      <h2 className="relative mt-3 truncate text-xl font-semibold tracking-tight">
        <span className="font-normal text-muted-foreground">{owner}/</span>
        {name}
      </h2>
      {repo.description ? (
        <p className="relative mt-1.5 max-w-3xl text-sm leading-relaxed text-foreground/80">
          {repo.description}
        </p>
      ) : null}
      {repo.topics.length > 0 ? (
        <ul aria-label="Topics" className="relative mt-3 flex flex-wrap gap-1.5">
          {repo.topics.map((topic) => (
            <li key={topic}>
              <Chip tone="primary">{topic}</Chip>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="relative mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        {repo.homepageUrl ? (
          <button
            type="button"
            onClick={() => void window.runova.shell.openExternal(repo.homepageUrl ?? '')}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded font-medium text-primary outline-none transition-colors hover:text-primary/80 focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <Link className="h-3 w-3" />
            {repo.homepageUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}
          </button>
        ) : null}
        {repo.license ? (
          <span className="inline-flex items-center gap-1.5">
            <Scale className="h-3 w-3" />
            {repo.license}
          </span>
        ) : null}
        {repo.defaultBranch ? (
          <span className="inline-flex items-center gap-1.5 font-mono">
            <GitBranch className="h-3 w-3" />
            {repo.defaultBranch}
          </span>
        ) : null}
        {repo.pushedAt ? (
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-3 w-3" />
            Pushed {timeAgo(repo.pushedAt)}
          </span>
        ) : null}
      </div>
    </section>
  );
}

interface Stat {
  key: string;
  icon: React.ReactNode;
  label: string;
  value: number;
  /** Where a click on the tile goes, for the counts that have a section of their own. */
  tab?: GithubHubTab;
  name?: string;
}

function Stats({
  repo,
  onNavigate,
}: {
  repo: GithubRepoOverview;
  onNavigate: (tab: GithubHubTab) => void;
}): React.JSX.Element {
  const { words } = useForge();
  const stats: Stat[] = [
    { key: 'stars', icon: <Star />, label: 'Stars', value: repo.stars },
    { key: 'forks', icon: <GitFork />, label: 'Forks', value: repo.forks },
    // Left out where the host does not count them, rather than shown as none.
    ...(repo.watchers === null
      ? []
      : [{ key: 'watchers', icon: <Eye />, label: 'Watchers', value: repo.watchers }]),
    {
      key: 'issues',
      icon: <CircleDot />,
      label: 'Open issues',
      value: repo.openIssues,
      tab: 'issues',
      name: `${plural(repo.openIssues, 'open issue')}, show them`,
    },
    {
      key: 'prs',
      icon: <GitPullRequest />,
      label: `Open ${words.changes}`,
      value: repo.openPullRequests,
      tab: 'pullRequests',
      name: `${plural(repo.openPullRequests, `open ${words.change}`)}, show them`,
    },
  ];
  return (
    <ul
      aria-label="Repository stats"
      className={cn(
        'grid grid-cols-2 gap-3',
        stats.length === 5 ? '@2xl:grid-cols-5' : '@2xl:grid-cols-4',
      )}
    >
      {stats.map((stat) => {
        const body = (
          <>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-foreground/[0.06] text-muted-foreground transition-colors group-hover:text-primary [&_svg]:h-3.5 [&_svg]:w-3.5">
              {stat.icon}
            </span>
            <span className="mt-3 block text-xl font-semibold tabular-nums tracking-tight">
              {formatCompact(stat.value)}
            </span>
            <span className="block truncate text-[11px] text-muted-foreground">{stat.label}</span>
          </>
        );
        return (
          <li key={stat.key}>
            {stat.tab ? (
              <button
                type="button"
                aria-label={stat.name}
                onClick={() => onNavigate(stat.tab as GithubHubTab)}
                className={cn(
                  CARD,
                  'group relative block w-full cursor-pointer text-left outline-none transition-[background-color,box-shadow] hover:bg-primary/[0.06] hover:ring-primary/25 focus-visible:ring-2 focus-visible:ring-ring/60',
                )}
              >
                {body}
                <ArrowRight className="absolute right-3 top-4 h-3 w-3 text-muted-foreground/0 transition-colors group-hover:text-primary group-focus-visible:text-primary" />
              </button>
            ) : (
              <div className={cn(CARD, 'group')}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Languages({ repo }: { repo: GithubRepoOverview }): React.JSX.Element | null {
  const id = useId();
  if (repo.languages.length === 0) return null;
  const listed = repo.languages.reduce((sum, language) => sum + language.percent, 0);
  const other = Math.max(0, Math.round((100 - listed) * 10) / 10);
  const segments = [
    ...repo.languages.map((language) => ({
      name: language.name,
      percent: language.percent,
      color: parseHexColor(language.color),
    })),
    ...(other >= 0.1 ? [{ name: 'Other', percent: other, color: null }] : []),
  ];
  return (
    <section aria-labelledby={id} className={CARD}>
      <CardHeading id={id} icon={<CodeIcon />}>
        Languages
      </CardHeading>
      <div
        aria-hidden
        className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full bg-foreground/[0.06]"
      >
        {segments.map((segment) => (
          <span
            key={segment.name}
            className="h-full first:rounded-l-full last:rounded-r-full bg-muted-foreground/40"
            style={{
              width: `${segment.percent}%`,
              ...(segment.color ? { backgroundColor: rgb(segment.color) } : {}),
            }}
          />
        ))}
      </div>
      <ul
        aria-label="Languages"
        className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 @xl:grid-cols-3"
      >
        {segments.map((segment) => (
          <li key={segment.name} className="flex min-w-0 items-center gap-2 text-xs">
            <span
              data-testid={`language-swatch-${segment.name}`}
              className="h-2 w-2 shrink-0 rounded-full bg-muted-foreground/50"
              style={segment.color ? { backgroundColor: rgb(segment.color) } : undefined}
            />
            <span className="min-w-0 truncate font-medium">{segment.name}</span>
            <span className="ml-auto tabular-nums text-muted-foreground">
              {percentLabel(segment.percent)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CodeIcon(): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <path d="M5.5 4 2 8l3.5 4M10.5 4 14 8l-3.5 4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ThisBranch({
  status,
  onNavigate,
}: {
  status: PullRequestStatus | undefined;
  onNavigate: (tab: GithubHubTab) => void;
}): React.JSX.Element {
  const { words } = useForge();
  const id = useId();
  const pr = status?.pr ?? null;
  const checks = pr ? summarizeChecks(pr.checks) : null;
  return (
    <section aria-labelledby={id} className={CARD}>
      <CardHeading id={id} icon={<GitBranch />}>
        This branch
      </CardHeading>
      {status === undefined ? (
        <div className="space-y-2" aria-busy>
          <Skeleton className="h-4 w-3/4 rounded" />
          <Skeleton className="h-3 w-1/3 rounded" />
          <Skeleton className="h-7 w-40 rounded-full" />
        </div>
      ) : pr ? (
        <div className="space-y-3">
          <div className="flex items-start gap-2.5">
            <GitPullRequest
              className={cn(
                'mt-0.5 h-4 w-4 shrink-0',
                pr.state === 'MERGED'
                  ? 'text-primary'
                  : pr.state === 'CLOSED'
                    ? 'text-destructive'
                    : pr.isDraft
                      ? 'text-muted-foreground'
                      : 'text-success',
              )}
            />
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 text-sm font-medium leading-snug">{pr.title}</p>
              <p className="mt-1 truncate font-mono text-[11px] text-muted-foreground">
                {words.sigil}
                {pr.number} · {pr.head} → {pr.base}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {pr.isDraft ? <Chip>Draft</Chip> : null}
            {checks && checks.total > 0 ? (
              <Chip
                tone={
                  checks.failed > 0 ? 'destructive' : checks.running > 0 ? 'warning' : 'success'
                }
                dot
                pulse={checks.running > 0}
              >
                {checks.failed > 0
                  ? `${plural(checks.failed, 'check')} failing`
                  : checks.running > 0
                    ? `${plural(checks.running, 'check')} running`
                    : `${plural(checks.passed, 'check')} passed`}
              </Chip>
            ) : null}
            {pr.reviewDecision === 'APPROVED' ? <Chip tone="success">Approved</Chip> : null}
            {pr.reviewDecision === 'CHANGES_REQUESTED' ? (
              <Chip tone="destructive">Changes requested</Chip>
            ) : null}
          </div>
          <Button size="sm" variant="tint" shape="pill" onClick={() => onNavigate('pullRequests')}>
            Open the {words.change}
            <ArrowRight />
          </Button>
        </div>
      ) : status?.onDefaultBranch ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            On <span className="font-mono text-foreground">{status.branch}</span>, the default
            branch. {words.changesTitle} come from other branches.
          </p>
          <Button size="sm" variant="soft" shape="pill" onClick={() => onNavigate('pullRequests')}>
            Browse {words.changes}
            <ArrowRight />
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            No {words.change} yet for{' '}
            <span className="font-mono text-foreground">{status?.branch ?? 'this branch'}</span>.
          </p>
          <Button size="sm" variant="tint" shape="pill" onClick={() => onNavigate('pullRequests')}>
            Create a {words.change}
            <ArrowRight />
          </Button>
        </div>
      )}
    </section>
  );
}

function Pipelines({
  pipelines,
  onNavigate,
}: {
  pipelines: PipelinesState;
  onNavigate: (tab: GithubHubTab) => void;
}): React.JSX.Element {
  const { words } = useForge();
  const id = useId();
  const { view } = pipelines;
  const rows = view.kind === 'ready' ? view.rows : [];
  const failing = rows.filter((row) => row.tone?.outcome === 'failed').length;
  const running = rows.filter(
    (row) => row.tone?.outcome === 'running' || row.tone?.outcome === 'queued',
  ).length;
  return (
    <section aria-labelledby={id} className={CARD}>
      <CardHeading
        id={id}
        icon={<Play />}
        action={
          view.kind === 'ready' && rows.length > 0 ? (
            failing > 0 ? (
              <Chip tone="destructive" dot>
                {failing} failing
              </Chip>
            ) : running > 0 ? (
              <Chip tone="warning" dot pulse>
                {running} running
              </Chip>
            ) : (
              <Chip tone="success" dot>
                All passing
              </Chip>
            )
          ) : null
        }
      >
        Pipelines
      </CardHeading>
      {view.kind === 'loading' ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-8 rounded-lg" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {view.kind === 'notice' && view.notice.kind === 'no-workflows'
            ? `This ${words.repository} has no pipelines yet.`
            : `Pipelines show up here once ${words.name} can be read.`}
        </p>
      ) : (
        <ul className="space-y-1">
          {rows.slice(0, 5).map((row) => (
            <li key={row.workflow.id} className="flex items-center gap-2.5 rounded-lg py-1">
              {row.tone ? (
                <RunStatusIcon tone={row.tone} className="h-5 w-5 shrink-0 rounded-md" />
              ) : (
                <span className="h-5 w-5 shrink-0 rounded-md bg-foreground/[0.06]" />
              )}
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                {row.workflow.name}
              </span>
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {row.run ? `${row.tone?.label ?? ''} · ${timeAgo(row.run.updatedAt)}` : 'Never run'}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Button
        size="sm"
        variant="soft"
        shape="pill"
        className="mt-3"
        onClick={() => onNavigate('actions')}
      >
        See all pipelines
        <ArrowRight />
      </Button>
    </section>
  );
}

function LatestRelease({
  repo,
  onNavigate,
}: {
  repo: GithubRepoOverview;
  onNavigate: (tab: GithubHubTab) => void;
}): React.JSX.Element {
  const id = useId();
  const release = repo.latestRelease;
  return (
    <section aria-labelledby={id} className={CARD}>
      <CardHeading id={id} icon={<Tag />}>
        Latest release
      </CardHeading>
      {release ? (
        <>
          <div className="flex items-baseline gap-2">
            <span className="truncate text-sm font-semibold">{release.name}</span>
            {release.name !== release.tagName ? (
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                {release.tagName}
              </span>
            ) : null}
          </div>
          {release.publishedAt ? (
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Published {timeAgo(release.publishedAt)}
            </p>
          ) : null}
          <Button
            size="sm"
            variant="soft"
            shape="pill"
            className="mt-3"
            onClick={() => onNavigate('releases')}
          >
            See all releases
            <ArrowRight />
          </Button>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">No releases yet</p>
      )}
    </section>
  );
}

function Contributors({ repo }: { repo: GithubRepoOverview }): React.JSX.Element | null {
  const id = useId();
  if (repo.contributors.length === 0) return null;
  const top = repo.contributors[0]?.contributions ?? 1;
  return (
    <section aria-labelledby={id} className={CARD}>
      <CardHeading id={id} icon={<Users />}>
        Top contributors
      </CardHeading>
      <ul aria-label="Top contributors" className="space-y-2">
        {repo.contributors.map((person) => (
          <li key={person.login} className="flex items-center gap-2.5">
            <PersonAvatar
              login={person.login}
              label={`${person.login}, ${plural(person.contributions, 'commit')}`}
            />
            <span className="w-24 shrink-0 truncate text-xs font-medium">{person.login}</span>
            <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-foreground/[0.06]">
              <span
                className="block h-full rounded-full bg-primary/60"
                style={{ width: `${Math.max(4, (person.contributions / top) * 100)}%` }}
              />
            </span>
            <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
              {formatCompact(person.contributions)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The pull requests in this repository waiting on the user's review. Hidden when there are none. */
function WaitingReviews({
  projectId,
  onNavigate,
}: {
  projectId: string;
  onNavigate: (tab: GithubHubTab) => void;
}): React.JSX.Element | null {
  const { words } = useForge();
  const id = useId();
  const result = useReviewRequests(projectId, 'repo', 'waiting', '').data;
  const items = result?.ok ? (result.data ?? []) : [];
  if (items.length === 0) return null;
  return (
    <section aria-labelledby={id} className={cn(CARD, 'bg-primary/[0.05] ring-primary/20')}>
      <CardHeading
        id={id}
        icon={<Eye />}
        action={
          <Button size="sm" variant="tint" shape="pill" onClick={() => onNavigate('reviews')}>
            Review them <ArrowRight className="h-3 w-3" />
          </Button>
        }
      >
        Waiting for your review
      </CardHeading>
      <ul className="space-y-1.5">
        {items.slice(0, 3).map((item) => (
          <li
            key={`${item.repo}#${item.number}`}
            className="flex items-center gap-2.5 text-[12.5px]"
          >
            {item.author ? <PersonAvatar login={item.author} size="xs" /> : null}
            <span className="min-w-0 flex-1 truncate font-medium">{item.title}</span>
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {words.sigil}
              {item.number} · {timeAgo(item.updatedAt)}
            </span>
          </li>
        ))}
      </ul>
      {items.length > 3 ? (
        <p className="mt-2 text-[11px] text-muted-foreground">And {items.length - 3} more.</p>
      ) : null}
    </section>
  );
}

/** The repository at a glance, with a way into every other section from the part that matters. */
export function OverviewTab({
  project,
  status,
  pipelines,
  onNavigate,
}: {
  project: Project;
  status: PullRequestStatus | undefined;
  pipelines: PipelinesState;
  onNavigate: (tab: GithubHubTab) => void;
}): React.JSX.Element {
  const query = useRepoOverview(project.id);
  const result = query.data;

  if (query.isPending) return <OverviewSkeleton />;
  if (!result?.ok || !result.data) {
    return (
      <HubNotice
        result={
          result ?? {
            onGithub: true,
            cliAvailable: true,
            authenticated: true,
            error: query.error instanceof Error ? query.error.message : undefined,
          }
        }
        what="this repository"
        onRetry={() => void query.refetch()}
      />
    );
  }

  const repo = result.data;
  return (
    <div className="@container min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
      <Hero repo={repo} />
      <Stats repo={repo} onNavigate={onNavigate} />
      <div className="grid gap-4 @3xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <WaitingReviews projectId={project.id} onNavigate={onNavigate} />
          <ThisBranch status={status} onNavigate={onNavigate} />
          <Pipelines pipelines={pipelines} onNavigate={onNavigate} />
          <Languages repo={repo} />
        </div>
        <div className="min-w-0 space-y-4">
          <LatestRelease repo={repo} onNavigate={onNavigate} />
          <Contributors repo={repo} />
        </div>
      </div>
    </div>
  );
}
