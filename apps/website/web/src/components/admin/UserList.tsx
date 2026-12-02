import {
  Ban,
  CircleAlert,
  CircleCheck,
  type LucideIcon,
  Mail,
  SquarePen,
  UserCheck,
  UserX,
} from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { apiRequest } from '@/lib/admin/api';
import { ifMatch } from '@/lib/admin/bulk';
import {
  KIND_LABELS,
  roleOf,
  STATUS_LABELS,
  type StaffUser,
  USER_KINDS,
  type UserKind,
  type UserStatus,
  userStatus,
} from '@/lib/admin/users';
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

type Enabled = 'all' | 'enabled' | 'disabled';

const ENABLED_LABELS: Record<Enabled, string> = {
  all: 'Any status',
  enabled: 'Enabled',
  disabled: 'Disabled',
};

const SORTS = ['name', '-name', 'lastSignInAt', '-lastSignInAt'] as const;

const BADGES: Record<UserStatus, { tone: Tone; icon: LucideIcon }> = {
  active: { tone: 'success', icon: CircleCheck },
  invited: { tone: 'info', icon: Mail },
  unverified: { tone: 'warning', icon: CircleAlert },
  disabled: { tone: 'neutral', icon: Ban },
};

interface Filters extends Paging<(typeof SORTS)[number]> {
  q: string;
  kind: UserKind | 'all';
  enabled: Enabled;
}

/** The filters in the address, so a reload or a shared link shows the same list. */
export function readFilters(search: string): Filters {
  const query = new URLSearchParams(search);
  const kind = query.get('role');
  const disabled = query.get('disabled');
  return {
    q: query.get('q')?.trim() ?? '',
    kind: USER_KINDS.includes(kind as UserKind) ? (kind as UserKind) : 'all',
    enabled: disabled === 'true' ? 'disabled' : disabled === 'false' ? 'enabled' : 'all',
    ...readPaging(query, SORTS),
  };
}

function filterParams({ q, kind, enabled }: Filters): URLSearchParams {
  const query = new URLSearchParams();
  if (q) query.set('q', q);
  if (kind !== 'all') query.set('role', kind);
  if (enabled !== 'all') query.set('disabled', String(enabled === 'disabled'));
  return query;
}

/** The address of a list: only what differs from the defaults. */
export function filterQuery(filters: Filters): URLSearchParams {
  return writePaging(filterParams(filters), filters);
}

const rowKey = (user: StaffUser) => user.id;
const rowName = (user: StaffUser) => user.displayName;

const setDisabled = (user: StaffUser, disabled: boolean) =>
  apiRequest(`/users/${user.id}`, {
    method: 'PATCH',
    body: { disabled },
    ifMatch: ifMatch(user),
  });

const columnsFor = (selfId?: number): Column<StaffUser>[] => [
  {
    id: 'name',
    header: 'Name',
    rowHeader: true,
    card: 'title',
    sort: { key: 'name', first: 'asc' },
    cell: (user) => (
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 font-semibold text-primary text-xs uppercase"
        >
          {[...user.displayName.trim()][0] ?? '?'}
        </span>
        <div className="min-w-0">
          <a
            className="font-medium transition-colors duration-[120ms] hover:text-primary"
            href={`/admin/users/${user.id}`}
          >
            {user.displayName}
          </a>
          {user.id === selfId && (
            <span className="ms-2 rounded-full border px-1.5 text-muted-foreground text-xs">
              You
            </span>
          )}
          <div className="text-muted-foreground">{user.email}</div>
        </div>
      </div>
    ),
  },
  { id: 'role', header: 'Role', card: 'meta', cell: (user) => KIND_LABELS[roleOf(user)] },
  {
    id: 'status',
    header: 'Status',
    card: 'meta',
    cell: (user) => {
      const status = userStatus(user);
      return <StatusBadge {...BADGES[status]}>{STATUS_LABELS[status]}</StatusBadge>;
    },
  },
  {
    id: 'two-factor',
    header: 'Two-factor',
    card: 'field',
    cell: (user) => (user.twoFactorEnabled ? 'On' : 'Off'),
  },
  {
    id: 'last-sign-in',
    header: 'Last sign-in',
    card: 'field',
    sort: { key: 'lastSignInAt', first: 'desc' },
    className: 'tabular-nums',
    cell: (user) => formatTime(user.lastSignInAt),
  },
];

/** Everyone with a sign-in on the site, staff and Runova accounts, for Admins. */
export default function UserList({ selfId }: { selfId?: number }) {
  const [filters, update] = useListState(readFilters, filterQuery);
  const path = listPath('/users', filterParams(filters), filters);
  const { list, problem, summary, loading, reload } = useAdminList<StaffUser>(path, (page) =>
    update({ page }),
  );
  const rows = list?.items ?? null;
  // Your own account is not one to switch off from a list.
  const selection = useSelection(rows, rowKey, path, (user) => user.id !== selfId);
  const bulk = useBulkRun({ rowKey, rowName, selection, reload, resetKey: path });

  const actions: GridAction<StaffUser>[] = [
    {
      id: 'disable',
      label: 'Disable',
      progress: 'Disabling',
      done: 'Disabled',
      icon: <UserX aria-hidden="true" />,
      danger: true,
      applies: (user) => !user.disabled && user.id !== selfId,
      run: (user) => setDisabled(user, true),
      confirm: (users) => ({
        title:
          users.length === 1
            ? `Disable ${users[0].displayName}?`
            : `Disable ${users.length} users?`,
        description:
          'They are signed out everywhere at once and can not sign in until an Admin enables the account again.',
      }),
    },
    {
      id: 'enable',
      label: 'Enable',
      progress: 'Enabling',
      done: 'Enabled',
      icon: <UserCheck aria-hidden="true" />,
      applies: (user) => user.disabled,
      run: (user) => setDisabled(user, false),
    },
  ];

  const filtered = filters.q !== '' || filters.kind !== 'all' || filters.enabled !== 'all';

  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display font-extrabold text-3xl tracking-tight">Users</h1>
        <a className={buttonVariants()} href="/admin/users/new">
          Invite a user
        </a>
      </div>
      <GridToolbar
        label="Users"
        search={{
          id: 'users-q',
          label: 'Name or email',
          value: filters.q,
          onChange: (q) => update({ q }),
        }}
        filtered={filtered}
        onClear={() => update({ q: '', kind: 'all', enabled: 'all' })}
      >
        <Field id="users-kind" label="Type" className="w-48">
          {(control) => (
            <NativeSelect
              {...control}
              value={filters.kind}
              onChange={(event) => update({ kind: event.target.value as Filters['kind'] })}
            >
              <option value="all">Everyone</option>
              {USER_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {KIND_LABELS[kind]}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        <Field id="users-enabled" label="Status" className="w-40">
          {(control) => (
            <NativeSelect
              {...control}
              value={filters.enabled}
              onChange={(event) => update({ enabled: event.target.value as Enabled })}
            >
              {(Object.keys(ENABLED_LABELS) as Enabled[]).map((value) => (
                <option key={value} value={value}>
                  {ENABLED_LABELS[value]}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      </GridToolbar>
      <ErrorSummary problem={problem} summaryRef={summary} />
      <BulkBar selection={selection} actions={actions} bulk={bulk} />
      <DataGrid
        caption="Users"
        columns={columnsFor(selfId)}
        rows={rows}
        rowKey={rowKey}
        rowName={rowName}
        loading={loading}
        empty={filtered ? 'No users match these filters.' : 'No users here.'}
        sort={{
          value: filters.sort,
          defaultValue: '',
          onChange: (sort) => update({ sort: sort as Filters['sort'] }),
        }}
        selection={selection}
        unselectable={() => 'This is your own account.'}
        rowActions={(user) => [
          {
            id: 'open',
            label: 'Open',
            icon: <SquarePen aria-hidden="true" />,
            href: `/admin/users/${user.id}`,
          },
          ...bulk.rowActions(user, actions),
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
