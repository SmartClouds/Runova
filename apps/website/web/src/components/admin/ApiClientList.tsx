import { Ban, CircleAlert, CircleCheck, type LucideIcon, SquarePen } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { apiRequest } from '@/lib/admin/api';
import {
  type ApiClient,
  type ApiClientStatus,
  clientStatus,
  currentKey,
  STATUS_LABELS,
} from '@/lib/admin/apiClients';
import { ifMatch } from '@/lib/admin/bulk';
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

type Show = 'active' | 'revoked' | 'all';

const SHOW: { value: Show; label: string }[] = [
  { value: 'active', label: 'Not revoked' },
  { value: 'revoked', label: 'Revoked' },
  { value: 'all', label: 'All' },
];

const REVOKED: Record<Show, string | null> = { active: 'false', revoked: 'true', all: null };

const SORTS = ['name', '-name', 'lastUsedAt', '-lastUsedAt'] as const;

const BADGES: Record<ApiClientStatus, { tone: Tone; icon: LucideIcon }> = {
  active: { tone: 'success', icon: CircleCheck },
  expired: { tone: 'warning', icon: CircleAlert },
  revoked: { tone: 'neutral', icon: Ban },
};

interface Filters extends Paging<(typeof SORTS)[number]> {
  show: Show;
}

function readFilters(search: string): Filters {
  const query = new URLSearchParams(search);
  return {
    show: SHOW.find((each) => each.value === query.get('show'))?.value ?? 'active',
    ...readPaging(query, SORTS),
  };
}

function writeFilters(filters: Filters): URLSearchParams {
  const query = new URLSearchParams();
  if (filters.show !== 'active') query.set('show', filters.show);
  return writePaging(query, filters);
}

function apiFilters({ show }: Filters): URLSearchParams {
  const query = new URLSearchParams();
  const revoked = REVOKED[show];
  if (revoked) query.set('revoked', revoked);
  return query;
}

const rowKey = (client: ApiClient) => client.id;
const rowName = (client: ApiClient) => client.name;

const COLUMNS: Column<ApiClient>[] = [
  {
    id: 'name',
    header: 'Name',
    rowHeader: true,
    card: 'title',
    sort: { key: 'name', first: 'asc' },
    cell: (client) => (
      <a
        className="font-medium transition-colors duration-[120ms] hover:text-primary"
        href={`/admin/api-clients/${client.id}`}
      >
        {client.name}
      </a>
    ),
  },
  {
    id: 'status',
    header: 'Status',
    card: 'meta',
    cell: (client) => {
      const status = clientStatus(client);
      return <StatusBadge {...BADGES[status]}>{STATUS_LABELS[status]}</StatusBadge>;
    },
  },
  {
    id: 'scopes',
    header: 'Scopes',
    card: 'field',
    className: 'font-mono',
    cell: (client) => client.scopes.join(', ') || 'None',
  },
  {
    id: 'key',
    header: 'Current key',
    card: 'field',
    className: 'font-mono',
    cell: (client) => currentKey(client)?.keyId ?? 'None',
  },
  {
    id: 'last-used',
    header: 'Last used',
    card: 'field',
    sort: { key: 'lastUsedAt', first: 'desc' },
    className: 'tabular-nums',
    cell: (client) => formatTime(client.lastUsedAt),
  },
];

const ACTIONS: GridAction<ApiClient>[] = [
  {
    id: 'revoke',
    label: 'Revoke',
    progress: 'Revoking',
    done: 'Revoked',
    icon: <Ban aria-hidden="true" />,
    danger: true,
    applies: (client) => client.revokedAt === null,
    run: (client) =>
      apiRequest(`/api-clients/${client.id}`, { method: 'DELETE', ifMatch: ifMatch(client) }),
    confirm: (clients) => ({
      title:
        clients.length === 1 ? `Revoke ${clients[0].name}?` : `Revoke ${clients.length} clients?`,
      description:
        clients.length === 1
          ? 'Every request it signs is refused from now on. This can not be undone; the client stays listed for the audit trail.'
          : 'Every request they sign is refused from now on. This can not be undone; the clients stay listed for the audit trail.',
    }),
  },
];

/** The systems allowed to publish through signed requests, for Admins. */
export default function ApiClientList() {
  const [filters, update] = useListState(readFilters, writeFilters);
  const path = listPath('/api-clients', apiFilters(filters), filters);
  const { list, problem, summary, loading, reload } = useAdminList<ApiClient>(path, (page) =>
    update({ page }),
  );
  const rows = list?.items ?? null;
  const selection = useSelection(rows, rowKey, path);
  const bulk = useBulkRun({ rowKey, rowName, selection, reload, resetKey: path });
  const filtered = filters.show !== 'active';

  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display font-extrabold text-3xl tracking-tight">API clients</h1>
        <a className={buttonVariants()} href="/admin/api-clients/new">
          New API client
        </a>
      </div>
      <GridToolbar
        label="API clients"
        filtered={filtered}
        onClear={() => update({ show: 'active' })}
      >
        <Field id="api-clients-show" label="Show" className="w-48">
          {(control) => (
            <NativeSelect
              {...control}
              value={filters.show}
              onChange={(event) => update({ show: event.target.value as Show })}
            >
              {SHOW.map((each) => (
                <option key={each.value} value={each.value}>
                  {each.label}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      </GridToolbar>
      <ErrorSummary problem={problem} summaryRef={summary} />
      <BulkBar selection={selection} actions={ACTIONS} bulk={bulk} />
      <DataGrid
        caption="API clients"
        columns={COLUMNS}
        rows={rows}
        rowKey={rowKey}
        rowName={rowName}
        loading={loading}
        empty="No API clients here."
        sort={{
          value: filters.sort,
          defaultValue: '',
          onChange: (sort) => update({ sort: sort as Filters['sort'] }),
        }}
        selection={selection}
        rowActions={(client) => [
          {
            id: 'open',
            label: 'Open',
            icon: <SquarePen aria-hidden="true" />,
            href: `/admin/api-clients/${client.id}`,
          },
          ...bulk.rowActions(client, ACTIONS),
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
