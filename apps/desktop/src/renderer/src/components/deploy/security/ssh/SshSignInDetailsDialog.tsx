import { coreErrorMessage } from '@shared/coreErrors';
import type { SshSignInInfo } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { countryName } from '@shared/deploy/trafficFormat';
import type { DeployServer } from '@shared/deployTypes';
import { useQuery } from '@tanstack/react-query';
import { CountryFlag } from '@/components/CountryFlag';
import { Ban, Spinner } from '@/components/icons';
import { Chip, Notice, SECTION_HEADING } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { ago, dateTime, fromNow } from '../format';
import { TABLE_CELL, TABLE_HEAD } from '../SecurityCard';
import { SignInMarks } from './SignInMarks';
import { methodText, SIGN_IN_TEXT } from './sshText';
import { useSshBlock } from './useSshBlock';

/** How many of the address's sign-ins the dialog reads. */
const FROM_ADDRESS = 50;

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className={SECTION_HEADING}>{label}</dt>
      <dd className="mt-0.5 text-sm">{children}</dd>
    </div>
  );
}

/**
 * One sign-in's address (T033): where it is, why the sign-in counted as a new place, the key sshd
 * logged (or that it logged none), every sign-in from that address, and T031's Block for an Admin
 * while the firewall can block. A block that is on says when it ends instead.
 */
export function SshSignInDetailsDialog({
  server,
  signIn,
  admin,
  onClose,
}: {
  server: DeployServer;
  signIn: SshSignInInfo;
  admin: boolean;
  onClose: () => void;
}): React.JSX.Element {
  const serverId = server.id;
  const blocker = useSshBlock(serverId);
  const fromAddress = useQuery({
    queryKey: queryKeys.deploySshSignInsFrom(serverId, signIn.address),
    queryFn: () =>
      window.runova.deploySshGuard.signIns({
        serverId,
        address: signIn.address,
        limit: FROM_ADDRESS,
      }),
    retry: false,
  });
  const attempts = useQuery({
    queryKey: queryKeys.deploySshAttempts(serverId),
    queryFn: () => window.runova.deploySshGuard.attempts(serverId),
    retry: false,
    enabled: admin,
  });
  const blocks = useQuery({
    queryKey: queryKeys.deploySshBlocks(serverId),
    queryFn: () => window.runova.deploySshGuard.blocks(serverId),
    retry: false,
  });
  const blocked = blocks.data?.find((entry) => entry.address === signIn.address);
  const firewall = attempts.data;
  const canBlock =
    admin && firewall !== undefined && firewall.firewall !== 'none' && firewall.firewallActive;
  const busy = blocker.busy === signIn.address;
  const rows = fromAddress.data?.items ?? [];

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        className="max-w-xl"
        // The dialog itself takes focus, so the copy button's tooltip does not open over the facts.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-mono">
            {signIn.country && (
              <CountryFlag countryCode={signIn.country} className="h-3 w-[18px] rounded-[2px]" />
            )}
            {signIn.address}
          </DialogTitle>
          <DialogDescription>
            {signIn.country ? countryName(signIn.country) : SIGN_IN_TEXT.noCountry}.{' '}
            {SIGN_IN_TEXT.placeHint[signIn.place]}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {signIn.place !== 'known' && !signIn.fromApp && !signIn.trusted && (
            <Notice size="sm" tone="warning">
              {SIGN_IN_TEXT.notYou}
            </Notice>
          )}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            <Fact label="User">
              <span className="font-mono">{signIn.user}</span>
            </Fact>
            <Fact label="Method">{methodText(signIn.method)}</Fact>
            <Fact label="When">
              {ago(signIn.atUnixMs)}
              <span className="block text-[11px] text-muted-foreground">
                {dateTime(signIn.atUnixMs)}
              </span>
            </Fact>
          </dl>
          <SignInMarks row={signIn} />
          <div className="space-y-1">
            <p className={SECTION_HEADING}>Key</p>
            {signIn.key ? (
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 break-all rounded-lg bg-foreground/[0.04] px-2.5 py-1.5 font-mono text-[11px]">
                  {signIn.key}
                </code>
                <CopyButton text={signIn.key} label="Copy the key" alwaysVisible />
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">{SIGN_IN_TEXT.noKey}</p>
            )}
          </div>
          <div className="space-y-1.5">
            <p className={SECTION_HEADING}>{SIGN_IN_TEXT.otherSignIns}</p>
            {fromAddress.isPending ? (
              <Skeleton className="h-16 w-full" aria-busy="true" />
            ) : fromAddress.isError ? (
              <p role="alert" className="text-xs text-muted-foreground">
                {coreErrorMessage(fromAddress.error)}
              </p>
            ) : (
              <div className="max-h-56 overflow-auto rounded-xl ring-1 ring-inset ring-foreground/[0.07]">
                <table className="w-full text-xs" aria-label={SIGN_IN_TEXT.otherSignIns}>
                  <thead className="text-left">
                    <tr>
                      <th className={TABLE_HEAD}>User</th>
                      <th className={TABLE_HEAD}>Method</th>
                      <th className={TABLE_HEAD}>When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr
                        key={row.id}
                        className={cn(
                          '[&>td]:shadow-[inset_0_1px_0_hsl(var(--foreground)/0.08)]',
                          row.id === signIn.id && 'bg-primary/[0.06]',
                        )}
                      >
                        <td className={cn(TABLE_CELL, 'font-mono text-[12px]')}>{row.user}</td>
                        <td className={TABLE_CELL}>{methodText(row.method)}</td>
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
          </div>
        </div>
        <DialogFooter className="items-center sm:justify-between">
          <div>
            {blocked ? (
              <Chip tone="neutral">
                <Ban /> {SIGN_IN_TEXT.blockedUntil(fromNow(blocked.expiresAtUnixMs))}
              </Chip>
            ) : canBlock ? (
              <Button
                variant="danger"
                disabled={busy}
                aria-label={`Block ${signIn.address}`}
                onClick={() =>
                  void blocker.block(
                    signIn.address,
                    firewall.settings.blockMinutes,
                    `Signed in over SSH as ${signIn.user}`,
                  )
                }
              >
                {busy ? <Spinner className="motion-safe:animate-spin" /> : <Ban />}
                Block
              </Button>
            ) : null}
          </div>
          <Button variant="soft" disabled={busy} onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
