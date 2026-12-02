import {
  Archive,
  CalendarClock,
  CircleCheck,
  FilePen,
  type LucideIcon,
  SquarePen,
} from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { apiRequest } from '@/lib/admin/api';
import { ifMatch } from '@/lib/admin/bulk';
import type { ItemStatus } from '@/lib/admin/publishing';
import type { Category, Severity } from '@/lib/news/api';
import { CATEGORY_LABELS, SEVERITY_LABELS } from '@/lib/news/page';
import { ErrorSummary } from './ErrorSummary';
import { Field } from './Field';
import { BulkBar } from './grid/BulkBar';
import { type Column, DataGrid } from './grid/DataGrid';
import { GridFooter } from './grid/GridFooter';
import { GridToolbar } from './grid/GridToolbar';
import { StatusBadge, type Tone } from './grid/StatusBadge';
import { type GridAction, useBulkRun } from './grid/useBulkRun';
import { listPath, type Paging, readPaging, useListState, writePaging } from './grid/useListState';
import { useSelection } from './grid/useSelection';
import { formatTime, useAdminList } from './useAdminList';

/** What the list shows: the live items (anything not archived), or one status. */
type Filter = 'live' | ItemStatus;

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'live', label: 'Drafts, scheduled and published' },
  { value: 'draft', label: 'Drafts' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'published', label: 'Published' },
  { value: 'archived', label: 'Archived' },
];

const STATUSES: Record<ItemStatus, { label: string; tone: Tone; icon: LucideIcon }> = {
  draft: { label: 'Draft', tone: 'neutral', icon: FilePen },
  scheduled: { label: 'Scheduled', tone: 'info', icon: CalendarClock },
  published: { label: 'Published', tone: 'success', icon: CircleCheck },
  archived: { label: 'Archived', tone: 'warning', icon: Archive },
};

const SORTS = ['title', '-title', 'publishedAt', '-publishedAt'] as const;

/** The API searches for whole words, in terms of this length. */
const SEARCH = { min: 2, max: 100 };

/** The fields of `NewsListItemDto` and `PostListItemDto` the list reads, as staff get them. */
interface ListItem {
  id: number;
  title: string;
  publishedAt: string | null;
  category?: Category;
  severity?: Severity;
  tags: (string | { name: string })[];
  status: ItemStatus;
  version: string;
}

const KINDS = {
  news: {
    resource: '/news',
    adminPath: '/admin/news',
    title: 'News',
    newLabel: 'New news item',
    noun: 'news items',
    searchLabel: 'Search news',
  },
  posts: {
    resource: '/posts',
    adminPath: '/admin/blog',
    title: 'Blog posts',
    newLabel: 'New post',
    noun: 'posts',
    searchLabel: 'Search posts',
  },
} as const;

type Kind = keyof typeof KINDS;

interface Filters extends Paging<(typeof SORTS)[number]> {
  filter: Filter;
  q: string;
}

function readFilters(search: string): Filters {
  const query = new URLSearchParams(search);
  const status = query.get('status');
  const q = query.get('q')?.trim() ?? '';
  return {
    filter: FILTERS.find((each) => each.value === status)?.value ?? 'live',
    q: q.length >= SEARCH.min && q.length <= SEARCH.max ? q : '',
    ...readPaging(query, SORTS),
  };
}

function writeFilters(filters: Filters): URLSearchParams {
  const query = new URLSearchParams();
  if (filters.filter !== 'live') query.set('status', filters.filter);
  if (filters.q) query.set('q', filters.q);
  return writePaging(query, filters);
}

function apiFilters({ filter, q }: Filters): URLSearchParams {
  const query = new URLSearchParams();
  const statuses = filter === 'live' ? ['draft', 'scheduled', 'published'] : [filter];
  for (const status of statuses) query.append('status', status);
  if (q) query.set('q', q);
  return query;
}

const rowKey = (item: ListItem) => item.id;
const rowName = (item: ListItem) => item.title;

const about = ({ category, severity, tags }: ListItem) =>
  category && severity
    ? `${CATEGORY_LABELS[category]}, ${SEVERITY_LABELS[severity]}`
    : tags.map((tag) => (typeof tag === 'string' ? tag : tag.name)).join(', ');

const columnsFor = (kind: Kind): Column<ListItem>[] => [
  {
    id: 'title',
    header: 'Title',
    rowHeader: true,
    card: 'title',
    sort: { key: 'title', first: 'asc' },
    cell: (item) => (
      <a
        className="font-medium transition-colors duration-[120ms] hover:text-primary"
        href={`${KINDS[kind].adminPath}/${item.id}`}
      >
        {item.title}
      </a>
    ),
  },
  {
    id: 'status',
    header: 'Status',
    card: 'meta',
    cell: (item) => {
      const { label, tone, icon } = STATUSES[item.status];
      return (
        <StatusBadge tone={tone} icon={icon}>
          {label}
        </StatusBadge>
      );
    },
  },
  { id: 'about', header: kind === 'news' ? 'Category' : 'Tags', card: 'meta', cell: about },
  {
    id: 'publish-time',
    header: 'Publish time',
    card: 'field',
    sort: { key: 'publishedAt', first: 'desc' },
    className: 'tabular-nums md:whitespace-nowrap',
    cell: (item) =>
      item.publishedAt ? (
        <time dateTime={item.publishedAt}>{formatTime(item.publishedAt)}</time>
      ) : (
        'Not set'
      ),
  },
];

/** The admin list of news items or posts, by status, a page at a time. */
export default function ItemList({ kind }: { kind: Kind }) {
  const { resource, adminPath, title, newLabel, noun, searchLabel } = KINDS[kind];
  const [filters, update] = useListState(readFilters, writeFilters);
  const path = listPath(resource, apiFilters(filters), filters);
  const { list, problem, summary, loading, reload } = useAdminList<ListItem>(path, (page) =>
    update({ page }),
  );
  const rows = list?.items ?? null;
  const selection = useSelection(rows, rowKey, path);
  const bulk = useBulkRun({ rowKey, rowName, selection, reload, resetKey: path });

  const actions: GridAction<ListItem>[] = [
    {
      id: 'archive',
      label: 'Archive',
      progress: 'Archiving',
      done: 'Archived',
      icon: <Archive aria-hidden="true" />,
      danger: true,
      applies: (item) => item.status !== 'archived',
      run: (item) =>
        apiRequest(`${resource}/${item.id}`, { method: 'DELETE', ifMatch: ifMatch(item) }),
      confirm: (items) => ({
        title:
          items.length === 1 ? `Archive ${items[0].title}?` : `Archive ${items.length} ${noun}?`,
        description:
          items.length === 1
            ? 'It moves to Archived and is no longer shown on the public site.'
            : 'They move to Archived and are no longer shown on the public site.',
      }),
    },
  ];

  const filtered = filters.filter !== 'live' || filters.q !== '';

  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display font-extrabold text-3xl tracking-tight">{title}</h1>
        <a className={buttonVariants()} href={`${adminPath}/new`}>
          {newLabel}
        </a>
      </div>
      <GridToolbar
        label={title}
        search={{
          id: `${kind}-q`,
          label: searchLabel,
          value: filters.q,
          onChange: (q) => update({ q }),
          minLength: SEARCH.min,
          maxLength: SEARCH.max,
          hint: 'Whole words, at least 2 characters.',
        }}
        filtered={filtered}
        onClear={() => update({ q: '', filter: 'live' })}
      >
        <Field id={`${kind}-status`} label="Status" className="w-72 max-w-full">
          {(control) => (
            <NativeSelect
              {...control}
              value={filters.filter}
              onChange={(event) => update({ filter: event.target.value as Filter })}
            >
              {FILTERS.map((each) => (
                <option key={each.value} value={each.value}>
                  {each.label}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      </GridToolbar>
      <ErrorSummary problem={problem} summaryRef={summary} />
      <BulkBar selection={selection} actions={actions} bulk={bulk} />
      <DataGrid
        caption={title}
        columns={columnsFor(kind)}
        rows={rows}
        rowKey={rowKey}
        rowName={rowName}
        loading={loading}
        empty={filtered ? 'Nothing matches these filters.' : 'Nothing here yet.'}
        sort={{
          value: filters.sort,
          defaultValue: '-publishedAt',
          onChange: (sort) => update({ sort: sort as Filters['sort'] }),
        }}
        selection={selection}
        rowActions={(item) => [
          {
            id: 'edit',
            label: 'Edit',
            icon: <SquarePen aria-hidden="true" />,
            href: `${adminPath}/${item.id}`,
          },
          ...bulk.rowActions(item, actions),
        ]}
      />
      {list && (
        <GridFooter
          page={list.page}
          pageSize={filters.pageSize}
          count={list.items.length}
          totalItems={list.totalItems}
          totalPages={list.totalPages}
          onPage={(page) => update({ page })}
          onPageSize={(pageSize) => update({ pageSize })}
        />
      )}
    </div>
  );
}
