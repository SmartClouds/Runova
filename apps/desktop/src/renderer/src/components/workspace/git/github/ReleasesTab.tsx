import type { Project } from '@runova/core';
import type { GithubReleaseItem } from '@shared/apiTypes';
import { useState } from 'react';
import { MarkdownMessage } from '@/components/askAi/MarkdownMessage';
import { useForge } from '@/components/forge/ForgeProvider';
import { Download, ExternalLink, FileText, Tag } from '@/components/icons';
import { Chip, EmptyState } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { timeAgo } from '@/lib/time';
import { cn } from '@/lib/utils';
import { formatBytes, formatCompact } from './format';
import { HubNotice, PersonAvatar } from './parts';
import { useRelease, useReleases } from './useGithubHub';

function ReleaseKind({ release }: { release: GithubReleaseItem }): React.JSX.Element | null {
  if (release.isDraft) return <Chip>Draft</Chip>;
  if (release.isPrerelease) return <Chip tone="warning">Pre-release</Chip>;
  if (release.isLatest) return <Chip tone="success">Latest</Chip>;
  return null;
}

function ReleaseButton({
  release,
  selected,
  onSelect,
}: {
  release: GithubReleaseItem;
  selected: boolean;
  onSelect: () => void;
}): React.JSX.Element {
  const when = release.publishedAt ?? release.createdAt;
  return (
    <button
      type="button"
      aria-current={selected ? 'true' : undefined}
      onClick={onSelect}
      className={cn(
        'flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60',
        selected
          ? 'bg-foreground/[0.09] ring-1 ring-inset ring-foreground/[0.14]'
          : 'hover:bg-foreground/[0.06]',
      )}
    >
      <span
        className={cn(
          'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md',
          release.isLatest
            ? 'bg-success/12 text-success'
            : 'bg-foreground/[0.06] text-muted-foreground',
        )}
      >
        <Tag className="h-3 w-3" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="min-w-0 truncate text-[12px] font-medium">{release.name}</span>
          <ReleaseKind release={release} />
        </span>
        <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
          <span className="font-mono">{release.tagName}</span> · {timeAgo(when)}
        </span>
      </span>
    </button>
  );
}

function ReleaseDetails({
  project,
  release,
}: {
  project: Project;
  release: GithubReleaseItem;
}): React.JSX.Element {
  const { words } = useForge();
  const query = useRelease(project.id, release.tagName);
  const result = query.data;
  const details = result?.ok ? result.data : undefined;

  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
      <div className="flex flex-wrap items-start gap-3 px-6 pb-4 pt-5 shadow-[inset_0_-1px_0_hsl(var(--border)/0.6)]">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-lg font-semibold tracking-tight">{release.name}</h2>
            <ReleaseKind release={release} />
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className="font-mono">{release.tagName}</span>
            {details?.author ? (
              <>
                <span aria-hidden>·</span>
                <span className="inline-flex items-center gap-1.5">
                  <PersonAvatar login={details.author} size="xs" />
                  {details.author}
                </span>
              </>
            ) : null}
            {release.publishedAt ? (
              <>
                <span aria-hidden>·</span>
                <span>Published {timeAgo(release.publishedAt)}</span>
              </>
            ) : null}
          </p>
        </div>
        <Button
          size="sm"
          variant="soft"
          shape="pill"
          aria-label={`Open ${release.name} on ${words.name}`}
          onClick={() => void window.runova.shell.openExternal(release.url)}
        >
          <ExternalLink />
          On {words.name}
        </Button>
      </div>

      {query.isPending ? (
        <div className="space-y-3 p-6" aria-busy>
          <Skeleton className="h-5 w-1/3 rounded" />
          <Skeleton className="h-4 w-5/6 rounded" />
          <Skeleton className="h-4 w-2/3 rounded" />
          <Skeleton className="h-4 w-3/4 rounded" />
        </div>
      ) : !result?.ok ? (
        <HubNotice
          result={result ?? { onGithub: true, cliAvailable: true, authenticated: true }}
          what="releases"
          onRetry={() => void query.refetch()}
        />
      ) : (
        <div className="space-y-6 p-6">
          {details?.body.trim() ? (
            <MarkdownMessage content={details.body} className="max-w-3xl" />
          ) : (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <FileText className="h-3.5 w-3.5" />
              No release notes
            </p>
          )}
          {details && details.assets.length > 0 ? (
            <section>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground/70">
                Assets
              </h3>
              <ul
                aria-label="Assets"
                className="divide-y divide-foreground/[0.06] overflow-hidden rounded-xl bg-foreground/[0.03] ring-1 ring-inset ring-foreground/[0.07]"
              >
                {details.assets.map((asset) => (
                  <li key={asset.name} className="flex items-center gap-3 px-3 py-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-foreground/[0.06] text-muted-foreground">
                      <Download className="h-3 w-3" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">{asset.name}</span>
                      {asset.size !== null && asset.downloadCount !== null ? (
                        <span className="block text-[11px] text-muted-foreground">
                          <span>{formatBytes(asset.size)}</span> ·{' '}
                          {formatCompact(asset.downloadCount)}{' '}
                          {asset.downloadCount === 1 ? 'download' : 'downloads'}
                        </span>
                      ) : null}
                    </span>
                    <SimpleTooltip label="Download">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Download ${asset.name}`}
                        onClick={() => void window.runova.shell.openExternal(asset.url)}
                      >
                        <Download />
                      </Button>
                    </SimpleTooltip>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Releases: every release on the left, and the picked one's notes and downloads on the right. */
export function ReleasesTab({ project }: { project: Project }): React.JSX.Element {
  const { words } = useForge();
  const query = useReleases(project.id);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const result = query.data;

  if (query.isPending) {
    return (
      <div className="flex min-h-0 flex-1 flex-col md:flex-row" aria-busy>
        <div className="space-y-1.5 p-3 md:w-72 md:shrink-0">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-12 rounded-lg" />
          ))}
        </div>
        <div className="flex-1 space-y-3 p-6">
          <Skeleton className="h-7 w-1/2 rounded-xl" />
          <Skeleton className="h-4 w-1/3 rounded" />
          <Skeleton className="h-24 rounded-xl" />
        </div>
      </div>
    );
  }
  if (!result?.ok || !result.data) {
    return (
      <HubNotice
        result={result ?? { onGithub: true, cliAvailable: true, authenticated: true }}
        what="releases"
        onRetry={() => void query.refetch()}
      />
    );
  }
  const releases = result.data;
  if (releases.length === 0) {
    return (
      <EmptyState
        icon={Tag}
        title="No releases yet"
        description={`Releases published on ${words.name} show up here with their notes and downloads.`}
        className="flex-1"
      />
    );
  }
  const selected = releases.find((release) => release.tagName === selectedTag) ?? releases[0];

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <nav
        aria-label="Releases"
        className="max-h-44 shrink-0 overflow-y-auto p-2 shadow-[inset_0_-1px_0_hsl(var(--border)/0.6)] md:max-h-none md:w-72 md:shadow-[inset_-1px_0_0_hsl(var(--border)/0.6)]"
      >
        <ul className="space-y-0.5">
          {releases.map((release) => (
            <li key={release.tagName}>
              <ReleaseButton
                release={release}
                selected={release === selected}
                onSelect={() => setSelectedTag(release.tagName)}
              />
            </li>
          ))}
        </ul>
      </nav>
      <ReleaseDetails key={selected.tagName} project={project} release={selected} />
    </div>
  );
}
