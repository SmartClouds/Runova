import { CircleAlert, CircleCheck, CircleX, Clock, type LucideIcon } from 'lucide-react';
import { NativeSelect } from '@/components/ui/native-select';
import {
  type AdminPayment,
  PAYMENT_STATUS_LABELS,
  type PaymentStatus,
  PROVIDER_LABELS,
  price,
} from '@/lib/billing';
import { ErrorSummary } from './ErrorSummary';
import { Field } from './Field';
import { type Column, DataGrid } from './grid/DataGrid';
import { GridFooter } from './grid/GridFooter';
import { GridToolbar } from './grid/GridToolbar';
import { StatusBadge, type Tone } from './grid/StatusBadge';
import { listPath, type Paging, readPaging, useListState, writePaging } from './grid/useListState';
import { formatTime, useAdminList } from './useAdminList';

const SORTS = [
  'createdAt',
  '-createdAt',
  'amountCents',
  '-amountCents',
  'email',
  '-email',
] as const;

const BADGES: Record<PaymentStatus, { tone: Tone; icon: LucideIcon }> = {
  pending: { tone: 'info', icon: Clock },
  paid: { tone: 'success', icon: CircleCheck },
  failed: { tone: 'danger', icon: CircleX },
  expired: { tone: 'neutral', icon: CircleAlert },
};

const STATUSES = Object.keys(PAYMENT_STATUS_LABELS) as PaymentStatus[];

interface Filters extends Paging<(typeof SORTS)[number]> {
  status: PaymentStatus | '';
}

function readFilters(search: string): Filters {
  const query = new URLSearchParams(search);
  return {
    status: STATUSES.find((each) => each === query.get('status')) ?? '',
    ...readPaging(query, SORTS),
  };
}

function apiFilters({ status }: Filters): URLSearchParams {
  const query = new URLSearchParams();
  if (status) query.set('status', status);
  return query;
}

function writeFilters(filters: Filters): URLSearchParams {
  return writePaging(apiFilters(filters), filters);
}

const rowKey = (payment: AdminPayment) => payment.id;
const payer = (payment: AdminPayment) => payment.email ?? `Account ${payment.userId}`;

const COLUMNS: Column<AdminPayment>[] = [
  {
    id: 'when',
    header: 'When',
    card: 'field',
    sort: { key: 'createdAt', first: 'desc' },
    className: 'tabular-nums md:whitespace-nowrap',
    cell: (payment) => formatTime(payment.createdAt),
  },
  {
    id: 'account',
    header: 'Account',
    rowHeader: true,
    card: 'title',
    sort: { key: 'email', first: 'asc' },
    cell: (payment) => (
      <a
        href={`/admin/users/${payment.userId}`}
        className="font-medium transition-colors duration-[120ms] hover:text-primary"
      >
        {payer(payment)}
      </a>
    ),
  },
  {
    id: 'plan',
    header: 'Plan',
    card: 'meta',
    cell: (payment) =>
      payment.months === null
        ? payment.accountTypeName
        : `${payment.accountTypeName} · ${payment.months} mo`,
  },
  { id: 'how', header: 'How', card: 'field', cell: (payment) => PROVIDER_LABELS[payment.provider] },
  {
    id: 'amount',
    header: 'Amount',
    card: 'meta',
    align: 'end',
    sort: { key: 'amountCents', first: 'desc' },
    className: 'font-mono tabular-nums',
    cell: (payment) => price(payment.amountCents, payment.currency),
  },
  {
    id: 'status',
    header: 'Status',
    card: 'meta',
    cell: (payment) => (
      <>
        <StatusBadge {...BADGES[payment.status]}>
          {PAYMENT_STATUS_LABELS[payment.status]}
        </StatusBadge>
        {payment.providerStatus && payment.providerStatus !== payment.status && (
          <span className="text-muted-foreground"> ({payment.providerStatus})</span>
        )}
      </>
    ),
  },
];

/** Every payment, newest first, for Admins (E53). */
export default function PaymentsList() {
  const [filters, update] = useListState(readFilters, writeFilters);
  const path = listPath('/payments', apiFilters(filters), filters);
  const { list, problem, summary, loading } = useAdminList<AdminPayment>(path, (page) =>
    update({ page }),
  );
  const filtered = filters.status !== '';

  return (
    <div className="grid grid-cols-1 gap-4">
      <GridToolbar label="Payments" filtered={filtered} onClear={() => update({ status: '' })}>
        <Field id="payment-status" label="Status" className="w-56">
          {(control) => (
            <NativeSelect
              {...control}
              value={filters.status}
              onChange={(event) => update({ status: event.target.value as PaymentStatus | '' })}
            >
              <option value="">All</option>
              {STATUSES.map((status) => (
                <option key={status} value={status}>
                  {PAYMENT_STATUS_LABELS[status]}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      </GridToolbar>
      <ErrorSummary problem={problem} summaryRef={summary} />
      <DataGrid
        caption="Payments"
        columns={COLUMNS}
        rows={list?.items ?? null}
        rowKey={rowKey}
        loading={loading}
        empty={filtered ? 'No payments match this status.' : 'No payments yet.'}
        sort={{
          value: filters.sort,
          defaultValue: '-createdAt',
          onChange: (sort) => update({ sort: sort as Filters['sort'] }),
        }}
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
