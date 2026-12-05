import type { GithubAccountSpend } from '@shared/apiTypes';
import { useId } from 'react';
import { Eye, EyeOff } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { MENU_LABEL, MENU_SEPARATOR } from '@/components/ui/overlay';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { AccountAvatar } from './AccountSpendTile';
import type { HiddenAccounts } from './hiddenAccounts';
import { formatUsd } from './spendFormat';

/** What the line under a login says: its kind, then what it was billed or why that is unknown. */
function statusLine(spend: GithubAccountSpend): { text: string; billed: boolean } {
  const kind = spend.kind === 'user' ? 'Personal' : 'Organization';
  if (spend.access === 'ok') {
    return { text: `${kind} · ${formatUsd(spend.billedUsd)} billed`, billed: spend.billedUsd > 0 };
  }
  return {
    text: `${kind} · ${spend.access === 'no-access' ? 'no billing access' : 'could not load'}`,
    billed: false,
  };
}

function AccountRow({
  spend,
  shown,
  onShownChange,
}: {
  spend: GithubAccountSpend;
  shown: boolean;
  onShownChange: (shown: boolean) => void;
}): React.JSX.Element {
  const id = useId();
  const status = statusLine(spend);
  return (
    <li>
      <label
        htmlFor={id}
        className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-foreground/[0.05]"
      >
        <span
          className={cn(
            'transition-[opacity,filter] duration-200',
            !shown && 'opacity-45 grayscale',
          )}
        >
          <AccountAvatar spend={spend} size={26} />
        </span>
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              'block truncate text-[13px] font-medium leading-tight transition-colors duration-200',
              shown ? 'text-foreground' : 'text-muted-foreground',
            )}
          >
            {spend.login}
          </span>
          <span
            className={cn(
              'block truncate text-[11px]',
              status.billed ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            {status.text}
          </span>
        </span>
        <Switch
          id={id}
          aria-label={`Show ${spend.login}`}
          checked={shown}
          onCheckedChange={onShownChange}
        />
      </label>
    </li>
  );
}

/**
 * The header control that picks which accounts the spend card shows. It reads as a plain eye
 * while everything is on the card, and as a "2 hidden" pill once something is tucked away, with
 * a red dot when a hidden account has been billed, so hiding one never hides a bill.
 */
export function AccountVisibilityMenu({
  accounts,
  visibility,
}: {
  accounts: readonly GithubAccountSpend[];
  visibility: HiddenAccounts;
}): React.JSX.Element {
  const hiddenHere = accounts.filter((account) => visibility.isHidden(account.login));
  const hiddenCount = hiddenHere.length;
  const hiddenBilled = hiddenHere.some(
    (account) => account.access === 'ok' && account.billedUsd > 0,
  );
  const label =
    hiddenCount > 0
      ? `${hiddenCount} hidden, choose which accounts show`
      : 'Choose which accounts show';

  return (
    <Popover>
      <SimpleTooltip label="Choose which accounts show">
        <PopoverTrigger asChild>
          {hiddenCount > 0 ? (
            <Button
              variant="ghost"
              size="xs"
              aria-label={label}
              className="relative h-7 gap-1.5 rounded-full bg-foreground/[0.05] px-2.5 text-muted-foreground ring-1 ring-inset ring-foreground/[0.08] hover:text-foreground"
            >
              <EyeOff />
              <span className="tabular-nums">{hiddenCount} hidden</span>
              {hiddenBilled ? (
                <span
                  data-testid="hidden-billed-dot"
                  className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-destructive ring-2 ring-background"
                />
              ) : null}
            </Button>
          ) : (
            <Button variant="ghost" size="icon-sm" aria-label={label}>
              <Eye />
            </Button>
          )}
        </PopoverTrigger>
      </SimpleTooltip>
      <PopoverContent className="w-72 p-1.5" aria-label="Accounts on this card">
        <div className="flex items-baseline justify-between gap-2 pr-2.5">
          <span className={MENU_LABEL}>On this card</span>
          <span className="text-[11px] tabular-nums text-muted-foreground">
            {accounts.length - hiddenCount} of {accounts.length} shown
          </span>
        </div>
        <ul className="rail-scroll max-h-72 space-y-0.5 overflow-y-auto">
          {accounts.map((account) => (
            <AccountRow
              key={account.login}
              spend={account}
              shown={!visibility.isHidden(account.login)}
              onShownChange={(shown) => visibility.setHidden(account.login, !shown)}
            />
          ))}
        </ul>
        <div className={MENU_SEPARATOR} />
        <div className="flex items-center justify-between gap-2 px-2.5 py-1">
          <p className="text-[11px] leading-snug text-muted-foreground">
            Hidden accounts leave the grid and the total.
          </p>
          <Button
            variant="ghost"
            size="xs"
            disabled={hiddenCount === 0}
            onClick={visibility.showAll}
          >
            Show all
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
