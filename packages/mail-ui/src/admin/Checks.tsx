import {
  CircleCheck,
  CircleQuestion,
  HeartPulse,
  RefreshCw,
  TriangleAlert,
} from '@/components/icons';
import { Chip, SectionCard } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { CheckDto, DoctorDto } from '../api/types';
import { isOwner, useChange, useMail, useRead } from '../parts/mail';
import { Loaded, RowsShimmer } from '../parts/Page';

const DOCTOR = '/admin/doctor';

export const useDoctor = () => useRead<DoctorDto>(DOCTOR);

const LOOKS: Record<string, { Icon: typeof CircleCheck; className: string; said: string }> = {
  ok: { Icon: CircleCheck, className: 'text-success', said: 'Good' },
  warning: { Icon: TriangleAlert, className: 'text-warning', said: 'Look at this' },
  failed: { Icon: TriangleAlert, className: 'text-destructive', said: 'Broken' },
  unknown: { Icon: CircleQuestion, className: 'text-muted-foreground', said: 'Not known' },
};
const ORDER = ['failed', 'warning', 'unknown', 'ok'];

function Check({ check }: { check: CheckDto }) {
  const { Icon, className, said } = LOOKS[check.state] ?? LOOKS.unknown!;
  return (
    <li className="flex items-start gap-2.5 py-2 text-sm">
      <Icon aria-label={said} className={cn('mt-0.5 size-4 shrink-0', className)} />
      <span className="min-w-0 flex-1 break-words">
        {check.domain ? <b className="font-medium">{check.domain}: </b> : null}
        {check.detail}
      </span>
    </li>
  );
}

/** Looks at everything between a sender and this server, and repairs what it can. */
export function Checks() {
  const { me } = useMail();
  const doctor = useDoctor();
  const repair = useChange((client) => client.post<DoctorDto>(`${DOCTOR}/repair`), {
    refresh: [DOCTOR, '/admin/domains', '/admin/cloudflare', '/admin/providers'],
    done: ({ checks }) =>
      checks.some(({ canRepair }) => canRepair)
        ? 'Not everything could be repaired.'
        : 'It is repaired.',
  });
  const checks = [...(doctor.data?.checks ?? [])].sort(
    (a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state),
  );
  const bad = checks.filter(({ state }) => state === 'failed');
  const open = checks.filter(({ state }) => state !== 'ok');
  const good = checks.filter(({ state }) => state === 'ok');

  return (
    <SectionCard
      headingLevel={2}
      icon={<HeartPulse />}
      tone={bad.length > 0 ? 'destructive' : open.length > 0 ? 'warning' : 'primary'}
      title="Checks"
      description="The whole way of a message, from its sender to this server."
      extra={
        doctor.data ? (
          <Chip tone={bad.length > 0 ? 'destructive' : open.length > 0 ? 'warning' : 'success'} dot>
            {bad.length > 0
              ? `${bad.length} broken`
              : open.length > 0
                ? `${open.length} to look at`
                : 'All good'}
          </Chip>
        ) : undefined
      }
      actions={
        <>
          {isOwner(me) && checks.some(({ canRepair }) => canRepair) ? (
            <Button
              size="sm"
              variant="tint"
              disabled={repair.isPending}
              onClick={() => repair.mutate()}
            >
              {repair.isPending ? 'Repairing' : 'Repair'}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="soft"
            disabled={doctor.isFetching}
            onClick={() => void doctor.refetch()}
          >
            <RefreshCw className={cn(doctor.isFetching && 'motion-safe:animate-spin')} /> Look again
          </Button>
        </>
      }
    >
      <Loaded of={doctor} shimmer={<RowsShimmer rows={3} />}>
        {() => (
          <div className="space-y-1">
            {open.length > 0 ? (
              <ul className="divide-y divide-foreground/[0.06]">
                {open.map((check) => (
                  <Check key={check.id + check.domain} check={check} />
                ))}
              </ul>
            ) : null}
            {good.length > 0 ? (
              <details className="text-sm">
                <summary className="w-fit cursor-pointer rounded-md py-1 text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                  {good.length} {good.length === 1 ? 'thing is' : 'things are'} good
                </summary>
                <ul className="divide-y divide-foreground/[0.06]">
                  {good.map((check) => (
                    <Check key={check.id + check.domain} check={check} />
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        )}
      </Loaded>
    </SectionCard>
  );
}
