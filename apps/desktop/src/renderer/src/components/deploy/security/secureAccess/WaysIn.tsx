import { Globe, Lock, LockOpen, Server } from '@/components/icons';
import { cn } from '@/lib/utils';

/**
 * The two ways to a server, and which are open: through its domain, and straight to its address,
 * port by port. The form draws it as it will be, the card as it is, so what closes is seen
 * before the button is pressed rather than read about.
 */

export interface Door {
  port: number;
  open: boolean;
  /** This is the SSH port, which is not always 22. */
  ssh?: boolean;
}

function Port({ port, open, ssh }: Door): React.JSX.Element {
  const Icon = open ? LockOpen : Lock;
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center gap-1.5 rounded-full px-2 text-xs tabular-nums ring-1 ring-inset transition-colors duration-200',
        open
          ? 'bg-warning/10 text-warning ring-warning/25'
          : 'bg-primary/10 text-primary ring-primary/20',
      )}
    >
      <Icon className="h-3 w-3" />
      <span>
        {ssh && 'SSH '}
        <span className="font-mono">{port}</span> {open ? 'open' : 'closed'}
      </span>
    </span>
  );
}

function Way({
  icon: Icon,
  title,
  detail,
  live,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: React.ReactNode;
  detail: string;
  /** This is the way the app takes. */
  live: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
      <Icon className={cn('h-4 w-4 shrink-0', live ? 'text-primary' : 'text-muted-foreground')} />
      <div className="min-w-48 flex-1">
        <p className="break-all text-sm font-medium text-foreground">{title}</p>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </li>
  );
}

export function WaysIn({
  domain,
  host,
  doors,
  works = true,
  terminals,
}: {
  domain: string;
  host: string;
  doors: Door[];
  /** The domain answers. */
  works?: boolean;
  /** SSH from this app goes through Cloudflare too. */
  terminals: boolean;
}): React.JSX.Element {
  const closed = doors.every((door) => !door.open);
  return (
    <ul
      aria-label="Ways in"
      className="settings-rows rounded-xl bg-foreground/[0.03] ring-1 ring-inset ring-foreground/[0.07]"
    >
      <Way
        icon={Globe}
        live={works}
        title={domain}
        detail={
          terminals
            ? 'Runova, its terminals and its files, from computers you enrolled'
            : 'Runova, from computers you enrolled'
        }
      >
        <span
          className={cn(
            'inline-flex h-6 items-center gap-1.5 rounded-full px-2 text-xs ring-1 ring-inset',
            works
              ? 'bg-success/10 text-success ring-success/25'
              : 'bg-destructive/10 text-destructive ring-destructive/25',
          )}
        >
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
          {works ? 'Your way in' : 'No answer'}
        </span>
      </Way>
      <Way
        icon={Server}
        live={false}
        title={host}
        detail={
          closed
            ? "The server's own address turns everyone away"
            : 'Anyone on the internet can try the open ports'
        }
      >
        {doors.map((door) => (
          <Port key={door.port} {...door} />
        ))}
      </Way>
    </ul>
  );
}
