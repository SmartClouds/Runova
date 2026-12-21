import { EyeOff } from '@/components/icons';
import { Chip } from '@/components/pageKit';
import { persianTextProps } from '@/lib/rtl';
import { cn } from '@/lib/utils';
import { initials } from './send/fileKinds';

/**
 * The pieces the Anywhere tab and the Send files tab share to show a teammate: their initials and
 * name over the teams both are in, and a row that says what they still have to do when they have
 * shown no computer yet.
 */

/** "Ops", "Ops and Design", "Ops, Design and QA". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** A teammate's initials in a tinted circle, with a green dot while one of their computers is on. */
export function PersonAvatar({
  name,
  live = false,
  size = 'md',
}: {
  name: string;
  live?: boolean;
  size?: 'sm' | 'md';
}): React.JSX.Element {
  return (
    <span aria-hidden className="relative shrink-0">
      <span
        className={cn(
          'flex items-center justify-center rounded-full font-semibold tracking-wide',
          size === 'sm' ? 'h-5 w-5 text-[9px]' : 'h-7 w-7 text-[10px]',
          live
            ? 'bg-primary/15 text-primary ring-1 ring-inset ring-primary/30'
            : 'bg-foreground/[0.07] text-muted-foreground ring-1 ring-inset ring-foreground/[0.08]',
        )}
      >
        {initials(name)}
      </span>
      {live ? (
        <span
          className={cn(
            'absolute rounded-full bg-success ring-2 ring-background',
            size === 'sm' ? '-bottom-0.5 -right-0.5 h-1.5 w-1.5' : '-bottom-px -right-px h-2 w-2',
          )}
        />
      ) : null}
    </span>
  );
}

/** A teammate's name as a heading, with the teams both are in as chips. */
export function PersonHeading({
  name,
  teams,
  live,
  size = 'md',
  as: Heading = 'h4',
  trailing,
}: {
  name: string;
  teams: string[];
  live: boolean;
  size?: 'sm' | 'md';
  as?: 'h4' | 'h5';
  trailing?: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <PersonAvatar name={name} live={live} size={size} />
      <Heading
        className={cn('truncate font-medium', size === 'sm' ? 'text-xs' : 'text-[13px]')}
        {...persianTextProps(name)}
      >
        {name}
      </Heading>
      <span className="flex min-w-0 flex-wrap gap-1">
        {teams.map((team) => (
          <Chip key={team}>{team}</Chip>
        ))}
      </span>
      {trailing ? <span className="ml-auto shrink-0">{trailing}</span> : null}
    </div>
  );
}

/**
 * Where a teammate's computers would be, while they have shown none to a team both are in. Says
 * what they turn on, so the person here knows what to ask for.
 */
export function NotSharedYet({
  name,
  teams,
  compact = false,
}: {
  name: string;
  teams: string[];
  compact?: boolean;
}): React.JSX.Element {
  const first = name.split(/\s+/)[0] || name;
  return (
    <div
      className={cn(
        'flex items-center gap-3 rounded-xl px-3 text-muted-foreground',
        compact ? 'py-2' : 'py-2.5',
      )}
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground/70 outline-dashed outline-1 -outline-offset-1 outline-foreground/20">
        <EyeOff className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] text-foreground/75">
          Has not shown a computer to {joinNames(teams)} yet
        </div>
        <div className="text-xs">
          It shows up here once {first} picks {teams.length > 1 ? 'one of those teams' : teams[0]}{' '}
          under Teams that see this computer, on the Remote page in Runova.
        </div>
      </div>
    </div>
  );
}
