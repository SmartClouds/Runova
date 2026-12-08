import type { BlockedAddressInfo } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { countryName } from '@shared/deploy/trafficFormat';
import { CountryFlag } from '@/components/CountryFlag';
import { Ban, LockOpen, Spinner } from '@/components/icons';
import { Chip, Notice } from '@/components/pageKit';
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
import { cn } from '@/lib/utils';
import { OffenceChip } from '../security/blocks/OffenceChip';
import { ago, dateTime, fromNow } from '../security/format';
import { SECURITY_TEXT, BLOCK_DETAILS_TEXT as TEXT } from './messages';

/**
 * A blocked address with no attack kept from it (blocked by hand, or its attacks pruned since),
 * opened from the blocked list. A block that has an attack opens that attack in full instead.
 */
export function BlockDetailsDialog({
  entry,
  admin,
  busy,
  siteName,
  onUnblock,
  onClose,
}: {
  entry: BlockedAddressInfo;
  admin: boolean;
  busy: string | null;
  siteName: (siteId: string | undefined) => string;
  onUnblock: (entry: BlockedAddressInfo) => Promise<void>;
  onClose: () => void;
}): React.JSX.Element {
  const tiles: { label: string; value: string; hint?: string }[] = [
    {
      label: TEXT.since,
      value: ago(entry.createdAtUnixMs),
      hint: dateTime(entry.createdAtUnixMs),
    },
    {
      label: TEXT.by,
      value: entry.automatic ? SECURITY_TEXT.automatic : (entry.createdBy ?? 'someone'),
    },
    {
      label: TEXT.ends,
      value: entry.expiresAtUnixMs ? fromNow(entry.expiresAtUnixMs) : SECURITY_TEXT.forGood,
      ...(entry.expiresAtUnixMs ? { hint: dateTime(entry.expiresAtUnixMs) } : {}),
    },
    ...(entry.siteId ? [{ label: TEXT.site, value: siteName(entry.siteId) }] : []),
  ];
  const working = busy === entry.network;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader className="pr-8">
          <div className="flex items-start gap-3">
            <span
              aria-hidden
              className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-destructive/12 text-destructive [&_svg]:size-[18px]"
            >
              <Ban />
            </span>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <DialogTitle className="break-all font-mono text-[17px] font-semibold tracking-tight">
                  {entry.network}
                </DialogTitle>
                <CopyButton text={entry.network} label={`Copy ${entry.network}`} alwaysVisible />
                <Chip tone="neutral">
                  <Ban /> {SECURITY_TEXT.blocked}
                </Chip>
                <OffenceChip offence={entry.offence} earlier={entry.earlier} />
              </div>
              <DialogDescription asChild>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                  <span className="font-medium text-foreground">{entry.reason}</span>
                  {entry.country && (
                    <span className="flex items-center gap-1.5">
                      <span aria-hidden className="text-muted-foreground/50">
                        ·
                      </span>
                      <CountryFlag
                        countryCode={entry.country}
                        className="h-2.5 w-[15px] shrink-0 rounded-[2px]"
                      />
                      <span>{countryName(entry.country)}</span>
                    </span>
                  )}
                </div>
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4">
          <ul
            aria-label={TEXT.glance}
            className={cn(
              'grid grid-cols-2 overflow-hidden rounded-xl bg-foreground/[0.03] shadow-[inset_0_0_0_1px_hsl(var(--foreground)/0.06)]',
              tiles.length === 4 ? 'sm:grid-cols-4' : 'sm:grid-cols-3',
            )}
          >
            {tiles.map((tile, index) => (
              <li
                key={tile.label}
                className={cn(
                  'min-w-0 px-3.5 py-2.5',
                  index > 0 && 'sm:shadow-[inset_1px_0_0_hsl(var(--foreground)/0.06)]',
                )}
                title={tile.hint}
              >
                <span className="block text-[11px] text-muted-foreground">{tile.label}</span>
                <span className="block truncate text-sm font-semibold">{tile.value}</span>
              </li>
            ))}
          </ul>
          <Notice size="sm">{TEXT.noAttack}</Notice>
        </div>

        {admin && (
          <DialogFooter>
            <Button
              variant="soft"
              disabled={working}
              aria-label={`Unblock ${entry.network}`}
              onClick={() => void onUnblock(entry)}
            >
              {working ? <Spinner className="motion-safe:animate-spin" /> : <LockOpen />}
              {SECURITY_TEXT.unblock}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
