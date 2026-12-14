import { ArrowDown, ArrowLeftRight, ArrowUp, History } from '@/components/icons';
import { Chip, type ChipTone, EmptyState, SearchPill } from '@/components/pageKit';
import { Combobox } from '@/components/ui/combobox';
import type { DomainListDto, MailLogDto, MailLogPageDto } from '../api/types';
import { bytes, dateTime } from '../parts/format';
import { usePages, useRead } from '../parts/mail';
import { Loaded, Page } from '../parts/Page';
import { More, Row, Rows } from '../parts/Rows';
import { useAddressBar } from '../parts/useAddressBar';

const DIRECTIONS: Record<string, { label: string; icon: React.ReactNode }> = {
  in: { label: 'Came in', icon: <ArrowDown aria-label="Came in" /> },
  out: { label: 'Went out', icon: <ArrowUp aria-label="Went out" /> },
  local: { label: 'Stayed here', icon: <ArrowLeftRight aria-label="Stayed here" /> },
};

const RESULTS: Record<string, { label: string; tone: ChipTone }> = {
  delivered: { label: 'Delivered', tone: 'success' },
  sent: { label: 'Sent', tone: 'success' },
  waiting: { label: 'Waiting', tone: 'warning' },
  delayed: { label: 'Delayed', tone: 'warning' },
  spam: { label: 'Spam', tone: 'warning' },
  bounced: { label: 'Came back', tone: 'destructive' },
  complained: { label: 'Called spam', tone: 'destructive' },
  failed: { label: 'Not sent', tone: 'destructive' },
  noSuchAddress: { label: 'No such address', tone: 'neutral' },
  tooLarge: { label: 'Too large', tone: 'neutral' },
  full: { label: 'Mailbox full', tone: 'destructive' },
};

const options = (of: Record<string, { label: string }>) =>
  Object.entries(of).map(([value, { label }]) => ({ value, label }));

/** What became of each message. It has no subject and no text, because those are nobody's business. */
export function Log() {
  const [asked, ask] = useAddressBar();
  const [search, domainId, direction, result] = [
    asked('search'),
    asked('domain'),
    asked('way'),
    asked('result'),
  ];
  const log = usePages<MailLogDto, MailLogPageDto>(
    '/admin/log',
    {
      search: search.trim() || undefined,
      domainId: domainId || undefined,
      direction: direction || undefined,
      result: result || undefined,
      limit: 100,
    },
    'before',
  );
  const domains = useRead<DomainListDto>('/admin/domains').data?.domains ?? [];
  const filtered = Boolean(search || domainId || direction || result);

  return (
    <Page
      title="Log"
      description="What became of each message. Subjects and texts are not in here."
      actions={
        <>
          <Combobox
            ariaLabel="Way"
            className="w-36"
            clearable
            value={direction}
            onChange={(value) => ask({ way: value })}
            placeholder="Every way"
            options={options(DIRECTIONS)}
          />
          <Combobox
            ariaLabel="Result"
            className="w-40"
            clearable
            value={result}
            onChange={(value) => ask({ result: value })}
            placeholder="Every result"
            options={options(RESULTS)}
          />
          {domains.length > 1 ? (
            <Combobox
              ariaLabel="Domain"
              className="w-44"
              clearable
              value={domainId}
              onChange={(value) => ask({ domain: value })}
              placeholder="Every domain"
              options={domains.map(({ id, name }) => ({ value: id, label: name }))}
            />
          ) : null}
          <SearchPill
            value={search}
            onValueChange={(value) => ask({ search: value })}
            label="Find by address"
            placeholder="Sender or recipient"
            className="min-w-36 flex-1 sm:w-48 sm:flex-none"
          />
        </>
      }
    >
      <Loaded of={log} rows={8}>
        {(items) =>
          items.length === 0 ? (
            <EmptyState
              card
              icon={History}
              title={filtered ? 'No message matches' : 'No message yet'}
              description={filtered ? 'Take a filter away.' : 'Send one to an address here.'}
            />
          ) : (
            <>
              <Rows label="Messages">
                {items.map(({ id, at, direction: way, from, to, size, result: end, detail }) => (
                  <Row
                    key={id}
                    icon={DIRECTIONS[way]?.icon}
                    title={way === 'in' ? to : from}
                    badges={
                      <Chip tone={RESULTS[end]?.tone ?? 'neutral'}>
                        {RESULTS[end]?.label ?? end}
                      </Chip>
                    }
                    detail={
                      <>
                        {way === 'in' ? `From ${from || 'nobody, a notice'}` : `To ${to}`}
                        {detail ? <span className="block break-words">{detail}</span> : null}
                      </>
                    }
                    end={
                      <span className="text-xs sm:text-right tabular-nums text-muted-foreground">
                        {dateTime(at)}
                        <span className="block">{bytes(size)}</span>
                      </span>
                    }
                  />
                ))}
              </Rows>
              {log.more ? <More onClick={log.more} busy={log.isLoadingMore} /> : null}
            </>
          )
        }
      </Loaded>
    </Page>
  );
}
