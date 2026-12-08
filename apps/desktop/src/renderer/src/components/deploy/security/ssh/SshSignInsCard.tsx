import { coreErrorMessage } from '@shared/coreErrors';
import type { SshSignInInfo } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { countryName } from '@shared/deploy/trafficFormat';
import type { DeployServer } from '@shared/deployTypes';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { CountryFlag } from '@/components/CountryFlag';
import { RefreshCw, SignIn, Sliders } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { ago, dateTime } from '../format';
import {
  CARD_BODY,
  SecurityCard as Card,
  LoadFailure,
  RowsSkeleton,
  TABLE_CELL,
  TABLE_HEAD,
} from '../SecurityCard';
import { SignInMarks } from './SignInMarks';
import { SshSignInDetailsDialog } from './SshSignInDetailsDialog';
import { SshSignInSettingsDialog } from './SshSignInSettingsDialog';
import { methodText, SIGN_IN_TEXT } from './sshText';

const ROW =
  'align-top transition-colors hover:bg-foreground/[0.03] [&>td]:shadow-[inset_0_1px_0_hsl(var(--foreground)/0.08)]';

/**
 * The SSH sign-ins sshd accepted on a server (T033), newest first: who signed in, how, from which
 * address and country, and a New place mark when that user never came from there before. The
 * app's own connection and trusted networks are marked, not hidden. A row opens the address with
 * its other sign-ins and T031's Block; an Owner sets who hears about sign-ins in Settings.
 */
export function SshSignInsCard({
  server,
  admin,
  owner,
}: {
  server: DeployServer;
  admin: boolean;
  owner: boolean;
}): React.JSX.Element {
  const serverId = server.id;
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState<SshSignInInfo | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const signIns = useQuery({
    queryKey: queryKeys.deploySshSignIns(serverId),
    queryFn: () => window.runova.deploySshGuard.signIns({ serverId, limit: 100 }),
    retry: false,
    refetchInterval: 30_000,
  });
  const info = signIns.data;

  function refresh(): void {
    void queryClient.invalidateQueries({ queryKey: queryKeys.deploySshSignIns(serverId) });
  }

  return (
    <>
      <Card
        icon={<SignIn />}
        title={SIGN_IN_TEXT.title}
        description={SIGN_IN_TEXT.description}
        actions={
          <>
            <Button
              size="sm"
              variant="soft"
              disabled={signIns.isFetching}
              aria-label="Read sign-ins again"
              onClick={refresh}
            >
              <RefreshCw className={cn(signIns.isFetching && 'motion-safe:animate-spin')} />
            </Button>
            {info && (
              <Button size="sm" variant="soft" onClick={() => setSettingsOpen(true)}>
                <Sliders /> Settings
              </Button>
            )}
          </>
        }
      >
        {signIns.isPending ? (
          <RowsSkeleton rows={3} />
        ) : signIns.isError || !info ? (
          <LoadFailure message={coreErrorMessage(signIns.error)} onRetry={refresh} />
        ) : (
          <>
            <p className={cn(CARD_BODY, 'text-xs text-muted-foreground')}>
              {SIGN_IN_TEXT.notify[info.settings.notify]}
              {info.settings.trusted.length > 0 &&
                ` ${info.settings.trusted.length} trusted ${info.settings.trusted.length === 1 ? 'network stays' : 'networks stay'} quiet.`}
            </p>
            {info.items.length === 0 ? (
              <p className={cn(CARD_BODY, 'text-sm text-muted-foreground')}>{SIGN_IN_TEXT.empty}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs" aria-label={SIGN_IN_TEXT.tableLabel}>
                  <thead className="text-left">
                    <tr className="shadow-[inset_0_1px_0_hsl(var(--foreground)/0.08)]">
                      <th className={TABLE_HEAD}>User</th>
                      <th className={TABLE_HEAD}>Method</th>
                      <th className={TABLE_HEAD}>From</th>
                      <th className={TABLE_HEAD}>
                        <span className="sr-only">Marks</span>
                      </th>
                      <th className={TABLE_HEAD}>When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {info.items.map((row) => (
                      <tr key={row.id} className={ROW}>
                        <td className={cn(TABLE_CELL, 'font-mono text-[12px]')}>{row.user}</td>
                        <td className={cn(TABLE_CELL, 'whitespace-nowrap')}>
                          {methodText(row.method)}
                        </td>
                        <td className={TABLE_CELL}>
                          <button
                            type="button"
                            className="group flex flex-col items-start text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                            aria-label={`Details for ${row.address}`}
                            onClick={() => setOpened(row)}
                          >
                            <span className="flex items-center gap-1.5 font-mono text-[12px] font-medium text-foreground group-hover:text-primary">
                              {row.country && (
                                <CountryFlag
                                  countryCode={row.country}
                                  className="h-2.5 w-[15px] shrink-0 rounded-[2px]"
                                />
                              )}
                              {row.address}
                            </span>
                            <span className="text-[11px] text-muted-foreground">
                              {row.country ? countryName(row.country) : SIGN_IN_TEXT.noCountry}
                            </span>
                          </button>
                        </td>
                        <td className={TABLE_CELL}>
                          <SignInMarks row={row} />
                        </td>
                        <td
                          className={cn(TABLE_CELL, 'whitespace-nowrap text-muted-foreground')}
                          title={dateTime(row.atUnixMs)}
                        >
                          {ago(row.atUnixMs)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Card>
      {opened && (
        <SshSignInDetailsDialog
          server={server}
          signIn={opened}
          admin={admin}
          onClose={() => setOpened(null)}
        />
      )}
      {settingsOpen && info && (
        <SshSignInSettingsDialog
          server={server}
          settings={info.settings}
          owner={owner}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </>
  );
}
