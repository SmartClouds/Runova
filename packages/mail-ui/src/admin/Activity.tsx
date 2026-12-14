import { History } from '@/components/icons';
import { Chip, EmptyState } from '@/components/pageKit';
import type { AuditEventDto, AuditPageDto } from '../api/types';
import { dateTime } from '../parts/format';
import { usePages } from '../parts/mail';
import { Loaded, Page } from '../parts/Page';
import { More, Row, Rows } from '../parts/Rows';

/** What each action is, as the end of "Sam ...". */
const ACTIONS: Record<string, string> = {
  'account.changePassword': 'changed their password',
  'account.turnOffTwoFactor': 'turned their two-factor sign-in off',
  'account.turnOnTwoFactor': 'turned their two-factor sign-in on',
  'address.set': 'set the address of the server',
  'address.remove': 'removed the address of the server',
  'auth.signIn': 'signed in',
  'backup.download': 'downloaded a backup',
  'backup.forgetPlace': 'stopped the backups to another place',
  'backup.setPlace': 'chose where backups go',
  'backup.showKey': 'looked at the recovery key',
  'backup.start': 'started a backup',
  'cloudflare.connect': 'connected Cloudflare',
  'cloudflare.disconnect': 'forgot the Cloudflare token',
  'console.resetPassword': 'reset a password on the server itself',
  'doctor.repair': 'repaired the setup',
  'domain.add': 'added a domain',
  'domain.remove': 'removed a domain',
  'domain.sending': 'changed how a domain sends',
  'domain.catchAll': 'changed who gets mail without an address',
  'email.add': 'added an address',
  'email.change': 'changed who gets the mail of an address',
  'email.remove': 'removed an address',
  'person.add': 'added somebody',
  'person.change': 'changed somebody',
  'person.remove': 'deleted somebody',
  'person.resetPassword': 'gave somebody a new password',
  'person.signOut': 'signed somebody out',
  'person.turnOffTwoFactor': "turned somebody's two-factor sign-in off",
  'provider.connect': 'connected a sending service',
  'provider.default': 'changed the usual sending service',
  'provider.remove': 'removed a sending service',
  'push.connect': 'turned notifications on',
  'push.disconnect': 'turned notifications off',
  'setup.owner': 'set the server up',
};

/** The rest of an event in words: its values, without the braces. */
function valuesOf(parameters: string | null): string {
  if (!parameters) return '';
  try {
    return Object.entries(JSON.parse(parameters) as Record<string, unknown>)
      .filter(([, value]) => value !== null && value !== '')
      .map(
        ([name, value]) => `${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
      )
      .join(', ');
  } catch {
    return parameters;
  }
}

/** Who did what. Nobody can change it, and that includes owners. */
export function Activity() {
  const events = usePages<AuditEventDto, AuditPageDto>('/audit', { limit: 50 }, 'before');
  return (
    <Page
      title="Activity"
      description="Who changed what on this server. It cannot be edited, and secrets are never in it."
    >
      <Loaded of={events} rows={8}>
        {(items) =>
          items.length === 0 ? (
            <EmptyState card icon={History} title="Nothing happened yet" />
          ) : (
            <>
              <Rows label="Activity">
                {items.map(({ id, at, actor, action, target, parameters, result }) => (
                  <Row
                    key={id}
                    title={`${actor ?? 'Somebody'} ${ACTIONS[action] ?? action}`}
                    badges={result === 'denied' ? <Chip tone="destructive">Refused</Chip> : null}
                    detail={[target === actor ? null : target, valuesOf(parameters)]
                      .filter(Boolean)
                      .join(', ')}
                    end={
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {dateTime(at)}
                      </span>
                    }
                  />
                ))}
              </Rows>
              {events.more ? <More onClick={events.more} busy={events.isLoadingMore} /> : null}
            </>
          )
        }
      </Loaded>
    </Page>
  );
}
