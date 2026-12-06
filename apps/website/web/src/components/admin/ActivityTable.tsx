import { useEffect, useState } from 'react';
import { type Column, DataGrid } from './grid/DataGrid';
import { GridFooter } from './grid/GridFooter';
import { listPath } from './grid/useListState';
import { formatTime, useAdminList } from './useAdminList';

interface AuditEntry {
  id: number;
  at: string;
  actorKind: 'user' | 'api-client' | 'system';
  actorId: number | null;
  action: string;
  targetType: string;
  targetId: string;
}

const PAGE_SIZES = [10, 20, 50];

const ACTION_LABELS: Record<string, string> = {
  'user.invite': 'Added a user',
  'user.update': 'Changed a user',
  'user.delete': 'Deleted a user',
  'user.password-reset': 'Reset a password',
  'user.two-factor-reset': 'Reset two-factor',
  'user.email-verify': 'Verified an email',
  'user.verification-email': 'Sent a verification email',
  'news.create': 'Wrote a news item',
  'news.update': 'Edited a news item',
  'news.archive': 'Archived a news item',
  'news.publish': 'Published a news item',
  'post.create': 'Wrote a post',
  'post.update': 'Edited a post',
  'post.archive': 'Archived a post',
  'post.publish': 'Published a post',
  'media.upload': 'Uploaded media',
  'media.delete': 'Deleted media',
  'api-client.create': 'Added an API client',
  'api-client.update': 'Changed an API client',
  'api-client.revoke': 'Revoked an API client',
  'api-client.rotate': 'Rotated an API client key',
};

export const actionLabel = (action: string) => ACTION_LABELS[action] ?? action;

export function actorLabel(entry: Pick<AuditEntry, 'actorKind' | 'actorId'>): string {
  if (entry.actorKind === 'system') return 'The site';
  const who = entry.actorKind === 'api-client' ? 'API client' : 'User';
  return entry.actorId === null ? who : `${who} ${entry.actorId}`;
}

/** Where an entry's target can be opened, when the admin has a page for it. */
function targetHref({ targetType, targetId }: AuditEntry): string | null {
  switch (targetType) {
    case 'user':
      return `/admin/users/${targetId}`;
    case 'news':
      return `/admin/news/${targetId}`;
    case 'post':
      return `/admin/blog/${targetId}`;
    case 'api-client':
      return `/admin/api-clients/${targetId}`;
    default:
      return null;
  }
}

const LINK = 'transition-colors duration-[120ms] hover:text-primary';

const COLUMNS: Column<AuditEntry>[] = [
  {
    id: 'when',
    header: 'When',
    card: 'field',
    className: 'tabular-nums md:whitespace-nowrap',
    cell: (entry) => formatTime(entry.at),
  },
  {
    id: 'who',
    header: 'Who',
    card: 'meta',
    cell: (entry) =>
      entry.actorKind === 'user' && entry.actorId !== null ? (
        <a href={`/admin/users/${entry.actorId}`} className={LINK}>
          {actorLabel(entry)}
        </a>
      ) : (
        actorLabel(entry)
      ),
  },
  {
    id: 'what',
    header: 'What',
    card: 'title',
    cell: (entry) => {
      const href = targetHref(entry);
      const what = `${actionLabel(entry.action)} (${entry.targetId})`;
      return href ? (
        <a href={href} className={LINK}>
          {what}
        </a>
      ) : (
        what
      );
    },
  },
];

/**
 * What was done lately, newest first. It is a bonus on the reports page: when it can not be read,
 * it is left out. A new `stamp` reads it again.
 */
export function ActivityTable({ stamp }: { stamp: number }) {
  const [paging, setPaging] = useState({ page: 1, pageSize: PAGE_SIZES[0] });
  const { list, loading, reload } = useAdminList<AuditEntry>(
    listPath('/audit-entries', new URLSearchParams(), { sort: '', ...paging }),
    (page) => setPaging((current) => ({ ...current, page })),
  );

  useEffect(() => {
    if (stamp > 0) reload();
  }, [stamp, reload]);

  if (!list) return null;

  return (
    <section aria-labelledby="reports-activity" className="grid grid-cols-1 gap-4">
      <h2 id="reports-activity" className="font-display font-bold text-xl">
        Recent activity
      </h2>
      <DataGrid
        caption="Recent activity"
        columns={COLUMNS}
        rows={list.items}
        rowKey={(entry) => entry.id}
        loading={loading}
        empty="Nothing yet."
      />
      <GridFooter
        page={list.page}
        pageSize={paging.pageSize}
        count={list.items.length}
        totalItems={list.totalItems}
        totalPages={list.totalPages}
        pageSizes={PAGE_SIZES}
        onPage={(page) => setPaging((current) => ({ ...current, page }))}
        onPageSize={(pageSize) => setPaging({ page: 1, pageSize })}
      />
    </section>
  );
}
